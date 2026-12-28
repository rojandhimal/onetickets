'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from './door-sign-out.module.css';

type Prompt = { count: number | null; resolve: (confirmed: boolean) => void };

/** Asks before a voluntary sign-out deletes check-ins that haven't reached the server. */
export function useDoorSignOutWarning() {
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const active = useRef<Prompt | null>(null);
  const checking = useRef(false);
  const mounted = useRef(true);
  const titleId = useId();
  const descriptionId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      active.current?.resolve(false);
      active.current = null;
    };
  }, []);

  useEffect(() => {
    if (!prompt) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelRef.current?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, [prompt]);

  const finish = (confirmed: boolean) => {
    const current = active.current;
    active.current = null;
    setPrompt(null);
    current?.resolve(confirmed);
  };

  const confirmSignOut = useCallback(async (): Promise<boolean> => {
    if (checking.current || active.current) return false;
    if (typeof window === 'undefined' || typeof indexedDB === 'undefined') return true;
    checking.current = true;
    let count: number | null;
    try {
      const { countQueuedDoorScans } = await import('@/lib/offline-pack');
      count = await countQueuedDoorScans();
    } catch {
      // Sign-out must remain possible, but warn that unsynced check-ins may be lost.
      count = null;
    } finally {
      checking.current = false;
    }
    if (!mounted.current) return false;
    if (count === 0) return true;
    return new Promise<boolean>((resolve) => {
      const next = { count, resolve };
      active.current = next;
      setPrompt(next);
    });
  }, []);

  const count = prompt?.count ?? null;
  const warning =
    count === null
      ? "This phone couldn't check for unsynced check-ins. Signing out will delete any offline check-ins stored on it."
      : count === 1
        ? "1 check-in hasn't synced. Signing out will delete it from this phone."
        : `${count} check-ins haven't synced. Signing out will delete them from this phone.`;

  const dialog =
    prompt && typeof document !== 'undefined'
      ? createPortal(
          <div className={styles.backdrop}>
            <div
              className={styles.dialog}
              role="alertdialog"
              aria-modal="true"
              aria-labelledby={titleId}
              aria-describedby={descriptionId}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  finish(false);
                } else if (event.key === 'Tab') {
                  event.preventDefault();
                  if (document.activeElement === cancelRef.current) confirmRef.current?.focus();
                  else cancelRef.current?.focus();
                }
              }}
            >
              <h2 id={titleId}>Sign out and delete check-ins?</h2>
              <p id={descriptionId}>{warning}</p>
              <p className={styles.hint}>
                {count === 1
                  ? 'To keep it, stay signed in and connect to Wi‑Fi so it can sync.'
                  : 'To keep them, stay signed in and connect to Wi‑Fi so they can sync.'}
              </p>
              <div className={styles.actions}>
                <button
                  ref={cancelRef}
                  type="button"
                  className={styles.secondary}
                  onClick={() => finish(false)}
                >
                  Stay signed in
                </button>
                <button
                  ref={confirmRef}
                  type="button"
                  className={styles.primary}
                  onClick={() => finish(true)}
                >
                  Sign out anyway
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )
      : null;

  return { confirmSignOut, signOutWarning: dialog };
}
