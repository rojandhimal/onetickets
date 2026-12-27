import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, RateLimiter } from '../identity/index.js';
import { askOrganiserEmail, askOrganiserEnabled, AskOrganiserService } from './ask-organiser.js';

describe('askOrganiserEnabled', () => {
  it('is off unless FEATURE_ASK_ORGANISER=true', () => {
    expect(askOrganiserEnabled({})).toBe(false);
    expect(askOrganiserEnabled({ FEATURE_ASK_ORGANISER: 'on' })).toBe(false);
    expect(askOrganiserEnabled({ FEATURE_ASK_ORGANISER: 'true' })).toBe(true);
  });
});

describe('askOrganiserEmail', () => {
  it('names the sender without inventing a display name', () => {
    expect(
      askOrganiserEmail({
        eventName: 'Pottery night',
        eventUrl: 'http://localhost:3000/e/pottery-night-abc',
        fromEmail: 'alex@example.test',
        fromName: null,
        message: 'Is there parking?',
      }),
    ).toContain('From: alex@example.test');
    expect(
      askOrganiserEmail({
        eventName: 'Pottery night',
        eventUrl: 'http://localhost:3000/e/pottery-night-abc',
        fromEmail: 'alex@example.test',
        fromName: 'Alex',
        message: 'Is there parking?',
      }),
    ).toContain('From: Alex <alex@example.test>');
  });
});

describe('AskOrganiserService', () => {
  const uow = { run: vi.fn() };
  const events = { contactForwardTarget: vi.fn() };
  const mailer = { send: vi.fn() };
  const limiter = { hit: vi.fn() };
  let service: AskOrganiserService;

  beforeEach(() => {
    vi.stubEnv('FEATURE_ASK_ORGANISER', 'true');
    vi.stubEnv('WEB_URL', 'http://localhost:3000');
    uow.run.mockReset().mockImplementation(async (_scope, work) => work({}));
    events.contactForwardTarget.mockReset();
    mailer.send.mockReset();
    limiter.hit.mockReset().mockResolvedValue(undefined);
    service = new AskOrganiserService(
      uow as never,
      events as never,
      mailer as never,
      limiter as unknown as RateLimiter,
    );
  });

  it('returns not_found when the flag is off', async () => {
    vi.stubEnv('FEATURE_ASK_ORGANISER', undefined);
    await expect(
      service.submit(
        'pottery-night',
        { fromEmail: 'alex@example.test', message: 'Hello' },
        '203.0.113.10',
      ),
    ).rejects.toMatchObject({ response: { code: 'not_found' } });
    expect(limiter.hit).not.toHaveBeenCalled();
    expect(mailer.send).not.toHaveBeenCalled();
  });

  it('forwards to the organiser and keeps the same accepted body', async () => {
    events.contactForwardTarget.mockResolvedValue({
      name: 'Pottery night',
      contact_email: 'host@example.test',
    });
    await expect(
      service.submit(
        'pottery-night',
        { fromEmail: 'alex@example.test', fromName: 'Alex', message: 'Ramp access?' },
        '203.0.113.10',
      ),
    ).resolves.toEqual({ status: 'accepted' });
    expect(mailer.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'host@example.test',
        replyTo: 'alex@example.test',
      }),
    );
  });

  it('accepts unknown events and events without contact without sending', async () => {
    events.contactForwardTarget.mockResolvedValue(null);
    await expect(
      service.submit(
        'missing-event',
        { fromEmail: 'alex@example.test', message: 'Hello' },
        '203.0.113.10',
      ),
    ).resolves.toEqual({ status: 'accepted' });

    events.contactForwardTarget.mockResolvedValue({ name: 'Drafty', contact_email: null });
    await expect(
      service.submit(
        'drafty-event',
        { fromEmail: 'alex@example.test', message: 'Hello' },
        '203.0.113.11',
      ),
    ).resolves.toEqual({ status: 'accepted' });
    expect(mailer.send).not.toHaveBeenCalled();
  });

  it('still accepts when the mailer throws so delivery cannot be probed', async () => {
    events.contactForwardTarget.mockResolvedValue({
      name: 'Pottery night',
      contact_email: 'host@example.test',
    });
    mailer.send.mockRejectedValue(new Error('ses boom for host@example.test'));
    await expect(
      service.submit(
        'pottery-night',
        { fromEmail: 'alex@example.test', message: 'Hello' },
        '203.0.113.12',
      ),
    ).resolves.toEqual({ status: 'accepted' });
  });

  it('rejects a message that cleans to empty', async () => {
    await expect(
      service.submit(
        'pottery-night',
        { fromEmail: 'alex@example.test', message: '<script></script>' },
        '203.0.113.13',
      ),
    ).rejects.toBeInstanceOf(ApiError);
    expect(limiter.hit).not.toHaveBeenCalled();
  });
});
