import { TestBed } from '@angular/core/testing';
import { SocialPlatformFieldComponent } from './social-platform-field.component';

describe('SocialPlatformFieldComponent — usual rate range hint (2026-11-15)', () => {
  let component: SocialPlatformFieldComponent;
  const table = {
    Starter: { reel: { min: 50, max: 150 }, video: { min: 90, max: 270 }, story: { min: 50, max: 60 } },
    Macro: { reel: { min: 10000, max: 40000 }, video: { min: 18000, max: 72000 }, story: { min: 4000, max: 16000 } },
    'Mega / Celebrity': { reel: { min: 40000, max: null }, video: { min: 72000, max: null }, story: { min: 16000, max: null } },
  };

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [SocialPlatformFieldComponent] });
    component = TestBed.createComponent(SocialPlatformFieldComponent).componentInstance;
    component.rateRanges = table as any;
    component.form = { tier: 'Starter', contentTypes: { Reel: { selected: true, price: 50 } } } as any;
  });

  it('maps content types to the range of the selected tier', () => {
    expect(component.rateRangeFor('Instagram Story')).toEqual({ min: 50, max: 60 });
    expect(component.rateRangeFor('Reel')).toEqual({ min: 50, max: 150 });
    expect(component.rateRangeFor('Shorts')).toEqual({ min: 50, max: 150 });
    expect(component.rateRangeFor('YouTube Dedicated Video')).toEqual({ min: 90, max: 270 });
    expect(component.rateRangeFor('Carousel Post')).toBeNull();
  });

  it('follows the dropdown straight away (before saving), whatever the label suffix', () => {
    component.form.tier = 'Macro (100,001-1,000,000)';
    expect(component.rateRangeFor('Reel')).toEqual({ min: 10000, max: 40000 });
    expect(component.rangeText(component.rateRangeFor('Reel')!)).toBe('₹10,000–₹40,000');
    component.form.tier = 'Mega / Celebrity';
    expect(component.rangeText(component.rateRangeFor('Reel')!)).toBe('₹40,000+');
  });

  it('a checked YouTube channel uses the checked tier, not the one typed', () => {
    component.form.tier = 'Macro';
    component.youtubeCheck = { tier: 'Starter', subscribers: 27, status: 'please_update' } as any;
    expect(component.rateRangeFor('Video')).toEqual({ min: 90, max: 270 });
    expect(component.rangeFromCheckedTier).toBeTrue();
    // A channel we couldn't match to them doesn't decide anything.
    component.youtubeCheck = { tier: 'Starter', subscribers: 27, status: 'check_handle' } as any;
    expect(component.rateRangeFor('Video')).toEqual({ min: 18000, max: 72000 });
  });

  it('warns only when a changed price would wait for approval, using the approval tier', () => {
    component.form.tier = 'Macro'; // picked, not verified
    component.approvalTier = 'Starter';
    component.savedRates = { Reel: 50 };
    component.form.contentTypes['Reel'].price = 150;
    expect(component.needsApproval('Reel')).toBeFalse(); // top of Starter range
    expect(component.approvalTierDiffers).toBeTrue();
    component.form.contentTypes['Reel'].price = 10000;
    expect(component.needsApproval('Reel')).toBeTrue();
    expect(component.approvalNote('Reel')).toBe(
      'Above the usual range for Starter (₹50–₹150). Brands will see it after TrendStarz approves it; until then they see ₹50.',
    );
    // A new rate (nothing saved) stays hidden meanwhile.
    component.savedRates = {};
    expect(component.approvalNote('Reel')).toContain('until then this rate stays hidden');
  });

  it('shows one rate message at a time as the creator types', () => {
    component.form.tier = 'Macro (100,001-1,000,000)'; // picked, not verified
    component.approvalTier = 'Starter';
    component.savedRates = {};
    const reel = component.form.contentTypes['Reel'];
    reel.price = '';
    expect(component.rateHint('Reel')).toEqual({ kind: 'info', text: 'Macro creators usually charge ₹10,000–₹40,000 for this' });
    reel.price = 5;
    expect(component.rateHint('Reel')).toEqual({ kind: 'error', text: 'Minimum ₹50' });
    reel.price = 120;
    expect(component.rateHint('Reel')).toEqual({ kind: 'ok', text: 'Brands will see this straight away' });
    reel.price = 151;
    expect(component.rateHint('Reel')).toEqual({ kind: 'wait', text: 'Above ₹150: brands will see this once TrendStarz approves it.' });
    component.savedRates = { Reel: 100 };
    expect(component.rateHint('Reel')!.text).toContain('Until then they see ₹100.');
    expect(component.unverifiedTierNote).toContain("Your Macro tier isn't verified yet");
    // Verified tier: no top note, only the usual range once a price is typed.
    component.approvalTier = 'Macro';
    reel.price = 20000;
    expect(component.unverifiedTierNote).toBeNull();
    expect(component.rateHint('Reel')!.kind).toBe('info');
    reel.selected = false;
    expect(component.rateHint('Reel')).toBeNull();
  });

  it('untouched or lowered prices above the range never need approval', () => {
    component.approvalTier = 'Starter';
    component.savedRates = { Reel: 500 };
    component.form.contentTypes['Reel'].price = 500;
    expect(component.needsApproval('Reel')).toBeFalse();
    component.form.contentTypes['Reel'].price = 400;
    expect(component.needsApproval('Reel')).toBeFalse();
    component.rateRanges = null;
    expect(component.rateRangeFor('Reel')).toBeNull();
  });
  it('suggests the tier of a connected account\'s verified followers, and applies it on request', () => {
    component.form.tier = 'Micro (1,001-10,000)';
    expect(component.suggestedTier).toBeNull(); // nothing connected
    component.connection = { handle: 'DearChef', followersCount: 448 } as any;
    expect(component.suggestedTier).toBe('Nano');
    component.useSuggestedTier();
    expect(component.form.tier).toBe('Nano');
    expect(component.suggestedTier).toBeNull(); // already matches
    component.form.tier = 'Micro';
    component.readonly = true;
    expect(component.suggestedTier).toBeNull();
  });
});
