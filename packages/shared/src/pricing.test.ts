import { describe, expect, it } from 'vitest';
import { checkoutPricingBody, pricingPreviewQuery, ticketTypeInput } from './api/events.js';
import { audInput, calculatePricing, parseAud, type PricingBreakdown } from './pricing.js';

function expectBalanced(p: PricingBreakdown) {
  for (const [key, value] of Object.entries(p)) {
    if (key === 'currency') expect(value).toBe('AUD');
    else expect(Number.isSafeInteger(value), `${key} = ${String(value)}`).toBe(true);
  }
  expect(p.feesCents).toBe(p.bookingFeeCents + p.processingFeeCents + p.addedGstCents);
  expect(p.buyerPaysCents).toBe(p.ticketPriceCents + p.buyerFeesCents);
  expect(p.organiserNetCents + p.platformRevenueCents).toBe(p.buyerPaysCents);
}

describe('calculatePricing (INV-10)', () => {
  it('matches the architecture example until R5 is confirmed', () => {
    expect(calculatePricing({ priceCents: 5000 })).toEqual({
      currency: 'AUD',
      quantity: 1,
      ticketPriceCents: 5000,
      bookingFeeCents: 200,
      processingFeeCents: 115,
      addedGstCents: 20,
      feesCents: 335,
      buyerFeesCents: 335,
      buyerPaysCents: 5335,
      organiserNetCents: 5000,
      platformRevenueCents: 335,
      ticketGstCents: 455,
      feesGstCents: 20,
    });
  });

  it('takes absorbed fees out of what the organiser gets', () => {
    expect(calculatePricing({ priceCents: 5000, absorbFees: true })).toMatchObject({
      buyerPaysCents: 5000,
      buyerFeesCents: 0,
      feesCents: 335,
      organiserNetCents: 4665,
      platformRevenueCents: 335,
    });
  });

  it('charges no fees on free tickets', () => {
    for (const absorbFees of [false, true]) {
      const p = calculatePricing({ priceCents: 0, absorbFees, quantity: 3 });
      expectBalanced(p);
      expect(p).toMatchObject({
        quantity: 3,
        feesCents: 0,
        buyerPaysCents: 0,
        organiserNetCents: 0,
        ticketGstCents: 0,
      });
    }
  });

  it('rounds each fee to the nearest cent, halves up', () => {
    // 125 cents: booking 5, GST on booking 0.5 -> 1, processing 2.125 + 30 -> 32.
    expect(calculatePricing({ priceCents: 125 })).toMatchObject({
      bookingFeeCents: 5,
      addedGstCents: 1,
      processingFeeCents: 32,
    });
    // 500 cents: processing 8.5 + 30 -> 39.
    expect(calculatePricing({ priceCents: 500 }).processingFeeCents).toBe(39);
    // 1500 cents: processing 25.5 + 30 -> 56.
    expect(calculatePricing({ priceCents: 1500 }).processingFeeCents).toBe(56);
    expect(calculatePricing({ priceCents: 12 }).bookingFeeCents).toBe(0);
    expect(calculatePricing({ priceCents: 13 }).bookingFeeCents).toBe(1);
  });

  it('multiplies the rounded per-ticket price by the quantity', () => {
    expect(calculatePricing({ priceCents: 5000, quantity: 2 })).toMatchObject({
      quantity: 2,
      ticketPriceCents: 10000,
      buyerFeesCents: 670,
      buyerPaysCents: 10670,
    });
    const one = calculatePricing({ priceCents: 125 });
    const three = calculatePricing({ priceCents: 125, quantity: 3 });
    expect(three.buyerPaysCents).toBe(one.buyerPaysCents * 3);
    expect(calculatePricing({ priceCents: 5000, quantity: 0 }).buyerPaysCents).toBe(0);
    expect(calculatePricing([]).buyerPaysCents).toBe(0);
  });

  it('adds mixed lines, each with its own fee choice', () => {
    const p = calculatePricing([
      { priceCents: 5000, quantity: 2 },
      { priceCents: 5000, absorbFees: true },
      { priceCents: 0, quantity: 4 },
    ]);
    expectBalanced(p);
    expect(p).toMatchObject({
      quantity: 7,
      ticketPriceCents: 15000,
      feesCents: 1005,
      buyerFeesCents: 670,
      buyerPaysCents: 15670,
      organiserNetCents: 14665,
    });
  });

  it('balances in whole cents for many prices and quantities', () => {
    let seed = 20261227;
    const random = () => {
      seed = (seed * 48271) % 2147483647;
      return seed;
    };
    const prices = [0, 1, 2, 31, 32, 99, 100, 101, 999_999, 1_000_000];
    for (let i = 0; i < 1000; i++) prices.push(random() % 1_000_001);
    for (const priceCents of prices) {
      const quantity = (random() % 100) + 1;
      const passed = calculatePricing({ priceCents, quantity });
      const absorbed = calculatePricing({ priceCents, quantity, absorbFees: true });
      expectBalanced(passed);
      expectBalanced(absorbed);
      expect(passed.organiserNetCents).toBe(priceCents * quantity);
      expect(passed.buyerPaysCents).toBe(
        passed.ticketPriceCents +
          passed.bookingFeeCents +
          passed.processingFeeCents +
          passed.addedGstCents,
      );
      expect(absorbed.buyerPaysCents).toBe(priceCents * quantity);
      expect(absorbed.organiserNetCents).toBe(priceCents * quantity - absorbed.feesCents);
      expect(absorbed.feesCents).toBe(passed.feesCents);
      if (priceCents > 0) {
        const unit = calculatePricing({ priceCents });
        // Each rounded fee is within half a cent of the exact percentage.
        expect(Math.abs(unit.bookingFeeCents * 25 - priceCents) * 2).toBeLessThanOrEqual(25);
        expect(
          Math.abs((unit.processingFeeCents - 30) * 1000 - priceCents * 17) * 2,
        ).toBeLessThanOrEqual(1000);
        expect(Math.abs(unit.addedGstCents * 10 - unit.bookingFeeCents) * 2).toBeLessThanOrEqual(
          10,
        );
      }
    }
  });

  it('never lowers the all-in price when the face price rises', () => {
    for (const absorbFees of [false, true]) {
      let previous = 0;
      for (let priceCents = 0; priceCents <= 3000; priceCents++) {
        const current = calculatePricing({ priceCents, absorbFees }).buyerPaysCents;
        expect(current).toBeGreaterThanOrEqual(previous);
        previous = current;
      }
    }
  });

  it.each([
    -1,
    0.5,
    49.99,
    1_000_001,
    Number.NaN,
    Infinity,
    -Infinity,
    Number.MAX_SAFE_INTEGER + 1,
  ])('refuses the price %s', (priceCents) => {
    expect(() => calculatePricing({ priceCents })).toThrow(RangeError);
  });

  it('refuses invalid quantities, fee choices and unsafe totals', () => {
    for (const quantity of [-1, 0.5, Number.NaN, Infinity]) {
      expect(() => calculatePricing({ priceCents: 100, quantity })).toThrow(RangeError);
    }
    expect(() =>
      calculatePricing({ priceCents: 100, absorbFees: 'true' as unknown as boolean }),
    ).toThrow(RangeError);
    expect(() => calculatePricing({ priceCents: '100' as unknown as number })).toThrow(RangeError);
    expect(() =>
      calculatePricing({ priceCents: 1_000_000, quantity: Number.MAX_SAFE_INTEGER }),
    ).toThrow(RangeError);
  });
});

describe('dollar input', () => {
  it.each([
    ['50', 5000],
    ['50.00', 5000],
    [' 50.5 ', 5050],
    ['0.29', 29],
    ['.5', 50],
    ['50.', 5000],
    ['10000', 1_000_000],
    ['0', 0],
    ['1,000', 100_000],
    ['A$50', 5000],
    ['A$ 1,000.50', 100_050],
    ['$50.25', 5025],
    ['A$10,000.00', 1_000_000],
  ])('reads %s as %i cents', (text, cents) => {
    expect(parseAud(text)).toBe(cents);
  });

  it.each([
    '',
    ' ',
    '.',
    '-1',
    '1.234',
    '1e3',
    '1,00',
    '1,50',
    '10,00,000',
    ',100',
    'A$',
    'A$A$50',
    'US$50',
    'A$-50',
    'A$1,000.123',
    'abc',
    'Infinity',
    '0x10',
  ])('refuses %j', (text) => {
    expect(parseAud(text)).toBeNull();
  });

  it('writes editable dollars and reads them back', () => {
    for (const cents of [0, 1, 9, 10, 99, 100, 5000, 1_000_000]) {
      expect(parseAud(audInput(cents))).toBe(cents);
    }
    expect(audInput(5005)).toBe('50.05');
    expect(() => audInput(1.5)).toThrow(RangeError);
    expect(() => audInput(-1)).toThrow(RangeError);
  });
});

describe('pricing requests', () => {
  const id = '11111111-1111-4111-8111-111111111111';

  it('accepts only ticket ids and quantities for a checkout quote', () => {
    expect(
      checkoutPricingBody.safeParse({ items: [{ ticketTypeId: id, quantity: 2 }] }).success,
    ).toBe(true);
    for (const body of [
      { items: [{ ticketTypeId: id, quantity: 2, priceCents: 1 }] },
      { items: [{ ticketTypeId: id, quantity: 2, absorbFees: true }] },
      { items: [{ ticketTypeId: id, quantity: 2 }], buyerPaysCents: 1 },
      { items: [{ ticketTypeId: id, quantity: 0 }] },
      {
        items: [
          { ticketTypeId: id, quantity: 1 },
          { ticketTypeId: id, quantity: 1 },
        ],
      },
    ]) {
      expect(checkoutPricingBody.safeParse(body).success).toBe(false);
    }
  });

  it('reads preview queries and defaults to passing fees on', () => {
    expect(pricingPreviewQuery.parse({ priceCents: '5000' })).toEqual({
      priceCents: 5000,
      absorbFees: false,
    });
    expect(pricingPreviewQuery.parse({ priceCents: '5000', absorbFees: 'true' })).toEqual({
      priceCents: 5000,
      absorbFees: true,
    });
    expect(pricingPreviewQuery.safeParse({ priceCents: '1000001' }).success).toBe(false);
  });

  it('accepts only AUD on ticket types', () => {
    const input = {
      name: 'General admission',
      capacity: 10,
      maxPerOrder: 2,
      priceCents: 5000,
      salesStart: { kind: 'on_publish' },
      salesEnd: { kind: 'event_start' },
    };
    expect(ticketTypeInput.safeParse({ ...input, currency: 'AUD' }).success).toBe(true);
    expect(ticketTypeInput.safeParse({ ...input, currency: 'USD' }).success).toBe(false);
  });
});
