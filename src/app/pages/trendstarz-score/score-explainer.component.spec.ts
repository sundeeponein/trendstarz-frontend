import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DEFAULT_SCORE_WEIGHTS } from '../../services/collaboration-score-ui-utils.service';
import { scoreExample, ScoreExampleInput } from './score-example.util';
import { ScoreExplainerComponent } from './score-explainer.component';

describe('scoreExample', () => {
  const base: ScoreExampleInput = {
    platform: 'Instagram', audience: 8000, interactions: 300, rhythm: 80, completion: 60,
    photo: true, bio: true, categories: true, prices: false, approved: true,
  };
  const content = (over: Partial<ScoreExampleInput>) => scoreExample({ ...base, ...over }, DEFAULT_SCORE_WEIGHTS).parts[0].value;

  it('adds the five parts up with their weights and gives the matching tip', () => {
    const r = scoreExample(base, DEFAULT_SCORE_WEIGHTS);
    expect(r.ratePercent).toBe(3.75);
    expect(r.parts.map((p) => p.value)).toEqual([80, 80, 78, 100, 60]);
    expect(r.total).toBe(81);
    expect(r.tips).toEqual(['Complete your profile: photo, bio, location and payout details.']);
  });

  it('uses the same engagement limits as the real score', () => {
    expect(content({ interactions: 479 })).toBe(80);
    expect(content({ interactions: 480 })).toBe(100);
    expect(content({ interactions: 39 })).toBe(20);
    expect(content({ platform: 'Facebook', interactions: 240 })).toBe(100);
    expect(content({ platform: 'YouTube', interactions: 300 })).toBe(60);
    expect(content({ audience: 50, interactions: 20 })).toBe(60);
    expect(content({ audience: 0 })).toBe(30);
  });

  it('survives emptied fields', () => {
    expect(Number.isFinite(scoreExample({ ...base, audience: null as any, interactions: null as any }, DEFAULT_SCORE_WEIGHTS).total)).toBeTrue();
  });
});

describe('ScoreExplainerComponent', () => {
  function create(inputs: Record<string, unknown> = {}) {
    TestBed.configureTestingModule({ imports: [ScoreExplainerComponent], providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(ScoreExplainerComponent);
    Object.entries(inputs).forEach(([k, v]) => fixture.componentRef.setInput(k, v));
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('switches between the creator and brand views', () => {
    const { fixture, el } = create();
    const [, brands] = Array.from(el.querySelectorAll<HTMLButtonElement>('.sx-switch button'));
    expect(el.querySelector<HTMLElement>('#sx-brands')!.hidden).toBeTrue();
    brands.click();
    fixture.detectChanges();
    expect(el.querySelector<HTMLElement>('#sx-brands')!.hidden).toBeFalse();
    expect(el.querySelector<HTMLElement>('#sx-creators')!.hidden).toBeTrue();
  });

  it('says "not AI" only when the live setting is off', () => {
    const text = (aiInUse: boolean | null) => {
      TestBed.resetTestingModule();
      return create({ aiInUse }).el.textContent || '';
    };
    expect(text(false)).toContain('fixed rules, not AI');
    for (const v of [null, true]) {
      expect(text(v)).not.toContain('not AI.');
      expect(text(v)).not.toContain('without AI');
    }
    expect(text(true)).toContain('can also include an AI review');
  });

  it('shows "coming soon" only for platforms that cannot connect yet', () => {
    expect(create({ connectAvailable: { instagram: true, facebook: false } }).el.textContent).toContain('Facebook connection is coming soon.');
    TestBed.resetTestingModule();
    expect(create({ connectAvailable: { instagram: true, facebook: true } }).el.textContent).not.toContain('coming soon');
  });
});
