import { z } from 'zod';
import { ROLES } from '../roles.js';

/**
 * API contract for organisations and members (S0-4), plus pending invites (SEC-7).
 * Shared by api and web.
 *
 * With FEATURE_MEMBER_INVITES=true:
 * - POST /organisations/:id/members creates a pending invite and emails an accept link
 *   (201 PendingInviteDto). Membership appears only after POST /invites/accept.
 * - GET /organisations/:id/invites lists live pending invites.
 * - DELETE /organisations/:id/invites/:inviteId soft-cancels.
 * - POST /invites/preview (public) previews a pending invite from the email fragment token.
 * - POST /invites/accept (signed in) accepts when the session email matches.
 *
 * With the flag off, POST /members still inserts a membership immediately (legacy tests/seeds).
 */

export const roleSchema = z.enum(ROLES);

export const createOrganisationRequest = z.object({
  name: z.string().trim().min(1).max(120),
});
export type CreateOrganisationRequest = z.infer<typeof createOrganisationRequest>;

export const addMemberRequest = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  role: roleSchema,
});
export type AddMemberRequest = z.infer<typeof addMemberRequest>;

/** Accept body: the raw invite token from the emailed link (never logged). */
export const acceptInviteRequest = z.object({
  token: z.string().min(20).max(128),
});
export type AcceptInviteRequest = z.infer<typeof acceptInviteRequest>;

/** An organisation as seen by one of its members. */
export interface OrganisationDto {
  id: string;
  name: string;
  role: z.infer<typeof roleSchema>;
}

export interface MemberDto {
  userId: string;
  email: string;
  role: z.infer<typeof roleSchema>;
  joinedAt: string;
}

/** A live invite that still needs acceptance (FEATURE_MEMBER_INVITES). */
export interface PendingInviteDto {
  id: string;
  email: string;
  role: z.infer<typeof roleSchema>;
  invitedAt: string;
  expiresAt: string;
}

/** Public preview of an invite link before the invitee signs in. */
export interface InvitePreviewDto {
  organisationName: string;
  role: z.infer<typeof roleSchema>;
  email: string;
  expiresAt: string;
}

export interface ApiErrorBody {
  statusCode: number;
  /** Stable machine-readable code, e.g. `mfa_required`, `not_a_member`. */
  code: string;
  message: string;
  /** For 422 invalid_request: the first request field that failed. */
  field?: string;
}
