import {
  ASK_ORGANISER_LIMITS,
  type AskOrganiserBody,
  type AskOrganiserResultDto,
} from '@onetickets/shared';

export type AskOrganiserSubmitResult =
  | { ok: true }
  | {
      ok: false;
      reason: 'validation' | 'rate-limited' | 'unavailable' | 'failed';
      message?: string;
    };

/** Client POST to the public contact endpoint (proxied `/api/public/...`). */
export async function submitAskOrganiser(
  slug: string,
  body: AskOrganiserBody,
): Promise<AskOrganiserSubmitResult> {
  try {
    const res = await fetch(`/api/public/events/${encodeURIComponent(slug)}/contact`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.status === 202) {
      const data = (await res.json()) as AskOrganiserResultDto;
      if (data.status === 'accepted') return { ok: true };
      return { ok: false, reason: 'failed' };
    }
    if (res.status === 429) {
      return {
        ok: false,
        reason: 'rate-limited',
        message: "You've sent a few messages. Wait a bit, then try again.",
      };
    }
    if (res.status === 404) {
      // Flag off or unknown — treat as unavailable for the UI (never disclose why).
      return { ok: false, reason: 'unavailable' };
    }
    if (res.status === 422) {
      return { ok: false, reason: 'validation' };
    }
    return { ok: false, reason: 'failed' };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

export function validateAskMessage(value: string): string | null {
  const message = value.trim();
  if (!message) return 'Enter a message for the organiser.';
  if (message.length > ASK_ORGANISER_LIMITS.message) {
    return `Keep it to ${ASK_ORGANISER_LIMITS.message} characters or fewer.`;
  }
  return null;
}

export { ASK_ORGANISER_LIMITS };
