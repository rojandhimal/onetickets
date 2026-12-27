'use client';

import type { ConnectStatusDto } from '@onetickets/shared';
import { useCallback, useEffect, useState } from 'react';
import screen from '@/components/screen.module.css';
import { createConnectAccountLink, fetchConnectStatus } from '@/lib/connect-client';
import styles from './wizard.module.css';

/**
 * S4-1 payouts card on the Tickets step (handoff-s4 artboard 8).
 * Hidden while FEATURE_PAID_TICKETS is off on the API.
 */
export function ConnectPayoutsCard({
  organisationId,
  returnPath,
}: {
  organisationId: string;
  returnPath: string;
}) {
  const [status, setStatus] = useState<ConnectStatusDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const next = await fetchConnectStatus(organisationId);
    setStatus(next);
  }, [organisationId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (!status?.featureEnabled) return null;

  async function startOnboarding() {
    setBusy(true);
    setError(null);
    const result = await createConnectAccountLink(organisationId, returnPath);
    setBusy(false);
    if (result.code === 'mfa_required') {
      setError('Confirm it is you with MFA, then try again.');
      return;
    }
    if (result.code === 'stripe_not_configured') {
      setError('Stripe is not configured on this environment yet.');
      return;
    }
    if (!result.url) {
      setError('Could not open Stripe. Try again.');
      return;
    }
    window.open(result.url, '_blank', 'noopener,noreferrer');
  }

  if (status.state === 'ready') {
    const bank =
      status.bankLast4 != null
        ? `••• ${status.bankLast4}${status.bankName ? `, ${status.bankName}` : ''}`
        : 'Ready';
    return (
      <section className={styles.ticketCard} aria-label="Payouts">
        <p className={styles.hint}>
          <strong>Payouts set up:</strong> {bank}
        </p>
      </section>
    );
  }

  const pending = status.state === 'pending';
  return (
    <section className={styles.ticketCard} aria-label="Set up payouts">
      <h3 className={styles.rowLabel}>
        {pending ? 'Finish setting up payouts' : 'Set up payouts to sell paid tickets'}
      </h3>
      <p className={styles.hint}>
        Stripe will ask for your ABN, ID and bank details. About 5 minutes. We never see your bank
        details.
      </p>
      {error ? (
        <p className={styles.hint} role="alert">
          {error}
        </p>
      ) : null}
      <button
        type="button"
        className={screen.primaryButton}
        disabled={busy}
        onClick={() => void startOnboarding()}
      >
        {busy
          ? 'Opening Stripe…'
          : pending
            ? 'Finish setting up with Stripe'
            : 'Set up payouts with Stripe'}
        <span aria-hidden="true"> ↗</span>
      </button>
    </section>
  );
}
