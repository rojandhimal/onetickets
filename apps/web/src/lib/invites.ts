import type {
  AcceptInviteRequest,
  ApiErrorBody,
  InvitePreviewDto,
  MemberDto,
  OrganisationMemberDto,
  PendingInviteDto,
  Role,
} from '@onetickets/shared';

async function postJson<T>(
  path: string,
  body: unknown,
): Promise<{ ok: true; data: T } | { ok: false; status: number; body: ApiErrorBody | null }> {
  try {
    const res = await fetch(`/api${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => null)) as ApiErrorBody | null;
      return { ok: false, status: res.status, body: err };
    }
    return { ok: true, data: (await res.json()) as T };
  } catch {
    return { ok: false, status: 0, body: null };
  }
}

export async function previewInvite(
  token: string,
): Promise<
  { ok: true; preview: InvitePreviewDto } | { ok: false; kind: 'gone' | 'failed'; code?: string }
> {
  const result = await postJson<InvitePreviewDto>('/invites/preview', {
    token,
  } satisfies AcceptInviteRequest);
  if (result.ok) return { ok: true, preview: result.data };
  if (result.status === 410) return { ok: false, kind: 'gone', code: result.body?.code };
  return { ok: false, kind: 'failed' };
}

export async function acceptInvite(
  token: string,
): Promise<
  | { ok: true; member: MemberDto }
  | { ok: false; kind: 'gone' | 'mismatch' | 'unsigned' | 'failed'; code?: string }
> {
  const result = await postJson<MemberDto>('/invites/accept', {
    token,
  } satisfies AcceptInviteRequest);
  if (result.ok) return { ok: true, member: result.data };
  if (result.status === 401) return { ok: false, kind: 'unsigned' };
  if (result.status === 403 && result.body?.code === 'invite_email_mismatch') {
    return { ok: false, kind: 'mismatch', code: result.body.code };
  }
  if (result.status === 410) return { ok: false, kind: 'gone', code: result.body?.code };
  return { ok: false, kind: 'failed' };
}

export type InviteMemberResult =
  | { ok: true; invite: PendingInviteDto }
  | {
      ok: false;
      kind: 'invalid' | 'forbidden' | 'conflict' | 'rate' | 'mail' | 'failed';
      message?: string;
    };

export async function inviteMember(
  organisationId: string,
  email: string,
  role: Role,
): Promise<InviteMemberResult> {
  const result = await postJson<OrganisationMemberDto>(
    `/organisations/${encodeURIComponent(organisationId)}/members`,
    { email, role },
  );
  if (result.ok) {
    if (result.data.status !== 'invited') {
      // Legacy path when FEATURE_MEMBER_INVITES is off — treat as success with no pending row.
      return {
        ok: true,
        invite: {
          status: 'invited',
          id: 'legacy',
          email,
          role,
          invitedAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        },
      };
    }
    return { ok: true, invite: result.data };
  }
  if (result.status === 422) return { ok: false, kind: 'invalid', message: result.body?.message };
  if (result.status === 403) return { ok: false, kind: 'forbidden', message: result.body?.message };
  if (result.status === 409) return { ok: false, kind: 'conflict' };
  if (result.status === 429) return { ok: false, kind: 'rate' };
  if (result.status === 503) return { ok: false, kind: 'mail' };
  return { ok: false, kind: 'failed' };
}
