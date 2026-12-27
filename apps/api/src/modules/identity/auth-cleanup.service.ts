import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { UnitOfWork } from '../../database/database.module.js';

export const AUTH_CLEANUP_INITIAL_DELAY_MS = 60_000;
export const AUTH_CLEANUP_INTERVAL_MS = 60 * 60_000;
export const AUTH_CLEANUP_BATCH_SIZE = 1000;
export const AUTH_CLEANUP_MAX_BATCHES = 50;

export interface AuthCleanupResult {
  deleted: Record<string, number>;
  /** Another API instance was cleaning, so this run stopped. */
  skipped: boolean;
}

/** SEC-9: hourly removal of spent and expired sign-in data. */
@Injectable()
export class AuthCleanupService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(AuthCleanupService.name);
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<AuthCleanupResult> | undefined;
  private stopped = false;

  constructor(private readonly uow: UnitOfWork) {}

  onApplicationBootstrap(): void {
    // Tests call run() directly so cleanup does not race with their fixtures.
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    this.stopped = false;
    this.schedule(AUTH_CLEANUP_INITIAL_DELAY_MS);
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    await this.running?.catch(() => undefined);
  }

  run(): Promise<AuthCleanupResult> {
    if (!this.running) {
      this.running = this.clean().finally(() => {
        this.running = undefined;
      });
    }
    return this.running;
  }

  private schedule(delay: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.tick();
    }, delay);
    this.timer.unref();
  }

  private async tick(): Promise<void> {
    try {
      const result = await this.run();
      const total = Object.values(result.deleted).reduce((sum, count) => sum + count, 0);
      if (total > 0) {
        const counts = Object.entries(result.deleted)
          .map(([kind, count]) => `${kind}=${count}`)
          .join(' ');
        this.logger.log(`Expired authentication data cleanup: ${counts}`);
      }
    } catch {
      // Database errors can carry row details; log no error text or personal data.
      this.logger.error('Expired authentication data cleanup failed; retrying in one hour.');
    } finally {
      this.schedule(AUTH_CLEANUP_INTERVAL_MS);
    }
  }

  private async clean(): Promise<AuthCleanupResult> {
    const deleted: Record<string, number> = {};
    for (let batch = 0; batch < AUTH_CLEANUP_MAX_BATCHES; batch++) {
      if (this.stopped) break;
      const rows = await this.uow.run({}, async (tx) => {
        const result = await tx.query<{ cleanup_kind: string; deleted_count: number }>(
          'select cleanup_kind, deleted_count from identity.cleanup_expired_auth_data($1)',
          [AUTH_CLEANUP_BATCH_SIZE],
        );
        return result.rows;
      });
      if (rows.length === 0) return { deleted, skipped: true };
      for (const row of rows) {
        deleted[row.cleanup_kind] = (deleted[row.cleanup_kind] ?? 0) + row.deleted_count;
      }
      if (!rows.some((row) => row.deleted_count >= AUTH_CLEANUP_BATCH_SIZE)) break;
    }
    return { deleted, skipped: false };
  }
}
