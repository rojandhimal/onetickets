import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  canGrant,
  OWNER_ONLY_GRANTS,
  type InvitePreviewDto,
  type MemberDto,
  type OrganisationDto,
  type OrganisationMemberDto,
  type PendingInviteDto,
  type Role,
} from '@onetickets/shared';
import { setScope, UnitOfWork } from '../../database/database.module.js';
import { toPlainLine } from '../../text/plain-text.js';
import { Mailer } from '../notifications/index.js';
import { AUTH_CONFIG, type AuthConfig } from './auth.config.js';
import { ApiError, forbidden, mfaRequired } from './errors.js';
import { MemberInvitesRepository } from './member-invites.repository.js';
import { MembershipsRepository } from './memberships.repository.js';
import { RateLimiter } from './rate-limiter.js';
import { rateKey } from './secrets.js';

export interface Granter {
  userId: string;
  role: Role;
  mfaVerified: boolean;
}

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const FIFTEEN_MINUTES = 15 * 60_000;

/** Runtime flag: pending invites that need acceptance (SEC-7). Off keeps the legacy direct-add path. */
export function memberInvitesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.FEATURE_MEMBER_INVITES === 'true';
}

@Injectable()
export class OrganisationsService {
  constructor(
    @Inject(AUTH_CONFIG) private readonly config: AuthConfig,
    private readonly uow: UnitOfWork,
    private readonly memberships: MembershipsRepository,
    private readonly invites: MemberInvitesRepository,
    private readonly mailer: Mailer,
    private readonly limiter: RateLimiter,
  ) {}

  /**
   * Creates an organisation with the caller as its owner. The name is shown publicly as the
   * organiser (event pages, link previews), so it is stored as one line of plain text (SEC-3).
   */
  async create(userId: string, rawName: string): Promise<OrganisationDto> {
    const name = toPlainLine(rawName);
    if (!name) {
      throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'invalid_request', 'Required.', 'name');
    }
    const id = randomUUID();
    await this.uow.run({ organisationId: id, userId }, async (tx) => {
      await this.memberships.createOrganisation(tx, id, name, userId);
      await this.memberships.audit(tx, id, userId, 'organisation.created', userId, { name });
    });
    return { id, name, role: 'owner' };
  }

  async listFor(userId: string): Promise<OrganisationDto[]> {
    return this.uow.run({ userId }, (tx) => this.memberships.organisationsFor(tx, userId));
  }

  /**
   * Active members, plus pending invites when FEATURE_MEMBER_INVITES is on
   * (`status: "active" | "invited"`).
   */
  async members(organisationId: string, userId: string): Promise<OrganisationMemberDto[]> {
    return this.uow.run({ organisationId, userId }, async (tx) => {
      const active = await this.memberships.members(tx, organisationId);
      if (!memberInvitesEnabled()) return active;
      const pending = await this.invites.listPending(tx, organisationId);
      return [...active, ...pending];
    });
  }

  /**
   * Adds a member. With FEATURE_MEMBER_INVITES, creates a pending invite (no membership,
   * no ensure_user) and emails a link; membership appears only after accept. Granting owner or
   * finance needs an owner who has just passed MFA either way.
   */
  async addMember(
    organisationId: string,
    granter: Granter,
    email: string,
    role: Role,
    ip = 'unknown',
  ): Promise<MemberDto | PendingInviteDto> {
    if (!canGrant(granter.role, role)) throw forbidden();
    if (OWNER_ONLY_GRANTS.includes(role) && !granter.mfaVerified) throw mfaRequired();

    if (!memberInvitesEnabled()) {
      return this.addMemberDirect(organisationId, granter, email, role);
    }
    return this.inviteMember(organisationId, granter, email, role, ip);
  }

  async cancelInvite(organisationId: string, granter: Granter, inviteId: string): Promise<void> {
    this.assertInvitesEnabled();
    const cancelled = await this.uow.run({ organisationId, userId: granter.userId }, async (tx) => {
      const ok = await this.invites.cancel(tx, organisationId, inviteId);
      if (ok) {
        await this.memberships.audit(
          tx,
          organisationId,
          granter.userId,
          'member.invite_cancelled',
          null,
          { inviteId },
        );
      }
      return ok;
    });
    if (!cancelled) {
      throw new ApiError(HttpStatus.NOT_FOUND, 'invite_not_found', 'Invite not found.');
    }
  }

  /** Public preview of an emailed invite link. Same 410 for unknown, used, cancelled or expired. */
  async previewInvite(token: string, ip: string): Promise<InvitePreviewDto> {
    this.assertInvitesEnabled();
    await this.limiter.hit({
      key: rateKey('invite:peek:ip', ip),
      max: 60,
      windowMs: FIFTEEN_MINUTES,
    });
    if (!TOKEN_PATTERN.test(token)) throw inviteGone('invite_invalid');

    return this.uow.run({}, async (tx) => {
      const invite = await this.invites.lookupByToken(tx, token);
      if (!invite) throw inviteGone('invite_invalid');
      if (invite.cancelledAt) throw inviteGone('invite_cancelled');
      if (invite.acceptedAt) throw inviteGone('invite_used');
      const expiresAt = new Date(invite.expiresAt);
      if (expiresAt.getTime() <= Date.now()) throw inviteGone('invite_expired');

      const name = await this.uowNestedOrgName(tx, invite.organisationId);
      if (!name) throw inviteGone('invite_invalid');
      const invitedByEmail = invite.invitedByUserId
        ? await this.invites.emailOf(tx, invite.invitedByUserId)
        : null;
      if (!invitedByEmail) throw inviteGone('invite_invalid');
      return {
        organisationName: name,
        role: invite.role,
        email: invite.email,
        expiresAt: expiresAt.toISOString().replace(/\.\d{3}Z$/, 'Z'),
        invitedByEmail,
      };
    });
  }

  /**
   * Accepts an invite for the signed-in user. The session email must match the invite email
   * (citext), so someone who found a link cannot attach a different account.
   */
  async acceptInvite(token: string, userId: string, ip: string): Promise<MemberDto> {
    this.assertInvitesEnabled();
    await this.limiter.hit({
      key: rateKey('invite:accept:ip', ip),
      max: 30,
      windowMs: FIFTEEN_MINUTES,
    });
    if (!TOKEN_PATTERN.test(token)) throw inviteGone('invite_invalid');

    return this.uow.run({ userId }, async (tx) => {
      const invite = await this.invites.lookupByToken(tx, token);
      if (!invite) throw inviteGone('invite_invalid');
      if (invite.cancelledAt) throw inviteGone('invite_cancelled');
      if (invite.acceptedAt) throw inviteGone('invite_used');
      if (new Date(invite.expiresAt).getTime() <= Date.now()) throw inviteGone('invite_expired');

      const email = await this.invites.emailOf(tx, userId);
      if (!email || email.toLowerCase() !== invite.email.toLowerCase()) {
        throw new ApiError(
          HttpStatus.FORBIDDEN,
          'invite_email_mismatch',
          'Sign in with the email address this invite was sent to.',
        );
      }

      // Scope to the organisation so membership insert and org-name read pass tenant RLS.
      await setScope(tx, { organisationId: invite.organisationId, userId });

      const existing = await this.memberships.roleOf(tx, invite.organisationId, userId);
      if (existing) {
        await this.invites.markAccepted(tx, invite.id);
        const members = await this.memberships.members(tx, invite.organisationId);
        const self = members.find((m) => m.userId === userId);
        if (!self) throw inviteGone('invite_invalid');
        return self;
      }

      const added = await this.memberships.addMember(
        tx,
        invite.organisationId,
        invite.email,
        invite.role,
      );
      if (!added) {
        throw new ApiError(
          HttpStatus.CONFLICT,
          'already_a_member',
          `${invite.email} is already a member.`,
        );
      }
      const marked = await this.invites.markAccepted(tx, invite.id);
      if (!marked) throw inviteGone('invite_used');

      await this.memberships.audit(
        tx,
        invite.organisationId,
        userId,
        'member.invite_accepted',
        added.userId,
        { role: invite.role, inviteId: invite.id },
      );
      return added;
    });
  }

  private async addMemberDirect(
    organisationId: string,
    granter: Granter,
    email: string,
    role: Role,
  ): Promise<MemberDto> {
    const member = await this.uow.run({ organisationId, userId: granter.userId }, async (tx) => {
      const added = await this.memberships.addMember(tx, organisationId, email, role);
      if (added) {
        await this.memberships.audit(
          tx,
          organisationId,
          granter.userId,
          'member.added',
          added.userId,
          { role },
        );
      }
      return added;
    });
    if (!member) {
      throw new ApiError(HttpStatus.CONFLICT, 'already_a_member', `${email} is already a member.`);
    }
    return member;
  }

  private async inviteMember(
    organisationId: string,
    granter: Granter,
    email: string,
    role: Role,
    ip: string,
  ): Promise<PendingInviteDto> {
    // Per-email, per-IP and per-organisation before mail, then the shared SES hourly cap.
    await this.limiter.hit(
      { key: rateKey('invite:email', email), max: 5, windowMs: FIFTEEN_MINUTES },
      { key: rateKey('invite:ip', ip), max: 30, windowMs: FIFTEEN_MINUTES },
      { key: rateKey('invite:org', organisationId), max: 30, windowMs: FIFTEEN_MINUTES },
    );
    await this.limiter.hit({
      key: 'link:global',
      max: this.config.magicLinkHourlyCap,
      windowMs: 60 * 60_000,
      rolling: true,
      warning: `Sign-in email cap of ${this.config.magicLinkHourlyCap}/hour reached; refusing more`,
    });

    type Issued =
      | { conflict: true }
      | { conflict: false; invite: PendingInviteDto; token: string; organisationName: string };

    const issued = await this.uow.run(
      { organisationId, userId: granter.userId },
      async (tx): Promise<Issued> => {
        const members = await this.memberships.members(tx, organisationId);
        if (members.some((m) => m.email.toLowerCase() === email.toLowerCase())) {
          return { conflict: true };
        }
        // No ensure_user / membership here — only a pending invite row until accept.
        const { invite, token } = await this.invites.issue(
          tx,
          organisationId,
          email,
          role,
          granter.userId,
        );
        const organisationName = (await this.invites.organisationName(tx, organisationId)) ?? '';
        await this.memberships.audit(tx, organisationId, granter.userId, 'member.invited', null, {
          role,
          inviteId: invite.id,
        });
        return { conflict: false, invite, token, organisationName };
      },
    );

    if (issued.conflict) {
      throw new ApiError(HttpStatus.CONFLICT, 'already_a_member', `${email} is already a member.`);
    }

    try {
      await this.mailer.send({
        to: email,
        subject: `Join ${issued.organisationName} on OneTickets`,
        text: [
          `You've been invited to join ${issued.organisationName} as ${roleLabel(role)}.`,
          '',
          'Open this link to review the invite, then sign in with this email address to accept:',
          '',
          `${this.config.webUrl}/invite#token=${issued.token}`,
          '',
          'The link expires in 7 days. If you were not expecting this, you can ignore the email.',
        ].join('\n'),
      });
    } catch {
      throw new ApiError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'invite_mail_unavailable',
        "We couldn't send the invite right now. Try again in a minute.",
      );
    }

    return issued.invite;
  }

  private assertInvitesEnabled(): void {
    if (!memberInvitesEnabled()) {
      throw new ApiError(HttpStatus.NOT_FOUND, 'not_found', 'Not found.');
    }
  }

  /** Read the org name after setting tenant scope inside an open transaction. */
  private async uowNestedOrgName(
    tx: import('pg').PoolClient,
    organisationId: string,
  ): Promise<string | null> {
    await setScope(tx, { organisationId });
    return this.invites.organisationName(tx, organisationId);
  }
}

function inviteGone(
  code: 'invite_invalid' | 'invite_used' | 'invite_expired' | 'invite_cancelled',
) {
  return new ApiError(HttpStatus.GONE, code, 'This invite no longer works.');
}

function roleLabel(role: Role): string {
  switch (role) {
    case 'owner':
      return 'Owner';
    case 'admin':
      return 'Admin';
    case 'finance':
      return 'Finance';
    case 'door_staff':
      return 'Door staff';
  }
}
