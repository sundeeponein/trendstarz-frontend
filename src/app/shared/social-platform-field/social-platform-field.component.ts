import { metaDisconnectMessage } from '../collaboration-score/meta-connect-messages';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { ChangeDetectorRef, Component, EventEmitter, Inject, Input, NgZone, OnInit, Output, PLATFORM_ID, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CollaborationScoreApiService, RateRange, RateRangeTable, SocialConnectionDetail } from '../../services/collaboration-score-api.service';
import { TierInfoService } from '../components/tier-info-modal/tier-info.service';
import { ToastService } from '../toast/toast.service';
import { buildSocialProfileUrl, normalizeSocialHandle, socialHandleExample, validateSocialHandle } from '../social-handle.util';
import { normalizeTierLabel, tierForFollowers, tierOptionsWithCurrent } from '../tiers.constants';
import { MINIMUM_RATE_RUPEES, RATE_LIMIT_FACTOR, isBelowMinimumRate } from '../rates.util';
import { YoutubeCheck } from '../youtube-check.util';
import { YoutubeCheckNoteComponent } from '../youtube-check-note.component';
import { RateReview } from '../rate-review.util';
import { RateReviewNoteComponent } from '../rate-review-note.component';

export interface SocialPlatformFieldForm {
  handle: string;
  followersCount: number | string;
  tier: string;
  contentTypes: { [contentTypeName: string]: { selected: boolean; price: number | string } };
}

/**
 * One platform's username/tier/content-rate row, shared by registration and
 * profile-edit. `form` is the same plain object those pages already keep in
 * `platformForms[platform._id]` — mutated in place via ngModel, so parent
 * components keep working with zero changes to their own state shape.
 */
/** "Starter (1–100)" / "Mega / Celebrity" → "starter" / "mega / celebrity" for matching tier names. */
function tierKey(raw: unknown): string {
  return String(raw ?? '').trim().replace(/\s*\([^)]*\)\s*$/, '').toLowerCase();
}

@Component({
  selector: 'app-social-platform-field',
  standalone: true,
  imports: [RateReviewNoteComponent, YoutubeCheckNoteComponent, CommonModule, FormsModule],
  templateUrl: './social-platform-field.component.html',
  styleUrls: ['./social-platform-field.component.scss'],
})
export class SocialPlatformFieldComponent implements OnInit {
  /** 3D-1d: rates below this are refused on save (shared/rates.util). */
  readonly minimumRate = MINIMUM_RATE_RUPEES;
  readonly isBelowMinimumRate = isBelowMinimumRate;

  @Input({ required: true }) platform: any;
  @Input({ required: true }) form!: SocialPlatformFieldForm;
  @Input() tiers: any[] = [];
  /** The creator's own checked YouTube count for this account, if any. */
  @Input() youtubeCheck: YoutubeCheck | null = null;
  /** Rates set before an admin/automatic tier change (review prompt), if any. */
  @Input() rateReview: RateReview | null = null;
  @Input() rateReviewBusy = false;
  @Output() confirmRates = new EventEmitter<string>();
  @Input() readonly = false;
  @Input() submitted = false;
  /** Registration stays manual-only (no JWT yet to OAuth with) — profile-edit sets this true. */
  @Input() allowConnect = false;
  /** True for instagram/facebook (Meta OAuth is live); false for youtube/linkedin (no Connect button). */
  @Input() supportsOAuth = false;
  @Input() showRemove = true;
  /**
   * Usual rate range per tier (server table, keyed by tier name) — shown to the
   * owner as "Usual range for your tier" (2026-11-15). Guidance only.
   */
  @Input() rateRanges: RateRangeTable | null = null;
  /**
   * The tier the server checks new prices against for this account (verified,
   * else checked YouTube, else Starter) — a raise or new rate above its range
   * waits for admin approval (2026-11-15).
   */
  @Input() approvalTier = 'Starter';
  /** Saved (brand-visible) prices by rate name — what brands keep seeing while a new price waits. */
  @Input() savedRates: Record<string, number> = {};

  /** Any manual field mutation — parent should call its own refreshStepCompletion(). */
  @Output() changed = new EventEmitter<void>();
  @Output() remove = new EventEmitter<void>();
  /** Fires after a successful connect/disconnect so the parent can refresh anything depending on it. */
  @Output() connectionChanged = new EventEmitter<void>();

  protected tierInfo = inject(TierInfoService);
  private readonly api = inject(CollaborationScoreApiService);
  private readonly toast = inject(ToastService);

  connection: SocialConnectionDetail | null = null;
  connecting = false;
  disconnecting = false;
  // Optimistic default — an admin disabling this platform's collector hides
  // the Connect option (never the manual handle/tier fields, which are just
  // profile data unrelated to the collector) for at most one round-trip.
  platformCollectorEnabled = true;
  // Optimistic default — flips to false once platform-flags confirms this
  // platform's keys aren't set, so
  // the Connect button shows "Coming Soon" instead of redirecting into a
  // flow that would fail.
  connectAvailable = true;

  constructor(
    @Inject(PLATFORM_ID) private readonly platformId: object,
    private readonly ngZone: NgZone,
    private readonly cdr: ChangeDetectorRef,
  ) {}

  ngOnInit(): void {
    if (this.allowConnect && this.supportsOAuth) {
      this.loadConnection();
      this.loadPlatformCollectorFlag();
    }
  }

  private get platformKey(): 'instagram' | 'facebook' {
    return String(this.platform?.name || '').toLowerCase() === 'facebook' ? 'facebook' : 'instagram';
  }

  // HttpClient is configured with withFetch() (app.config.ts) — fetch()
  // promise continuations aren't always reliably re-entered into Angular's
  // zone, so state set in a plain .subscribe() callback can sit unrendered
  // until an unrelated zone-patched event (e.g. a click) forces a CD cycle.
  // Same workaround used elsewhere in this app — see
  // collaboration-score-card.component.ts.
  private loadConnection(): void {
    this.api.getConnections().subscribe({
      next: (res) =>
        this.ngZone.run(() => {
          this.connection = res[this.platformKey] || null;
          this.cdr.detectChanges();
        }),
      error: () => {},
    });
  }

  private loadPlatformCollectorFlag(): void {
    this.api.getPlatformFlags().subscribe({
      next: (res) =>
        this.ngZone.run(() => {
          this.platformCollectorEnabled = res.platformsEnabled[this.platformKey];
          this.connectAvailable = res.connectAvailable[this.platformKey];
          this.cdr.detectChanges();
        }),
      error: () => {},
    });
  }

  onConnect(): void {
    if (this.connecting) return;
    this.connecting = true;
    this.api.getConnectUrl(this.platformKey).subscribe({
      next: (res) => {
        if (isPlatformBrowser(this.platformId) && res?.authorizationUrl) {
          window.location.href = res.authorizationUrl;
        } else {
          this.connecting = false;
        }
      },
      error: () => {
        this.toast.error(`Could not start the ${this.platform?.name || 'platform'} connection.`);
        this.connecting = false;
      },
    });
  }

  onDisconnect(): void {
    if (this.disconnecting) return;
    const name = this.platform?.name || 'this platform';
    if (!confirm(`Disconnect ${name}? Your saved username, tier, and rates stay as-is.`)) return;
    this.disconnecting = true;
    this.api.disconnectPlatform(this.platformKey).subscribe({
      next: (res) => {
        this.connection = null;
        this.disconnecting = false;
        this.toast.success(metaDisconnectMessage(name, res?.metaAccessRemoved));
        this.connectionChanged.emit();
      },
      error: () => {
        this.disconnecting = false;
        this.toast.error(`Could not disconnect ${name}. Please try again.`);
      },
    });
  }

  get handleExample(): string {
    return socialHandleExample(this.platform?.name || '');
  }

  get handleError(): string {
    if (!this.form) return 'Username is required.';
    return validateSocialHandle(this.form.handle, this.platform?.name || '') || '';
  }

  get profileUrl(): string {
    if (!this.form?.handle) return '';
    return buildSocialProfileUrl(this.platform?.name || '', this.form.handle);
  }

  /** Visible tiers plus this account's current tier if it's a hidden one (e.g. Starter/Nano). */
  get tierOptions(): any[] {
    return tierOptionsWithCurrent(this.tiers, this.form?.tier);
  }

  /** Tier matching the connected account's verified followers, when it differs from the chosen one. */
  get suggestedTier(): string | null {
    if (this.readonly || this.connection?.followersCount == null) return null;
    const tier = tierForFollowers(this.connection.followersCount);
    return tier && normalizeTierLabel(this.form?.tier || '') !== tier ? tier : null;
  }

  useSuggestedTier(): void {
    const tier = this.suggestedTier;
    if (!tier || !this.form) return;
    this.form.tier = tier;
    this.onFieldChange();
  }

  getTierOptionLabel(tier: any): string {
    const name = String(tier?.name || '').trim();
    const range = String(tier?.desc || '').trim();
    return range ? `${name} (${range})` : name;
  }

  onHandleBlur(): void {
    if (!this.form) return;
    this.form.handle = normalizeSocialHandle(this.form.handle, this.platform?.name || '');
    this.changed.emit();
  }

  onFieldChange(): void {
    this.changed.emit();
  }

  /**
   * The tier the range follows: the tier TrendStarz checked for a YouTube
   * channel (so a 27-subscriber channel marked "Macro" isn't told celebrity
   * rates), otherwise the tier currently selected in the dropdown — it updates
   * as soon as the dropdown changes, before saving.
   */
  get rangeTierName(): string {
    const check = this.youtubeCheck;
    if (check?.tier && check.subscribers != null && (check.status === 'matches' || check.status === 'please_update')) {
      return check.tier;
    }
    return String(this.form?.tier || '');
  }

  /** True when the range follows the checked YouTube tier rather than the selected one. */
  get rangeFromCheckedTier(): boolean {
    const selected = tierKey(this.form?.tier);
    return !!selected && tierKey(this.rangeTierName) !== selected;
  }

  /** Usual range for a content type (Story / Reel & Shorts / Video), or null. */
  rateRangeFor(contentTypeName: string, tierName: string = this.rangeTierName): RateRange | null {
    const table = this.rateRanges;
    const wanted = tierKey(tierName);
    if (!table || !wanted) return null;
    const ranges = Object.entries(table).find(([name]) => tierKey(name) === wanted)?.[1];
    if (!ranges) return null;
    const name = String(contentTypeName || '').toLowerCase();
    return name.includes('story')
      ? ranges.story
      : (name.includes('reel') || name.includes('short'))
        ? ranges.reel
        : name.includes('video')
          ? ranges.video
          : null;
  }

  /** Range of the approval tier (what the server checks), or null when this rate has none. */
  approvalRangeFor(contentTypeName: string): RateRange | null {
    return this.rateRangeFor(contentTypeName, this.approvalTier || 'Starter');
  }

  /**
   * Same rule as the server: a raise (or a new rate) above the approval tier's
   * range waits for approval. Untouched prices and cuts never do.
   */
  needsApproval(contentTypeName: string): boolean {
    // Same rule as the server (2026-12-28): only far above normal waits — more than
    // 5× the top of the usual range, or 5× the current price for rates with no range.
    const range = this.approvalRangeFor(contentTypeName);
    const price = Number(this.form?.contentTypes?.[contentTypeName]?.price);
    if (!Number.isFinite(price) || price <= 0) return false;
    const saved = this.savedRates?.[contentTypeName];
    if (!range) return saved !== undefined && saved > 0 && price >= saved * RATE_LIMIT_FACTOR;
    if (range.max === null || price <= range.max * RATE_LIMIT_FACTOR) return false;
    return saved === undefined || price > saved;
  }

  /** Live but above the usual range: brands see it with a "higher than usual" note. */
  aboveUsualRange(contentTypeName: string): boolean {
    const range = this.approvalRangeFor(contentTypeName);
    const price = Number(this.form?.contentTypes?.[contentTypeName]?.price);
    return !!range && range.max !== null && Number.isFinite(price) && price > range.max;
  }

  /** "Brands will see it after TrendStarz approves it; until then they see ₹50." */
  approvalNote(contentTypeName: string): string {
    const range = this.approvalRangeFor(contentTypeName);
    if (!range) return '';
    const saved = this.savedRates?.[contentTypeName];
    const until = saved === undefined
      ? 'until then this rate stays hidden'
      : `until then they see ₹${saved.toLocaleString('en-IN')}`;
    return `Above the usual range for ${this.approvalTier || 'Starter'} (${this.rangeText(range)}). Brands will see it after TrendStarz approves it; ${until}.`;
  }

  /** The approval tier differs from the one shown (e.g. a Macro tier not verified yet). */
  get approvalTierDiffers(): boolean {
    return tierKey(this.approvalTier || 'Starter') !== tierKey(this.rangeTierName);
  }

  /** Tier name without its follower range, e.g. "Nano (101-1,000)" → "Nano". */
  private shortTier(name: string): string {
    return String(name || "").split(" (")[0].trim();
  }

  /**
   * One line under a rate, changing as the creator types: the usual range
   * before a price, the minimum when below it, then whether brands see it now
   * or after approval. Never more than one message at a time.
   */
  rateHint(contentTypeName: string): { kind: "info" | "error" | "ok" | "note" | "wait"; text: string } | null {
    const ct = this.form?.contentTypes?.[contentTypeName];
    if (this.readonly || !ct?.selected) return null;
    const price = Number(ct.price);
    const range = this.approvalRangeFor(contentTypeName);
    const tier = this.shortTier(this.approvalTier || this.form?.tier || "Starter");
    if (!ct.price || !Number.isFinite(price) || price <= 0) {
      return range ? { kind: "info", text: `${tier} creators usually charge ${this.rangeText(range)} for this` } : null;
    }
    if (isBelowMinimumRate(price)) return { kind: "error", text: `Minimum ₹${this.minimumRate}` };
    if (this.needsApproval(contentTypeName)) {
      const saved = this.savedRates?.[contentTypeName];
      const until = saved === undefined ? "" : ` Until then brands see ₹${saved.toLocaleString("en-IN")}.`;
      return {
        kind: "wait",
        text: `This is much higher than usual for ${tier} (more than 5×), so TrendStarz will check it first.${until}`,
      };
    }
    if (range && this.aboveUsualRange(contentTypeName)) {
      return {
        kind: "note",
        text: `Above the usual ${this.rangeText(range)} for ${tier}. Brands will see this rate with a note that it's higher than usual.`,
      };
    }
    return { kind: "ok", text: "Brands will see this straight away" };
  }

  rangeText(range: RateRange): string {
    const f = (n: number) => '₹' + n.toLocaleString('en-IN');
    return range.max === null ? `${f(range.min)}+` : `${f(range.min)}–${f(range.max)}`;
  }

}
