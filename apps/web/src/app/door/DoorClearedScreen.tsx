'use client';

import { useEffect, useRef, useState } from 'react';
import { DoorSyncNotices } from './DoorNotices';
import styles from './door.module.css';

/** Why this phone no longer has door data. */
export type DoorClearedReason = 'signed_out' | 'access_removed' | 'cleared';

const COPY: Record<
  DoorClearedReason,
  { title: string; message: string; href: string; action: string; offline: string }
> = {
  signed_out: {
    title: "You've been signed out",
    message: "Your session ended, so this phone's offline door data was deleted.",
    href: '/signin',
    action: 'Sign in again',
    offline: 'Connect to Wi‑Fi or mobile data to sign in again.',
  },
  access_removed: {
    title: 'You no longer have access',
    message:
      "You can't scan for this organisation any more, so its offline door data was deleted from this phone. Ask the organiser if you still need access.",
    href: '/door',
    action: 'Go to door check-in',
    offline: 'Connect to Wi‑Fi or mobile data to go to door check-in.',
  },
  cleared: {
    title: 'Door data cleared',
    message:
      'The offline door data on this phone was cleared because the signed-in user changed or signed out.',
    href: '/door',
    action: 'Go to door check-in',
    offline: 'Connect to Wi‑Fi or mobile data to go to door check-in.',
  },
};

/** Replaces a door screen after its data was deleted, with the reason and what to do next. */
export function DoorClearedScreen({
  reason,
  userId,
  online,
}: {
  reason: DoorClearedReason;
  userId?: string;
  online: boolean;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [announced, setAnnounced] = useState(false);
  const copy = COPY[reason];

  useEffect(() => {
    headingRef.current?.focus();
    // Add the message after mounting so screen readers announce it in the live region.
    setAnnounced(false);
    const timer = window.setTimeout(() => setAnnounced(true), 100);
    return () => window.clearTimeout(timer);
  }, [reason]);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 ref={headingRef} tabIndex={-1} aria-describedby="door-cleared-message">
            {copy.title}
          </h1>
        </div>
      </header>
      <main className={styles.main}>
        <p id="door-cleared-message" className={styles.hint} role="status" aria-live="polite">
          {announced ? copy.message : ''}
        </p>
        {reason === 'signed_out' ? (
          <DoorSyncNotices signedOut />
        ) : reason === 'access_removed' ? (
          <DoorSyncNotices userId={userId} />
        ) : null}
        <a href={copy.href} className={`${styles.primary} ${styles.linkButton}`}>
          {copy.action}
        </a>
        {!online ? <p className={styles.hint}>{copy.offline}</p> : null}
      </main>
    </div>
  );
}
