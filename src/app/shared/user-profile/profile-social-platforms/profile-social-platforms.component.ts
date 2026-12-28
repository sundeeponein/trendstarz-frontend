import { CommonModule } from '@angular/common';
import { ChangeDetectorRef, Component, EventEmitter, Input, Output } from '@angular/core';
import { ConfigService } from '../../config.service';
import { buildSocialProfileUrl, normalizeSocialHandle } from '../../social-handle.util';
import { TIER_DESC_MAP } from '../../tiers.constants';
import { PlatformSource } from '../../../services/collaboration-score-api.service';
import { platformSourceVerified } from '../../collaboration-score/platform-source.util';

export type ProfileSocialPlatformsVariant = 'brand' | 'photographer' | 'influencer' | 'cards';

@Component({
  selector: 'app-profile-social-platforms',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './profile-social-platforms.component.html',
  styleUrls: ['./profile-social-platforms.component.scss'],
})
export class ProfileSocialPlatformsComponent {
  @Input() title = 'SOCIAL PLATFORMS';
  @Input() variant: ProfileSocialPlatformsVariant = 'brand';
  @Input() platforms: any[] = [];
  @Input() locked = false;
  @Input() lockedMessage = '';
  @Input() canOpen = true;
  @Input() isProViewer = false;
  @Input() showEngagement = false;
  @Input() showContentTypes = false;

  @Output() platformClick = new EventEmitter<any>();

  /** Set by profile pages so signed-in viewers can report a link that doesn't open. */
  @Input() reportProfileType: 'Influencer' | 'Photographer' | null = null;
  @Input() reportProfileId: string | null = null;
  /** socialAccountId → open/confirmed broken-link report. */
  @Input() linkStatus: Record<string, { status: string; since: string | null }> = {};
  /** TrendScore source labels, for verified follower counts on the cards variant. */
  @Input() sources: PlatformSource[] = [];

  reported = new Set<string>();
  reporting: string | null = null;

  constructor(
    private config: ConfigService,
    private cdr: ChangeDetectorRef,
  ) {}

  linkOutdated(sm: any): boolean {
    return !!this.linkStatus?.[String(sm?.socialAccountId || '')];
  }

  canReport(sm: any): boolean {
    return !!this.reportProfileType && !!this.reportProfileId && !!sm?.socialAccountId && this.canOpen;
  }

  reportLink(sm: any, ev: Event): void {
    ev.preventDefault();
    ev.stopPropagation();
    const id = String(sm?.socialAccountId || '');
    if (!this.canReport(sm) || this.reporting || this.reported.has(id)) return;
    this.reporting = id;
    this.config.reportSocialLink(this.reportProfileType!, this.reportProfileId!, id).subscribe({
      next: () => {
        this.reporting = null;
        this.reported.add(id);
        this.cdr.markForCheck();
      },
      error: () => {
        this.reporting = null;
        this.cdr.markForCheck();
      },
    });
  }

  get hasPlatforms(): boolean {
    return Array.isArray(this.platforms) && this.platforms.length > 0;
  }

  getSocialIcon(platform: string): string {
    const p = String(platform || '').toLowerCase();
    if (p.includes('youtube')) return 'bi-youtube';
    if (p.includes('instagram')) return 'bi-instagram';
    if (p.includes('facebook')) return 'bi-facebook';
    if (p.includes('twitter') || p.includes('x')) return 'bi-twitter-x';
    if (p.includes('tiktok')) return 'bi-tiktok';
    if (p.includes('linkedin')) return 'bi-linkedin';
    return 'bi-globe';
  }

  getSocialLabel(sm: any): string {
    const p = String(sm?.platform || '').toLowerCase();
    if (p.includes('youtube')) return 'YouTube';
    if (p.includes('instagram')) return 'Instagram';
    if (p.includes('facebook')) return 'Facebook';
    if (p.includes('twitter') || p.includes('x')) return 'Twitter';
    if (p.includes('tiktok')) return 'TikTok';
    if (p.includes('linkedin')) return 'LinkedIn';
    return sm?.platform || 'Website';
  }

  getSocialUrl(sm: any): string {
    return buildSocialProfileUrl(sm?.platform || '', sm?.handle, sm?.platformAccountId) || sm?.url || '#';
  }

  getSocialHandle(sm: any): string {
    return normalizeSocialHandle(sm?.handle, sm?.platform || '') || normalizeSocialHandle(sm?.url, sm?.platform || '');
  }

  getTierRange(tier: string): string {
    const desc = TIER_DESC_MAP[String(tier || '').trim().toLowerCase()];
    return desc ? `${desc} followers` : '';
  }

  getContentTypes(sm: any): any[] {
    if (!Array.isArray(sm?.contentTypes)) return [];
    return sm.contentTypes.filter((ct: any) => {
      const price = Number(ct?.price);
      if (!Number.isFinite(price) || price <= 0) return false;
      if ('enabled' in ct) return ct.enabled === true;
      if ('selected' in ct) return ct.selected === true;
      return true;
    });
  }

  getSmTotal(sm: any): number {
    return this.getContentTypes(sm).reduce((sum: number, ct: any) => sum + (Number(ct?.price) || 0), 0);
  }

  emitPlatformClick(sm: any, event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.platformClick.emit(sm);
    const url = this.getSocialUrl(sm);
    if (url && url !== '#') {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  }

  /** "youtube" / "instagram" / "facebook" / … for the coloured icon. */
  platformKey(sm: any): string {
    return this.getSocialLabel(sm).toLowerCase().replace(/[^a-z]/g, '') || 'other';
  }

  /**
   * The follower count TrendStarz read itself for this platform (from the
   * TrendScore source labels), e.g. "985 verified followers". Null when we
   * have no figure of our own, so typed-in numbers are never shown as checked.
   */
  sourceFollowers(sm: any): { text: string; verified: boolean; hint: string } | null {
    const label = this.getSocialLabel(sm);
    const s = (this.sources || []).find((x) => x?.platform === label);
    if (!s || s.followers == null) return null;
    const n = Number(s.followers);
    if (!Number.isFinite(n) || n < 0) return null;
    const count = n.toLocaleString('en-IN');
    const unit = label === 'YouTube' ? 'subscribers' : 'followers';
    if (platformSourceVerified(s)) {
      return {
        text: `${count} verified ${unit}`,
        verified: true,
        hint: s.source === 'connected' ? `Read from ${label} after the creator signed in.` : `TrendStarz checked this ${label} account belongs to the creator.`,
      };
    }
    return { text: `${count} ${unit} on ${label}`, verified: false, hint: `Read from the public ${label} channel.` };
  }
}
