import { ChangeDetectorRef, Component, Inject, OnInit, PLATFORM_ID } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { CollaborationScoreApiService, CreatorInsightPlatform } from '../../services/collaboration-score-api.service';

/**
 * "Your insights" on the creator's score page: weekly Meta figures for each
 * connected Instagram account / Facebook Page. Creator-only (the endpoint is
 * self-only), never part of the score, no AI. Renders nothing until there is
 * something to show.
 */
@Component({
  selector: 'app-creator-insights',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="ci-card" *ngIf="platforms.length">
      <div class="ci-top">
        <div>
          <h2 class="ci-title">Your insights</h2>
          <p class="ci-sub">Only you can see these. They're updated every Friday night, and when you connect or press Sync. They don't change your TrendScore.</p>
        </div>
        <div class="ci-tabs" role="tablist" aria-label="Platform" *ngIf="platforms.length > 1">
          <button
            type="button"
            role="tab"
            class="ci-tab"
            *ngFor="let p of platforms"
            [class.ci-tab--active]="p.platform === activePlatform"
            [attr.aria-selected]="p.platform === activePlatform"
            (click)="activePlatform = p.platform"
          >
            <i class="bi" [ngClass]="icon(p)" aria-hidden="true"></i> {{ name(p) }}
          </button>
        </div>
      </div>

      <div class="ci-platform" *ngFor="let p of shownPlatforms" role="tabpanel">
        <div class="ci-platform-head">
          <ng-container *ngIf="platforms.length <= 1">
            <i class="bi" [ngClass]="icon(p)" aria-hidden="true"></i>
            <strong>{{ name(p) }}</strong>
          </ng-container>
          <span class="ci-source" *ngIf="p.platform === 'youtube'">from your public channel</span>
          <span class="ci-updated" *ngIf="p.checkedAt">Updated {{ dateLabel(p.checkedAt) }}</span>
        </div>

        <p class="ci-note" *ngIf="p.status === 'unavailable'">{{ unavailableText(p) }}</p>

        <dl class="ci-stats" *ngIf="p.status === 'ok' && p.platform === 'youtube'">
          <div>
            <dt>Average views per video</dt>
            <dd>{{ p.avgReachPerPost != null ? fmt(p.avgReachPerPost) : 'Not available yet' }}
              <small *ngIf="p.postsMeasured">from your last {{ p.postsMeasured }} video{{ p.postsMeasured === 1 ? '' : 's' }}</small></dd>
          </div>
          <div>
            <dt>Videos in the last 30 days</dt>
            <dd>{{ p.recentUploads ?? 0 }}</dd>
          </div>
          <div>
            <dt>Subscribers</dt>
            <dd>
              <ng-container *ngIf="p.followers != null">{{ fmt(p.followers) }}</ng-container>
              <ng-container *ngIf="p.followers == null">Not available</ng-container>
              <small *ngIf="p.followerChange as c">{{ c.change >= 0 ? '+' : '' }}{{ fmt(c.change) }} since {{ dateLabel(c.since) }}</small>
              <small *ngIf="!p.followerChange && p.followers != null">Change shows after next week's update</small>
            </dd>
          </div>
          <div *ngIf="p.bestPost as b">
            <dt>Best recent video</dt>
            <dd>{{ b.title || 'Video' }}<ng-container *ngIf="b.postedAt">, {{ dateLabel(b.postedAt) }}</ng-container> · {{ fmt(b.reach) }} views
              <a *ngIf="b.permalink" [href]="b.permalink" target="_blank" rel="noopener noreferrer">Watch</a></dd>
          </div>
        </dl>

        <dl class="ci-stats" *ngIf="p.status === 'ok' && p.platform !== 'youtube'">
          <div>
            <dt>Average reach per post</dt>
            <dd>{{ p.avgReachPerPost != null ? (fmt(p.avgReachPerPost) + ' people') : 'Not available yet' }}
              <small *ngIf="p.postsMeasured">from your last {{ p.postsMeasured }} post{{ p.postsMeasured === 1 ? '' : 's' }}</small></dd>
          </div>
          <div>
            <dt>{{ p.platform === 'instagram' ? 'Views (last 30 days)' : 'Views (last 28 days)' }}</dt>
            <dd>{{ p.views30d != null ? fmt(p.views30d) : 'Not available yet' }}</dd>
          </div>
          <div>
            <dt>Followers</dt>
            <dd>
              <ng-container *ngIf="p.followers != null">{{ fmt(p.followers) }}</ng-container>
              <ng-container *ngIf="p.followers == null">Not available</ng-container>
              <small *ngIf="p.followerChange as c">{{ c.change >= 0 ? '+' : '' }}{{ fmt(c.change) }} since {{ dateLabel(c.since) }}</small>
              <small *ngIf="!p.followerChange && p.followers != null">Change shows after next week's update</small>
            </dd>
          </div>
          <div *ngIf="p.bestPost && p.bestPost.reach > 0 ? p.bestPost : null as b">
            <dt>Best recent post</dt>
            <dd>{{ kindLabel(b.kind) }}<ng-container *ngIf="b.postedAt">, {{ dateLabel(b.postedAt) }}</ng-container> · {{ fmt(b.reach) }} people reached
              <a *ngIf="b.permalink" [href]="b.permalink" target="_blank" rel="noopener noreferrer">View</a></dd>
          </div>
        </dl>
      </div>
    </div>
  `,
  styles: [`
    :host { display: block; }
    .ci-card { background: #fff; color: #0b1220; border: 1px solid #eee; border-radius: 16px; padding: 18px 20px; margin-bottom: 16px; }
    .ci-title { font-size: 1.05rem; font-weight: 800; margin: 0 0 4px; color: #0b1220; }
    .ci-sub { font-size: 0.82rem; color: rgba(11,18,32,.62); margin: 0 0 12px; }
    .ci-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
    .ci-tabs { display: inline-flex; gap: 4px; background: #f3f5fa; border: 1px solid #e7eaf0; border-radius: 10px; padding: 3px; overflow-x: auto; max-width: 100%; }
    .ci-tab { border: 0; background: transparent; border-radius: 8px; padding: 6px 12px; font-size: 0.82rem; font-weight: 600; color: #5f6b84; white-space: nowrap; }
    .ci-tab--active { background: #161a26; color: #fff; }
    .ci-tab--active .bi { color: inherit !important; }
    .ci-platform + .ci-platform { border-top: 1px solid #f1f1f1; margin-top: 12px; padding-top: 12px; }
    .ci-platform-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; color: #0b1220; }
    .ci-platform-head strong { color: #0b1220; }
    .ci-platform-head .bi-youtube { color: #ff0000; }
    .ci-platform-head .bi-instagram { color: #e1306c; }
    .ci-platform-head .bi-facebook { color: #1877f2; }
    .ci-source { font-size: 0.75rem; color: rgba(11,18,32,.55); }
    .ci-updated { margin-left: auto; font-size: 0.75rem; color: rgba(11,18,32,.55); }
    .ci-note { font-size: 0.84rem; color: rgba(11,18,32,.7); margin: 8px 0 0; }
    .ci-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px 16px; margin: 10px 0 0; }
    .ci-stats dt { font-size: 0.75rem; color: rgba(11,18,32,.6); font-weight: 600; }
    .ci-stats dd { margin: 2px 0 0; font-weight: 700; color: #0b1220; }
    .ci-stats small { display: block; font-weight: 400; font-size: 0.74rem; color: rgba(11,18,32,.55); }
    .ci-stats a { color: #ea580c; font-weight: 600; margin-left: 4px; text-decoration: none; }
  `],
})
export class CreatorInsightsComponent implements OnInit {
  platforms: CreatorInsightPlatform[] = [];
  activePlatform: string | null = null;

  /** With tabs, only the chosen platform; a single platform shows on its own. */
  get shownPlatforms(): CreatorInsightPlatform[] {
    if (this.platforms.length <= 1) return this.platforms;
    const active = this.platforms.find((p) => p.platform === this.activePlatform);
    return [active || this.platforms[0]];
  }

  constructor(
    private api: CollaborationScoreApiService,
    private cd: ChangeDetectorRef,
    @Inject(PLATFORM_ID) private platformId: object,
  ) {}

  ngOnInit(): void {
    this.reload();
  }

  /** Fetches the insights again (e.g. after a disconnect deleted a platform's figures). */
  reload(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    this.api.getMyInsights().subscribe({
      next: (res) => {
        this.platforms = res?.enabled ? res.platforms || [] : [];
        // Keep the open tab if it still exists.
        this.activePlatform = this.platforms.some((p) => p.platform === this.activePlatform)
          ? this.activePlatform
          : this.platforms[0]?.platform ?? null;
        this.cd.markForCheck();
        this.cd.detectChanges();
      },
      error: () => {
        this.platforms = [];
      },
    });
  }

  icon(p: CreatorInsightPlatform): string {
    return p.platform === 'youtube' ? 'bi-youtube' : p.platform === 'instagram' ? 'bi-instagram' : 'bi-facebook';
  }

  name(p: CreatorInsightPlatform): string {
    return p.platform === 'youtube' ? 'YouTube' : p.platform === 'instagram' ? 'Instagram' : 'Facebook Page';
  }

  fmt(n: number): string {
    return Math.round(n).toLocaleString('en-IN');
  }

  dateLabel(value: string): string {
    const d = new Date(value);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' });
  }

  kindLabel(kind: string): string {
    const k = String(kind || '').toUpperCase();
    if (k === 'REELS' || k === 'VIDEO') return 'Reel';
    if (k === 'CAROUSEL_ALBUM') return 'Carousel';
    if (k === 'STORY') return 'Story';
    return 'Post';
  }

  unavailableText(p: CreatorInsightPlatform): string {
    if (p.reason === 'expired') return 'Your connection has expired. Connect again to see your insights.';
    if (p.reason === 'no_permission')
      return 'Insights need permission to read your reach and views. Disconnect and connect again, and allow insights when asked.';
    if (p.platform === 'instagram') return 'Meta has no insights for this account yet. Insights need an Instagram Professional account.';
    return "Meta has no insights for this Page yet. Some figures need the Page to have at least 100 likes.";
  }
}
