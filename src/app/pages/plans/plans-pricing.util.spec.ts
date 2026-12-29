import { publicPremiumPrice } from './plans-pricing.util';

const plan: any = {
  price: { monthly: 399, quarterly: 1077, yearly: 3789 },
  offers: [
    { key: 'discountYearly', value: 75 },
    { key: 'bonusMonthsQuarterly', value: 1 },
    { key: 'founderBonusMonthsYearly', value: 6 },
  ],
  founderOfferEndsAt: '2027-01-10T18:29:59Z',
};

describe('publicPremiumPrice', () => {
  const now = new Date('2026-12-28T00:00:00Z');

  it('applies a discount open to everyone, with its end date', () => {
    const p = publicPremiumPrice(plan, '1y', now);
    expect(p.standard).toBe(3789);
    expect(p.price).toBe(947);
    expect(p.endsLabel).toBeTruthy();
  });

  it('never shows the targeted founder bonus months', () => {
    expect(publicPremiumPrice(plan, '1y', now).bonusMonths).toBe(0);
    expect(publicPremiumPrice(plan, '3m', now).bonusMonths).toBe(1);
  });

  it('shows the standard price when there is no offer', () => {
    const p = publicPremiumPrice(plan, '1m', now);
    expect(p.price).toBe(399);
    expect(p.discountPercent).toBe(0);
    expect(p.endsLabel).toBe('');
  });
});
