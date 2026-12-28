import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UnitOfWork } from '../../database/database.module.js';
import {
  AUTH_CLEANUP_BATCH_SIZE,
  AUTH_CLEANUP_INITIAL_DELAY_MS,
  AUTH_CLEANUP_INTERVAL_MS,
  AUTH_CLEANUP_MAX_BATCHES,
  AuthCleanupService,
} from './auth-cleanup.service.js';
import { RateLimiter } from './rate-limiter.js';

describe('AuthCleanupService', () => {
  const query = vi.fn();
  const uow = {
    run: async (_scope: unknown, work: (tx: unknown) => Promise<unknown>) => work({ query }),
  } as unknown as UnitOfWork;
  let service: AuthCleanupService;

  const batch = (count: number) => ({
    rows: [
      { cleanup_kind: 'magic_links', deleted_count: count },
      { cleanup_kind: 'sessions', deleted_count: 0 },
    ],
  });

  beforeEach(() => {
    vi.useFakeTimers();
    query.mockReset().mockResolvedValue(batch(0));
    service = new AuthCleanupService(uow);
  });

  afterEach(async () => {
    await service.onModuleDestroy();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  function enableSchedule() {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('VITEST', '');
    service.onApplicationBootstrap();
  }

  it('deletes in batches until a batch is not full', async () => {
    query
      .mockResolvedValueOnce(batch(AUTH_CLEANUP_BATCH_SIZE))
      .mockResolvedValueOnce(batch(AUTH_CLEANUP_BATCH_SIZE))
      .mockResolvedValueOnce(batch(3));
    await expect(service.run()).resolves.toEqual({
      deleted: { magic_links: 2 * AUTH_CLEANUP_BATCH_SIZE + 3, sessions: 0 },
      skipped: false,
    });
    expect(query).toHaveBeenCalledTimes(3);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('identity.cleanup_expired_auth_data'),
      [AUTH_CLEANUP_BATCH_SIZE],
    );
  });

  it('limits the batches in one run', async () => {
    query.mockResolvedValue(batch(AUTH_CLEANUP_BATCH_SIZE));
    await service.run();
    expect(query).toHaveBeenCalledTimes(AUTH_CLEANUP_MAX_BATCHES);
  });

  it('stops when another instance holds the cleanup lock', async () => {
    query.mockResolvedValue({ rows: [] });
    await expect(service.run()).resolves.toEqual({ deleted: {}, skipped: true });
    expect(query).toHaveBeenCalledOnce();
  });

  it('shares one run between overlapping calls', async () => {
    const first = service.run();
    const second = service.run();
    expect(second).toBe(first);
    await first;
    expect(query).toHaveBeenCalledOnce();
  });

  it('runs shortly after startup and then hourly, and stops on shutdown', async () => {
    enableSchedule();
    await vi.advanceTimersByTimeAsync(AUTH_CLEANUP_INITIAL_DELAY_MS - 1);
    expect(query).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(query).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(AUTH_CLEANUP_INTERVAL_MS);
    expect(query).toHaveBeenCalledTimes(2);

    await service.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(2 * AUTH_CLEANUP_INTERVAL_MS);
    expect(query).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('logs no error details and retries after a failed run', async () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    query
      .mockRejectedValueOnce(new Error('failed for alex@example.test'))
      .mockResolvedValueOnce(batch(2));
    enableSchedule();

    await vi.advanceTimersByTimeAsync(AUTH_CLEANUP_INITIAL_DELAY_MS);
    expect(error).toHaveBeenCalledOnce();
    expect(JSON.stringify(error.mock.calls)).not.toContain('alex@example.test');

    await vi.advanceTimersByTimeAsync(AUTH_CLEANUP_INTERVAL_MS);
    expect(query).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith(
      'Expired authentication data cleanup: magic_links=2 sessions=0',
    );
  });

  it('does not schedule cleanup automatically during tests', async () => {
    service.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(AUTH_CLEANUP_INTERVAL_MS);
    expect(query).not.toHaveBeenCalled();
  });

  it('refuses rate-limit windows longer than cleanup retention allows', async () => {
    const limiter = new RateLimiter(uow);
    await expect(
      limiter.hit({ key: 'test:long', max: 1, windowMs: 12 * 60 * 60_000 + 1 }),
    ).rejects.toThrow('12 hours');
    expect(query).not.toHaveBeenCalled();
  });
});
