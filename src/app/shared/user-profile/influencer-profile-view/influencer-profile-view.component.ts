import { Component, OnInit, ChangeDetectorRef, Inject, PLATFORM_ID, ChangeDetectionStrategy } from '@angular/core';
import { ProfileTrendscoreComponent } from '../../collaboration-score/profile-trendscore.component';
import { isPlatformBrowser, DOCUMENT } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { Meta, Title } from '@angular/platform-browser';
import { ConfigService } from '../../config.service';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { SessionService } from '../../../core/session.service';
import { VisibilityService } from '../../../core/visibility.service';
import { SocialClickTrackerService } from '../../../services/social-click-tracker.service';
import { WriteReviewComponent } from '../../write-review/write-review.component';
import { ReviewListComponent } from '../../review-list/review-list.component';
import { ProfileSocialPlatformsComponent } from '../profile-social-platforms/profile-social-platforms.component';
import { environment } from '../../../../environments/environment';
import { CollaborationAvailabilityViewComponent } from '../../collaboration-availability/collaboration-availability-view.component';
import { buildSocialProfileUrl } from '../../social-handle.util';
import { ImageGalleryModalComponent } from '../../components/image-gallery-modal/image-gallery-modal.component';
import { CollaborationAudit, PlatformSource } from '../../../services/collaboration-score-api.service';

@Component({
  selector: 'app-influencer-profile-view',
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    WriteReviewComponent,
    ReviewListComponent,
    ProfileSocialPlatformsComponent,
    CollaborationAvailabilityViewComponent,
    ImageGalleryModalComponent,
    ProfileTrendscoreComponent,
  ],
  templateUrl: './influencer-profile-view.component.html',
  styleUrls: ['./influencer-profile-view.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InfluencerProfileViewComponent implements OnInit {
  influencer: any;
  loading = true;
  error = '';
  /** Completed vs missed paid collaborations (shown to signed-in viewers; display only). */
  paidRecord: { completed: number; missed: number } | null = null;
  /** Links hosts reported as not opening (socialAccountId → status). */
  socialLinkStatus: Record<string, { status: string; since: string | null }> = {};
  showContactInfo = false;
  galleryModalOpen = false;
  galleryModalIndex = 0;

  /** Active social media platform tab index. */
  activePlatformIdx = 0;

  // Review state
  showWriteReview = false;
  /** Completed invite ID for this influencer—brand needs one to write a review */
  completedInviteId: string | null = null;
  completedInviteLoading = false;
  /** TrendScore source labels, so platform cards can show verified follower counts. */
  scoreSources: PlatformSource[] = [];

  onScoreLoaded(audit: CollaborationAudit | null): void {
    this.scoreSources = audit?.platformSources || [];
    this.cd.markForCheck();
  }

  /** Whether the logged-in viewer has a Pro subscription */
  get isProViewer(): boolean {
    return this.visibility.isPro();
  }

  get isFreeViewer(): boolean {
    return this.visibility.isFree();
  }

  get isGuestViewer(): boolean {
    return this.visibility.isGuest();
  }

  /** Whether any user is logged in (used to gate contact details for guests) */
  get isLoggedIn(): boolean {
    return this.visibility.isLoggedIn();
  }

  get isBrandViewer(): boolean {
    const user = this.session.getUser();
    return user?.role === 'BRAND' || user?.role === 'brand';
  }

  /** The viewer is this influencer — they can always read reviews written about them. */
  get isOwnProfile(): boolean {
    const user: any = this.session.getUser();
    const me = String(user?.id || user?.userId || user?._id || '');
    return !!me && !!this.influencer && me === String(this.influencer._id || '');
  }

  get canViewContactDetails(): boolean {
    return !!this.influencer && this.influencer.contactRestricted !== true;
  }

  get canOpenSocialProfiles(): boolean {
    return !!this.influencer && this.influencer.socialMediaRestricted !== true;
  }

  get hasMainSocialLink(): boolean {
    return this.getMainSocialLink() !== '#';
  }

  get isPhoneVerified(): boolean {
    return !!(this.influencer?.phoneVerified ?? this.influencer?.isMobileVerified);
  }

  get isEmailVerified(): boolean {
    return !!this.influencer?.isEmailVerified;
  }

  get isTrendstarzVerified(): boolean {
    return !!this.influencer?.verifiedByTrendStarz || String(this.influencer?.verificationStatus || '').toLowerCase() === 'approved';
  }

  get visibleCreatorTypes(): string[] {
    return (Array.isArray(this.influencer?.creatorTypes) ? this.influencer.creatorTypes : [])
      .map((type: any) => String(type || '').trim())
      .filter(Boolean)
      .slice(0, 1);
  }

  stripProtocol(url: string): string {
    return (url || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
  }

  onImgError(event: Event) {
    const img = event.target as HTMLImageElement;
    if (!img.src.endsWith('assets/default-profile.png')) {
      img.src = 'assets/default-profile.png';
    }
  }

  private optimizeCloudinaryUrl(url: string, width?: number, height?: number): string {
    if (!url.includes('res.cloudinary.com') || !url.includes('/upload/')) return url;
    const [prefix, suffix] = url.split('/upload/');
    if (!prefix || !suffix) return url;

    const transforms = ['f_auto', 'q_auto', 'dpr_auto'];
    if (typeof width === 'number' && width > 0) transforms.push(`w_${Math.round(width)}`);
    if (typeof height === 'number' && height > 0) {
      transforms.push(`h_${Math.round(height)}`);
      transforms.push('c_fill');
    }

    return `${prefix}/upload/${transforms.join(',')}/${suffix}`;
  }

  private normalizeImageUrl(url?: string | null, width?: number, height?: number): string {
    if (!url) return '';
    if (url.startsWith('/assets/') || url.startsWith('/assets')) {
      const api = environment.apiBaseUrl || '';
      const backend = api.replace(/\/api\/?$/, '') || api.replace(/\/api$/, '');
      return backend ? backend + url : url;
    }
    return this.optimizeCloudinaryUrl(url, width, height);
  }

  get displayImage(): string {
    const imageUrl = this.influencer?.profileImages?.[0]?.url || this.influencer?.profileImage;
    return this.normalizeImageUrl(imageUrl, 220, 220) || 'assets/default-profile.png';
  }

  get galleryImages(): string[] {
    const raw = Array.isArray(this.influencer?.profileImages) ? this.influencer.profileImages : [];
    const normalized = raw
      .map((entry: any) => this.normalizeImageUrl(typeof entry === 'string' ? entry : entry?.url, 720, 720))
      .filter((url: string) => !!url);
    const unique: string[] = Array.from(new Set<string>(normalized));
    if (!unique.length && this.displayImage && this.displayImage !== 'assets/default-profile.png') {
      unique.push(this.displayImage);
    }
    return unique;
  }

  openGalleryModal(index: number): void {
    if (!this.galleryImages.length) return;
    this.galleryModalIndex = Math.max(0, Math.min(index, this.galleryImages.length - 1));
    this.galleryModalOpen = true;
  }

  closeGalleryModal(): void {
    this.galleryModalOpen = false;
  }

  getProfileSrcSet(): string {
    const imageUrl = this.influencer?.profileImages?.[0]?.url || this.influencer?.profileImage;
    if (!imageUrl) return '';
    const base = this.normalizeImageUrl(imageUrl);
    if (!base.includes('res.cloudinary.com')) return '';
    return [110, 220, 330]
      .map((size) => `${this.normalizeImageUrl(imageUrl, size, size)} ${size}w`)
      .join(', ');
  }

  getGallerySrcSet(imageUrl: string): string {
    if (!imageUrl) return '';
    const base = this.normalizeImageUrl(imageUrl);
    if (!base.includes('res.cloudinary.com')) return '';
    return [240, 360, 480]
      .map((size) => `${this.normalizeImageUrl(imageUrl, size, size)} ${size}w`)
      .join(', ');
  }

  getTotalFollowers(): number {
    return (this.influencer?.socialMedia || []).reduce((sum: number, sm: any) => sum + (Number(sm.followersCount) || 0), 0);
  }

  get displayTags(): string[] {
    const hiddenCommissionTags = new Set(['early access', 'partner', 'internal/test', 'internal test']);
    return Array.isArray(this.influencer?.adminTags)
      ? this.influencer.adminTags
          .filter((tag: any) => !!String(tag || '').trim())
          .filter((tag: any) => !hiddenCommissionTags.has(String(tag || '').trim().toLowerCase()))
      : [];
  }

  getPrimaryTier(): string {
    const list: any[] = this.influencer?.socialMedia || [];
    return list[0]?.tier || list.find((sm: any) => sm?.tier)?.tier || '';
  }

  formatFollowers(count: number): string {
    if (!count) return '—';
    if (count >= 1_000_000) return (count / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
    if (count >= 1_000) return (count / 1_000).toFixed(1).replace(/\.0$/, '') + 'K';
    return count.toString();
  }

  getSmTotal(sm: any): number {
    return (sm.contentTypes || []).reduce((sum: number, ct: any) => sum + (Number(ct.price) || 0), 0);
  }

  getSocialIcon(sm: any): string {
    const p = (sm?.platform || '').toLowerCase();
    if (p.includes('insta')) return 'bi bi-instagram';
    if (p.includes('youtube')) return 'bi bi-youtube';
    if (p.includes('face')) return 'bi bi-facebook';
    if (p.includes('twitter') || p.includes('x')) return 'bi bi-twitter-x';
    if (p.includes('tiktok')) return 'bi bi-tiktok';
    if (p.includes('linkedin')) return 'bi bi-linkedin';
    return 'bi bi-globe';
  }

  getFollowerLabel(sm: any): string {
    const p = (sm?.platform || '').toLowerCase();
    return p.includes('youtube') ? 'subscribers' : 'followers';
  }

  getSocialUrl(sm: any): string {
    return buildSocialProfileUrl(sm?.platform || '', sm?.handle, sm?.platformAccountId) || sm?.url || '#';
  }

  tagBadgeClass(tag: string): string {
    const normalized = String(tag || '').toLowerCase();
    if (normalized.includes('founder')) return 'tag-badge--founder';
    if (normalized.includes('verified')) return 'tag-badge--verified';
    if (normalized.includes('internal')) return 'tag-badge--internal';
    return 'tag-badge--neutral';
  }

  getMainSocialLink(): string {
    if (!this.canOpenSocialProfiles) return '#';
    if (this.influencer?.socialMedia?.length) {
      return this.getSocialUrl(this.influencer.socialMedia[0]);
    }
    return '#';
  }

  getAvgEngagement(): string {
    const sms = this.influencer?.socialMedia || [];
    const rates = sms
      .filter((sm: any) => sm.engagementRate)
      .map((sm: any) => Number(sm.engagementRate));
    if (!rates.length) return '—';
    const avg = rates.reduce((a: number, b: number) => a + b, 0) / rates.length;
    return avg.toFixed(1) + '%';
  }

  get primaryAgeRange(): string {
    const ageRange =
      this.influencer?.audienceDemographics?.ageRange ||
      this.influencer?.ageRange ||
      '';
    return String(ageRange || '').trim();
  }

  onContactClick(): void {
    this.showContactInfo = true;
    if (typeof document !== 'undefined') {
      const el = document.getElementById('influencer-contact-info');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  }

  onFollowClick(): void {
    const first = this.influencer?.socialMedia?.[0] || null;
    this.trackSocialClick(first, this.getMainSocialLink(), 'influencer_profile_follow');
  }

  onPlatformClick(sm: any): void {
    this.trackSocialClick(sm, this.getSocialUrl(sm), 'influencer_profile_platform');
  }

  private trackSocialClick(sm: any, url: string, source: string): void {
    if (!this.isLoggedIn || !this.canOpenSocialProfiles || !this.influencer?._id) return;
    if (!url || url === '#') return;
    const platform = String(sm?.platform || 'website').trim() || 'website';
    this.socialClickTracker.track({
      targetUserId: String(this.influencer._id),
      targetRole: 'influencer',
      platform,
      url,
      source,
    });
  }

  constructor(
    private route: ActivatedRoute,
    private config: ConfigService,
    private cd: ChangeDetectorRef,
    private session: SessionService,
    private visibility: VisibilityService,
    private socialClickTracker: SocialClickTrackerService,
    private titleService: Title,
    private meta: Meta,
    @Inject(DOCUMENT) private document: Document,
    @Inject(PLATFORM_ID) private platformId: object
  ) {}

  ngOnInit(): void {
    this.route.paramMap.subscribe(() => {
      const username = this.route.snapshot.paramMap.get('username') || this.route.parent?.snapshot.paramMap.get('username') || '';
      this.influencer = null;
      this.error = '';
      this.loading = true;

      if (!username) {
        this.error = 'No influencer username provided.';
        this.loading = false;
        this.setDefaultMetadata();
        this.cd.detectChanges();
        return;
      }

      this.config.getInfluencerByUsername(username).subscribe({
        next: (data: any) => {
          this.influencer = data || null;
          if (!this.influencer) {
            this.error = 'Influencer not found.';
            this.setDefaultMetadata();
          } else {
            this.updateMetadata(this.influencer);
            this.config.trackInfluencerProfileImpression(username).subscribe({
              next: () => {},
              error: () => {}
            });
            if (this.isBrandViewer && this.isProViewer) {
              this.loadCompletedInvite(this.influencer._id);
            }
            this.loadPaidRecord(this.influencer._id);
          }
          this.loading = false;
          this.cd.detectChanges();
        },
        error: () => {
          this.influencer = null;
          this.error = 'Influencer not found.';
          this.setDefaultMetadata();
          this.loading = false;
          this.cd.detectChanges();
        },
      });
    });
  }

  private updateMetadata(influencer: any): void {
    const name = String(influencer?.name || '').trim() || 'Creator';
    const categories = Array.isArray(influencer?.categories)
      ? influencer.categories.slice(0, 2).join(', ')
      : '';
    const followers = this.formatFollowers(this.getTotalFollowers());
    const title = `${name}${categories ? ' - ' + categories : ''} | Influencer | TrendStarz`;
    const description = `Discover ${name}${categories ? ' (' + categories + ')' : ''} on TrendStarz. ${followers} followers. Contact for campaigns and brand partnerships.`;
    const canonical = `https://trendstarz.in/influencer/${influencer?.username || ''}`;

    this.titleService.setTitle(title);
    this.meta.updateTag({ name: 'description', content: description });
    this.meta.updateTag({ name: 'robots', content: 'index, follow' });
    this.meta.updateTag({ property: 'og:type', content: 'profile' });
    this.meta.updateTag({ property: 'og:title', content: title });
    this.meta.updateTag({ property: 'og:description', content: description });
    this.meta.updateTag({ property: 'og:url', content: canonical });
    this.meta.updateTag({ name: 'twitter:card', content: 'summary_large_image' });
    this.meta.updateTag({ name: 'twitter:title', content: title });
    this.meta.updateTag({ name: 'twitter:description', content: description });
    this.updateCanonical(canonical);

    if (isPlatformBrowser(this.platformId)) {
      (window as any).dataLayer = (window as any).dataLayer || [];
      (window as any).gtag?.('config', 'G-5912TSJYW5', {
        send_page_view: false,
        page_title: title,
        page_path: `/influencer/${influencer?.username}`,
        creator_name: name,
        creator_categories: categories,
      });
    }
  }

  private setDefaultMetadata(): void {
    const title = 'Influencer Profile | TrendStarz';
    const description = 'View influencer profile details and campaign highlights on TrendStarz.';
    this.titleService.setTitle(title);
    this.meta.updateTag({ name: 'description', content: description });
    this.meta.updateTag({ name: 'robots', content: 'noindex, nofollow' });
  }

  private updateCanonical(href: string): void {
    let canonical = this.document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
    if (!canonical) {
      canonical = this.document.createElement('link');
      canonical.setAttribute('rel', 'canonical');
      this.document.head.appendChild(canonical);
    }
    canonical.setAttribute('href', href);
  }

  private loadPaidRecord(creatorId: string) {
    this.paidRecord = null;
    if (!this.isLoggedIn || !creatorId) return;
    this.config.getSocialLinkStatus('Influencer', String(creatorId)).subscribe({
      next: (m) => {
        this.socialLinkStatus = m || {};
        this.cd.markForCheck();
      },
      error: () => undefined,
    });
    this.config.getCreatorRecord(String(creatorId)).subscribe({
      next: (r) => {
        this.paidRecord = r && r.completed + r.missed > 0 ? r : null;
        this.cd.markForCheck();
      },
      error: () => undefined,
    });
  }

  loadCompletedInvite(influencerId: string) {
    this.completedInviteLoading = true;
    // Ask the backend: does this brand have a completed invite with this influencer?
    this.config.getCompletedInviteWithInfluencer(influencerId).subscribe({
      next: (invite: any) => {
        this.completedInviteId = invite?._id ?? null;
        this.completedInviteLoading = false;
        this.cd.detectChanges();
      },
      error: () => {
        this.completedInviteLoading = false;
      },
    });
  }
}
