import { calculatePricing } from '@onetickets/shared';

/**
 * The api's entry to the shared pricing function (QA 5.6, INV-10). The web never computes a price.
 *
 * All prices are integer cents. Which ticket types the "from" price counts is decided in one SQL
 * function, catalogue.from_price_candidates() (migration 0017), so browse's free/paid filter,
 * browse cards and the event page always agree.
 */

/** What a buyer pays for one ticket, fees included. Never turns a free ticket into a paid one. */
export function allInPriceCents(priceCents: number, absorbFees = false): number {
  return calculatePricing({ priceCents, absorbFees }).buyerPaysCents;
}

export interface PriceCandidate {
  price_cents: number;
  absorb_fees: boolean;
}

/** The lowest all-in price among the candidates, or 0 with none. */
export function fromAllInPriceCents(candidates: readonly PriceCandidate[]): number {
  let lowest: number | null = null;
  for (const candidate of candidates) {
    const price = allInPriceCents(candidate.price_cents, candidate.absorb_fees);
    if (lowest === null || price < lowest) lowest = price;
  }
  return lowest ?? 0;
}
