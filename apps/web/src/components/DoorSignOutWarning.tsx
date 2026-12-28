'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { scanHref } from '@/lib/door';
import type { QueuedDoorScans } from '@/lib/offline-pack';
import styles from './door-sign-out.module.css';

type Prompt = {
  count: number | null;
  scanner: QueuedDoorScans['scanner'];
  resolve: (confirmed: boolean) => void;
};

/** Asks before a voluntary sign-out deletes check-ins that haven't reached the server. */
export function useDoorSignOutWarning() {
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const active = useRef<Prompt | null>(null);
  const checking = useRef(false);
  const mounted = useRef(true);
  const titleId = useId();
  const descriptionId = useId();
  const adviceId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      active.current?.resolve(false);
      active.current = null;
    };
  }, []);

  const finish = (confirmed: boolean) => {
    const current = active.current;
    active.current = null;
    setPrompt(null);
    current?.resolve(confirmed);
  };

  const finishRef = useRef(finish);
  finishRef.current = finish;

  useEffect(() => {
    if (!prompt) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const element = dialogRef.current;
    // The page behind a modal dialog is inert, so a tap outside can't move focus into it.
    if (typeof element?.showModal === 'function') element.showModal();
    else element?.setAttribute('open', '');
    cancelRef.current?.focus();
    // On the document, because a tap outside the dialog can take focus away from its buttons.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        finishRef.current(false);
      } else if (event.key === 'Tab' && element) {
        event.preventDefault();
        const items = [...element.querySelectorAll<HTMLElement>('a[href], button')];
        const index = items.indexOf(document.activeElement as HTMLElement);
        const next = event.shiftKey ? (index <= 0 ? items.length : index) - 1 : index + 1;
        items[next % items.length]?.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (previous?.isConnected) previous.focus();
    };
  }, [prompt]);

  const confirmSignOut = useCallback(async (): Promise<boolean> => {
    if (checking.current || active.current) return false;
    if (typeof window === 'undefined' || typeof indexedDB === 'undefined') return true;
    checking.current = true;
    let count: number | null;
    let scanner: Prompt['scanner'] = null;
    try {
      const { queuedDoorScans } = await import('@/lib/offline-pack');
      ({ count, scanner } = await queuedDoorScans());
    } catch {
      // Sign-out must remain possible, but warn that unsynced check-ins may be lost.
      count = null;
    } finally {
      checking.current = false;
    }
    if (!mounted.current) return false;
    if (count === 0) return true;
    return new Promise<boolean>((resolve) => {
      const next = { count, scanner, resolve };
      active.current = next;
      setPrompt(next);
    });
  }, []);

  const count = prompt?.count ?? null;
  const it = count === 1 ? 'it' : 'them';
  const warning =
    count === null
      ? "This phone couldn't check for unsynced check-ins. Signing out will delete any offline check-ins stored on it."
      : count === 1
        ? "1 check-in hasn't synced. Signing out will delete it from this phone."
        : `${count} check-ins haven't synced. Signing out will delete them from this phone.`;

  const dialog =
    prompt && typeof document !== 'undefined'
      ? createPortal(
          <dialog
            ref={dialogRef}
            className={styles.dialog}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={`${descriptionId} ${adviceId}`}
            onCancel={(event) => {
              event.preventDefault();
              finish(false);
            }}
          >
            <h2 id={titleId}>Sign out and delete check-ins?</h2>
            <p id={descriptionId}>{warning}</p>
            <p id={adviceId} className={styles.hint}>
              To keep {it}, stay signed in, connect to Wi‑Fi and open the scanner. Wait until it
              shows nothing left to sync, then sign out.
            </p>
            <a
              className={styles.link}
              href={prompt.scanner ? scanHref(prompt.scanner) : '/door'}
              onClick={() => finish(false)}
            >
              {prompt.scanner ? 'Open scanner to sync' : 'Go to door check-in'}
            </a>
            <div className={styles.actions}>
              <button
                ref={cancelRef}
                type="button"
                className={styles.primary}
                onClick={() => finish(false)}
              >
                Stay signed in
              </button>
              <button type="button" className={styles.secondary} onClick={() => finish(true)}>
                Sign out anyway
              </button>
            </div>
          </dialog>,
          document.body,
        )
      : null;

  return { confirmSignOut, signOutWarning: dialog };
}
