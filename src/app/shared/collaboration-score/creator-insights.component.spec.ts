import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { CollaborationScoreApiService } from '../../services/collaboration-score-api.service';
import { CreatorInsightsComponent } from './creator-insights.component';

describe('CreatorInsightsComponent', () => {
  function render(res: any) {
    TestBed.configureTestingModule({
      imports: [CreatorInsightsComponent],
      providers: [{ provide: CollaborationScoreApiService, useValue: { getMyInsights: () => of(res) } }],
    });
    const f = TestBed.createComponent(CreatorInsightsComponent);
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  }

  it('shows reach, views, follower change and best post for a connected account', () => {
    const el = render({
      enabled: true,
      platforms: [{
        platform: 'instagram', status: 'ok', reason: '', checkedAt: '2026-12-25T16:30:00Z',
        followers: 18520, followerChange: { change: 320, since: '2026-11-27T16:30:00Z' },
        avgReachPerPost: 4200, postsMeasured: 11, reach30d: 50000, views30d: 61000,
        bestPost: { kind: 'REELS', postedAt: '2026-12-12T10:00:00Z', reach: 9800, permalink: 'https://instagram.com/p/1' },
      }],
    });
    const text = el.textContent || '';
    expect(text).toContain('Your insights');
    expect(text).toContain('4,200 people');
    expect(text).toContain('61,000');
    expect(text).toContain('+320 since');
    expect(text).toContain('Reel');
    expect(text).toContain("They don't change your TrendScore");
  });

  it('explains when insights are not allowed', () => {
    const el = render({ enabled: true, platforms: [{ platform: 'facebook', status: 'unavailable', reason: 'no_permission', checkedAt: null, followers: null, followerChange: null, avgReachPerPost: null, postsMeasured: 0, reach30d: null, views30d: null, bestPost: null }] });
    expect(el.textContent).toContain('allow insights when asked');
  });

  it('hides a best post that reached no one', () => {
    const el = render({ enabled: true, platforms: [{ platform: 'facebook', status: 'ok', reason: '', checkedAt: '2026-12-27T10:00:00Z', followers: 448, followerChange: null, avgReachPerPost: 0, postsMeasured: 12, reach30d: 0, views30d: 0, bestPost: { kind: 'POST', postedAt: '2026-09-12T10:00:00Z', reach: 0, permalink: 'https://facebook.com/p/1' } }] });
    const text = el.textContent || '';
    expect(text).toContain('Facebook Page');
    expect(text).not.toContain('Best recent post');
  });

  it('shows the YouTube section from the public channel', () => {
    const el = render({ enabled: true, platforms: [{ platform: 'youtube', status: 'ok', reason: '', checkedAt: '2026-12-25T16:30:00Z', followers: 25000, followerChange: null, avgReachPerPost: 5000, postsMeasured: 9, reach30d: null, views30d: null, recentUploads: 3, bestPost: { kind: 'VIDEO', postedAt: '2026-12-20T10:00:00Z', reach: 9000, permalink: 'https://www.youtube.com/watch?v=a', title: 'My best video' } }] });
    const text = el.textContent || '';
    expect(text).toContain('YouTube');
    expect(text).toContain('from your public channel');
    expect(text).toContain('Average views per video');
    expect(text).toContain('5,000');
    expect(text).toContain('Videos in the last 30 days');
    expect(text).toContain('25,000');
    expect(text).toContain('My best video');
    expect(text).toContain('9,000 views');
  });

  it('renders nothing when there is nothing to show or the feature is off', () => {
    expect(render({ enabled: false, platforms: [{ platform: 'instagram', status: 'ok' }] }).textContent?.trim()).toBe('');
  });
  it('shows one platform at a time behind tabs when there are several', () => {
    const base = { status: 'ok', reason: '', checkedAt: null, followerChange: null, avgReachPerPost: 10, postsMeasured: 3, reach30d: null, views30d: null, bestPost: null };
    const el = render({ enabled: true, platforms: [{ ...base, platform: 'youtube', followers: 28 }, { ...base, platform: 'facebook', followers: 448 }] });
    const tabs = Array.from(el.querySelectorAll<HTMLButtonElement>('.ci-tab'));
    expect(tabs.map((t) => t.textContent!.trim())).toEqual(['YouTube', 'Facebook Page']);
    expect(el.querySelectorAll('.ci-platform').length).toBe(1);
    expect(el.textContent).toContain('28');
  });
});
