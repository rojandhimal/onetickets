import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { UnitOfWork } from '../../database/database.module.js';
import { ApiError } from './errors.js';

export interface Limit {
  key: string;
  max: number;
  windowMs: number;
  /**
   * Count over a rolling window (the previous window, weighted by how much of it still
   * overlaps, plus this one) instead of a fixed one, so a burst cannot get 2x by straddling
   * a window boundary.
   */
  rolling?: boolean;
  /** Logged once, on the first request over the limit in a window. */
  warning?: string;
  /** Stop writing once the limit is reached; later requests in that window are refused read-only. */
  stopCountingAtLimit?: boolean;
}

/**
 * Fixed-window counters in Postgres. Each hit commits on its own, so a request that later
 * fails still counts. Cloudflare adds a coarser per-IP rule in front.
 */
@Injectable()
export class RateLimiter {
  private readonly logger = new Logger(RateLimiter.name);

  constructor(private readonly uow: UnitOfWork) {}

  async hit(...limits: Limit[]): Promise<void> {
    // Cleanup removes counters 24 hours after their window starts. A rolling limit reads the
    // current and previous windows, so windows must be at most 12 hours (SEC-9).
    for (const limit of limits) {
      if (limit.windowMs > 12 * 60 * 60_000) {
        throw new Error('Rate-limit windows cannot be longer than 12 hours.');
      }
    }
    const now = Date.now();
    const over = await this.uow.run({}, async (tx) => {
      const results: boolean[] = [];
      for (const limit of limits) {
        const windowStart = Math.floor(now / limit.windowMs) * limit.windowMs;
        const overlap = limit.rolling ? 1 - (now - windowStart) / limit.windowMs : 0;
        if (limit.stopCountingAtLimit) {
          // One statement: the insert and the conflicting update both check the limit, so
          // concurrent requests cannot exceed it and refused requests write nothing.
          const { rows } = await tx.query<{ count: number }>(
            `insert into identity.rate_limits (key, window_start, count)
             select $1::text, $2::timestamptz, 1
              where floor(coalesce((select count from identity.rate_limits
                                     where key = $1::text and window_start = $3::timestamptz), 0)
                          * $4::double precision)
                    + coalesce((select count from identity.rate_limits
                                 where key = $1::text and window_start = $2::timestamptz), 0)
                    < $5::integer
             on conflict (key, window_start) do update
               set count = identity.rate_limits.count + 1
               where identity.rate_limits.count
                     + floor(coalesce((select count from identity.rate_limits
                                        where key = $1::text and window_start = $3::timestamptz), 0)
                             * $4::double precision)
                     < $5::integer
             returning count`,
            [
              limit.key,
              new Date(windowStart),
              new Date(windowStart - limit.windowMs),
              overlap,
              limit.max,
            ],
          );
          results.push(rows.length === 0);
          continue;
        }
        const { rows } = await tx.query<{ count: number; previous: number }>(
          `with hit as (
             insert into identity.rate_limits (key, window_start, count) values ($1, $2, 1)
             on conflict (key, window_start) do update set count = identity.rate_limits.count + 1
             returning count
           )
           select hit.count,
                  coalesce((select count from identity.rate_limits
                             where key = $1 and window_start = $3), 0) as previous
             from hit`,
          [limit.key, new Date(windowStart), new Date(windowStart - limit.windowMs)],
        );
        const { count, previous } = rows[0]!;
        const carried = Math.floor(previous * overlap);
        const total = carried + count;
        if (total > limit.max && total - 1 <= limit.max && limit.warning) {
          this.logger.warn(limit.warning);
        }
        results.push(total > limit.max);
      }
      return results;
    });
    if (over.some(Boolean)) {
      throw new ApiError(
        HttpStatus.TOO_MANY_REQUESTS,
        'rate_limited',
        'Too many attempts. Wait a few minutes and try again.',
      );
    }
  }
}
