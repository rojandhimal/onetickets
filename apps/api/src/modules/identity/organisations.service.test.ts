import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memberInvitesEnabled, OrganisationsService } from './organisations.service.js';

describe('memberInvitesEnabled', () => {
  it('is off unless FEATURE_MEMBER_INVITES=true', () => {
    expect(memberInvitesEnabled({})).toBe(false);
    expect(memberInvitesEnabled({ FEATURE_MEMBER_INVITES: 'on' })).toBe(false);
    expect(memberInvitesEnabled({ FEATURE_MEMBER_INVITES: 'true' })).toBe(true);
  });
});

describe('OrganisationsService invite helpers', () => {
  const config = { webUrl: 'http://localhost:3000', magicLinkHourlyCap: 300, magicLinkIpCap: 30 };
  const mailer = { send: vi.fn() };
  const limiter = { hit: vi.fn() };
  let memberships: {
    members: ReturnType<typeof vi.fn>;
    addMember: ReturnType<typeof vi.fn>;
    audit: ReturnType<typeof vi.fn>;
    roleOf: ReturnType<typeof vi.fn>;
  };
  let invites: {
    issue: ReturnType<typeof vi.fn>;
    listPending: ReturnType<typeof vi.fn>;
    cancel: ReturnType<typeof vi.fn>;
    lookupByToken: ReturnType<typeof vi.fn>;
    markAccepted: ReturnType<typeof vi.fn>;
    organisationName: ReturnType<typeof vi.fn>;
    emailOf: ReturnType<typeof vi.fn>;
  };
  let uow: { run: ReturnType<typeof vi.fn> };
  let service: OrganisationsService;

  beforeEach(() => {
    vi.stubEnv('FEATURE_MEMBER_INVITES', 'true');
    memberships = {
      members: vi.fn(),
      addMember: vi.fn(),
      audit: vi.fn(),
      roleOf: vi.fn(),
    };
    invites = {
      issue: vi.fn(),
      listPending: vi.fn(),
      cancel: vi.fn(),
      lookupByToken: vi.fn(),
      markAccepted: vi.fn(),
      organisationName: vi.fn(),
      emailOf: vi.fn(),
    };
    uow = {
      run: vi.fn(async (_scope: unknown, work: (tx: unknown) => unknown) => work({})),
    };
    mailer.send.mockReset().mockResolvedValue(undefined);
    limiter.hit.mockReset().mockResolvedValue(undefined);
    service = new OrganisationsService(
      config as never,
      uow as never,
      memberships as never,
      invites as never,
      mailer as never,
      limiter as never,
    );
  });

  it('refuses cancel when the flag is off', async () => {
    vi.stubEnv('FEATURE_MEMBER_INVITES', undefined);
    await expect(
      service.cancelInvite('org', { userId: 'u', role: 'owner', mfaVerified: true }, 'inv'),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('emails /invite#token= and returns a pending invite without ensure_user', async () => {
    memberships.members.mockResolvedValue([]);
    invites.issue.mockResolvedValue({
      token: 'a'.repeat(43),
      invite: {
        status: 'invited',
        id: 'inv-1',
        email: 'door@example.test',
        role: 'door_staff',
        invitedAt: '2026-12-13T00:00:00Z',
        expiresAt: '2026-12-20T00:00:00Z',
      },
    });
    invites.organisationName.mockResolvedValue('Tom’s Gigs');

    const result = await service.addMember(
      'org-1',
      { userId: 'owner-1', role: 'owner', mfaVerified: true },
      'door@example.test',
      'door_staff',
      '127.0.0.1',
    );

    expect(result).toMatchObject({
      status: 'invited',
      id: 'inv-1',
      email: 'door@example.test',
      role: 'door_staff',
    });
    expect(limiter.hit).toHaveBeenCalled();
    expect(mailer.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'door@example.test',
        text: expect.stringContaining('/invite#token='),
      }),
    );
    expect(memberships.addMember).not.toHaveBeenCalled();
  });

  it('rejects accept when the signed-in email does not match the invite', async () => {
    invites.lookupByToken.mockResolvedValue({
      id: 'inv-1',
      organisationId: 'org-1',
      email: 'door@example.test',
      role: 'door_staff',
      expiresAt: new Date(Date.now() + 60_000),
      acceptedAt: null,
      cancelledAt: null,
    });
    invites.emailOf.mockResolvedValue('other@example.test');

    await expect(service.acceptInvite('a'.repeat(43), 'user-1', '127.0.0.1')).rejects.toMatchObject(
      {
        status: 403,
      },
    );
    expect(memberships.addMember).not.toHaveBeenCalled();
  });
});
