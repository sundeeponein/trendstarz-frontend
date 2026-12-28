import { ChangeDetectorRef, Component, EventEmitter, Input, OnChanges, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { Observable } from 'rxjs';
import { CollaborationAudit, CollaborationScoreApiService, PlatformSource } from '../../services/collaboration-score-api.service';
import { platformSourceChecked, platformSourceFollowers, platformSourceHint, platformSourceIcon, platformSourceLabel, platformSourceVerified } from './platform-source.util';
import { CollaborationScoreUiUtilsService } from '../../services/collaboration-score-ui-utils.service';
import { VisibilityService } from '../../core/visibility.service';

/**
 * TrendScore + campaign readiness on a creator's full profile page, for every
 * visitor. Logged-in viewers read GET /api/audit/:userId, visitors who aren't
 * logged in read GET /api/audit/public/:userId; both are brand-safe (no
 * breakdown, tips or suggested pricing). Renders nothing when the creator has
 * no score yet, or a guest may not see it. Emits the score once loaded, so the
 * page can show verified follower counts on each platform card.
 */
@Component({
  selector: 'app-profile-trendscore',
  standalone: true,
  imports: [CommonModule, RouterModule],
  template: `
    <section class="pts-card" *ngIf="audit" aria-label="TrendScore">
      <div class="pts-ring" [style.background]="ringBackground" role="img"
           [attr.aria-label]="'TrendScore ' + audit.collaborationScore + ' out of 100'">
        <span>{{ audit.collaborationScore }}<small>/ 100</small></span>
      </div>
      <div class="pts-body">
        <div class="pts-head">
          <span class="pts-kicker">TrendScore</span>
          <span class="pts-chip">{{ ui.scoreTierLabel(audit.collaborationScore) }}</span>
          <span class="badge rounded-pill" [ngClass]="ui.campaignReadinessClass(audit.campaignReadiness)">{{ audit.campaignReadiness }}</span>
          <a routerLink="/trendstarz-score" class="pts-how">How TrendScore works <i class="bi bi-arrow-right" aria-hidden="true"></i></a>
        </div>
        <p class="pts-copy">Based on profile completeness, content quality, posting consistency and branding.</p>
        <ul class="pts-sources" *ngIf="audit.platformSources?.length" aria-label="Where the figures come from">
          <li *ngFor="let s of audit.platformSources" [class.pts-source--verified]="verified(s)" [title]="hint(s)">
            <i class="bi" [ngClass]="icon(s)" aria-hidden="true"></i>
            <strong>{{ s.platform }}</strong>
            <span class="pts-source-label">{{ label(s) }}</span>
            <span class="pts-source-detail" *ngIf="detail(s)">{{ detail(s) }}</span>
          </li>
        </ul>
        <p class="pts-guest" *ngIf="!isLoggedIn">
          <a routerLink="/register-brand">Sign up free as a brand</a> to see rates and invite this creator.
        </p>
      </div>
    </section>
  `,
  styles: [`
    :host { display: block; }
    .pts-card {
      display: flex; align-items: center; gap: 22px;
      background: #fff; border: 1px solid #eee; border-radius: 16px; padding: 20px 24px;
    }
    .pts-ring {
      flex-shrink: 0; width: 104px; height: 104px; border-radius: 50%;
      display: flex; align-items: center; justify-content: center;
    }
    .pts-ring span {
      width: 86px; height: 86px; border-radius: 50%; background: #fff;
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      font-weight: 800; font-size: 1.75rem; line-height: 1; color: #0b1220;
    }
    .pts-ring small { margin-top: 4px; font-size: 0.68rem; font-weight: 600; color: rgba(11,18,32,.55); }
    .pts-body { flex: 1; min-width: 0; }
    .pts-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .pts-kicker { font-size: 0.74rem; letter-spacing: 1.2px; text-transform: uppercase; color: #e8612d; font-weight: 700; }
    .pts-chip {
      padding: 2px 10px; border-radius: 999px; background: #eef2ff; color: #1e293b;
      font-size: 0.76rem; font-weight: 700;
    }
    .pts-how { margin-left: auto; color: #ea580c; font-weight: 600; font-size: 0.82rem; text-decoration: none; white-space: nowrap; }
    .pts-how:hover { text-decoration: underline; }
    .pts-copy { margin: 8px 0 0; font-size: 0.84rem; color: rgba(11,18,32,.62); }
    .pts-sources { list-style: none; margin: 10px 0 0; padding: 0; font-size: 0.84rem; color: rgba(11,18,32,.7); }
    .pts-sources li { margin-top: 5px; display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 6px; }
    .pts-sources strong { color: #0b1220; }
    .pts-source--verified i, .pts-source--verified .pts-source-label { color: #15803d; }
    .pts-source-detail { color: rgba(11,18,32,.55); }
    .pts-source-detail::before { content: "· "; }
    .pts-guest { margin: 10px 0 0; font-size: 0.82rem; color: rgba(11,18,32,.62); }
    .pts-guest a { color: #ea580c; font-weight: 700; text-decoration: none; }
    @media (max-width: 575.98px) {
      .pts-card { flex-direction: column; align-items: flex-start; padding: 18px 16px; }
      .pts-how { margin-left: 0; width: 100%; }
      .pts-source-detail { flex-basis: 100%; padding-left: 20px; }
      .pts-source-detail::before { content: none; }
    }
  `],
})
export class ProfileTrendscoreComponent implements OnChanges {
  @Input() userId: string | null | undefined = null;
  /** The loaded score (or null), so the page can use its source labels. */
  @Output() loaded = new EventEmitter<CollaborationAudit | null>();

  audit: CollaborationAudit | null = null;
  private loadedFor = '';

  constructor(
    private api: CollaborationScoreApiService,
    public ui: CollaborationScoreUiUtilsService,
    private visibility: VisibilityService,
    private cd: ChangeDetectorRef,
  ) {}

  get isLoggedIn(): boolean {
    return this.visibility.isLoggedIn();
  }

  label(s: PlatformSource): string { return platformSourceLabel(s, 'brand'); }
  hint(s: PlatformSource): string { return platformSourceHint(s, 'brand'); }
  icon(s: PlatformSource): string { return platformSourceIcon(s); }
  verified(s: PlatformSource): boolean { return platformSourceVerified(s); }
  detail(s: PlatformSource): string {
    return [platformSourceFollowers(s), platformSourceChecked(s)].filter(Boolean).join(' · ');
  }

  get ringBackground(): string {
    const score = Math.max(0, Math.min(100, Number(this.audit?.collaborationScore) || 0));
    const color = this.ui.scoreRingColor(score);
    return `conic-gradient(${color} ${score * 3.6}deg, #eef0f5 0deg)`;
  }

  ngOnChanges(): void {
    const id = String(this.userId || '').trim();
    if (!id || id === this.loadedFor) return;
    this.loadedFor = id;
    const request: Observable<CollaborationAudit> = this.isLoggedIn ? this.api.getAudit(id) : this.api.getPublicAudit(id);
    request.subscribe({
      next: (audit) => {
        this.audit = audit && audit.collaborationScore != null ? audit : null;
        this.loaded.emit(this.audit);
        this.cd.detectChanges();
      },
      error: () => {
        this.audit = null;
        this.loaded.emit(null);
        this.cd.detectChanges();
      },
    });
  }
}
