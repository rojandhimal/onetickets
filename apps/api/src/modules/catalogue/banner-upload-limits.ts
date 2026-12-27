import { createHash } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import { ApiError, type RateLimiter } from '../identity/index.js';

export const BANNER_UPLOADS_PER_WINDOW = 20;
export const BANNER_UPLOAD_WINDOW_MS = 15 * 60_000;
/** Time allowed to receive the whole banner body, and the longest pause between chunks. */
export const BANNER_UPLOAD_TIMEOUT_MS = 60_000;
export const BANNER_UPLOAD_IDLE_TIMEOUT_MS = 15_000;
/** Uploads one user may have in flight, including reading the body, processing and storing. */
export const BANNER_UPLOADS_IN_FLIGHT_PER_USER = 2;
/** Uploads this API process holds in memory at once: one being processed and up to seven others. */
export const BANNER_UPLOADS_IN_FLIGHT = 8;

const inFlight = new Map<string, number>();
let totalInFlight = 0;

/** Counts every authorised upload attempt, failed ones included, across all of the user's organisations. */
export async function limitBannerUpload(limiter: RateLimiter, userId: string): Promise<void> {
  await limiter.hit({
    key: `banner:user:${createHash('sha256').update(userId).digest('base64url')}`,
    max: BANNER_UPLOADS_PER_WINDOW,
    windowMs: BANNER_UPLOAD_WINDOW_MS,
    rolling: true,
    stopCountingAtLimit: true,
  });
}

export const bannerBusy = () =>
  new ApiError(
    HttpStatus.SERVICE_UNAVAILABLE,
    'banner_busy',
    'Too many banner uploads right now. Try again in a moment.',
  );

/** Admits an upload before its body is read, so refused uploads are not buffered. */
export async function withBannerUploadSlot<T>(userId: string, work: () => Promise<T>): Promise<T> {
  const current = inFlight.get(userId) ?? 0;
  if (current >= BANNER_UPLOADS_IN_FLIGHT_PER_USER) {
    throw new ApiError(
      HttpStatus.TOO_MANY_REQUESTS,
      'rate_limited',
      'Too many banner uploads at once. Wait for the current uploads and try again.',
      undefined,
      { reason: 'concurrent_uploads' },
    );
  }
  if (totalInFlight >= BANNER_UPLOADS_IN_FLIGHT) throw bannerBusy();
  inFlight.set(userId, current + 1);
  totalInFlight += 1;
  try {
    return await work();
  } finally {
    totalInFlight -= 1;
    const remaining = (inFlight.get(userId) ?? 1) - 1;
    if (remaining <= 0) inFlight.delete(userId);
    else inFlight.set(userId, remaining);
  }
}
