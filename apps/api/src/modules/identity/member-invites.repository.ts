import { Injectable } from '@nestjs/common';
import type { PendingInviteDto, Role } from '@onetickets/shared';
import type pg from 'pg';
import { hashToken, newToken } from './secrets.js';

/** How long an emailed invite link stays usable. Longer than sign-in links: people need time to accept. */
export const MEMBER_INVITE_TTL_MS = 7 * 24 * 60 * 60_000;

export type InviteLookup = {
  id: string;
  organisationId: string;
  email: string;
  role: Role;
  invitedByUserId: string | null;
  expiresAt: Date;
  acceptedAt: Date | null;
  cancelledAt: Date | null;
};

/** SQL for pending member invites (SEC-7). Runs inside a UnitOfWork transaction. */
@Injectable()
export class MemberInvitesRepository {
  /**
   * Creates or rotates a live invite for the email. Returns the raw token (email once; never store).
   * A second invite to the same address refreshes the role, token and expiry (resend).
   * Callers must already have refused an existing membership for this email.
   */
  async issue(
    tx: pg.PoolClient,
    organisationId: string,
    email: string,
    role: Role,
    invitedByUserId: string,
  ): Promise<{ invite: PendingInviteDto; token: string }> {
    const token = newToken();
    const params = [
      organisationId,
      email,
      role,
      hashToken(token),
      invitedByUserId,
      MEMBER_INVITE_TTL_MS / 1000,
    ];
    const { rows: updated } = await tx.query<{
      id: string;
      invitedAt: string;
      expiresAt: string;
    }>(
      `update identity.member_invites
          set role = $3,
              token_hash = $4,
              invited_by_user_id = $5,
              expires_at = now() + make_interval(secs => $6),
              updated_at = now()
        where organisation_id = $1
          and email = $2
          and accepted_at is null
          and cancelled_at is null
      returning id,
        to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "invitedAt",
        to_char(expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "expiresAt"`,
      params,
    );
    const row =
      updated[0] ??
      (
        await tx.query<{ id: string; invitedAt: string; expiresAt: string }>(
          `insert into identity.member_invites
             (organisation_id, email, role, token_hash, invited_by_user_id, expires_at)
           values ($1, $2, $3, $4, $5, now() + make_interval(secs => $6))
           returning id,
             to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "invitedAt",
             to_char(expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "expiresAt"`,
          params,
        )
      ).rows[0]!;
    return {
      token,
      invite: {
        status: 'invited',
        id: row.id,
        email,
        role,
        invitedAt: row.invitedAt,
        expiresAt: row.expiresAt,
      },
    };
  }

  async listPending(tx: pg.PoolClient, organisationId: string): Promise<PendingInviteDto[]> {
    const { rows } = await tx.query<Omit<PendingInviteDto, 'status'>>(
      `select id, email, role,
              to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "invitedAt",
              to_char(expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "expiresAt"
         from identity.member_invites
        where organisation_id = $1
          and accepted_at is null
          and cancelled_at is null
          and expires_at > now()
        order by created_at`,
      [organisationId],
    );
    return rows.map((row) => ({ status: 'invited' as const, ...row }));
  }

  /** Soft-cancels a live invite. Returns false when it was missing, already used, or cancelled. */
  async cancel(tx: pg.PoolClient, organisationId: string, inviteId: string): Promise<boolean> {
    const { rowCount } = await tx.query(
      `update identity.member_invites
          set cancelled_at = now(), updated_at = now()
        where id = $1
          and organisation_id = $2
          and accepted_at is null
          and cancelled_at is null`,
      [inviteId, organisationId],
    );
    return (rowCount ?? 0) > 0;
  }

  async lookupByToken(tx: pg.PoolClient, token: string): Promise<InviteLookup | null> {
    const { rows } = await tx.query<{
      id: string;
      organisation_id: string;
      email: string;
      role: Role;
      invited_by_user_id: string | null;
      expires_at: Date;
      accepted_at: Date | null;
      cancelled_at: Date | null;
    }>('select * from identity.lookup_member_invite($1)', [hashToken(token)]);
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      organisationId: row.organisation_id,
      email: row.email,
      role: row.role,
      invitedByUserId: row.invited_by_user_id,
      expiresAt: row.expires_at,
      acceptedAt: row.accepted_at,
      cancelledAt: row.cancelled_at,
    };
  }

  async markAccepted(tx: pg.PoolClient, inviteId: string): Promise<boolean> {
    const { rowCount } = await tx.query(
      `update identity.member_invites
          set accepted_at = now(), updated_at = now()
        where id = $1
          and accepted_at is null
          and cancelled_at is null
          and expires_at > now()`,
      [inviteId],
    );
    return (rowCount ?? 0) > 0;
  }

  async organisationName(tx: pg.PoolClient, organisationId: string): Promise<string | null> {
    const { rows } = await tx.query<{ name: string }>(
      'select name from identity.organisations where id = $1',
      [organisationId],
    );
    return rows[0]?.name ?? null;
  }

  async emailOf(tx: pg.PoolClient, userId: string): Promise<string | null> {
    const { rows } = await tx.query<{ email: string }>(
      'select email from identity.users where id = $1',
      [userId],
    );
    return rows[0]?.email ?? null;
  }
}
