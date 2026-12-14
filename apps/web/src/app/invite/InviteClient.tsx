'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { InvitePreviewDto, Role } from '@onetickets/shared';
import { acceptInvite, previewInvite } from '@/lib/invites';
import { requestMagicLink } from '@/lib/auth-client';
import { Logo } from '@/components/Logo';
import screen from '@/components/screen.module.css';
import styles from './invite.module.css';

type State =
  | { status: 'loading' }
  | { status: 'preview'; token: string; preview: InvitePreviewDto }
  | { status: 'accepting'; token: string; preview: InvitePreviewDto }
  | { status: 'magic'; token: string; preview: InvitePreviewDto; sent: boolean }
  | { status: 'gone'; code?: string }
  | { status: 'mismatch'; preview: InvitePreviewDto }
  | { status: 'failed' };

function roleCopy(role: Role): { can: string[]; cannot: string[] } {
  if (role === 'door_staff') {
    return {
      can: ['Check guests in at the door', 'See who has already been scanned'],
      cannot: ['See sales or money', 'Create or edit events', 'Invite other staff'],
    };
  }
  if (role === 'finance') {
    return {
      can: ['View sales figures when those screens ship', 'Check guests in at the door'],
      cannot: ['Create or edit events', 'Change payout settings without MFA'],
    };
  }
  return {
    can: ['Help run this organisation', 'Check guests in at the door'],
    cannot: ['Remove the owner'],
  };
}

function readToken(hash: string): string | null {
  const token = new URLSearchParams(hash.replace(/^#/, '')).get('token');
  return token && token.length > 0 ? token : null;
}

export function InviteClient() {
  const router = useRouter();
  const [state, setState] = useState<State>({ status: 'loading' });
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const token = readToken(window.location.hash);
    window.history.replaceState(null, '', window.location.pathname);
    if (!token) {
      setState({ status: 'gone' });
      return;
    }

    void previewInvite(token).then((result) => {
      if (result.ok) setState({ status: 'preview', token, preview: result.preview });
      else if (result.kind === 'gone') setState({ status: 'gone', code: result.code });
      else setState({ status: 'failed' });
    });
  }, []);

  async function onAccept(token: string, preview: InvitePreviewDto) {
    setState({ status: 'accepting', token, preview });
    const result = await acceptInvite(token);
    if (result.ok) {
      router.replace(preview.role === 'door_staff' ? '/door' : '/organiser');
      return;
    }
    if (result.kind === 'unsigned') {
      setState({ status: 'magic', token, preview, sent: false });
      return;
    }
    if (result.kind === 'mismatch') {
      setState({ status: 'mismatch', preview });
      return;
    }
    if (result.kind === 'gone') {
      setState({ status: 'gone', code: result.code });
      return;
    }
    setState({ status: 'failed' });
  }

  async function onMagicLink(token: string, preview: InvitePreviewDto) {
    const sent = await requestMagicLink(preview.email);
    if (sent.ok) {
      // Keep the invite token in sessionStorage so /auth/verify can return here after sign-in.
      try {
        sessionStorage.setItem('ot_pending_invite_token', token);
      } catch {
        // ignore
      }
      setState({ status: 'magic', token, preview, sent: true });
      return;
    }
    setState({ status: 'failed' });
  }

  const preview =
    state.status === 'preview' ||
    state.status === 'accepting' ||
    state.status === 'magic' ||
    state.status === 'mismatch'
      ? state.preview
      : null;
  const copy = preview ? roleCopy(preview.role) : null;

  return (
    <div className={styles.page}>
      <header className={screen.header}>
        <div className={screen.headerInner}>
          <Logo />
        </div>
      </header>
      <main className={styles.main} aria-live="polite">
        {state.status === 'loading' && <p className={styles.status}>Opening your invite…</p>}

        {state.status === 'gone' && (
          <>
            <h1 className={styles.title}>This invite is no longer valid</h1>
            <p className={styles.lead}>
              Invites work once and expire after a week. Ask the organiser to send a new one.
            </p>
            <a href="/signin" className={styles.primary}>
              Organiser sign in
            </a>
          </>
        )}

        {state.status === 'failed' && (
          <>
            <h1 className={styles.title}>We couldn&apos;t open that invite</h1>
            <p className={styles.lead}>
              Check your connection, then open the link from your email again.
            </p>
            <a href="/signin" className={styles.secondary}>
              Back to sign in
            </a>
          </>
        )}

        {preview && copy && state.status !== 'gone' && state.status !== 'failed' && (
          <>
            <h1 className={styles.title}>You&apos;re invited to {preview.organisationName}</h1>
            <p className={styles.lead}>
              {preview.invitedByEmail} invited you
              {preview.role === 'door_staff'
                ? '. As door staff you check guests in at the door. You will not see sales or money.'
                : ` as ${preview.role.replace('_', ' ')}.`}
            </p>

            <dl className={styles.card}>
              <dt>Invited by</dt>
              <dd>{preview.invitedByEmail}</dd>
              <dt>Email</dt>
              <dd>{preview.email}</dd>
              <dt>Role</dt>
              <dd>{preview.role === 'door_staff' ? 'Door staff' : preview.role}</dd>
            </dl>

            <div>
              <p className={styles.sectionLabel}>You can</p>
              <ul className={styles.list}>
                {copy.can.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
              <p className={styles.sectionLabel} style={{ marginTop: 12 }}>
                You can&apos;t
              </p>
              <ul className={styles.list}>
                {copy.cannot.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>

            {state.status === 'mismatch' && (
              <p className={styles.alert} role="alert">
                Sign in with {preview.email} to accept this invite. You&apos;re signed in with a
                different address.
              </p>
            )}

            {state.status === 'magic' && state.sent && (
              <p className={styles.status} role="status">
                Check your email for a sign-in link for {preview.email}. After you open it,
                we&apos;ll finish accepting this invite.
              </p>
            )}

            <div className={styles.actions}>
              {state.status === 'preview' || state.status === 'accepting' ? (
                <>
                  <button
                    type="button"
                    className={styles.primary}
                    disabled={state.status === 'accepting'}
                    onClick={() => void onAccept(state.token, preview)}
                  >
                    {state.status === 'accepting' ? 'Accepting…' : 'Accept invite'}
                  </button>
                  <button
                    type="button"
                    className={styles.secondary}
                    disabled={state.status === 'accepting'}
                    onClick={() => void onMagicLink(state.token, preview)}
                  >
                    Email me a sign-in link
                  </button>
                </>
              ) : null}
              {state.status === 'magic' && !state.sent ? (
                <button
                  type="button"
                  className={styles.primary}
                  onClick={() => void onMagicLink(state.token, preview)}
                >
                  Email me a sign-in link
                </button>
              ) : null}
              {state.status === 'mismatch' ? (
                <a href="/signin" className={styles.primary}>
                  Sign in with the invited email
                </a>
              ) : null}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
