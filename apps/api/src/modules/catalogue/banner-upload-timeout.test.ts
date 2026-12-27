import 'reflect-metadata';
import http from 'node:http';
import { PassThrough } from 'node:stream';
import type { AddressInfo } from 'node:net';
import { HttpException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppRequest, RateLimiter } from '../identity/index.js';
import { EventsController } from './events.controller.js';
import type { EventsService } from './events.service.js';

describe('banner upload body over HTTP', () => {
  let server: http.Server;
  let port: number;
  let active: number;
  const setBanner = vi.fn();
  const clients: http.ClientRequest[] = [];

  beforeEach(async () => {
    active = 0;
    setBanner.mockReset().mockImplementation(async (_actor, _event, body: Buffer) => ({
      size: body.length,
    }));
    const controller = new EventsController(
      {
        setBanner,
        assertBannerEvent: vi.fn().mockResolvedValue(undefined),
      } as unknown as EventsService,
      { hit: vi.fn().mockResolvedValue(undefined) } as unknown as RateLimiter,
    );
    server = http.createServer((req, res) => {
      // Express attaches the response to the request, as it does in the API.
      const request = Object.assign(req, {
        res,
        auth: { userId: 'user-a', mfaVerified: false },
        organisation: { id: 'org-a' },
        header: (name: string) => {
          const value = req.headers[name.toLowerCase()];
          return Array.isArray(value) ? value[0] : value;
        },
      }) as unknown as AppRequest;
      active += 1;
      controller
        .setBanner(request, 'event-a')
        .then(
          (result) => {
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify(result));
          },
          (error: unknown) => {
            if (res.destroyed) return;
            if (error instanceof HttpException) {
              res.statusCode = error.getStatus();
              res.setHeader('content-type', 'application/json');
              res.end(JSON.stringify(error.getResponse()));
            } else {
              res.statusCode = 500;
              res.end();
            }
          },
        )
        .finally(() => {
          active -= 1;
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(async () => {
    for (const client of clients.splice(0)) client.destroy();
    vi.useRealTimers();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  function start(chunked = false) {
    let resolveResponse!: (value: {
      status: number;
      body: Record<string, unknown>;
      connection: string | undefined;
    }) => void;
    const response = new Promise<{
      status: number;
      body: Record<string, unknown>;
      connection: string | undefined;
    }>((resolve) => {
      resolveResponse = resolve;
    });
    const req = http.request({
      host: '127.0.0.1',
      port,
      method: 'PUT',
      headers: {
        'content-type': 'image/jpeg',
        ...(chunked ? {} : { 'content-length': '10' }),
      },
    });
    clients.push(req);
    req.on('response', (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString();
        resolveResponse({
          status: res.statusCode!,
          body: text ? (JSON.parse(text) as Record<string, unknown>) : {},
          connection: res.headers.connection,
        });
      });
    });
    req.on('error', () => undefined);
    req.flushHeaders();
    return { req, response };
  }

  async function waitFor(check: () => boolean) {
    for (let i = 0; i < 200; i++) {
      if (check()) return;
      await new Promise<void>((resolve) => setImmediate(resolve));
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    throw new Error('Timed out waiting for the server.');
  }

  async function successfulUpload() {
    const { req, response } = start();
    req.end('0123456789');
    await expect(response).resolves.toMatchObject({ status: 200, body: { size: 10 } });
  }

  it('times out an idle upload after 15 seconds and releases both upload slots', async () => {
    const first = start();
    const second = start();
    first.req.write('01');
    await waitFor(() => active === 2 && vi.getTimerCount() >= 4);

    await vi.advanceTimersByTimeAsync(14_999);
    expect(active).toBe(2);
    await vi.advanceTimersByTimeAsync(1);

    for (const upload of [first, second]) {
      await expect(upload.response).resolves.toMatchObject({
        status: 408,
        body: { code: 'upload_timeout' },
        connection: 'close',
      });
    }
    expect(setBanner).not.toHaveBeenCalled();
    await successfulUpload();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('times out after 60 seconds even when the client keeps sending data', async () => {
    const controller = new EventsController(
      {
        setBanner,
        assertBannerEvent: vi.fn().mockResolvedValue(undefined),
      } as unknown as EventsService,
      { hit: vi.fn().mockResolvedValue(undefined) } as unknown as RateLimiter,
    );
    const stream = Object.assign(new PassThrough(), {
      auth: { userId: 'user-a', mfaVerified: false },
      organisation: { id: 'org-a' },
      header: (name: string) => (name === 'content-type' ? 'image/jpeg' : undefined),
    });
    let settled = false;
    const result = controller
      .setBanner(stream as unknown as AppRequest, 'event-a')
      .catch((error: unknown) => error)
      .finally(() => {
        settled = true;
      });
    await waitFor(() => vi.getTimerCount() === 2);

    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(10_000);
      stream.write(Buffer.from('x'));
      await waitFor(() => stream.readableLength === 0);
      expect(settled).toBe(false);
    }
    await vi.advanceTimersByTimeAsync(9_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toMatchObject({
      status: 408,
      response: { code: 'upload_timeout' },
    });
    expect(setBanner).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    stream.destroy();
    await successfulUpload();
  });

  it('releases slots when clients disconnect before or during the body', async () => {
    const before = start();
    const during = start();
    during.req.write('01');
    await waitFor(() => active === 2 && vi.getTimerCount() >= 4);
    before.req.destroy();
    during.req.destroy();
    await waitFor(() => active === 0);
    expect(setBanner).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    await successfulUpload();
  });

  it('refuses an empty body and an oversized chunked body', async () => {
    const empty = start(true);
    empty.req.end();
    await expect(empty.response).resolves.toMatchObject({ status: 422 });

    const big = start(true);
    big.req.end(Buffer.alloc(10 * 1024 * 1024 + 1));
    // The server closes the connection on an oversized body.
    await waitFor(() => active === 0);
    expect(setBanner).not.toHaveBeenCalled();
    await successfulUpload();
  });
});
