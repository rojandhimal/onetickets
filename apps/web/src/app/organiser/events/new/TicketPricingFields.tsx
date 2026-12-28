'use client';

import {
  EVENT_LIMITS,
  formatAud,
  parseAud,
  type EventDraftDto,
  type PricingBreakdown,
} from '@onetickets/shared';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/Icon';
import styles from './wizard.module.css';

export const PAID_PRICE_ERROR =
  'Enter a price from A$0.01 to A$10,000, with up to 2 decimals, for example 50.00.';
export const FEES_EXCEED_PRICE_ERROR =
  'The fees are more than this price. Raise the price or pass the fees on to buyers.';

export function paidPrice(text: string | undefined): number | null {
  const cents = parseAud(text ?? '');
  return cents !== null && cents > 0 && cents <= EVENT_LIMITS.priceCents ? cents : null;
}

export function TicketPricingFields({
  event,
  priceText,
  absorbFees,
  error,
  onPriceChange,
  onAbsorbChange,
  onBlur,
}: {
  event: EventDraftDto;
  priceText: string;
  absorbFees: boolean;
  error: string | null;
  onPriceChange: (text: string) => void;
  onAbsorbChange: (absorb: boolean) => void;
  onBlur: () => void;
}) {
  const cents = paidPrice(priceText);
  const saved = event.ticketTypes.find(
    (t) => t.pricing && t.priceCents === cents && Boolean(t.absorbFees) === absorbFees,
  )?.pricing;
  const key = `${event.organisationId}:${event.id}:${cents}:${absorbFees}`;
  const [result, setResult] = useState<{
    key: string;
    pricing?: PricingBreakdown;
    failed?: boolean;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const calculatorRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (cents === null || saved) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const query = new URLSearchParams({
        priceCents: String(cents),
        absorbFees: String(absorbFees),
      });
      void fetch(
        `/api/organisations/${encodeURIComponent(event.organisationId)}/events/${encodeURIComponent(event.id)}/pricing?${query}`,
        { cache: 'no-store', signal: controller.signal },
      )
        .then(async (response) => {
          if (!response.ok) throw new Error('pricing unavailable');
          const pricing = (await response.json()) as PricingBreakdown;
          if (!controller.signal.aborted) setResult({ key, pricing });
        })
        .catch(() => {
          if (!controller.signal.aborted) setResult({ key, failed: true });
        });
    }, 150);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [cents, absorbFees, event.organisationId, event.id, key, saved, attempt]);

  const pricing = saved ?? (result?.key === key ? result.pricing : undefined);
  const failed = !saved && result?.key === key && result.failed;
  const feeError = pricing && pricing.organiserNetCents < 0 ? FEES_EXCEED_PRICE_ERROR : null;
  const shownError = error ?? feeError;

  return (
    <div className={styles.field}>
      <label htmlFor="tt-price">Price</label>
      <div className={styles.priceInput}>
        <span aria-hidden="true" className={styles.pricePrefix}>
          A$
        </span>
        <input
          id="tt-price"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          maxLength={16}
          placeholder="0.00"
          value={priceText}
          aria-invalid={shownError ? true : undefined}
          aria-describedby={shownError ? 'tt-price-error tt-price-hint' : 'tt-price-hint'}
          onChange={(e) => onPriceChange(e.target.value)}
          onBlur={onBlur}
        />
      </div>
      {shownError && (
        <span id="tt-price-error" className={styles.fieldError}>
          <Icon name="alert" size={16} />
          {shownError}
        </span>
      )}
      <span id="tt-price-hint" className={styles.hint}>
        In Australian dollars, before fees.
      </span>

      <section
        ref={calculatorRef}
        tabIndex={-1}
        className={styles.feeCalculator}
        aria-label="Fee calculator"
      >
        <div aria-live="polite" aria-atomic="true">
          {pricing ? (
            <>
              <dl className={styles.feeRows}>
                <div>
                  <dt>Buyer pays (all-in, incl. GST)</dt>
                  <dd>{formatAud(pricing.buyerPaysCents)}</dd>
                </div>
                <div>
                  <dt>Fees</dt>
                  <dd>{formatAud(pricing.feesCents)}</dd>
                </div>
                <div>
                  <dt>You get per ticket</dt>
                  <dd>{formatAud(pricing.organiserNetCents)}</dd>
                </div>
              </dl>
            </>
          ) : failed ? (
            <div>
              <p className={styles.feeMessage}>Couldn't load the fee calculator.</p>
              <button
                type="button"
                className={styles.ticketEditButton}
                onClick={() => {
                  // This button goes away, so keep keyboard focus in the calculator.
                  calculatorRef.current?.focus();
                  setResult(null);
                  setAttempt((n) => n + 1);
                }}
              >
                Try again
              </button>
            </div>
          ) : (
            <p className={styles.feeMessage}>
              {cents === null ? 'Enter a price to see the fees.' : 'Calculating…'}
            </p>
          )}
        </div>
        <label className={styles.absorbFees}>
          <input
            type="checkbox"
            checked={absorbFees}
            onChange={(e) => onAbsorbChange(e.target.checked)}
          />
          I'll absorb the fees
        </label>
      </section>
    </div>
  );
}
