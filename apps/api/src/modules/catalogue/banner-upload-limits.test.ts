import 'reflect-metadata';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UnitOfWork } from '../../database/database.module.js';
import { HttpStatus } from '@nestjs/common';
import { ApiError, type AppRequest, RateLimiter } from '../identity/index.js';
import {
  BANNER_UPLOAD_WINDOW_MS,
  BANNER_UPLOADS_IN_FLIGHT,
  BANNER_UPLOADS_IN_FLIGHT_PER_USER,
  BANNER_UPLOADS_PER_WINDOW,
} from './banner-upload-limits.js';
import { EventsController } from './events.controller.js';
import type { EventsService } from './events.service.js';

const START = Date.UTC(2026, 11, 27, 6, 0, 0);

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('banner upload limits', () => {
  let counters: Map<string, number>;
  let uow: UnitOfWork;
  let controller: EventsController;
  const setBanner = vi.fn();
  const assertBannerEvent = vi.fn();
  let writes: number;

  function upload(
    userId = 'user-a',
    options: {
      organisationId?: string;
      type?: string;
      body?: Buffer;
      headers?: Record<string, string>;
    } = {},
  ) {
    const stream = Readable.from([options.body ?? Buffer.from('image')]);
    const read = vi.fn();
    const headers: Record<string, string> = {
      'content-type': options.type ?? 'image/jpeg',
      ...options.headers,
    };
    const request = Object.assign(stream, {
      auth: { userId, mfaVerified: false },
      organisation: { id: options.organisationId ?? 'org-a' },
      header: (name: string) => headers[name.toLowerCase()],
    });
    const iterate = stream[Symbol.asyncIterator].bind(stream);
    Object.defineProperty(stream, Symbol.asyncIterator, {
      value: () => {
        read();
        return iterate();
      },
    });
    return { request: request as unknown as AppRequest, read };
  }

  const send = (userId?: string, options?: Parameters<typeof upload>[1], eventId = 'event-a') =>
    controller.setBanner(upload(userId, options).request, eventId);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(START);
    counters = new Map();
    writes = 0;
    assertBannerEvent.mockReset().mockResolvedValue(undefined);
    uow = {
      run: async (_scope: unknown, work: (tx: unknown) => Promise<unknown>) =>
        work({
          query: async (
            sql: string,
            [key, windowStart, previous, overlap, max]: [string, Date, Date, number, number],
          ) => {
            const current = `${key}|${windowStart.getTime()}`;
            const before = counters.get(`${key}|${previous.getTime()}`) ?? 0;
            if (
              sql.includes('do update') &&
              sql.includes('where identity.rate_limits.count') &&
              (counters.get(current) ?? 0) + Math.floor(before * overlap) >= max
            ) {
              return { rows: [] };
            }
            const count = (counters.get(current) ?? 0) + 1;
            counters.set(current, count);
            writes += 1;
            return { rows: [{ count, previous: before }] };
          },
        }),
    } as unknown as UnitOfWork;
    setBanner.mockReset().mockResolvedValue({ id: 'event-a' });
    controller = new EventsController(
      { setBanner, assertBannerEvent } as unknown as EventsService,
      new RateLimiter(uow),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('limits each user across organisations and events, before reading the body', async () => {
    for (let i = 0; i < BANNER_UPLOADS_PER_WINDOW; i++) {
      await expect(send('user-a')).resolves.toEqual({ id: 'event-a' });
    }
    const refused = upload('user-a', {
      organisationId: 'org-b',
      headers: { 'x-forwarded-for': '203.0.113.9', 'x-user-id': 'user-b' },
    });
    await expect(controller.setBanner(refused.request, 'event-b')).rejects.toMatchObject({
      status: 429,
      response: { code: 'rate_limited' },
    });
    expect(refused.read).not.toHaveBeenCalled();
    expect(setBanner).toHaveBeenCalledTimes(BANNER_UPLOADS_PER_WINDOW);

    await expect(send('user-b')).resolves.toEqual({ id: 'event-a' });
    expect([...counters.keys()].some((key) => key.includes('user-a'))).toBe(false);

    // Another API process shares the same stored counters.
    controller = new EventsController(
      { setBanner, assertBannerEvent } as unknown as EventsService,
      new RateLimiter(uow),
    );
    await expect(send('user-a')).rejects.toMatchObject({ status: 429 });
  });

  it('counts failed uploads and allows uploads again after the window', async () => {
    await expect(send('user-a', { type: 'image/svg+xml' })).rejects.toMatchObject({ status: 415 });
    setBanner.mockRejectedValue(new Error('processing failed'));
    for (let i = 1; i < BANNER_UPLOADS_PER_WINDOW; i++) {
      await expect(send('user-a')).rejects.toThrow('processing failed');
    }
    setBanner.mockResolvedValue({ id: 'event-a' });
    await expect(send('user-a')).rejects.toMatchObject({ status: 429 });

    vi.setSystemTime(START + 2 * BANNER_UPLOAD_WINDOW_MS);
    await expect(send('user-a')).resolves.toEqual({ id: 'event-a' });
  });

  it('does not read or process an upload when the rate-limit store fails', async () => {
    const failing = {
      hit: vi.fn().mockRejectedValue(new Error('database unavailable')),
    } as unknown as RateLimiter;
    controller = new EventsController(
      { setBanner, assertBannerEvent } as unknown as EventsService,
      failing,
    );
    const attempt = upload();
    await expect(controller.setBanner(attempt.request, 'event-a')).rejects.toThrow(
      'database unavailable',
    );
    expect(attempt.read).not.toHaveBeenCalled();
    expect(setBanner).not.toHaveBeenCalled();
  });

  it('limits simultaneous uploads per user and releases slots after errors', async () => {
    const hold = deferred();
    setBanner.mockImplementation(async () => {
      await hold.promise;
      throw new Error('storage failed');
    });
    const pending = Array.from({ length: BANNER_UPLOADS_IN_FLIGHT_PER_USER }, () =>
      send('user-a').catch((error: unknown) => error),
    );
    await vi.waitFor(() => expect(setBanner).toHaveBeenCalledTimes(pending.length));

    const refused = upload('user-a', { organisationId: 'org-b' });
    await expect(controller.setBanner(refused.request, 'event-a')).rejects.toMatchObject({
      status: 429,
      response: { code: 'rate_limited', reason: 'concurrent_uploads' },
    });
    expect(refused.read).not.toHaveBeenCalled();

    hold.resolve();
    for (const result of await Promise.all(pending)) {
      expect(result).toEqual(new Error('storage failed'));
    }

    setBanner.mockResolvedValue({ id: 'event-a' });
    await expect(send('user-a', { body: Buffer.alloc(0) })).rejects.toMatchObject({ status: 422 });
    await expect(send('user-a', { type: 'text/plain' })).rejects.toMatchObject({ status: 415 });
    await expect(
      send('user-a', { headers: { 'content-length': String(11 * 1024 * 1024) } }),
    ).rejects.toMatchObject({ status: 413 });
    await expect(send('user-a')).resolves.toEqual({ id: 'event-a' });
  });

  it('caps the uploads held by the whole process and recovers when they finish', async () => {
    const hold = deferred();
    setBanner.mockImplementation(async () => {
      await hold.promise;
      return { id: 'event-a' };
    });
    const pending = Array.from({ length: BANNER_UPLOADS_IN_FLIGHT }, (_, i) => send(`user-${i}`));
    await vi.waitFor(() => expect(setBanner).toHaveBeenCalledTimes(pending.length));

    const refused = upload('another-user');
    await expect(controller.setBanner(refused.request, 'event-a')).rejects.toMatchObject({
      status: 503,
      response: { code: 'banner_busy' },
    });
    expect(refused.read).not.toHaveBeenCalled();

    hold.resolve();
    await Promise.all(pending);
    await expect(send('another-user')).resolves.toEqual({ id: 'event-a' });
  });

  it('allows 20 uploads per 15-minute rolling window across window boundaries', async () => {
    const minute = 60_000;
    vi.setSystemTime(START + 14 * minute);
    for (let i = 0; i < 20; i++) {
      await expect(send('user-a')).resolves.toEqual({ id: 'event-a' });
    }
    await expect(send('user-a')).rejects.toMatchObject({ status: 429 });

    vi.setSystemTime(START + 15 * minute - 1);
    await expect(send('user-a')).rejects.toMatchObject({ status: 429 });

    // The new window still carries all 20 uploads from the previous one.
    vi.setSystemTime(START + 15 * minute);
    await expect(send('user-a')).rejects.toMatchObject({ status: 429 });

    // Halfway through, half of the previous window's uploads still count.
    vi.setSystemTime(START + 22.5 * minute);
    for (let i = 0; i < 10; i++) {
      await expect(send('user-a')).resolves.toEqual({ id: 'event-a' });
    }
    await expect(send('user-a')).rejects.toMatchObject({ status: 429 });

    // Two full windows later, nothing carries over.
    vi.setSystemTime(START + 45 * minute);
    for (let i = 0; i < 20; i++) {
      await expect(send('user-a')).resolves.toEqual({ id: 'event-a' });
    }
    await expect(send('user-a')).rejects.toMatchObject({ status: 429 });
  });

  it('does not write to the rate-limit store for uploads already over the limit', async () => {
    for (let i = 0; i < 20; i++) await send('user-a');
    expect(writes).toBe(20);
    for (let i = 0; i < 5; i++) {
      await expect(send('user-a')).rejects.toMatchObject({ status: 429 });
    }
    vi.setSystemTime(START + 15 * 60_000);
    await expect(send('user-a')).rejects.toMatchObject({ status: 429 });
    expect(writes).toBe(20);
    expect([...counters.values()]).toEqual([20]);

    await expect(send('user-b')).resolves.toEqual({ id: 'event-a' });
    expect(writes).toBe(21);
  });

  it('checks event ownership before taking a slot or reading the image', async () => {
    const missing = new ApiError(HttpStatus.NOT_FOUND, 'event_not_found', 'Event not found.');
    assertBannerEvent.mockRejectedValue(missing);
    for (let i = 0; i < 3; i++) {
      const attempt = upload('user-a', { organisationId: 'org-b' });
      await expect(controller.setBanner(attempt.request, 'foreign-event')).rejects.toBe(missing);
      expect(attempt.read).not.toHaveBeenCalled();
    }
    expect(assertBannerEvent).toHaveBeenCalledWith(
      { organisationId: 'org-b', userId: 'user-a' },
      'foreign-event',
    );
    expect(setBanner).not.toHaveBeenCalled();

    // Over the rate limit, the event is not looked up at all.
    for (let i = 3; i < 20; i++) {
      await expect(send('user-a', {}, 'foreign-event')).rejects.toBe(missing);
    }
    assertBannerEvent.mockClear();
    await expect(send('user-a', {}, 'foreign-event')).rejects.toMatchObject({ status: 429 });
    expect(assertBannerEvent).not.toHaveBeenCalled();
  });
});
