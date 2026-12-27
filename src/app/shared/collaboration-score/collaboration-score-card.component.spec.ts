import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { of } from 'rxjs';
import { CollaborationScoreApiService } from '../../services/collaboration-score-api.service';
import { ToastService } from '../toast/toast.service';
import { AnalyticsService } from '../../core/analytics.service';
import { CollaborationScoreCardComponent } from './collaboration-score-card.component';

// A parent that already fetched connections (CreatorScoreCenterComponent,
// which also needs them for its own Platform Status section) should be able
// to pass them straight through via [initialConnections] instead of this
// component re-fetching the exact same data itself.
describe('CollaborationScoreCardComponent — connections passthrough', () => {
  let apiSpy: jasmine.SpyObj<CollaborationScoreApiService>;

  beforeEach(async () => {
    apiSpy = jasmine.createSpyObj<CollaborationScoreApiService>('CollaborationScoreApiService', [
      'getConnections',
      'getPlatformFlags',
      'getAuditHistory',
    ]);
    apiSpy.getConnections.and.returnValue(of({ instagram: null, facebook: null }));
    apiSpy.getPlatformFlags.and.returnValue(
      of({ platformsEnabled: { instagram: true, facebook: true, youtube: true, linkedin: true }, connectAvailable: { instagram: true, facebook: true } }),
    );
    apiSpy.getAuditHistory.and.returnValue(of({ history: [] }));

    await TestBed.configureTestingModule({
      imports: [CollaborationScoreCardComponent],
      providers: [
        { provide: CollaborationScoreApiService, useValue: apiSpy },
        { provide: ToastService, useValue: jasmine.createSpyObj('ToastService', ['success', 'error', 'warning']) },
        {
          provide: AnalyticsService,
          useValue: jasmine.createSpyObj('AnalyticsService', [
            'trackCollabReanalyzeClicked',
            'trackCollabPaymentStarted',
            'trackCollabPaymentSuccess',
            'trackCollabPaymentFailed',
          ]),
        },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: { get: () => null } } } },
        { provide: PLATFORM_ID, useValue: 'browser' },
      ],
    }).compileComponents();
  });

  it('does not self-fetch connections when a parent binds [initialConnections]', () => {
    // A bare TestBed.createComponent() with no host template never fires
    // ngOnChanges from a direct property assignment — call it explicitly,
    // exactly as Angular itself would for a real [initialConnections]
    // binding, which always fires before ngOnInit.
    const fixture = TestBed.createComponent(CollaborationScoreCardComponent);
    fixture.componentInstance.initialConnections = { instagram: { handle: 'x', followersCount: 1, connectedAt: '2026-01-01' }, facebook: null };
    fixture.componentInstance.ngOnChanges({
      initialConnections: {
        previousValue: undefined,
        currentValue: fixture.componentInstance.initialConnections,
        firstChange: true,
        isFirstChange: () => true,
      },
    } as any);
    fixture.detectChanges();

    expect(apiSpy.getConnections).not.toHaveBeenCalled();
    expect(fixture.componentInstance.connections.instagram?.handle).toBe('x');
  });

  it('adopts a later-arriving value if the parent binds [initialConnections] before its own fetch resolves', () => {
    const fixture = TestBed.createComponent(CollaborationScoreCardComponent);
    // Simulates the real-world case: the parent's own getConnections() call
    // is still in flight when this component first renders (bound to null,
    // but bound nonetheless — ngOnChanges fires either way, before ngOnInit).
    fixture.componentInstance.initialConnections = null;
    fixture.componentInstance.ngOnChanges({
      initialConnections: {
        previousValue: undefined,
        currentValue: null,
        firstChange: true,
        isFirstChange: () => true,
      },
    } as any);
    fixture.detectChanges();

    expect(apiSpy.getConnections).not.toHaveBeenCalled();

    fixture.componentInstance.initialConnections = { instagram: { handle: 'later', followersCount: 5, connectedAt: '2026-01-02' }, facebook: null };
    fixture.componentInstance.ngOnChanges({
      initialConnections: {
        previousValue: null,
        currentValue: fixture.componentInstance.initialConnections,
        firstChange: false,
        isFirstChange: () => false,
      },
    } as any);

    expect(fixture.componentInstance.connections.instagram?.handle).toBe('later');
    expect(apiSpy.getConnections).not.toHaveBeenCalled();
  });

  it('still self-fetches connections for any consumer that does not bind [initialConnections] (backward compatible)', () => {
    const fixture = TestBed.createComponent(CollaborationScoreCardComponent);
    fixture.detectChanges();

    expect(apiSpy.getConnections).toHaveBeenCalled();
  });
  describe('breakdown and next step', () => {
    const audit = (extra: any = {}) => ({
      userId: 'u1',
      collaborationScore: 47,
      profileCompletenessScore: 85,
      contentQualityScore: 28,
      postingConsistencyScore: 19,
      professionalBrandingScore: 78,
      campaignReadinessScore: 40,
      platformsCollected: [{ platform: 'Instagram', confidence: 95 }],
      ...extra,
    });

    it('rounds points, sorts each group by points to gain, and attaches the steps for each part', () => {
      const c = TestBed.createComponent(CollaborationScoreCardComponent).componentInstance;
      c.audit = audit({ nextSteps: [{ part: 'postingConsistency', actions: ['YouTube: your last post was 90 days ago.'] }] }) as any;
      const platform = c.breakdownRows('Platform');
      expect(platform.map((r) => r.label)).toEqual(['Content Quality', 'Posting Consistency']);
      expect(platform[0]).toEqual(jasmine.objectContaining({ earned: 7, possible: 18, actions: [] }));
      expect(platform[1]).toEqual(jasmine.objectContaining({ earned: 4, possible: 16, actions: ['YouTube: your last post was 90 days ago.'] }));
      expect(c.groupTotal('Profile').earned).toBe(36);
      // The biggest gain with something to do.
      expect(c.nextStep?.label).toBe('Posting Consistency');
    });

    it('falls back to a general line per part for scores made before per-part steps', () => {
      const c = TestBed.createComponent(CollaborationScoreCardComponent).componentInstance;
      c.audit = audit() as any;
      expect(c.breakdownRows('Profile')[0]).toEqual(
        jasmine.objectContaining({ label: 'Campaign Readiness', possible: 12, actions: [jasmine.stringMatching(/^Complete what campaigns need/)] }),
      );
      expect(c.nextStep?.label).toBe('Content Quality');
      expect(c.isProfilePart('campaignReadiness')).toBeTrue();
      expect(c.isProfilePart('contentQuality')).toBeFalse();
    });

    it('offers Connect only for a platform that can be connected and is not', () => {
      const c = TestBed.createComponent(CollaborationScoreCardComponent).componentInstance;
      expect(c.connectTargetFor('Connect Facebook so we can measure your real engagement.')).toBe('facebook');
      c.connections = { instagram: null, facebook: { handle: 'x' } as any };
      expect(c.connectTargetFor('Connect Facebook so we can measure your real engagement.')).toBeNull();
      expect(c.connectTargetFor('Add a clear profile photo of yourself.')).toBeNull();
    });
  });
});
