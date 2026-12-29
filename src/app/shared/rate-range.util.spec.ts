import { formatRateRange, rangeForTier, rangeKindFor, shortTierName, tierKey } from './rate-range.util';

describe('rate-range.util', () => {
  const table: any = {
    Nano: { reel: { min: 150, max: 500 }, video: { min: 270, max: 900 }, story: { min: 60, max: 200 } },
    'Mega / Celebrity': { reel: { min: 40000, max: null }, video: { min: 72000, max: null }, story: { min: 16000, max: null } },
  };

  it('finds the range for a tier label and content type', () => {
    expect(tierKey('Nano (101-1,000)')).toBe('nano');
    expect(rangeKindFor('Instagram Story')).toBe('story');
    expect(rangeKindFor('Shorts')).toBe('reel');
    expect(rangeKindFor('Photo post')).toBeNull();
    expect(rangeForTier(table, 'Nano (101-1,000)', 'Reel')).toEqual({ min: 150, max: 500 });
    expect(rangeForTier(table, 'Nano', 'Photo post')).toBeNull();
    expect(rangeForTier(null, 'Nano', 'Reel')).toBeNull();
  });

  it('formats ranges and tier names', () => {
    expect(formatRateRange({ min: 150, max: 500 })).toBe('₹150–₹500');
    expect(formatRateRange({ min: 40000, max: null })).toBe('₹40,000+');
    expect(shortTierName('Micro (1,001-10,000)')).toBe('Micro');
  });
});
