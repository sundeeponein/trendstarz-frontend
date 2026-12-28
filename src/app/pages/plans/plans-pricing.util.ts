import { Plan } from '../../shared/plans.service';

export interface PublicPrice {
  /** Standard price for the period. */
  standard: number;
  /** After a discount open to everyone (same as standard when none). */
  price: number;
  discountPercent: number;
  /** Standing bonus months open to everyone (not the targeted founder bonus). */
  bonusMonths: number;
  baseMonths: number;
  period: string;
  /** "10 Nov" while a discount has an end date. */
  endsLabel: string;
}

const KEYS = {
  '1m': { price: 'monthly', discount: 'discountMonthly', bonus: 'bonusMonthsMonthly', months: 1, period: 'month' },
  '3m': { price: 'quarterly', discount: 'discountQuarterly', bonus: 'bonusMonthsQuarterly', months: 3, period: '3 months' },
  '1y': { price: 'yearly', discount: 'discountYearly', bonus: 'bonusMonthsYearly', months: 12, period: 'year' },
} as const;

function offer(plan: Plan, key: string): number {
  const v = Number((plan.offers || []).find((o: any) => o?.key === key)?.value);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/**
 * Premium price for a period as anyone may see it: the standard price, any discount
 * and standing bonus months. Founder bonus months are audience-targeted, so they
 * are never shown publicly. Same rounding as the Premium page.
 */
export function publicPremiumPrice(plan: Plan, duration: keyof typeof KEYS, now: Date = new Date()): PublicPrice {
  const k = KEYS[duration];
  const standard = Number((plan.price as any)?.[k.price]) || 0;
  const discountPercent = offer(plan, k.discount);
  const price = Math.max(0, standard - Math.round(standard * (discountPercent / 100)));
  let endsLabel = '';
  const raw = (plan as any).founderOfferEndsAt;
  if (raw && discountPercent > 0) {
    const ends = new Date(raw);
    if (Number.isFinite(ends.getTime()) && ends.getTime() >= now.getTime()) {
      endsLabel = ends.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
    }
  }
  return { standard, price, discountPercent, bonusMonths: offer(plan, k.bonus), baseMonths: k.months, period: k.period, endsLabel };
}
