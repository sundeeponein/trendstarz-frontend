import { CommonModule, isPlatformBrowser } from '@angular/common';
import { ChangeDetectorRef, Component, EventEmitter, Inject, Input, NgZone, OnChanges, OnInit, Output, PLATFORM_ID, SimpleChanges } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import {
  CollaborationAudit,
  CollaborationAuditHistoryEntry,
  CollaborationScoreApiService,
  ScorePartKey,
  SocialConnections,
} from '../../services/collaboration-score-api.service';
import { SessionService } from '../../core/session.service';
import { CollaborationScoreUiUtilsService, ScoreConfidence, SubScoreRow } from '../../services/collaboration-score-ui-utils.service';
import { ToastService } from '../toast/toast.service';
import { AnalyticsService } from '../../core/analytics.service';
import { ScoreRingComponent } from './score-ring.component';
import { metaConnectErrorMessage, metaDisconnectMessage } from './meta-connect-messages';
import { PlatformSource } from '../../services/collaboration-score-api.service';
import { platformSourceChecked, platformSourceFollowers, platformSourceHint, platformSourceIcon, platformSourceLabel, platformSourceVerified } from './platform-source.util';

/** One platform as the Connected Platforms cards show it (built by the Score Center page). */
export interface ScorePlatformRow {
  platform: string;
  icon: string;
  status: 'Connected' | 'Not Connected' | 'Coming Soon';
  lastSyncedAt?: string | null;
  hasChanges?: boolean;
}

/** A breakdown row with what it earns now, what it could add, and what to do. */
export interface BreakdownRow {
  label: string;
  part: ScorePartKey;
  weight: string;
  value: number;
  earned: number;
  possible: number;
  noData: boolean;
  actions: string[];
}

const PART_BY_LABEL: Record<string, ScorePartKey> = {
  'Profile Completeness': 'profileCompleteness',
  'Content Quality': 'contentQuality',
  'Posting Consistency': 'postingConsistency',
  'Professional Branding': 'professionalBranding',
  'Campaign Readiness': 'campaignReadiness',
};

/** Older scores have no per-part steps: a general line per part instead. */
const FALLBACK_ACTION: Record<ScorePartKey, string> = {
  profileCompleteness: 'Fill in the missing details on your profile.',
  contentQuality: 'Post content that earns more likes and comments.',
  postingConsistency: 'Post on a steady schedule, at least once a week.',
  professionalBranding: 'Complete your photo, bio, categories and rates.',
  campaignReadiness: 'Complete what campaigns need: verified mobile, payout details and rates.',
};

@Component({
  selector: 'app-collaboration-score-card',
  standalone: true,
  imports: [CommonModule, ScoreRingComponent],
  templateUrl: './collaboration-score-card.component.html',
  styleUrls: ['./collaboration-score-card.component.scss'],
})
export class CollaborationScoreCardComponent implements OnInit, OnChanges {
  @Input() audit: CollaborationAudit | null = null;
  @Input() loading = false;
  @Input() reAnalyzing = false;
  /** TrendStarz admin-verification flag (profile.verifiedByTrendStarz) — real data, not derived from the audit. */
  @Input() verified = false;
  /**
   * Optional — lets a parent that already fetched connections (e.g.
   * CreatorScoreCenterComponent, which needs them for its own Platform
   * Status section) pass them straight through instead of this component
   * fetching them again itself. Falls back to its own fetch when omitted,
   * so every other existing consumer is unaffected.
   */
  @Input() initialConnections?: SocialConnections | null;
  /** Emitted for a free check (first, or the monthly one) — parent runs its existing runMyAudit() flow. */
  @Output() reAnalyze = new EventEmitter<void>();
  /** Emitted after a paid re-analysis completes — parent should replace its audit state with this. */
  @Output() auditRefreshed = new EventEmitter<CollaborationAudit>();
  /** After a successful disconnect — the parent reloads the score, platform cards and insights (the server deleted that data). */
  @Output() platformDisconnected = new EventEmitter<'instagram' | 'facebook'>();
  /** The page's platform rows (connection + sync state), shown as the Connected Platforms cards. */
  @Input() platformRows: ScorePlatformRow[] = [];
  @Input() syncing = false;
  /** Free Sync, owned by the page. */
  @Output() sync = new EventEmitter<void>();

  history: CollaborationAuditHistoryEntry[] = [];
  payingForReanalysis = false;
  paymentError = '';
  connections: SocialConnections = { instagram: null, facebook: null };
  connectingPlatform: 'instagram' | 'facebook' | null = null;
  disconnectingPlatform: 'instagram' | 'facebook' | null = null;
  // Optimistic default — flips to false once platform-flags confirms Meta
  // OAuth env vars aren't set (or the app hasn't passed Meta App Review), so
  // Connect buttons show "Coming Soon" instead of redirecting into a flow
  // that would fail. Existing connections still show their Disconnect button.
  connectAvailable = { instagram: true, facebook: true };
  // True the moment a parent binds [initialConnections] at all — even while
  // its own fetch is still resolving to null — so ngOnInit never starts a
  // redundant self-fetch racing against the parent's.
  private parentManagesConnections = false;

  constructor(
    public ui: CollaborationScoreUiUtilsService,
    private readonly api: CollaborationScoreApiService,
    private readonly route: ActivatedRoute,
    private readonly router: Router,
    private readonly toast: ToastService,
    private readonly analytics: AnalyticsService,
    private readonly ngZone: NgZone,
    private readonly cdr: ChangeDetectorRef,
    private readonly session: SessionService,
    @Inject(PLATFORM_ID) private readonly platformId: object,
  ) {}

  ngOnInit(): void {
    if (!this.parentManagesConnections) {
      this.loadConnections();
    }
    this.api.getPlatformFlags().subscribe({
      next: (res) => this.ngZone.run(() => {
        this.connectAvailable = res.connectAvailable;
        this.cdr.detectChanges();
      }),
      error: () => {},
    });

    const connectedPlatform = this.route.snapshot.queryParamMap.get('connected');
    const connectError = this.route.snapshot.queryParamMap.get('connectError');
    if (connectedPlatform) {
      this.toast.success(`${connectedPlatform === 'instagram' ? 'Instagram' : 'Facebook'} connected.`);
      this.clearConnectQueryParams();
    } else if (connectError) {
      const params = this.route.snapshot.queryParamMap;
      this.toast.error(metaConnectErrorMessage(connectError, { found: params.get('found'), expected: params.get('expected') }));
      this.clearConnectQueryParams();
    }
  }

  private clearConnectQueryParams(): void {
    this.router.navigate([], { queryParams: { connected: null, connectError: null, found: null, expected: null }, queryParamsHandling: 'merge' });
  }

  // HttpClient is configured with withFetch() (app.config.ts) — fetch()
  // promise continuations aren't always reliably re-entered into Angular's
  // zone, so state set in a plain .subscribe() callback can sit unrendered
  // until an unrelated zone-patched event (e.g. a click) forces a CD cycle.
  // Same workaround used elsewhere in this app — see
  // score-preview.component.ts.
  private loadConnections(): void {
    this.api.getConnections().subscribe({
      next: (res) => {
        this.ngZone.run(() => {
          this.connections = res;
          this.cdr.detectChanges();
        });
      },
      error: () => {},
    });
  }

  connectPlatform(platform: 'instagram' | 'facebook'): void {
    if (this.connectingPlatform) return;
    this.connectingPlatform = platform;
    this.api.getConnectUrl(platform).subscribe({
      next: (res) => {
        if (isPlatformBrowser(this.platformId) && res?.authorizationUrl) {
          window.location.href = res.authorizationUrl;
        } else {
          this.ngZone.run(() => {
            this.connectingPlatform = null;
            this.cdr.detectChanges();
          });
        }
      },
      error: () => {
        this.ngZone.run(() => {
          this.toast.error(`Could not start the ${platform === 'instagram' ? 'Instagram' : 'Facebook'} connection.`);
          this.connectingPlatform = null;
          this.cdr.detectChanges();
        });
      },
    });
  }

  canConnect(platform: string): boolean {
    return platform.toLowerCase() === 'facebook' ? this.connectAvailable.facebook : this.connectAvailable.instagram;
  }

  isConnected(platform: string): boolean {
    const key = platform.toLowerCase();
    return key === 'instagram' ? !!this.connections.instagram : key === 'facebook' ? !!this.connections.facebook : false;
  }

  onDisconnectPlatform(platform: 'instagram' | 'facebook'): void {
    if (this.disconnectingPlatform) return;
    const label = platform === 'instagram' ? 'Instagram' : 'Facebook';
    if (!confirm(`Disconnect ${label}? Future audits will use self-reported stats for this platform until you reconnect.`)) {
      return;
    }
    this.disconnectingPlatform = platform;
    this.api.disconnectPlatform(platform).subscribe({
      next: (res) => {
        this.ngZone.run(() => {
          this.connections = { ...this.connections, [platform]: null };
          this.disconnectingPlatform = null;
          this.toast.success(metaDisconnectMessage(label, res?.metaAccessRemoved));
          this.platformDisconnected.emit(platform);
          this.cdr.detectChanges();
        });
      },
      error: () => {
        this.ngZone.run(() => {
          this.disconnectingPlatform = null;
          this.toast.error(`Could not disconnect ${label}. Please try again.`);
          this.cdr.detectChanges();
        });
      },
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['initialConnections']) {
      this.parentManagesConnections = true;
      if (this.initialConnections) {
        this.connections = this.initialConnections;
      }
    }
    if (changes['audit'] && this.audit?.userId) {
      this.loadHistory(this.audit.userId);
    }
  }

  private loadHistory(userId: string): void {
    this.api.getAuditHistory(userId).subscribe({
      next: (res) => {
        this.ngZone.run(() => {
          this.history = res?.history || [];
          this.cdr.detectChanges();
        });
      },
      error: () => {
        this.ngZone.run(() => {
          this.history = [];
          this.cdr.detectChanges();
        });
      },
    });
  }

  // Delegated to CollaborationScoreUiUtilsService — single source of truth
  // shared with the admin detail page, so both always show identical
  // Score Breakdown numbers.
  get subScores(): SubScoreRow[] {
    return this.ui.subScores(this.audit);
  }

  get subScoresTotal(): number {
    return this.ui.subScoresTotal(this.subScores);
  }

  get hasSubScoreBreakdown(): boolean {
    return this.subScores.length > 0;
  }

  // Split so the template can show "based on your TrendStarz profile" vs.
  // "based on your connected platforms" as two clearly separate groups,
  // instead of one flat list a reader has to mentally sort themselves.
  get profileSubScores(): SubScoreRow[] {
    return this.subScores.filter((s) => s.group === 'Profile');
  }

  get platformSubScores(): SubScoreRow[] {
    return this.subScores.filter((s) => s.group === 'Platform');
  }

  get profileScoreSummary(): { earned: number; max: number } {
    return this.ui.subScoreGroupSummary(this.subScores, 'Profile');
  }

  get platformScoreSummary(): { earned: number; max: number } {
    return this.ui.subScoreGroupSummary(this.subScores, 'Platform');
  }

  get scoreConfidence(): ScoreConfidence | null {
    return this.ui.scoreConfidence(this.audit);
  }

  get lastAnalysisDateTime(): string {
    return this.ui.lastAnalysisDateTime(this.audit);
  }

  /** Points still needed to cross the TrendStarz Recommended threshold; null once recommended or unknown. */
  get pointsToRecommended(): number | null {
    if (!this.audit || this.audit.trendstarzRecommended) return null;
    const min = this.audit.trendstarzRecommendedMinScore;
    if (min == null) return null;
    const gap = min - this.audit.collaborationScore;
    return gap > 0 ? gap : null;
  }

  get lastAnalysisLabel(): string {
    return this.audit?.createdAt ? this.formatRelativeDay(this.audit.createdAt) : '';
  }

  /** The audit run before the current one — history[0] is the current run itself. */
  get previousEntry(): CollaborationAuditHistoryEntry | null {
    return this.history.length > 1 ? this.history[1] : null;
  }

  get previousAnalysisLabel(): string | null {
    return this.previousEntry ? this.formatRelativeDay(this.previousEntry.createdAt) : null;
  }

  get scoreDelta(): number | null {
    return this.history.length > 0 ? this.history[0].scoreDelta : null;
  }

  private formatRelativeDay(iso: string): string {
    const days = Math.floor((Date.now() - new Date(iso).getTime()) / (24 * 60 * 60 * 1000));
    if (days <= 0) return 'Today';
    if (days === 1) return '1 day ago';
    return `${days} days ago`;
  }

  get reanalyzeDisabled(): boolean {
    return this.loading || this.reAnalyzing || this.payingForReanalysis || this.audit?.canReanalyze === false;
  }

  /** A score exists and the next re-check isn't free: the click is the paid flow. */
  get isPaidReanalysis(): boolean {
    return this.audit != null && this.audit.reanalysisFree !== true;
  }

  get reanalyzeLabel(): string {
    if (this.payingForReanalysis) return 'Processing payment…';
    if (this.reAnalyzing) return 'Analyzing…';
    if (this.audit?.reanalysisFree === true) return 'Re-Analyze — Free';
    if (this.isPaidReanalysis && this.audit?.reanalysisFeeRupees != null) {
      return `Re-Analyze — ₹${this.audit.reanalysisFeeRupees}`;
    }
    return 'Re-Analyze';
  }

  get reanalyzeTooltip(): string {
    return this.reanalyzeSyncMessage;
  }

  /** Why Re-Analyze is locked: nothing changed since the last score. */
  get reanalyzeSyncMessage(): string {
    if (!this.audit || this.audit.canReanalyze !== false) return '';
    return 'Re-Analyze unlocks after you change something: make one of the improvements below, or sync your accounts to pick up new posts.';
  }

  /** What changed, so the creator knows a re-check will count it. */
  get reanalyzeChangesDetectedMessage(): string {
    if (!this.audit || !this.audit.hasChanges || this.audit.canReanalyze === false) return '';
    if (this.audit.profileChanged && this.audit.platformChanges) return 'Changes found on your profile and connected accounts.';
    if (this.audit.platformChanges) return 'Changes found on your connected accounts.';
    return 'Changes found on your profile.';
  }

  /** Free now, or when the next free check is and what an earlier one costs. */
  get freeCheckMessage(): string {
    if (!this.audit) return '';
    if (this.audit.reanalysisFree === true) return 'Your free check for this month is ready.';
    if (this.audit.nextFreeCheckAt) {
      const date = new Date(this.audit.nextFreeCheckAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
      const fee = this.audit.reanalysisFeeRupees != null ? ` for ₹${this.audit.reanalysisFeeRupees}` : '';
      return `Next free check on ${date}. Want it sooner? Re-check now${fee}.`;
    }
    return '';
  }

  /** Where this platform's figures came from (label, number, date). */
  sourceFor(platform: string): PlatformSource | null {
    return this.audit?.platformSources?.find((s) => s.platform === platform) ?? null;
  }
  sourceLabel(s: PlatformSource): string { return platformSourceLabel(s, 'creator'); }
  sourceHint(s: PlatformSource): string { return platformSourceHint(s, 'creator'); }
  sourceIcon(s: PlatformSource): string { return platformSourceIcon(s); }
  sourceVerified(s: PlatformSource): boolean { return platformSourceVerified(s); }
  sourceDetail(s: PlatformSource): string {
    return [platformSourceFollowers(s), platformSourceChecked(s)].filter(Boolean).join(' · ');
  }

  // ── Redesigned layout helpers ─────────────────────────────────────────

  readonly breakdownGroups: Array<{ key: 'Profile' | 'Platform'; title: string; sub: string }> = [
    { key: 'Profile', title: 'TrendStarz profile', sub: 'Based on your profile. Not affected by connected platforms.' },
    { key: 'Platform', title: 'Platform performance', sub: 'Based only on your connected social platforms.' },
  ];

  isProfilePart(part: ScorePartKey): boolean {
    return part === 'profileCompleteness' || part === 'professionalBranding' || part === 'campaignReadiness';
  }

  /** The card's badge: how verified the scored data is, else the connection state. */
  platformBadge(row: ScorePlatformRow): string {
    const c = this.collectedFor(row.platform);
    if (c && row.status !== 'Coming Soon') return `${c.confidence}% ${this.ui.confidenceLabel(c.confidence)}`;
    if (row.platform === 'YouTube' && row.status === 'Not Connected') return 'No link';
    return row.status;
  }

  platformBadgeClass(row: ScorePlatformRow): string {
    const c = this.collectedFor(row.platform);
    if (row.status === 'Coming Soon') return 'sc-badge--soon';
    if (c && c.confidence >= 90) return 'sc-badge--ok';
    if (c && c.confidence > 0) return 'sc-badge--beta';
    return 'sc-badge--off';
  }

  platformEmptyText(row: ScorePlatformRow): string {
    if (row.status === 'Coming Soon') {
      return row.platform === 'LinkedIn'
        ? 'LinkedIn analytics are on the way.'
        : "We're finishing verification with Meta. Connecting will be available soon.";
    }
    if (row.status === 'Connected') return 'Included from your next score.';
    if (row.platform === 'YouTube') return 'Add your YouTube channel link to your profile to include it.';
    return `Connect ${row.platform} to measure your real engagement and posting.`;
  }

  /** Rows of one group, biggest possible gain first, each with what to do. */
  breakdownRows(group: 'Profile' | 'Platform'): BreakdownRow[] {
    const steps = this.audit?.nextSteps;
    return this.subScores
      .filter((s) => s.group === group)
      .map((s) => {
        const part = PART_BY_LABEL[s.label];
        const weight = parseFloat(s.weight) || 0;
        const possible = Math.round(((100 - s.value) * weight) / 100);
        const fromRules = steps?.find((x) => x.part === part)?.actions || [];
        // Scores made before per-part steps existed have none at all: a general line instead.
        const actions = fromRules.length ? fromRules : !steps?.length && !s.noData && possible > 0 ? [FALLBACK_ACTION[part]] : [];
        return { label: s.label, part, weight: s.weight, value: s.value, earned: Math.round(s.contribution), possible, noData: !!s.noData, actions };
      })
      .sort((a, b) => b.possible - a.possible);
  }

  groupTotal(group: 'Profile' | 'Platform'): { earned: number; max: number } {
    const s = this.ui.subScoreGroupSummary(this.subScores, group);
    return { earned: Math.round(s.earned), max: Math.round(s.max) };
  }

  /** The single most valuable thing to do now: the largest gain that has an action. */
  get nextStep(): BreakdownRow | null {
    const rows = [...this.breakdownRows('Profile'), ...this.breakdownRows('Platform')]
      .filter((r) => r.possible > 0 && r.actions.length)
      .sort((a, b) => b.possible - a.possible);
    return rows[0] || null;
  }

  /** Which platform a "Connect …" action names, if any. */
  connectTargetFor(action: string): 'instagram' | 'facebook' | null {
    const m = /^Connect (Instagram|Facebook)\b/.exec(action || '');
    if (!m) return null;
    const p = m[1].toLowerCase() as 'instagram' | 'facebook';
    return !this.isConnected(p) && this.canConnect(p) ? p : null;
  }

  /** Where the creator fixes profile-side items. */
  get profileEditLink(): string {
    const role = String(this.session.getUser()?.role || '').toLowerCase();
    return role === 'photographer' ? '/photographer-profile' : '/influencer-profile';
  }

  goToProfile(): void {
    this.router.navigate([this.profileEditLink]);
  }

  /** What would make the score's data more trustworthy, in one line. */
  get confidenceHint(): string {
    const c = this.scoreConfidence;
    if (!c) return '';
    if (c.level === 'High') return 'Your score is based on verified data from your accounts.';
    const missing = (['instagram', 'facebook'] as const).filter((p) => !this.isConnected(p) && this.canConnect(p));
    if (missing.length) return `Connect ${missing.map((p) => (p === 'instagram' ? 'Instagram' : 'Facebook')).join(' or ')} to base your score on verified data.`;
    return 'More recent posts on your accounts make your score more reliable.';
  }

  /** Audit data for one platform card (null when that platform wasn't scored). */
  collectedFor(platform: string) {
    return this.audit?.platformsCollected?.find((p) => p.platform.toLowerCase() === platform.toLowerCase()) ?? null;
  }

  isMetaPlatform(platform: string): platform is 'Instagram' | 'Facebook' {
    return platform === 'Instagram' || platform === 'Facebook';
  }

  metaKey(platform: string): 'instagram' | 'facebook' {
    return platform.toLowerCase() === 'facebook' ? 'facebook' : 'instagram';
  }

  get nextFreeCheckLabel(): string {
    if (!this.audit) return '';
    if (this.audit.reanalysisFree === true) return 'Available now';
    if (!this.audit.nextFreeCheckAt) return '';
    return new Date(this.audit.nextFreeCheckAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  onSyncClick(): void {
    if (!this.syncing) this.sync.emit();
  }

  platformIcon(platform: string): string {
    const key = platform.toLowerCase();
    if (key === 'instagram') return 'bi-instagram';
    if (key === 'youtube') return 'bi-youtube';
    if (key === 'facebook') return 'bi-facebook';
    if (key === 'linkedin') return 'bi-linkedin';
    return 'bi-globe';
  }

  onReAnalyzeClick(): void {
    if (this.reanalyzeDisabled) return;
    if (!this.audit || this.audit.reanalysisFree === true) {
      // Free check (first, or this month's) — parent-owned flow, no payment.
      this.reAnalyze.emit();
      return;
    }
    this.analytics.trackCollabReanalyzeClicked();
    this.startPaidReanalysis();
  }

  private async ensureRazorpayLoaded(): Promise<boolean> {
    if (!isPlatformBrowser(this.platformId)) return false;
    if ((window as any).Razorpay) return true;
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('Failed to load Razorpay checkout script'));
      document.body.appendChild(script);
    });
    return !!(window as any).Razorpay;
  }

  private async startPaidReanalysis(): Promise<void> {
    this.payingForReanalysis = true;
    this.paymentError = '';
    try {
      const orderRes = await firstValueFrom(this.api.createReanalysisOrder());
      const order = orderRes?.order;
      if (!order?.orderId || !order?.keyId) {
        this.ngZone.run(() => {
          this.paymentError = 'Failed to initialize payment. Please try again.';
          this.cdr.detectChanges();
        });
        return;
      }

      const loaded = await this.ensureRazorpayLoaded();
      if (!loaded) {
        this.ngZone.run(() => {
          this.paymentError = 'Failed to load Razorpay checkout.';
          this.cdr.detectChanges();
        });
        return;
      }

      this.analytics.trackCollabPaymentStarted();
      await new Promise<void>((resolve, reject) => {
        const rz = new (window as any).Razorpay({
          key: order.keyId,
          amount: order.amount,
          currency: order.currency || 'INR',
          name: 'TrendStarz',
          description: 'TrendScore re-analysis',
          order_id: order.orderId,
          handler: async (resp: any) => {
            try {
              const updated = await firstValueFrom(
                this.api.verifyReanalysisPayment({
                  orderId: resp?.razorpay_order_id,
                  paymentId: resp?.razorpay_payment_id,
                  signature: resp?.razorpay_signature,
                }),
              );
              this.analytics.trackCollabPaymentSuccess();
              this.ngZone.run(() => {
                this.auditRefreshed.emit(updated);
                this.cdr.detectChanges();
              });
              resolve();
            } catch (e: any) {
              reject(new Error(e?.error?.message || 'Payment verification failed'));
            }
          },
          modal: { ondismiss: () => reject(new Error('Payment cancelled.')) },
          theme: { color: '#4338ca' },
        });
        rz.open();
      });
    } catch (err: any) {
      this.ngZone.run(() => {
        this.paymentError = err?.message || err?.error?.message || 'Payment failed. Please try again.';
        this.analytics.trackCollabPaymentFailed({ reason: this.paymentError });
        this.cdr.detectChanges();
      });
    } finally {
      this.ngZone.run(() => {
        this.payingForReanalysis = false;
        this.cdr.detectChanges();
      });
    }
  }
}
