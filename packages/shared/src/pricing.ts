import type { Cents } from './money.js';

/**
 * INV-10 (ADR 0009): the only place ticket prices, fees and GST are computed.
 *
 * The repository's source architecture document is external; its recorded example is A$50.00 ->
 * A$53.35. This provisional schedule reproduces that example:
 * - OneTickets booking fee: 4% of the face price
 * - GST added to the booking fee: 10%
 * - card processing: 1.7% of the face price + A$0.30, per ticket
 * R5 is open: no additional GST is added to card processing until the accountant confirms it.
 * Fees are per ticket, so a quantity multiplies the rounded per-ticket amounts.
 */
const BOOKING_FEE_BPS = 400n;
const PROCESSING_FEE_BPS = 170n;
const PROCESSING_FIXED_CENTS = 30n;
const BPS = 10_000n;
const MAX_PRICE_CENTS = 1_000_000;

export interface PricingLine {
  /** Face price set by the organiser, including GST. 0 is a free ticket. */
  priceCents: Cents;
  /** False by default: fees are passed on to the buyer. */
  absorbFees?: boolean;
  quantity?: number;
}

export interface PricingBreakdown {
  currency: 'AUD';
  quantity: number;
  /** Sum of face prices, including GST. */
  ticketPriceCents: Cents;
  /** OneTickets booking fee before GST. */
  bookingFeeCents: Cents;
  processingFeeCents: Cents;
  /** GST added on top of the booking fee. */
  addedGstCents: Cents;
  /** bookingFeeCents + processingFeeCents + addedGstCents. */
  feesCents: Cents;
  /** Fees added to the buyer's price. */
  buyerFeesCents: Cents;
  /** All-in amount the buyer pays, including GST. */
  buyerPaysCents: Cents;
  organiserNetCents: Cents;
  /** Everything retained by OneTickets, covering booking and card processing. */
  platformRevenueCents: Cents;
  /** GST contained in the organiser's ticket revenue, assuming the organiser is GST-registered. */
  ticketGstCents: Cents;
  /** GST contained in OneTickets' fees under the current R5 default. */
  feesGstCents: Cents;
}

/** Round a non-negative fraction to the nearest integer, halves up. */
function divideRounded(numerator: bigint, denominator: bigint): bigint {
  return (numerator * 2n + denominator) / (denominator * 2n);
}

function toCents(value: bigint): Cents {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) throw new RangeError('Amount is outside the safe range.');
  return result;
}

/**
 * Computes one ticket, a quantity of one ticket, or several lines. Every caller that shows or
 * charges a price uses this function on the server.
 */
export function calculatePricing(input: PricingLine | readonly PricingLine[]): PricingBreakdown {
  const lines: readonly PricingLine[] = Array.isArray(input)
    ? (input as readonly PricingLine[])
    : [input as PricingLine];

  let quantity = 0n;
  let ticket = 0n;
  let booking = 0n;
  let processing = 0n;
  let addedGst = 0n;
  let buyerFees = 0n;
  let ticketGst = 0n;

  for (const line of lines) {
    const price = line.priceCents;
    if (!Number.isSafeInteger(price) || price < 0 || price > MAX_PRICE_CENTS) {
      throw new RangeError('Expected a ticket price in whole cents from 0 to 1000000.');
    }
    const count = line.quantity === undefined ? 1 : line.quantity;
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new RangeError('Expected a non-negative whole quantity.');
    }
    if (line.absorbFees !== undefined && typeof line.absorbFees !== 'boolean') {
      throw new RangeError('Expected absorbFees to be a boolean.');
    }

    const face = BigInt(price);
    const n = BigInt(count);
    quantity += n;
    ticket += face * n;
    if (face === 0n) continue;

    const lineBooking = divideRounded(face * BOOKING_FEE_BPS, BPS);
    const lineProcessing = divideRounded(face * PROCESSING_FEE_BPS, BPS) + PROCESSING_FIXED_CENTS;
    const lineGst = divideRounded(lineBooking, 10n);
    booking += lineBooking * n;
    processing += lineProcessing * n;
    addedGst += lineGst * n;
    ticketGst += divideRounded(face, 11n) * n;
    if (!line.absorbFees) {
      buyerFees += (lineBooking + lineProcessing + lineGst) * n;
    }
  }

  const fees = booking + processing + addedGst;
  const buyer = ticket + buyerFees;
  return {
    currency: 'AUD',
    quantity: toCents(quantity),
    ticketPriceCents: toCents(ticket),
    bookingFeeCents: toCents(booking),
    processingFeeCents: toCents(processing),
    addedGstCents: toCents(addedGst),
    feesCents: toCents(fees),
    buyerFeesCents: toCents(buyerFees),
    buyerPaysCents: toCents(buyer),
    organiserNetCents: toCents(buyer - fees),
    platformRevenueCents: toCents(fees),
    ticketGstCents: toCents(ticketGst),
    feesGstCents: toCents(addedGst),
  };
}

/** Parses dollars typed by an organiser into whole cents without floating-point arithmetic. */
export function parseAud(text: string): Cents | null {
  let value = text.trim().replace(/^(?:A\$|\$)\s*/i, '');
  if (/^\d{1,3}(?:,\d{3})+(?:\.\d{0,2})?$/.test(value)) {
    value = value.replaceAll(',', '');
  }
  const match = /^(\d{0,7})(?:\.(\d{0,2}))?$/.exec(value);
  if (!match) return null;
  const whole = match[1] ?? '';
  const fraction = match[2] ?? '';
  if (whole === '' && fraction === '') return null;
  return Number(BigInt(whole || '0') * 100n + BigInt(fraction.padEnd(2, '0')));
}

/** Dollars for an editable price field, for example 5000 -> "50.00". */
export function audInput(amount: Cents): string {
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new RangeError('Expected non-negative whole cents.');
  }
  const value = BigInt(amount);
  return `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;
}

/** What a buyer may see of a price: no organiser net. */
export interface BuyerPricingDto {
  currency: 'AUD';
  quantity: number;
  buyerPaysCents: Cents;
  buyerFeesCents: Cents;
  ticketPriceCents: Cents;
}
