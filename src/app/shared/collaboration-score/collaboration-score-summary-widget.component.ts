import { CommonModule, isPlatformBrowser } from '@angular/common';
import { ChangeDetectorRef, Component, EventEmitter, Inject, Input, OnInit, Output, PLATFORM_ID } from '@angular/core';
import { RouterModule } from '@angular/router';
import { forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { CollaborationAudit, CollaborationScoreApiService } from '../../services/collaboration-score-api.service';
import { CollaborationScoreUiUtilsService } from '../../services/collaboration-score-ui-utils.service';

type MetaPlatform = 'instagram' | 'facebook';

/**
 * Slim dashboard widget — score + status + a link to the full report at
 * /dashboard/trendstarz-score. Disconnect and the re-analyze/payment flow live
 * on the Score Center page. The one thing it adds is the Connect offer: shown
 * only while Connect is switched on (Meta keys set) for a platform the creator
 * hasn't connected, so it appears by itself once Meta is ready.
 */
@Component({
  selector: 'app-collaboration-score-summary-widget',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './collaboration-score-summary-widget.component.html',
  styleUrls: ['./collaboration-score-summary-widget.component.scss'],
})
export class CollaborationScoreSummaryWidgetComponent implements OnInit {
  @Input() audit: CollaborationAudit | null = null;
  @Input() loading = false;
  /** True while the parent's free first-audit request is in flight. */
  @Input() generating = false;
  /** Parent runs its existing runMyAudit() flow — same contract as the full card's (reAnalyze) output. */
  @Output() generateScore = new EventEmitter<void>();

  /** Platforms the Connect offer shows a button for (Connect on, enabled, not connected). */
  connectOffer: MetaPlatform[] = [];
  /** Platforms whose first connection would still give a free score. */
  freeConnect: Record<MetaPlatform, boolean> = { instagram: false, facebook: false };
  connecting: MetaPlatform | null = null;
  connectFailed = false;

  constructor(
    public ui: CollaborationScoreUiUtilsService,
    private api: CollaborationScoreApiService,
    private cdr: ChangeDetectorRef,
    @Inject(PLATFORM_ID) private platformId: object,
  ) {}

  ngOnInit(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    this.api.getPlatformFlags().pipe(catchError(() => of(null))).subscribe((flags) => {
      const platforms = (['instagram', 'facebook'] as MetaPlatform[]).filter(
        (p) => flags?.connectAvailable?.[p] && (flags.platformsEnabled as any)?.[p] !== false,
      );
      // Nothing to offer until Connect is switched on: no further requests.
      if (!platforms.length) return;
      forkJoin({
        connections: this.api.getConnections().pipe(catchError(() => of(null))),
        free: this.api.getFreeConnectScore().pipe(catchError(() => of(null))),
      }).subscribe(({ connections, free }) => {
        if (!connections) return; // unknown: never offer a connect they may already have
        this.connectOffer = platforms.filter((p) => !connections[p]);
        this.freeConnect = { instagram: !!free?.instagram, facebook: !!free?.facebook };
        this.cdr.markForCheck();
      });
    });
  }

  get offerIsFree(): boolean {
    return this.connectOffer.some((p) => this.freeConnect[p]);
  }

  connectLabel(p: MetaPlatform): string {
    return p === 'instagram' ? 'Connect Instagram' : 'Connect Facebook Page';
  }

  connect(p: MetaPlatform): void {
    if (this.connecting) return;
    this.connecting = p;
    this.connectFailed = false;
    this.api.getConnectUrl(p).subscribe({
      next: (res) => {
        if (isPlatformBrowser(this.platformId) && res?.authorizationUrl) {
          window.location.href = res.authorizationUrl;
          return;
        }
        this.connecting = null;
        this.connectFailed = true;
        this.cdr.markForCheck();
      },
      error: () => {
        this.connecting = null;
        this.connectFailed = true;
        this.cdr.markForCheck();
      },
    });
  }

  get lastCheckedLabel(): string {
    if (!this.audit?.createdAt) return '';
    return new Date(this.audit.createdAt).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }
}
