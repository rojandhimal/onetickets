import 'reflect-metadata';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UnitOfWork } from '../../database/database.module.js';
import { processBanner } from './banner-image.js';
import type { BannerStorage } from './banner-storage.js';
import { EventsRepository } from './events.repository.js';
import { EventsService } from './events.service.js';

vi.mock('./banner-image.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./banner-image.js')>()),
  processBanner: vi.fn(),
}));

describe('banner upload event ownership', () => {
  const scopes: unknown[] = [];
  const put = vi.fn();
  const query = vi.fn();
  let service: EventsService;

  beforeEach(() => {
    scopes.length = 0;
    put.mockReset();
    vi.mocked(processBanner).mockReset();
    query.mockReset().mockImplementation(async (sql: string, params: string[]) => {
      // The database returns the event only when both its id and its organisation match.
      if (
        sql.includes('from catalogue.events') &&
        sql.includes('where id = $1 and organisation_id = $2') &&
        params[0] === 'event-a' &&
        params[1] === 'org-a'
      ) {
        return { rows: [{ id: 'event-a', organisation_id: 'org-a' }] };
      }
      return { rows: [] };
    });
    const uow = {
      run: async (scope: unknown, work: (tx: unknown) => Promise<unknown>) => {
        scopes.push(scope);
        return work({ query });
      },
    } as unknown as UnitOfWork;
    service = new EventsService(
      uow,
      new EventsRepository(),
      { put } as unknown as BannerStorage,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  });

  it('finds an event only within the caller organisation', async () => {
    await expect(
      service.assertBannerEvent({ organisationId: 'org-a', userId: 'user-a' }, 'event-a'),
    ).resolves.toBeUndefined();
    expect(scopes).toEqual([{ organisationId: 'org-a', userId: 'user-a' }]);
    expect(query.mock.calls[0]![1]).toEqual(['event-a', 'org-a']);
  });

  it.each(['event-a', 'missing-event'])(
    'refuses %s outside the organisation before processing or storing',
    async (eventId) => {
      await expect(
        service.setBanner(
          { organisationId: 'org-b', userId: 'user-b' },
          eventId,
          Buffer.from('image'),
        ),
      ).rejects.toMatchObject({
        status: 404,
        response: { statusCode: 404, code: 'event_not_found', message: 'Event not found.' },
      });
      expect(scopes).toEqual([{ organisationId: 'org-b', userId: 'user-b' }]);
      expect(processBanner).not.toHaveBeenCalled();
      expect(put).not.toHaveBeenCalled();
    },
  );
});
