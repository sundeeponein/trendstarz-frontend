import { platformSourceChecked, platformSourceFollowers, platformSourceLabel, platformSourceVerified } from './platform-source.util';
import { PlatformSource } from '../../services/collaboration-score-api.service';

const src = (over: Partial<PlatformSource>): PlatformSource => ({
  platform: 'Instagram', source: 'connected', followers: null, checkedAt: null, ...over,
});

describe('platform-source.util', () => {
  it('labels each source for creators and brands', () => {
    expect(platformSourceLabel(src({}), 'brand')).toBe('Verified via login');
    expect(platformSourceLabel(src({ platform: 'YouTube', source: 'public' }), 'brand')).toBe('From the public channel');
    expect(platformSourceLabel(src({ source: 'self_reported' }), 'creator')).toBe('Typed in by you');
    expect(platformSourceLabel(src({ source: 'self_reported' }), 'brand')).toBe('Typed in by the creator');
  });

  it('shows only figures we read, shortened, with the right word', () => {
    expect(platformSourceFollowers(src({ followers: 18240 }))).toBe('18.2K followers');
    expect(platformSourceFollowers(src({ platform: 'YouTube', source: 'public', followers: 1250000 }))).toBe('1.3M subscribers');
    expect(platformSourceFollowers(src({ followers: 950 }))).toBe('950 followers');
    expect(platformSourceFollowers(src({ followers: null }))).toBe('');
  });

  it('dates the check in India time', () => {
    expect(platformSourceChecked(src({ checkedAt: '2026-12-19T20:00:00Z' }))).toBe('Checked 20 Dec 2026');
    expect(platformSourceChecked(src({ checkedAt: null }))).toBe('');
  });
});

describe('platform-source.util — admin ownership checks', () => {
  it('shows an admin-checked YouTube channel as verified', () => {
    const s = src({ platform: 'YouTube', source: 'public', ownershipVerified: true });
    expect(platformSourceLabel(s, 'brand')).toBe('Verified by TrendStarz');
    expect(platformSourceVerified(s)).toBe(true);
  });

  it('verifies the account but not typed-in figures', () => {
    const s = src({ platform: 'LinkedIn', source: 'self_reported', ownershipVerified: true });
    expect(platformSourceLabel(s, 'brand')).toBe('Account verified by TrendStarz · figures typed in by the creator');
    expect(platformSourceLabel(s, 'creator')).toBe('Account verified by TrendStarz · figures typed in by you');
    expect(platformSourceVerified(s)).toBe(false);
  });

  it('keeps an unchecked public channel unverified', () => {
    expect(platformSourceVerified(src({ platform: 'YouTube', source: 'public', ownershipVerified: false }))).toBe(false);
  });
});
