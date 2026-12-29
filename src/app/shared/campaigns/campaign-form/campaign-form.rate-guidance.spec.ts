import { CampaignFormComponent } from './campaign-form.component';

/**
 * Host guidance on rates (2026-12-28): the usual range under each content-type
 * price, and "above your offer" on creators whose starting rate is higher.
 * Tested on the methods alone (the full form needs many services).
 */
describe('CampaignFormComponent — rate guidance for the host', () => {
  const table: any = {
    Starter: { reel: { min: 50, max: 150 }, video: { min: 90, max: 270 }, story: { min: 50, max: 60 } },
    Nano: { reel: { min: 150, max: 500 }, video: { min: 270, max: 900 }, story: { min: 60, max: 200 } },
    Micro: { reel: { min: 500, max: 3000 }, video: { min: 900, max: 5400 }, story: { min: 200, max: 1200 } },
  };
  const make = (opts: { perContent: boolean; tier?: string; price?: number; deliverables?: any[] }) => {
    const c: any = Object.create(CampaignFormComponent.prototype);
    Object.defineProperty(c, 'isPerContentPricingFlow', { get: () => opts.perContent });
    c.rateRanges = table;
    c.platformDeliverables = opts.deliverables || [];
    const values: any = { minInfluencerTier: opts.tier || '', pricePerInfluencer: opts.price || 0 };
    c.form = { get: (k: string) => ({ value: values[k] }) };
    return c;
  };
  const creator = (rates: Array<[string, number]>, platform = 'Instagram') => ({
    socialMedia: [{ platform, contentTypes: rates.map(([name, price]) => ({ name, price, enabled: true })) }],
  });

  it('shows the usual range for the chosen tier, or the common tiers', () => {
    expect(make({ perContent: true, tier: 'Nano (101-1,000)' }).usualRateHint('Reel')).toBe('Usual for Nano creators: ₹150–₹500');
    expect(make({ perContent: true }).usualRateHint('Reel')).toBe('Usual: Starter ₹50–₹150 · Nano ₹150–₹500 · Micro ₹500–₹3,000');
    expect(make({ perContent: true, tier: 'Nano' }).usualRateHint('Photo post')).toBeNull();
  });

  it('marks creators whose rate for an offered content type is above the offer', () => {
    const c = make({
      perContent: true,
      deliverables: [{ platform: 'Instagram', contentTypes: [{ name: 'Reel', enabled: true, price: 75 }] }],
    });
    expect(c.aboveOfferBadge(creator([['Reel', 100]]))).toBe('Reel ₹100 · above your offer');
    expect(c.aboveOfferBadge(creator([['Reel', 75]]))).toBeNull();
    expect(c.aboveOfferBadge(creator([['Reel', 500]], 'YouTube'))).toBeNull(); // other platform
  });

  it('without per-content prices, compares their lowest rate with the price per participant', () => {
    const c = make({ perContent: false, price: 49 });
    expect(c.aboveOfferBadge(creator([['Reel', 100], ['Story (24h)', 60]]))).toBe('Starting ₹60 · above your offer');
    expect(make({ perContent: false, price: 60 }).aboveOfferBadge(creator([['Story (24h)', 60]]))).toBeNull();
  });
});
