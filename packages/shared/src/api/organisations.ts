import { z } from 'zod';
import { ROLES } from '../roles.js';

/**
 * API contract for organisations and members (S0-4), plus pending invites (SEC-7).
 * Shared by api and web.
 *
 * With FEATURE_MEMBER_INVITES=true:
 * - POST /organisations/:id/members creates a pending invite (no membership row) and emails
 *   WEB_URL/invite#token=… . Membership appears only after POST /invites/accept.
 * - GET /organisations/:id/members returns active members and pending invites
 *   (`status: "active" | "invited"`).
 * - DELETE /organisations/:id/invites/:inviteId soft-cancels a pending invite.
 * - POST /invites/preview (public) and POST /invites/accept (signed in; session email must match).
 *
 * With the flag off, POST /members still inserts a membership immediately (legacy path).
 * Test seed helpers may still insert into identity.memberships directly.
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

/** Accept/preview body: the raw invite token from the emailed fragment (never logged). */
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

/** Active membership row (after accept, or legacy direct-add). */
export interface MemberDto {
  status: 'active';
  userId: string;
  email: string;
  role: z.infer<typeof roleSchema>;
  joinedAt: string;
}

/** Pending invite shown on GET /members while FEATURE_MEMBER_INVITES is on. */
export interface PendingInviteDto {
  status: 'invited';
  id: string;
  email: string;
  role: z.infer<typeof roleSchema>;
  invitedAt: string;
  expiresAt: string;
}

/** GET /organisations/:id/members item. */
export type OrganisationMemberDto = MemberDto | PendingInviteDto;

/** Public preview of an invite link before the invitee signs in. */
export interface InvitePreviewDto {
  organisationName: string;
  role: z.infer<typeof roleSchema>;
  email: string;
  expiresAt: string;
  /** Email of the member who sent the invite (S3-1 / artboard 9a). */
  invitedByEmail: string;
}

export interface ApiErrorBody {
  statusCode: number;
  /** Stable machine-readable code, e.g. `mfa_required`, `not_a_member`. */
  code: string;
  message: string;
  /** For 422 invalid_request: the first request field that failed. */
  field?: string;
  /** Distinguishes concurrent banner uploads from the per-user upload limit (DES-12). */
  reason?: 'concurrent_uploads';
}
