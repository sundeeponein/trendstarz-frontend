import { CollaborationRecordComponent } from '../../../shared/collaboration-record/collaboration-record.component';
import { Component, OnInit, ChangeDetectorRef, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { socialEditLink } from '../../../shared/profile-edit-link.util';
import { ConfigService } from '../../../shared/config.service';
import { of } from 'rxjs';
import { timeout, catchError } from 'rxjs/operators';
import { environment } from '../../../../environments/environment';
import { AdminConfirmDialogComponent } from '../../../shared/admin-confirm-dialog/admin-confirm-dialog.component';
import { buildDefaultUserTagOptions } from '../../../shared/constants/user-tag-options.constants';
import { buildSocialProfileUrl, normalizeSocialHandle } from '../../../shared/social-handle.util';
import {
  buildWhatsAppLink,
  creatorTierVerificationReminderMessage as buildCreatorTierVerificationReminderMessage,
  emailVerificationReminderMessage as buildEmailVerificationReminderMessage,
  mobileVerificationReminderMessage as buildMobileVerificationReminderMessage,
  mobileVerificationCallbackRequestMessage as buildMobileVerificationCallbackRequestMessage,
  premiumGrantedMessage as buildPremiumGrantedMessage,
} from '../../../shared/whatsapp-messages.util';
import { TIER_DESC_MAP } from '../../../shared/tiers.constants';
import {
  ProfileFlag,
  ProfileVerificationDashboard,
  ProfileVerificationService,
} from '../../../services/profile-verification.service';
import { ProfileReviewPanelComponent } from '../../../shared/profile-verification/profile-review-panel.component';
import { ImageGalleryModalComponent } from '../../../shared/components/image-gallery-modal/image-gallery-modal.component';
import { VerificationFieldComponent } from '../../../shared/components/verification-field/verification-field.component';
import { SocialMediaEditModalComponent, AdminUser, SocialMediaEditPayload } from '../../../shared/components/social-media-edit-modal/social-media-edit-modal.component';
import { SessionService } from '../../../core/session.service';
import { PushNotificationService } from '../../../core/push-notification.service';
import { AppPaginatorComponent } from '../../../shared/components/app-paginator/app-paginator.component';
import { ImageCropModalComponent } from '../../../shared/components/image-crop-modal/image-crop-modal.component';
import { CollaborationScoreApiService, CollaborationAudit } from '../../../services/collaboration-score-api.service';
import { MINIMUM_RATE_RUPEES, isBelowMinimumRate } from '../../../shared/rates.util';
import { paymentAmountRupees } from '../../../shared/payment-amount.util';

type AdminUserRole = 'influencer' | 'brand' | 'photographer';

// Backend responses are wrapped by its ResponseInterceptor as { success, data }.
type ApiEnvelope<T> = { success?: boolean; data?: T } & Partial<T>;
function unwrapApiData<T>(res: ApiEnvelope<T> | null | undefined): Partial<T> | undefined {
  if (!res) return undefined;
  return (res.data ?? res) as Partial<T>;
}

// Stage 3A-3: DECLARED vs VERIFIED vs OBSERVED as returned by
// GET admin/users/:type/:id/social-accounts/:socialAccountId/comparison.
type ComparisonStatus = 'match' | 'mismatch' | 'not_available';
interface ComparisonTier { key: string; label: string }
interface ComparisonReview {
  status: 'pending' | 'verified' | 'rejected';
  reviewedHandle?: string | null;
  reviewedTier?: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  note: string | null;
  changedSinceReview: boolean;
}
interface SocialAccountComparison {
  socialAccountId: string | null;
  declared: { handle: string; tier: string; followersCount: number | null };
  verified: { ownership: ComparisonReview; tier: ComparisonReview };
  observed: {
    available: boolean;
    lastAttempt: { status: 'success' | 'failed'; at: string | null; error: string | null } | null;
    latest: {
      observedHandle: string;
      observedFollowersCount: number | null;
      source: string;
      capturedAt: string;
      externalUrl: string;
    } | null;
  };
  comparison: {
    handle: { declared: string; observed: string | null; status: ComparisonStatus };
    tier: {
      declared: ComparisonTier | null;
      verified: ComparisonTier | null;
      observed: ComparisonTier | null;
      declaredVsObserved: ComparisonStatus;
      verifiedVsObserved: ComparisonStatus;
    };
    followers: { declared: number | null; observed: number | null; comparisonAvailable: boolean; difference: number | null };
  };
}

// Stage 3A-1: per-social-account verification as returned by
// GET admin/users/:type/:id/social-account-verifications.
type SocialReviewType = 'ownership' | 'tier';
interface SocialDecision {
  status: 'pending' | 'verified' | 'rejected';
  decidedHandle?: string;
  decidedTier?: string;
  decidedAt?: string;
  decidedByName?: string;
  note?: string;
  invalidatedAt?: string;
  invalidatedReason?: string;
  stale?: boolean;
  lastDecision?: SocialDecision;
}
/** Hosts reported that the account's link doesn't open. */
interface SocialLinkReport {
  status: 'open' | 'confirmed' | 'dismissed' | 'resolved';
  handle: string;
  count: number;
  firstReportedAt: string | null;
  lastReportedAt: string | null;
  resolvedByName?: string;
}
interface SocialAccountVerification {
  socialAccountId: string | null;
  ownershipVerification: SocialDecision;
  tierVerification: SocialDecision;
  linkReport?: SocialLinkReport | null;
}

// Stage 3A-2: latest platform observation as returned by
// GET admin/users/:type/:id/social-account-observations.
interface SocialAccountObservation {
  socialAccountId: string | null;
  platformKey: string;
  observable: boolean;
  /** Instagram/Facebook: Meta shares data only after the creator connects. */
  requiresConnection?: boolean;
  /** null = not looked up (e.g. a Fetch response). */
  connected?: boolean | null;
  /** Connected via Meta login: verified followers, last check, the tier they fit. */
  metaConnection?: { followers: number | null; checkedAt: string | null; suggestedTier: string | null } | null;
  observation: {
    status: 'success' | 'failed';
    lastError: string | null;
    lastAttemptAt: string | null;
    latest: {
      source: string;
      externalAccountId: string;
      observedHandle: string;
      observedFollowersCount: number | null;
      externalUrl: string;
      capturedAt: string;
      /** Set when our 30-day retention cleared the count (not hidden by the platform). */
      statisticsPurgedAt?: string | null;
    } | null;
  } | null;
}


/**
 * The user an admin endpoint saved. Endpoints answering { message, user } are
 * wrapped by the API as { success, data: { message, user } }, so reading
 * res.user missed it and the table kept its own guess instead of the saved row.
 */
function savedUser(res: any): any {
  return res?.user ?? res?.data?.user ?? null;
}

@Component({
  selector: 'app-admin-user-table',
  standalone: true,
  imports: [
    CollaborationRecordComponent,
    CommonModule,
    FormsModule,
    RouterModule,
    AdminConfirmDialogComponent,
    ProfileReviewPanelComponent,
    ImageGalleryModalComponent,
    VerificationFieldComponent,
    SocialMediaEditModalComponent,
    AppPaginatorComponent,
    ImageCropModalComponent,
  ],
  templateUrl: './admin-user-table.component.html',
  styleUrls: ['./admin-user-table.component.scss']
})
export class AdminUserTableComponent implements OnInit {
  /** 3D-1d: flags rates saved below the minimum (kept until the creator changes them). */
  readonly minimumRate = MINIMUM_RATE_RUPEES;
  readonly isBelowMinimumRate = isBelowMinimumRate;
  readonly paymentAmountRupees = paymentAmountRupees;

  filtersExpanded = true;
  searchQuery = '';
  currentPage = 1;
  pageSize = 25;
  readonly pageSizeOptions = [25, 50, 100, 250, 500, 1000];
  showInfluencerSection = true;
  showPhotographerSection = true;

  showUserDetailsModal = false;
  selectedUser: any = null;
  selectedUserType: AdminUserRole | null = null;
  selectedUserInternalNotes = '';
  selectedProfileVerification: ProfileVerificationDashboard | null = null;
  selectedProfileVerificationLoading = false;
  selectedUserCollabScore: CollaborationAudit | null = null;
  selectedUserCollabScoreLoading = false;
  /** Admin history of the open account (accept/delete/Premium/… — who and when). */
  selectedUserActions: Array<{ at: string; action: string; by: string; details: Record<string, unknown> }> = [];
  galleryModalOpen = false;
  galleryModalImages: string[] = [];
  galleryModalIndex = 0;

  private readonly defaultUserTagOptions = buildDefaultUserTagOptions();
  influencerBadgeOptions = [...this.defaultUserTagOptions.influencer];
  brandBadgeOptions = [...this.defaultUserTagOptions.brand];
  photographerBadgeOptions = [...this.defaultUserTagOptions.photographer];
  commissionBadgeOptions = [...this.defaultUserTagOptions.commission];
  readonly verificationStatusOptions = ['not_submitted', 'pending', 'approved', 'rejected', 'removed'];
  verificationNotesDraft: Record<string, string> = {};

    public getPremiumDurationLabel(duration: string | undefined): string {
      switch (duration) {
        case '1m':
          return '1 Month';
        case '3m':
          return '3 Months';
        case '1y':
          return '1 Year';
        default:
          return '';
      }
    }
  // Confirmation dialog state
  confirmDialogOpen = false;
  confirmDialogMessage = '';
  confirmDialogAction: (() => void) | null = null;

  showConfirm(message: string, action: () => void) {
    this.confirmDialogMessage = message;
    this.confirmDialogAction = action;
    this.confirmDialogOpen = true;
  }

  onConfirmDialogConfirm() {
    if (this.confirmDialogAction) this.confirmDialogAction();
    this.confirmDialogOpen = false;
    this.confirmDialogAction = null;
  }

  onConfirmDialogCancel() {
    this.confirmDialogOpen = false;
    this.confirmDialogAction = null;
  }
  private readonly handleUserRestoredRefresh = () => {
    this.fetchUsers(this.activeTab);
  };

  // Resolve locally-stored dev-mode uploads (relative "/assets/..." paths) to the backend origin;
  // Cloudinary URLs are already absolute and pass through unchanged.
  private normalizeImageUrl(url: string): string {
    if (!url.startsWith('/assets')) return url;
    const backend = (environment.apiBaseUrl || '').replace(/\/api\/?$/, '');
    return backend ? backend + url : url;
  }

  getProfileImage(user: any): string {
    if (!user.profileImages || !user.profileImages.length) return 'assets/default-profile.png';
    const img = user.profileImages[0];
    if (img && typeof img === 'object' && img.url) return this.normalizeImageUrl(img.url);
    if (typeof img === 'string' && img) return this.normalizeImageUrl(img);
    return 'assets/default-profile.png';
  }

  getBrandLogo(user: any): string {
    if (!user.brandLogo || !user.brandLogo.length) return 'assets/default-profile-brands.png';
    const img = user.brandLogo[0];
    if (img && typeof img === 'object' && img.url) return this.normalizeImageUrl(img.url);
    if (typeof img === 'string' && img) return this.normalizeImageUrl(img);
    return 'assets/default-profile-brands.png';
  }

  get selectedRole(): AdminUserRole {
    return this.selectedUserType || this.activeTab;
  }

  getUserAvatar(user: any, userType: AdminUserRole): string {
    return userType === 'brand' ? this.getBrandLogo(user) : this.getProfileImage(user);
  }

  hasRecroppableImage(user: any, userType: AdminUserRole): boolean {
    const avatar = this.getUserAvatar(user, userType);
    return !avatar.includes('default-profile');
  }

  // --- Admin recrop of an existing profile image/logo (no re-upload needed) ---
  cropModalOpen = false;
  cropSourceUrl: string | null = null;
  cropSaving = false;
  private cropTargetUser: any = null;
  private cropTargetRole: AdminUserRole | null = null;

  openRecropModal(user: any, role: AdminUserRole): void {
    this.cropTargetUser = user;
    this.cropTargetRole = role;
    this.cropSourceUrl = this.getUserAvatar(user, role);
    this.cropModalOpen = true;
  }

  onRecropCancelled(): void {
    this.cropModalOpen = false;
    this.cropSourceUrl = null;
    this.cropTargetUser = null;
    this.cropTargetRole = null;
  }

  onRecropCropped(file: File): void {
    const user = this.cropTargetUser;
    const role = this.cropTargetRole;
    if (!user || !role) { this.onRecropCancelled(); return; }
    this.cropSaving = true;
    const formData = new FormData();
    formData.append('file', file, file.name);
    const path = role === 'brand' ? 'brands' : role === 'photographer' ? 'photographers' : 'influencers';
    const sub = role === 'brand' ? 'logo' : 'profile';
    formData.append('folder', `${path}/${user._id}/${sub}`);
    this.configService.uploadImage(formData).subscribe({
      next: (uploaded: { url: string; public_id: string }) => {
        if (!uploaded?.url || !uploaded?.public_id) {
          this.cropSaving = false;
          alert('Image upload failed. Please try again.');
          return;
        }
        const body = role === 'brand'
          ? { brandLogo: [{ url: uploaded.url, public_id: uploaded.public_id }] }
          : { profileImages: [{ url: uploaded.url, public_id: uploaded.public_id }] };
        this.http.patch(`${environment.apiBaseUrl}/admin/${path}/${user._id}/images`, body, this.getAuthHeaders())
          .subscribe({
            next: () => {
              if (role === 'brand') user.brandLogo = body.brandLogo;
              else user.profileImages = body.profileImages;
              this.cropSaving = false;
              this.onRecropCancelled();
              this.cd.detectChanges();
            },
            error: (err) => {
              this.cropSaving = false;
              alert('Error saving cropped image: ' + (err?.error?.message || err?.message || 'Unknown error'));
            },
          });
      },
      error: (err) => {
        this.cropSaving = false;
        alert('Image upload failed: ' + (err?.error?.message || err?.message || 'Unknown error'));
      },
    });
  }

  getUserProfilePhotoStatus(user: any): string {
    const reviewItem = this.selectedProfileVerification?.checklist?.find(
      (item) => String(item?.label || '').toLowerCase() === 'profile photo',
    );
    if (reviewItem?.status) return reviewItem.status;
    const avatar = this.getUserAvatar(user, this.selectedUserType || this.activeTab);
    return avatar.includes('default-profile') ? 'Missing' : 'Attached';
  }

  isProfilePhotoVerified(user: any): boolean {
    return this.getUserProfilePhotoStatus(user) === 'Verified';
  }

  isPhotoPolicyViolation(): boolean {
    return (this.selectedProfileVerification?.actionRequired || []).some(
      (flag: any) => flag.flagCode === 'PROFILE_PHOTO_POLICY' && flag.status === 'Open',
    );
  }

  private static readonly FLAG_LABELS: Record<string, { label: string; cls: string }> = {
    PROFILE_PHOTO_QUALITY:       { label: 'Quality Issue',    cls: 'flag-chip--quality' },
    PROFILE_PHOTO_SCREENSHOT:    { label: 'Screenshot',       cls: 'flag-chip--quality' },
    PROFILE_PHOTO_CELEBRITY:     { label: 'Fake/Celebrity',   cls: 'flag-chip--policy'  },
    PROFILE_PHOTO_GROUP:         { label: 'Group Photo',      cls: 'flag-chip--quality' },
    PROFILE_PHOTO_BLURRY:        { label: 'Blurry',           cls: 'flag-chip--quality' },
    PROFILE_PHOTO_LOGO:          { label: 'Logo',             cls: 'flag-chip--quality' },
    PROFILE_PHOTO_LOW_QUALITY:   { label: 'Low Quality',      cls: 'flag-chip--quality' },
    FACE_NOT_VISIBLE:            { label: 'Face Not Visible', cls: 'flag-chip--quality' },
    PROFILE_PHOTO_POLICY:        { label: 'Policy Violation', cls: 'flag-chip--policy'  },
    PROFILE_PHOTO_CONTACT_INFO:  { label: 'Contact Info',     cls: 'flag-chip--policy'  },
    PROFILE_PHOTO_QR_CODE:       { label: 'QR Code',          cls: 'flag-chip--policy'  },
    PORTFOLIO_MISSING:           { label: 'Gallery Missing',  cls: 'flag-chip--warn'    },
    PORTFOLIO_SCREENSHOT:        { label: 'Screenshot',       cls: 'flag-chip--quality' },
    PORTFOLIO_LOW_QUALITY:       { label: 'Low Quality',      cls: 'flag-chip--quality' },
    PORTFOLIO_DUPLICATE:         { label: 'Duplicate',        cls: 'flag-chip--quality' },
    PORTFOLIO_WATERMARK:         { label: 'Watermark',        cls: 'flag-chip--quality' },
  };

  private getOpenFlagBadges(codes: string[]): { label: string; cls: string }[] {
    const open = new Set(
      (this.selectedProfileVerification?.actionRequired || [])
        .filter((f: any) => f.status === 'Open')
        .map((f: any) => String(f.flagCode || '')),
    );
    const codeSet = new Set(codes);
    const labels = AdminUserTableComponent.FLAG_LABELS;
    return Array.from(open)
      .filter((code) => codeSet.has(code) && labels[code])
      .map((code) => labels[code]);
  }

  getProfilePhotoOpenFlags(): { label: string; cls: string }[] {
    return this.getOpenFlagBadges([
      'PROFILE_PHOTO_QUALITY', 'PROFILE_PHOTO_SCREENSHOT', 'PROFILE_PHOTO_CELEBRITY',
      'PROFILE_PHOTO_GROUP', 'PROFILE_PHOTO_BLURRY', 'PROFILE_PHOTO_LOGO',
      'PROFILE_PHOTO_LOW_QUALITY', 'FACE_NOT_VISIBLE', 'PROFILE_PHOTO_POLICY',
      'PROFILE_PHOTO_CONTACT_INFO', 'PROFILE_PHOTO_QR_CODE',
    ]);
  }

  getGalleryOpenFlags(): { label: string; cls: string }[] {
    return this.getOpenFlagBadges([
      'PORTFOLIO_MISSING', 'PORTFOLIO_SCREENSHOT', 'PORTFOLIO_LOW_QUALITY',
      'PORTFOLIO_DUPLICATE', 'PORTFOLIO_WATERMARK',
    ]);
  }

  getActivePhotoFlagCode(): string {
    const open = (this.selectedProfileVerification?.actionRequired || [])
      .filter((f: any) => f.status === 'Open')
      .map((f: any) => String(f.flagCode || ''));
    // Priority maps existing stored codes → the category option code shown in the selector
    const codeToCategory: Record<string, string> = {
      PROFILE_PHOTO_CONTACT_INFO: 'PROFILE_PHOTO_CONTACT_INFO',
      PROFILE_PHOTO_QR_CODE:      'PROFILE_PHOTO_QR_CODE',
      PROFILE_PHOTO_POLICY:       'PROFILE_PHOTO_POLICY',
      PROFILE_PHOTO_CELEBRITY:    'PROFILE_PHOTO_CELEBRITY',
      PROFILE_PHOTO_LOGO:         'PROFILE_PHOTO_CELEBRITY',
      PROFILE_PHOTO_SCREENSHOT:   'PROFILE_PHOTO_SCREENSHOT',
      PROFILE_PHOTO_QUALITY:      'PROFILE_PHOTO_QUALITY',
      PROFILE_PHOTO_BLURRY:       'PROFILE_PHOTO_QUALITY',
      PROFILE_PHOTO_LOW_QUALITY:  'PROFILE_PHOTO_QUALITY',
      PROFILE_PHOTO_GROUP:        'FACE_NOT_VISIBLE',
      FACE_NOT_VISIBLE:           'FACE_NOT_VISIBLE',
    };
    const priority = [
      'PROFILE_PHOTO_CONTACT_INFO', 'PROFILE_PHOTO_QR_CODE', 'PROFILE_PHOTO_POLICY',
      'PROFILE_PHOTO_CELEBRITY', 'PROFILE_PHOTO_LOGO',
      'PROFILE_PHOTO_SCREENSHOT',
      'PROFILE_PHOTO_QUALITY', 'PROFILE_PHOTO_BLURRY', 'PROFILE_PHOTO_LOW_QUALITY',
      'PROFILE_PHOTO_GROUP', 'FACE_NOT_VISIBLE',
    ];
    const found = priority.find((c) => open.includes(c));
    return found ? (codeToCategory[found] || found) : '';
  }

  getActiveGalleryFlagCode(): string {
    const open = (this.selectedProfileVerification?.actionRequired || [])
      .filter((f: any) => f.status === 'Open')
      .map((f: any) => String(f.flagCode || ''));
    const codeToCategory: Record<string, string> = {
      PORTFOLIO_MISSING:     'PORTFOLIO_MISSING',
      PORTFOLIO_SCREENSHOT:  'PORTFOLIO_SCREENSHOT',
      PORTFOLIO_DUPLICATE:   'PORTFOLIO_DUPLICATE',
      PORTFOLIO_LOW_QUALITY: 'PORTFOLIO_LOW_QUALITY',
      PORTFOLIO_WATERMARK:   'PORTFOLIO_LOW_QUALITY',
    };
    const priority = ['PORTFOLIO_MISSING', 'PORTFOLIO_SCREENSHOT', 'PORTFOLIO_DUPLICATE',
      'PORTFOLIO_LOW_QUALITY', 'PORTFOLIO_WATERMARK'];
    const found = priority.find((c) => open.includes(c));
    return found ? (codeToCategory[found] || found) : '';
  }

  // Photo flag options — 5 categories, each maps to one representative flag code.
  // Policy Violation is the only HIGH severity group.
  readonly PHOTO_FLAG_OPTIONS = [
    { code: 'PROFILE_PHOTO_QUALITY',      label: 'Quality Issue',       cls: 'flag-chip--quality', policy: false,
      hint: 'Blurry · Low Quality · Poor Lighting · Cropped Face' },
    { code: 'FACE_NOT_VISIBLE',           label: 'Face Visibility',     cls: 'flag-chip--quality', policy: false,
      hint: 'Group Photo · No Face · Covered Face · Sunglasses' },
    { code: 'PROFILE_PHOTO_SCREENSHOT',   label: 'Screenshot',          cls: 'flag-chip--quality', policy: false,
      hint: 'Instagram · Facebook · App UI screenshot' },
    { code: 'PROFILE_PHOTO_CELEBRITY',    label: 'Identity Issue',      cls: 'flag-chip--quality', policy: false,
      hint: 'Fake/Celebrity · Logo · Non-Personal Image' },
    { code: 'PROFILE_PHOTO_CONTACT_INFO', label: 'Contact Info ⚠',     cls: 'flag-chip--policy',  policy: true,
      hint: 'Phone number · Email · Social handle in photo' },
    { code: 'PROFILE_PHOTO_QR_CODE',      label: 'QR Code ⚠',          cls: 'flag-chip--policy',  policy: true,
      hint: 'QR code · Booking link in photo' },
    { code: 'PROFILE_PHOTO_POLICY',       label: 'Other Policy ⚠',     cls: 'flag-chip--policy',  policy: true,
      hint: 'Other platform guideline violation' },
  ];

  // Gallery flag options — 4 categories
  readonly GALLERY_FLAG_OPTIONS = [
    { code: 'PORTFOLIO_LOW_QUALITY', label: 'Quality Issue',    hint: 'Low Quality · Watermark' },
    { code: 'PORTFOLIO_SCREENSHOT',  label: 'Screenshot',       hint: 'Screenshots in gallery' },
    { code: 'PORTFOLIO_DUPLICATE',   label: 'Duplicate Content',hint: 'Duplicate images' },
    { code: 'PORTFOLIO_MISSING',     label: 'Missing Gallery',  hint: 'No valid gallery images' },
  ];

  showVerificationControls = false;
  otpVerificationEnabled = false;

  setProfilePhotoFlag(code: string): void {
    if (!this.selectedUser || !this.selectedUserType) return;
    const userId = String(this.selectedUser?._id || '');
    if (!userId) return;
    const opt = this.PHOTO_FLAG_OPTIONS.find((o) => o.code === code);
    if (!opt) return;
    this.http
      .patch(
        `${environment.apiBaseUrl}/admin/users/${this.selectedUserType}/${userId}/contact-verification`,
        { profilePhotoVerified: false, photoFlagCode: code },
        this.getAuthHeaders(),
      )
      .pipe(catchError((err) => {
        alert('Error: ' + (err?.error?.message || err?.message || 'Unknown error'));
        return of(null);
      }))
      .subscribe((res: any) => {
        if (!res) return;
        this.loadSelectedProfileVerification();
        this.fetchUsers();
      });
  }

  setGalleryFlag(code: string): void {
    if (!this.selectedUser || !this.selectedUserType) return;
    const userId = String(this.selectedUser?._id || '');
    if (!userId) return;
    this.http
      .patch(
        `${environment.apiBaseUrl}/admin/users/${this.selectedUserType}/${userId}/contact-verification`,
        { galleryImagesVerified: false, galleryFlagCode: code },
        this.getAuthHeaders(),
      )
      .pipe(catchError((err) => {
        alert('Error: ' + (err?.error?.message || err?.message || 'Unknown error'));
        return of(null);
      }))
      .subscribe((res: any) => {
        if (!res) return;
        this.loadSelectedProfileVerification();
        this.fetchUsers();
      });
  }

  private getChecklistStatus(label: string): string {
    const reviewItem = this.selectedProfileVerification?.checklist?.find(
      (item) => String(item?.label || '').toLowerCase() === label.toLowerCase(),
    );
    return String(reviewItem?.status || '');
  }

  getUserGalleryImageCount(user: any): number {
    const explicitGallery = Array.isArray(user?.galleryImages)
      ? user.galleryImages
      : Array.isArray(user?.products)
        ? user.products
        : [];
    const profileImages = Array.isArray(user?.profileImages) ? user.profileImages : [];
    return explicitGallery.filter((img: any) => !!(img?.url || img)).length + Math.max(0, profileImages.length - 1);
  }

  getUserGalleryImages(user: any): string[] {
    const explicitGallery = Array.isArray(user?.galleryImages)
      ? user.galleryImages
      : Array.isArray(user?.products)
        ? user.products
        : [];
    const profileImages = Array.isArray(user?.profileImages) ? user.profileImages.slice(1) : [];
    return [...explicitGallery, ...profileImages]
      .map((img: any) => String(img?.url || img || '').trim())
      .filter((url: string) => !!url);
  }

  openUserGalleryModal(user: any, index = 0): void {
    const images = this.getUserGalleryImages(user);
    if (!images.length) return;
    this.galleryModalImages = images;
    this.galleryModalIndex = Math.max(0, Math.min(index, images.length - 1));
    this.galleryModalOpen = true;
  }

  closeGalleryModal(): void {
    this.galleryModalOpen = false;
    this.galleryModalImages = [];
    this.galleryModalIndex = 0;
  }

  getUserGalleryStatus(user: any): string {
    const status = this.getChecklistStatus('Gallery Images Attached');
    if (status) return status;
    return this.getUserGalleryImageCount(user) > 0 ? 'Attached' : 'Missing';
  }

  isGalleryImagesVerified(user: any): boolean {
    return this.getUserGalleryStatus(user) === 'Verified' || this.getUserGalleryStatus(user) === 'Attached';
  }

  getUserCreatorTiers(user: any): string[] {
    const tiers = (Array.isArray(user?.socialMedia) ? user.socialMedia : [])
      .map((sm: any) => this.getSocialTierLabel(sm))
      .filter((tier: string) => !!tier);
    return Array.from(new Set(tiers));
  }

  getUserCreatorTierSummary(user: any): string {
    const entries = (Array.isArray(user?.socialMedia) ? user.socialMedia : [])
      .filter((sm: any) => sm?.tier)
      .map((sm: any) => {
        const platformKey = this.resolveSocialPlatform(sm);
        const platformLabel = this.getSocialLabel(platformKey);
        const tierLabel = this.getSocialTierLabel(sm);
        return `${platformLabel}: ${tierLabel}`;
      });
    return entries.length ? entries.join(', ') : '-';
  }

  getUserCreatorTierStatus(): string {
    return this.getChecklistStatus('Social Profile & Creator Tier') || 'Verified';
  }

  isCreatorTierVerified(): boolean {
    return this.getUserCreatorTierStatus() === 'Verified';
  }

  getUserLocationVerificationStatus(user: any): string {
    const checks = this.selectedProfileVerification?.verificationChecks || {};
    const hasLocationIssue = (this.selectedProfileVerification?.actionRequired || []).some((flag: any) =>
      ['LOCATION_MISSING', 'LOCATION_MISMATCH', 'INTERNATIONAL_LOCATION'].includes(String(flag?.flagCode || '')),
    );
    const hasLocation = !!(user?.location?.state || user?.location?.district);
    return checks['locationVerified'] || user?.locationVerified || (hasLocation && !hasLocationIssue) ? 'Verified' : 'Pending';
  }

  isLocationVerified(user: any): boolean {
    return this.getUserLocationVerificationStatus(user) === 'Verified';
  }

  getUserPaymentVerificationStatus(user: any): string {
    const status = this.getChecklistStatus('Payment Method Verified');
    if (status === 'Action Required' || status === 'Not Added') return status;
    if (!this.hasUserPaymentMethod(user)) return 'Not Added';
    const checks = this.selectedProfileVerification?.verificationChecks || {};
    return checks['paymentVerified'] || user?.paymentVerified || this.hasUserPaymentMethod(user) ? 'Verified' : 'Not Added';
  }

  isPaymentMethodVerified(user: any): boolean {
    return this.getUserPaymentVerificationStatus(user) === 'Verified';
  }

  getUserDisplayName(user: any): string {
    return user?.brandName || user?.name || '-';
  }

  getUserHandle(user: any): string {
    const handle = user?.username || user?.brandUsername || user?.userName || user?.brand_username;
    return handle ? `@${handle}` : '-';
  }

  getUserPublicId(user: any): string {
    return user?.publicId || '';
  }

  getUserVisibilityLabel(user: any): string {
    const value = String(user?.profileVisibility || '').trim().toUpperCase();
    if (value === 'MEMBERS_ONLY') return 'Members Only';
    if (value === 'PRIVATE') return 'Private';
    return 'Public';
  }

  getUserVisibilityBadgeClass(user: any): string {
    const value = String(user?.profileVisibility || '').trim().toUpperCase();
    if (value === 'MEMBERS_ONLY') return 'ts-status-pending';
    if (value === 'PRIVATE') return 'ts-status-rejected';
    return 'ts-status-accepted';
  }

  copiedDatabaseId = '';

  // The Mongo _id, not the cosmetic INF-prefixed publicId — this is also the
  // Cloudinary folder name for the user's uploads, so admins can paste it
  // straight into Cloudinary's own media library search.
  copyDatabaseId(id: string): void {
    const text = String(id || '').trim();
    if (!text) return;
    const done = () => {
      this.copiedDatabaseId = text;
      this.cd.detectChanges();
      setTimeout(() => {
        this.copiedDatabaseId = '';
        this.cd.detectChanges();
      }, 2000);
    };
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => this.fallbackCopyDatabaseId(text, done));
      return;
    }
    this.fallbackCopyDatabaseId(text, done);
  }

  private fallbackCopyDatabaseId(text: string, done: () => void): void {
    if (typeof document === 'undefined') return;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    document.body.removeChild(textarea);
    done();
  }

  getUserStatusKey(user: any): 'active' | 'pending' | 'suspended' | 'rejected' | 'disabled' | 'other' {
    if (this.isDeletedUser(user)) return 'disabled';
    const status = String(user?.status || '').trim().toLowerCase();
    if (['accepted', 'approved', 'active'].includes(status)) return 'active';
    if (['pending', 'pending_verification', 'pending_review', 'new'].includes(status)) return 'pending';
    if (['suspended', 'blocked'].includes(status)) return 'suspended';
    if (['rejected', 'declined'].includes(status)) return 'rejected';
    if (['disabled', 'deleted', 'removed'].includes(status)) return 'disabled';
    return 'other';
  }

  getUserStatusLabel(user: any): string {
    const key = this.getUserStatusKey(user);
    if (key === 'active') return 'Active';
    if (key === 'pending') return 'Pending';
    if (key === 'suspended') return 'Suspended';
    if (key === 'rejected') return 'Rejected';
    if (key === 'disabled') return 'Disabled';
    const raw = String(user?.status || '').trim();
    return raw ? raw.replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase()) : 'Unknown';
  }

  getUserStatusBadgeClass(user: any): string {
    const key = this.getUserStatusKey(user);
    if (key === 'active') return 'ts-status-accepted';
    if (key === 'suspended' || key === 'rejected') return 'ts-status-rejected';
    if (key === 'disabled') return 'ts-status-deleted';
    return `ts-status-${key}`;
  }

  getUserStatusRowClass(user: any): string {
    const key = this.getUserStatusKey(user);
    const styleKey = key === 'active'
      ? 'accepted'
      : key === 'disabled'
        ? 'deleted'
        : (key === 'suspended' ? 'rejected' : key);
    return `ts-status-row ts-status-row--${styleKey}`;
  }

  private isDeletedUser(user: any): boolean {
    const isDeleted = String(user?.isDeleted || '').toLowerCase() === 'true';
    const status = String(user?.status || '').trim().toLowerCase();
    return user?.isDeleted === true || isDeleted || status === 'deleted';
  }

  getUserCategoryList(user: any): string[] {
    if (Array.isArray(user?.categories) && user.categories.length) return user.categories;
    if (Array.isArray(user?.skills) && user.skills.length) return user.skills;
    return [];
  }

  getUserCreatorTypesLabel(user: any): string {
    const values = Array.isArray(user?.creatorTypes) ? user.creatorTypes : [];
    const cleaned = values.map((item: any) => String(item || '').trim()).filter((item: string) => !!item);
    return cleaned.length ? cleaned.join(', ') : '-';
  }

  getUserInfluencerCategoryLabel(user: any): string {
    return String(user?.influencerCategory || '').trim() || '-';
  }

  getUserCollaborationAvailabilityLabel(user: any): string {
    const collab = user?.collaborationAvailability || {};
    if (!collab || collab.enabled === false) return '-';
    const parts: string[] = [];
    if (Array.isArray(collab.collaborationTypes) && collab.collaborationTypes.length) {
      parts.push(`Types: ${collab.collaborationTypes.join(', ')}`);
    }
    if (collab.preference) {
      parts.push(`Preference: ${collab.preference}`);
    }
    if (Array.isArray(collab.availableFor) && collab.availableFor.length) {
      parts.push(`Available for: ${collab.availableFor.join(', ')}`);
    }
    if (collab.openToTravel) {
      parts.push('Open to travel');
    }
    return parts.length ? parts.join(' | ') : 'Enabled';
  }

  getUserStateLabel(user: any): string {
    const district = user?.location?.district || '';
    const state = user?.location?.state || '';
    if (district && state) return `${district} | ${state}`;
    return district || state || '-';
  }

  getUserStartingPrice(user: any): string {
    const value = user?.promotionalPrice ?? user?.price ?? user?.pricing?.startingFrom;
    if (value === null || value === undefined || value === '') return '-';
    return `Rs ${value} / post`;
  }

  getUserAllSocialPlatforms(user: any): Array<{ platform: string; icon: string; href: string; handle: string; tierLabel: string }> {
    const rows = Array.isArray(user?.socialMedia) ? user.socialMedia : [];
    return rows
      .map((sm: any) => {
        const platformKey = this.resolveSocialPlatform(sm);
        const href = this.resolveSocialHref(sm, platformKey);
        const handle =
          normalizeSocialHandle(sm?.handle, platformKey) ||
          normalizeSocialHandle(sm?.url, platformKey);
        if (!href && !handle) return null;
        return {
          platform: this.getSocialLabel(platformKey),
          icon: this.getSocialIcon(platformKey),
          href: href || '',
          handle: handle ? `@${handle}` : '',
          tierLabel: this.getSocialTierLabel(sm),
        };
      })
      .filter((item: { platform: string; icon: string; href: string; handle: string; tierLabel: string } | null): item is { platform: string; icon: string; href: string; handle: string; tierLabel: string } => !!item);
  }

  getUserSocialRateGroups(user: any): Array<{ platform: string; icon: string; href: string; handle: string; tierLabel: string; items: Array<{ name: string; price: number }> }> {
    const rows = Array.isArray(user?.socialMedia) ? user.socialMedia : [];
    return rows
      .map((sm: any) => {
        const platformKey = this.resolveSocialPlatform(sm);
        const platform = this.getSocialLabel(platformKey);
        const href = this.resolveSocialHref(sm, platformKey);
        const handle =
          normalizeSocialHandle(sm?.handle, platformKey) ||
          normalizeSocialHandle(sm?.url, platformKey);
        const items = (Array.isArray(sm?.contentTypes) ? sm.contentTypes : [])
          .filter((ct: any) => this.isEnabledPricedItem(ct))
          .map((ct: any) => ({
            name: String(ct?.name || ct?.label || '').trim(),
            price: Number(ct?.price) || 0,
          }))
          .filter((item: any) => item.name && item.price > 0);
        return {
          platform,
          icon: this.getSocialIcon(platformKey),
          href: href || '',
          handle: handle ? `@${handle}` : '',
          tierLabel: this.getSocialTierLabel(sm),
          items,
        };
      })
      .filter((group: any) => group.items.length > 0);
  }

  getUserServiceRates(user: any): Array<{ name: string; price: number }> {
    const pricing = Array.isArray(user?.pricing) ? user.pricing : [];
    return pricing
      .filter((item: any) => this.isEnabledPricedItem(item))
      .map((item: any) => ({
        name: String(item?.name || item?.key || item?.label || '').trim(),
        price: Number(item?.price) || 0,
      }))
      .filter((item: any) => item.name && item.price > 0);
  }

  hasUserRateDetails(user: any): boolean {
    return this.getUserSocialRateGroups(user).length > 0 || this.getUserServiceRates(user).length > 0;
  }

  private isEnabledPricedItem(item: any): boolean {
    const price = Number(item?.price);
    if (!Number.isFinite(price) || price <= 0) return false;
    if ('enabled' in item) return item.enabled === true;
    if ('selected' in item) return item.selected === true;
    return false;
  }

  private parseCountValue(value: any): number {
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    if (typeof value === 'string') {
      const cleaned = value.replace(/[^\d.]/g, '');
      if (!cleaned) return 0;
      const parsed = Number(cleaned);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    return 0;
  }

  getUserLanguages(user: any): string {
    if (!Array.isArray(user?.languages) || !user.languages.length) return '-';
    return user.languages.join(', ');
  }

  getUserCategoriesLabel(user: any): string {
    const list = this.getUserCategoryList(user);
    return list.length ? list.join(', ') : '-';
  }

  getUserProfileTraffic(user: any): { impressions: number; clicks: number } {
    return {
      impressions: Number(user?.profileTraffic?.impressions ?? 0),
      clicks: Number(user?.profileTraffic?.clicks ?? 0),
    };
  }

  getUserVerificationStatus(user: any): string {
    return String(user?.verificationStatus || 'not_submitted');
  }

  getVerificationStatusLabel(status: any): string {
    const normalized = String(status || 'not_submitted').trim().toLowerCase();
    switch (normalized) {
      case 'pending':
        return 'Pending Review';
      case 'approved':
        return 'Verified';
      case 'rejected':
        return 'Rejected';
      case 'removed':
        return 'Removed';
      case 'not_submitted':
      default:
        return 'Not Submitted';
    }
  }

  hasVerificationDocuments(user: any): boolean {
    return Array.isArray(user?.verificationDocuments) && user.verificationDocuments.length > 0;
  }

  getUserPaymentMethodLabel(user: any): string {
    const payout = user?.payout || {};
    const upiId = String(payout?.upiId || '').trim();
    const mobile = String(payout?.mobile || '').trim();
    const accountHolderName = String(payout?.accountHolderName || '').trim();
    if (upiId || mobile || accountHolderName) {
      const parts: string[] = [];
      if (upiId) parts.push(`UPI: ${upiId}`);
      if (mobile) parts.push(`Mobile: ${mobile}`);
      if (accountHolderName) parts.push(`Name: ${accountHolderName}`);
      return parts.join(' | ');
    }
    const method = String(user?.latestPayment?.paymentMethod || '').toLowerCase();
    if (method === 'upi') return 'UPI';
    if (method === 'qr') return 'QR Code';
    if (user?.isPremium && (!method || method === 'admin')) {
      const duration = this.getPremiumDurationLabel(user?.premiumDuration);
      return duration ? `Admin Granted (${duration})` : 'Admin Granted';
    }
    return 'Add payment method';
  }

  hasUserPaymentMethod(user: any): boolean {
    const payout = user?.payout || {};
    return !!(
      String(payout?.upiId || '').trim() ||
      String(payout?.mobile || '').trim() ||
      String(payout?.accountHolderName || '').trim()
    );
  }

  getUserPremiumLabel(user: any): string {
    if (!user?.isPremium) return 'Free';
    const period = this.getPremiumPeriod(user);
    const grantedByAdmin = user?.premiumSource === 'admin' ? ' — Granted by Admin' : '';
    if (period?.end) return `Premium till ${period.end.toLocaleDateString('en-IN')}${grantedByAdmin}`;
    return `Premium${grantedByAdmin}`;
  }

  getSocialMediaItems(user: any): Array<{ href: string; icon: string; label: string; handle: string; followers: number; shortLabel: string; tierLabel: string }> {
    if (!Array.isArray(user?.socialMedia)) return [];
    return user.socialMedia
      .map((sm: any) => {
        const platform = this.resolveSocialPlatform(sm);
        const href = this.resolveSocialHref(sm, platform);
        const followers = this.parseCountValue(sm?.followersCount);
        const rawHandle =
          normalizeSocialHandle(sm?.handle, platform) ||
          normalizeSocialHandle(sm?.url, platform);
        const label = this.getSocialLabel(platform);
        const tierLabel = this.getSocialTierLabel(sm);
        if (!href && !rawHandle && !tierLabel && platform === 'social') return null;
        return {
          href: href || '#',
          icon: this.getSocialIcon(platform),
          label,
          shortLabel: this.getSocialShortLabel(platform),
          handle: rawHandle ? `@${rawHandle}` : '-',
          followers,
          tierLabel,
        };
      })
        .filter((item: any): item is { href: string; icon: string; label: string; handle: string; followers: number; shortLabel: string; tierLabel: string } => !!item);
  }

  getTableSocialMediaItems(user: any): Array<{ href: string; icon: string; label: string; handle: string; followers: number; shortLabel: string; tierLabel: string }> {
    return this.getSocialMediaItems(user).slice(0, 3);
  }

  getTierValue(user: any): 'premium' | 'free' {
    return user?.isPremium ? 'premium' : 'free';
  }

  onTierSelectChange(
    user: any,
    userType: 'influencer' | 'brand' | 'photographer',
    value: 'premium' | 'free' | string,
  ): void {
    if (!user?._id) return;
    const normalized = value === 'premium' ? 'premium' : 'free';
    if (normalized === 'premium' && !user.isPremium) {
      this.openPremiumModal(user._id, userType);
      return;
    }
    if (normalized === 'free' && user.isPremium) {
      this.setPremium(user._id, false, userType);
    }
  }

  private resolveSocialPlatform(sm: any): string {
    const explicit = String(sm?.platform || sm?.type || sm?.channel || '').toLowerCase();
    const link = String(sm?.url || '').toLowerCase();
    if (explicit.includes('insta') || link.includes('instagram.com')) return 'instagram';
    if (explicit.includes('youtube') || link.includes('youtube.com') || link.includes('youtu.be')) return 'youtube';
    if (explicit.includes('facebook') || link.includes('facebook.com')) return 'facebook';
    if (explicit.includes('twitter') || explicit === 'x' || link.includes('x.com') || link.includes('twitter.com')) return 'x';
    if (explicit.includes('linkedin') || link.includes('linkedin.com')) return 'linkedin';
    return 'social';
  }

  private resolveSocialHref(sm: any, platform: string): string {
    const rawUrl = String(sm?.url || '').trim();
    if (rawUrl) {
      if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) return rawUrl;
      return `https://${rawUrl}`;
    }
    return buildSocialProfileUrl(platform, sm?.handle, sm?.platformAccountId);
  }

  private getSocialTierLabel(sm: any): string {
    const tier = String(sm?.tier || '').trim();
    if (!tier) return '';
    const desc = String(sm?.tierDesc || sm?.desc || TIER_DESC_MAP[tier.toLowerCase()] || '').trim();
    return desc ? `${tier} (${desc})` : tier;
  }

  private getSocialIcon(platform: string): string {
    if (platform === 'instagram') return 'bi-instagram';
    if (platform === 'youtube') return 'bi-youtube';
    if (platform === 'facebook') return 'bi-facebook';
    if (platform === 'x') return 'bi-twitter-x';
    if (platform === 'linkedin') return 'bi-linkedin';
    return 'bi-link-45deg';
  }

  private getSocialLabel(platform: string): string {
    if (platform === 'instagram') return 'Instagram';
    if (platform === 'youtube') return 'YouTube';
    if (platform === 'facebook') return 'Facebook';
    if (platform === 'x') return 'X';
    if (platform === 'linkedin') return 'LinkedIn';
    return 'Social';
  }

  private getSocialShortLabel(platform: string): string {
    if (platform === 'instagram') return 'IG';
    if (platform === 'youtube') return 'YT';
    if (platform === 'facebook') return 'FB';
    if (platform === 'x') return 'X';
    if (platform === 'linkedin') return 'IN';
    return 'SM';
  }

  getRoleTitle(): string {
    if (this.activeTab === 'influencer') return 'Influencers';
    if (this.activeTab === 'brand') return 'Brands';
    return 'Photo/Video';
  }

  getSignupSource(user: any): string {
    const source = user?.signupAttribution?.source;
    const audience = user?.signupAttribution?.audience;
    const campaign = user?.signupAttribution?.campaign;
    const content = user?.signupAttribution?.content;
    const parts = [audience, campaign, content].filter(Boolean);
    if (!source && !parts.length) return '-';
    if (source && parts.length) return `${source} (${parts.join(' / ')})`;
    return source || parts.join(' / ') || '-';
  }

  private getSignupSourceFilterValue(user: any): string {
    return [
      user?.signupAttribution?.source,
      user?.signupAttribution?.audience,
      user?.signupAttribution?.campaign,
      user?.signupAttribution?.content,
    ].filter(Boolean).join(' ');
  }
  // Helper to calculate premium end date for display if backend does not provide
  getPremiumPeriod(user: any): { start: Date, end: Date } | null {
    if (!user.isPremium) return null;
    // Prefer backend dates if present
    if (user.premiumStart && user.premiumEnd) {
      return { start: new Date(user.premiumStart), end: new Date(user.premiumEnd) };
    }
    // Fallback: calculate from acceptedAt and premiumDuration
    if (user.acceptedAt && user.premiumDuration) {
      const start = new Date(user.acceptedAt);
      let end = new Date(start);
      if (user.premiumDuration === '1m') end.setMonth(end.getMonth() + 1);
      else if (user.premiumDuration === '3m') end.setMonth(end.getMonth() + 3);
      else if (user.premiumDuration === '1y') end.setFullYear(end.getFullYear() + 1);
      return { start, end };
    }
    return null;
  }
  openPremiumModal(userId: string, userType: 'influencer' | 'brand' | 'photographer') {
      this.premiumUserId = userId;
      this.premiumDuration = '';
      this.premiumIsPremium = true;
      this.premiumType = userType;
      this.showPremiumModal = true;
      // debug: open premium modal
    }
  activeTab: 'influencer' | 'brand' | 'photographer' = 'influencer'; // Default to influencer tab
  influencers: any[] = [];
  brands: any[] = [];
  photographers: any[] = [];
  filteredInfluencers: any[] = [];
  filteredBrands: any[] = [];
  filteredPhotographers: any[] = [];

  // Filter properties
  influencerFilters = {
    status: '',
    premium: '',
    creatorTier: '',
    category: '',
    state: '',
    district: '',
    signupSource: '',
    badgeTag: '',
    userPlatform: '',
    emailVerified: '',
    mobileVerified: '',
    contactVerification: '',
    registeredFrom: '',
    registeredTo: ''
  };
  brandFilters = {
    status: '',
    premium: '',
    creatorTier: '',
    category: '',
    state: '',
    district: '',
    signupSource: '',
    badgeTag: '',
    userPlatform: '',
    emailVerified: '',
    mobileVerified: '',
    contactVerification: '',
    registeredFrom: '',
    registeredTo: ''
  };
  photographerFilters = {
    status: '',
    premium: '',
    creatorTier: '',
    category: '',
    state: '',
    district: '',
    signupSource: '',
    badgeTag: '',
    userPlatform: '',
    emailVerified: '',
    mobileVerified: '',
    contactVerification: '',
    registeredFrom: '',
    registeredTo: ''
  };

  registeredSortOrder: 'newest' | 'oldest' = 'newest';

  onSortOrderChange(): void {
    this.applyFilters('influencer');
    this.applyFilters('brand');
    this.applyFilters('photographer');
    this.currentPage = 1;
  }

  // Available filter options
  categoriesArray: string[] = [];
  statesArray: string[] = [];
  creatorTiersArray: string[] = [];
  statusArray: string[] = [];
  signupSourcesArray: string[] = [];
  userTagsArray: string[] = [];
  userPlatformsArray: string[] = [];

  // Premium modal state
  showPremiumModal = false;
  premiumUserId: string | null = null;
  premiumDuration: '1m' | '3m' | '1y' | '' = '';
  premiumIsPremium = true;
  premiumType: 'influencer' | 'brand' | 'photographer' | null = null;

  // Badge/tag modal state
  showTagModal = false;
  tagUserId: string | null = null;
  tagType: 'influencer' | 'brand' | 'photographer' | null = null;
  selectedTagOptions: string[] = [];

  // Verification docs modal state
  showVerificationDocsModal = false;
  verificationDocsUser: any = null;
  verificationDocsUserType: AdminUserRole | null = null;
  verificationDocsDraft = '';

  // Social media edit modal state
  smEditModalOpen = false;
  smEditingIdx: number | null = null;
  smEditSaving = false;
  smEditError: string | null = null;
  adminUserList: AdminUser[] = [];
  currentAdmin: AdminUser | null = null;

  // Holds an error message when profile/registration fetch fails
  registrationError: string | null = null;
  firebaseImportMessage = '';
  isImportingFirebaseUsers = false;

  isLoading: boolean = false;

  constructor(
    private http: HttpClient,
    private configService: ConfigService,
    private cd: ChangeDetectorRef,
    private profileVerification: ProfileVerificationService,
    private session: SessionService,
    private collabScoreApi: CollaborationScoreApiService,
    private route: ActivatedRoute,
  ) {}

  ngOnInit() {
    if (typeof window !== 'undefined') {
      this.filtersExpanded = window.innerWidth >= 768;
    }
    // Opened from a Data health list, e.g. ?tab=influencer&verification=waiting_approval
    const params = this.route.snapshot.queryParamMap;
    const tab = params.get('tab');
    if (tab === 'influencer' || tab === 'brand' || tab === 'photographer') this.activeTab = tab;
    // Opened from Collaboration records: ?tab=influencer&open=<id> opens that user's View panel.
    this.pendingOpenUserId = (params.get('open') || '').trim();
    const verification = (params.get('verification') || '').trim();
    if (verification) {
      (this.getFiltersForType(this.activeTab) as Record<string, string>)['contactVerification'] = verification;
      this.filtersExpanded = true;
    }
    const sessionUser = this.session.getUser();
    if (sessionUser) {
      this.currentAdmin = {
        id: sessionUser.id || sessionUser._id || '',
        name: sessionUser.name || sessionUser.email || 'Admin',
        role: sessionUser.role || 'admin',
      };
    }
    this.fetchUsers();
    this.loadActionListCounts();
    this.loadAdminUserList();
    this.configService.getAppSettings().subscribe(s => {
      this.otpVerificationEnabled = !!s.otpVerificationEnabled;
    });
    if (typeof window !== 'undefined') {
      window.addEventListener('user-restored-refresh', this.handleUserRestoredRefresh);
    }
    const token =
      typeof window !== 'undefined'
        ? localStorage.getItem('token') || sessionStorage.getItem('token')
        : null;
    // debug: profile token
    if (token) {
      this.configService.getInfluencerProfileById().subscribe({
        next: (profile) => {
          // debug: fetched profile
          // ...existing code...
        },
        error: (err) => {
          console.error('Profile fetch error:', err);
          this.registrationError = 'Error fetching profile.';
        }
      });
    }

    this.configService.getUserTagOptions().subscribe((options) => {
      this.influencerBadgeOptions = options.influencer?.length
        ? options.influencer
        : this.influencerBadgeOptions;
      this.brandBadgeOptions = options.brand?.length
        ? options.brand
        : this.brandBadgeOptions;
      this.photographerBadgeOptions = options.photographer?.length
        ? options.photographer
        : this.photographerBadgeOptions;
      this.commissionBadgeOptions = options.commission?.length
        ? options.commission
        : this.commissionBadgeOptions;
      this.cd.detectChanges();
    });
  }

  toggleFilters() {
    this.filtersExpanded = !this.filtersExpanded;
  }

  downloadUsersData() {
    // TODO: export the currently filtered user list.
  }

  ngOnDestroy() {
    if (typeof window !== 'undefined') {
      window.removeEventListener('user-restored-refresh', this.handleUserRestoredRefresh);
    }
  }


  private getAdminListUrl(userType: AdminUserRole): string {
    const endpoint =
      userType === 'influencer'
        ? 'influencers'
        : userType === 'brand'
          ? 'brands'
          : 'photographers';
    const params = new URLSearchParams();
    if (this.isDeletedTab()) params.set('status', 'deleted');
    const verification = this.getActiveFilterValue('contactVerification');
    if (verification) params.set('verification', verification);
    params.set('limit', '1000');
    return `${environment.apiBaseUrl}/admin/${endpoint}?${params.toString()}`;
  }

  private setUsersByType(userType: AdminUserRole, users: any[]): void {
    if (userType === 'influencer') {
      this.influencers = users;
    } else if (userType === 'brand') {
      this.brands = users;
    } else {
      this.photographers = users;
    }
  }

  private mergeUpdatedUser(
    userType: AdminUserRole,
    updatedUser: any,
  ): void {
    const userId = String(updatedUser?._id || updatedUser?.id || '');
    if (!userId) return;
    const list = this.getUsersByType(userType);
    const index = list.findIndex((u: any) => String(u?._id || u?.id || '') === userId);
    if (index >= 0) {
      list[index] = { ...list[index], ...updatedUser };
      this.setUsersByType(userType, [...list]);
    }
    if (this.selectedUser && String(this.selectedUser?._id || this.selectedUser?.id || '') === userId) {
      this.selectedUser = { ...this.selectedUser, ...updatedUser };
      this.selectedUserInternalNotes = String(
        this.selectedUser?.verificationAdminNotes ||
        this.selectedUser?.profileModerationNotes ||
        this.selectedUserInternalNotes ||
        '',
      );
    }
  }

  /** Creators with an open "link not working" report, per type (shown on the filter). */
  linkReportCounts: Record<string, number> = {};

  get linkReportCount(): number {
    const key = this.activeTab === 'photographer' ? 'Photographer' : this.activeTab === 'influencer' ? 'Influencer' : '';
    return key ? Number(this.linkReportCounts[key] || 0) : 0;
  }

  get linkReportCountLabel(): string {
    return this.linkReportCount > 0 ? ` (${this.linkReportCount})` : '';
  }

  private loadLinkReportCounts(): void {
    this.http
      .get<any>(`${environment.apiBaseUrl}/admin/social-links/open-count`, this.getAuthHeaders())
      .pipe(catchError(() => of(null)))
      .subscribe((res) => {
        this.linkReportCounts = res?.data || {};
        this.cd.detectChanges();
      });
  }

  fetchUsers(userType: AdminUserRole = this.activeTab) {
    this.isLoading = true;
    this.loadLinkReportCounts();
    const headers = this.getAuthHeaders();
    this.http.get<any>(this.getAdminListUrl(userType), headers)
      .pipe(timeout(5000), catchError(() => of([])))
      .subscribe((res: any) => {
        const users = Array.isArray(res) ? res : (res?.data || []);
        this.setUsersByType(userType, users);
        this.applyFilters(userType);
        this.updateAllFilterOptions(userType);
        this.refreshSelectedUserFromLists();
        this.openPendingUser(users);
        this.isLoading = false;
        this.cd.detectChanges();
      });
  }

  importFirebaseUsers(): void {
    this.firebaseImportMessage = '';
    this.isImportingFirebaseUsers = true;
    this.http
      .post<any>(
        `${environment.apiBaseUrl}/admin/firebase/import-missing-users`,
        {},
        this.getAuthHeaders(),
      )
      .pipe(
        timeout(15000),
        catchError((err) => {
          const message = err?.error?.message || 'Firebase import failed.';
          return of({ success: false, imported: 0, skipped: 0, message });
        }),
      )
      .subscribe((result: any) => {
        this.isImportingFirebaseUsers = false;
        const imported = Number(result?.imported || 0);
        const skipped = Number(result?.skipped || 0);
        const byType = result?.byType || {};
        const importedSummary = [
          `${Number(byType.influencer || 0)} influencers`,
          `${Number(byType.brand || 0)} brands`,
          `${Number(byType.photographer || 0)} photo/videographers`,
        ].join(', ');
        this.firebaseImportMessage = result?.success
          ? `User import complete. Imported ${imported} (${importedSummary}), skipped ${skipped}.`
          : result?.message || 'Firebase import failed.';
        this.fetchUsers();
        this.cd.detectChanges();
      });
  }

  private getUsersByType(userType: AdminUserRole): any[] {
    if (userType === 'influencer') return this.influencers;
    if (userType === 'brand') return this.brands;
    return this.photographers;
  }

  private inferUserType(user: any): AdminUserRole {
    const userId = String(user?._id || user?.id || '');
    if (userId) {
      const roles: AdminUserRole[] = ['influencer', 'brand', 'photographer'];
      const matchedRole = roles.find((role) =>
        this.getUsersByType(role).some((candidate: any) => String(candidate?._id || candidate?.id || '') === userId),
      );
      if (matchedRole) return matchedRole;
    }
    if (user?.userType === 'brand' || user?.role === 'brand' || user?.brandName || user?.brandUsername) return 'brand';
    if (
      user?.userType === 'photographer' ||
      user?.role === 'photographer' ||
      user?.photographerType ||
      user?.videographerType ||
      Array.isArray(user?.pricing)
    ) {
      return 'photographer';
    }
    return this.activeTab;
  }

  private refreshSelectedUserFromLists(): void {
    if (!this.showUserDetailsModal || !this.selectedUser || !this.selectedUserType) return;
    const selectedId = String(this.selectedUser?._id || '');
    if (!selectedId) return;
    const latest = this.getUsersByType(this.selectedUserType).find((u: any) => String(u?._id || '') === selectedId);
    if (!latest) {
      this.closeUserDetailsModal();
      return;
    }
    this.selectedUser = latest;
    this.selectedUserInternalNotes = String(latest?.verificationAdminNotes || this.selectedUserInternalNotes || '');
  }

  updateAllFilterOptions(userType: 'influencer' | 'brand' | 'photographer' = this.activeTab) {
    const categoriesSet = new Set<string>();
    const statesSet = new Set<string>();
    const creatorTiersSet = new Set<string>();
    const statusSet = new Set<string>();
    const signupSourceSet = new Set<string>();
    const userTagSet = new Set<string>();
    const userPlatformSet = new Set<string>();
    this.getRegularTagOptions(userType).forEach((tag) => userTagSet.add(tag));
    this.getCommissionTagOptions(userType).forEach((tag) => userPlatformSet.add(tag));

    this.getUsersByType(userType).forEach(user => {
      const categories = Array.isArray(user.categories)
        ? user.categories
        : Array.isArray(user.skills)
          ? user.skills
          : [];
      categories.forEach((cat: string) => categoriesSet.add(cat));
      if (user.location?.state) {
        statesSet.add(user.location.state);
      }
      this.getUserCreatorTiers(user).forEach((tier) => creatorTiersSet.add(tier));
      if (user.status) {
        statusSet.add(user.status);
      }
      const signupSource = this.getSignupSourceFilterValue(user);
      if (signupSource) {
        signupSourceSet.add(signupSource);
      }
      this.getUserRegularTags(user).forEach((tag) => userTagSet.add(tag));
      this.getUserPlatformFeeTags(user).forEach((platform) => userPlatformSet.add(platform));
    });

    this.categoriesArray = Array.from(categoriesSet).sort();
    this.statesArray = Array.from(statesSet).sort();
    this.creatorTiersArray = Array.from(creatorTiersSet).sort();
    this.statusArray = Array.from(statusSet).sort();
    this.signupSourcesArray = Array.from(signupSourceSet).sort();
    this.userTagsArray = Array.from(userTagSet).sort();
    this.userPlatformsArray = Array.from(userPlatformSet).sort();
  }

  private getUserSortTime(user: any): number {
    const directDate = user?.firstRegisteredAt || user?.createdAt || user?.updatedAt;
    const parsedDate = directDate ? new Date(directDate).getTime() : 0;
    if (Number.isFinite(parsedDate) && parsedDate > 0) return parsedDate;

    const objectId = String(user?._id || '');
    if (/^[a-fA-F0-9]{24}$/.test(objectId)) {
      return parseInt(objectId.slice(0, 8), 16) * 1000;
    }
    return 0;
  }

  private sortNewestUsers(users: any[]): any[] {
    const direction = this.registeredSortOrder === 'oldest' ? -1 : 1;
    return [...users].sort((a, b) => direction * (this.getUserSortTime(b) - this.getUserSortTime(a)));
  }

  applyFilters(userType: 'influencer' | 'brand' | 'photographer') {
    const filters = userType === 'influencer'
      ? this.influencerFilters
      : userType === 'brand'
        ? this.brandFilters
        : this.photographerFilters;
    const source = userType === 'influencer'
      ? this.influencers
      : userType === 'brand'
        ? this.brands
        : this.photographers;
    // If on User Management tab, show only non-deleted users. If on Deleted Users tab, show only deleted users.
    let filtered = source;
    if (this.isDeletedTab()) {
      filtered = filtered.filter(user => this.isDeletedUser(user));
    } else {
      filtered = filtered.filter(user => !this.isDeletedUser(user));
    }
    if (userType === 'influencer') {
      this.filteredInfluencers = this.sortNewestUsers(filtered.filter(user => this.matchesFilters(user, filters)));
      // debug: filtered influencers updated
    } else {
      if (userType === 'brand') {
        this.filteredBrands = this.sortNewestUsers(filtered.filter(user => this.matchesFilters(user, filters)));
      } else {
        this.filteredPhotographers = this.sortNewestUsers(filtered.filter(user => this.matchesFilters(user, filters)));
      }
    }
  }

  // Returns true if the Deleted Users tab is active (adjust as needed for your routing)
  isDeletedTab(): boolean {
    if (typeof window === 'undefined') {
      return false;
    }
    const isDeleted = window.location.pathname.includes('deleted-users');
    // debug: deleted users tab active = isDeleted
    return isDeleted;
  }

  matchesFilters(user: any, filters: any): boolean {
    // Status filter: Only filter if a specific status is selected (not empty or 'All'), otherwise show all statuses
    if (filters.status && filters.status !== '' && filters.status !== 'All' && user.status !== filters.status) {
      return false;
    }
    
    // Email Verified filter
    if (filters.emailVerified === 'verified' && !user.isEmailVerified) {
      return false;
    }
    if (filters.emailVerified === 'not_verified' && user.isEmailVerified) {
      return false;
    }
    
    // Mobile Verified filter
    if (filters.mobileVerified === 'verified' && !user.isMobileVerified) {
      return false;
    }
    if (filters.mobileVerified === 'not_verified' && user.isMobileVerified) {
      return false;
    }

    if (filters.contactVerification === 'email_pending' && user.isEmailVerified) {
      return false;
    }
    if (filters.contactVerification === 'mobile_pending' && user.isMobileVerified) {
      return false;
    }
    if (
      filters.contactVerification === 'email_or_mobile_pending' &&
      user.isEmailVerified &&
      user.isMobileVerified
    ) {
      return false;
    }
    if (
      filters.contactVerification === 'both_pending' &&
      (user.isEmailVerified || user.isMobileVerified)
    ) {
      return false;
    }
    if (
      filters.contactVerification === 'both_verified' &&
      (!user.isEmailVerified || !user.isMobileVerified)
    ) {
      return false;
    }
    if (filters.contactVerification === 'admin_review_pending' && this.getAdminReviewStatus(user) !== 'pending') {
      return false;
    }
    if (filters.contactVerification === 'admin_approved' && this.getAdminReviewStatus(user) !== 'approved') {
      return false;
    }
    if (filters.contactVerification === 'admin_review_rejected' && this.getAdminReviewStatus(user) !== 'rejected') {
      return false;
    }
    if (filters.contactVerification === 'profile_updated' && !user.creatorUpdatesPending) {
      return false;
    }
    if (filters.contactVerification === 'link_reported' && !user.linkReportOpen) {
      return false;
    }
    if (filters.contactVerification === 'mobile_change_pending' && !user.pendingPhoneNumber) {
      return false;
    }
    if (filters.contactVerification === 'price_pending' && !(Number(user.pricePendingCount) > 0)) {
      return false;
    }
    if (filters.contactVerification === 'price_changed_7d' && !this.priceChangedWithin(user, 7)) {
      return false;
    }
    if (filters.contactVerification === 'price_changed_30d' && !this.priceChangedWithin(user, 30)) {
      return false;
    }
    if (
      filters.contactVerification === 'social_changed' &&
      !user.socialReviewChanged &&
      !(user.creatorUpdatesPending && this.hasSocialCreatorUpdate(user))
    ) {
      return false;
    }
    
    // Premium filter
    if (filters.premium === 'premium' && !user.isPremium) {
      return false;
    }
    if (filters.premium === 'free' && user.isPremium) {
      return false;
    }

    if (filters.creatorTier && !this.getUserCreatorTiers(user).includes(filters.creatorTier)) {
      return false;
    }
    
    // Category filter
    const categoryList = Array.isArray(user.categories)
      ? user.categories
      : Array.isArray(user.skills)
        ? user.skills
        : [];
    if (filters.category && !categoryList.includes(filters.category)) {
      return false;
    }
    
    // State filter
    if (filters.state && user.location?.state !== filters.state) {
      return false;
    }

    // District filter (options follow the chosen state)
    if (filters.district && this.searchKey(user.location?.district) !== this.searchKey(filters.district)) {
      return false;
    }

    // Signup source filter
    if (
      filters.signupSource &&
      this.getSignupSourceFilterValue(user) !== filters.signupSource
    ) {
      return false;
    }

    if (filters.badgeTag && !this.getUserRegularTags(user).includes(filters.badgeTag)) {
      return false;
    }

    if (filters.userPlatform && !this.getUserPlatformFeeTags(user).includes(filters.userPlatform)) {
      return false;
    }

    // Registered date range filter
    if (filters.registeredFrom || filters.registeredTo) {
      const registeredAt = user?.firstRegisteredAt || user?.createdAt;
      const registeredTime = registeredAt ? new Date(registeredAt).getTime() : NaN;
      if (!Number.isFinite(registeredTime)) return false;
      if (filters.registeredFrom && registeredTime < new Date(`${filters.registeredFrom}T00:00:00`).getTime()) {
        return false;
      }
      if (filters.registeredTo && registeredTime > new Date(`${filters.registeredTo}T23:59:59.999`).getTime()) {
        return false;
      }
    }

    return true;
  }

  onFilterChange(userType: 'influencer' | 'brand' | 'photographer') {
    this.applyFilters(userType);
    this.currentPage = 1;
  }

  onSearchQueryChange(): void {
    this.currentPage = 1;
  }

  private getFiltersForType(userType: 'influencer' | 'brand' | 'photographer') {
    if (userType === 'influencer') return this.influencerFilters;
    if (userType === 'brand') return this.brandFilters;
    return this.photographerFilters;
  }

  /** Admin action lists (Verification filter) → role → how many; from admin/one-step-counts. */
  private actionListCounts: Record<string, Record<string, number>> = {};

  /** "One step: waiting only for approval (21)" — count for the current tab. */
  actionListLabel(key: string, text: string): string {
    const n = this.actionListCounts[key]?.[this.activeTab];
    return typeof n === 'number' ? `${text} (${n})` : text;
  }

  private loadActionListCounts(): void {
    this.http.get<any>(`${environment.apiBaseUrl}/admin/one-step-counts`).subscribe({
      next: (res) => {
        const body = res?.data ?? res;
        this.actionListCounts = body?.counts || {};
      },
      error: () => {
        /* labels just show without counts */
      },
    });
  }

  getActiveFilterValue(field: string): string {
    const filters = this.getFiltersForType(this.activeTab) as Record<string, string>;
    return filters[field] || '';
  }

  setActiveFilterValue(field: string, value: string): void {
    const filters = this.getFiltersForType(this.activeTab) as Record<string, string>;
    filters[field] = value;
    // A district belongs to one state: changing the state clears the district.
    if (field === 'state') filters['district'] = '';
    if (field === 'contactVerification') {
      this.fetchUsers(this.activeTab);
      return;
    }
    this.onFilterChange(this.activeTab);
  }

  getVerificationNotes(user: any): string {
    const key = String(user?._id || '');
    if (!key) return '';
    if (this.verificationNotesDraft[key] === undefined) {
      this.verificationNotesDraft[key] = String(user?.verificationAdminNotes || '');
    }
    return this.verificationNotesDraft[key];
  }

  isEmailVerified(user: any): boolean {
    return !!user?.isEmailVerified;
  }

  isMobileVerified(user: any): boolean {
    return !!user?.isMobileVerified;
  }

  copiedEmailVerificationMessage = '';

  // Manual stand-in for the automatic WhatsApp reminder (sent once, 30 min after
  // the verification email, once WhatsApp Business API sending is live) — lets
  // admins nudge the user by hand in the meantime.
  emailVerificationReminderMessage(user: any): string {
    return buildEmailVerificationReminderMessage({
      name: this.getUserDisplayName(user),
      email: user?.email || '',
    });
  }

  copyEmailVerificationReminderMessage(user: any): void {
    const text = this.emailVerificationReminderMessage(user);
    if (!text) return;
    const userId = String(user?._id || '');
    const done = () => {
      this.copiedEmailVerificationMessage = userId;
      this.cd.detectChanges();
      setTimeout(() => {
        this.copiedEmailVerificationMessage = '';
        this.cd.detectChanges();
      }, 2000);
    };
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => this.fallbackCopyDatabaseId(text, done));
      return;
    }
    this.fallbackCopyDatabaseId(text, done);
  }

  copiedMobileVerificationMessage = '';
  copiedMobileCallbackMessage = '';
  copiedCreatorTierVerificationMessage = '';
  copiedPremiumGrantedMessage = '';
  resendingMobileOtp = false;

  // Manual WhatsApp nudge for mobile verification — shown whenever mobile is
  // still pending, regardless of whether the app is in OTP or manual-call mode.
  mobileVerificationReminderMessage(user: any): string {
    return buildMobileVerificationReminderMessage({
      name: this.getUserDisplayName(user),
    });
  }

  copyMobileVerificationReminderMessage(user: any): void {
    const text = this.mobileVerificationReminderMessage(user);
    if (!text) return;
    const userId = String(user?._id || '');
    const done = () => {
      this.copiedMobileVerificationMessage = userId;
      this.cd.detectChanges();
      setTimeout(() => {
        this.copiedMobileVerificationMessage = '';
        this.cd.detectChanges();
      }, 2000);
    };
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => this.fallbackCopyDatabaseId(text, done));
      return;
    }
    this.fallbackCopyDatabaseId(text, done);
  }

  mobileVerificationCallbackRequestMessage(user: any): string {
    return buildMobileVerificationCallbackRequestMessage({
      name: this.getUserDisplayName(user),
    });
  }

  copyMobileCallbackRequestMessage(user: any): void {
    const text = this.mobileVerificationCallbackRequestMessage(user);
    if (!text) return;
    const userId = String(user?._id || '');
    const done = () => {
      this.copiedMobileCallbackMessage = userId;
      this.cd.detectChanges();
      setTimeout(() => {
        this.copiedMobileCallbackMessage = '';
        this.cd.detectChanges();
      }, 2000);
    };
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => this.fallbackCopyDatabaseId(text, done));
      return;
    }
    this.fallbackCopyDatabaseId(text, done);
  }

  creatorTierVerificationReminderMessage(user: any): string {
    return buildCreatorTierVerificationReminderMessage({
      name: this.getUserDisplayName(user),
      editLink: socialEditLink(this.selectedRole || this.activeTab),
    });
  }

  copyCreatorTierVerificationReminderMessage(user: any): void {
    const text = this.creatorTierVerificationReminderMessage(user);
    if (!text) return;
    const userId = String(user?._id || '');
    const done = () => {
      this.copiedCreatorTierVerificationMessage = userId;
      this.cd.detectChanges();
      setTimeout(() => {
        this.copiedCreatorTierVerificationMessage = '';
        this.cd.detectChanges();
      }, 2000);
    };
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => this.fallbackCopyDatabaseId(text, done));
      return;
    }
    this.fallbackCopyDatabaseId(text, done);
  }

  // Manual WhatsApp nudge for a just-granted admin Premium — mirrors the
  // mobile/email verification reminder pattern above (copy + wa.me send).
  premiumGrantedMessage(user: any): string {
    const period = this.getPremiumPeriod(user);
    return buildPremiumGrantedMessage({
      name: this.getUserDisplayName(user),
      durationLabel: this.getPremiumDurationLabel(user?.premiumDuration) || 'Premium',
      expiryDateLabel: period?.end ? period.end.toLocaleDateString('en-IN') : '-',
    });
  }

  copyPremiumGrantedMessage(user: any): void {
    const text = this.premiumGrantedMessage(user);
    if (!text) return;
    const userId = String(user?._id || '');
    const done = () => {
      this.copiedPremiumGrantedMessage = userId;
      this.cd.detectChanges();
      setTimeout(() => {
        this.copiedPremiumGrantedMessage = '';
        this.cd.detectChanges();
      }, 2000);
    };
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => this.fallbackCopyDatabaseId(text, done));
      return;
    }
    this.fallbackCopyDatabaseId(text, done);
  }

  private buildUserWhatsAppLink(user: any, text: string): string | null {
    return buildWhatsAppLink(this.getDisplayPhoneNumber(user), text);
  }

  getEmailVerificationWhatsAppLink(user: any): string | null {
    return this.buildUserWhatsAppLink(user, this.emailVerificationReminderMessage(user));
  }

  getMobileVerificationWhatsAppLink(user: any): string | null {
    return this.buildUserWhatsAppLink(user, this.mobileVerificationReminderMessage(user));
  }

  getMobileCallbackRequestWhatsAppLink(user: any): string | null {
    return this.buildUserWhatsAppLink(user, this.mobileVerificationCallbackRequestMessage(user));
  }

  getCreatorTierVerificationWhatsAppLink(user: any): string | null {
    return this.buildUserWhatsAppLink(user, this.creatorTierVerificationReminderMessage(user));
  }

  getPremiumGrantedWhatsAppLink(user: any): string | null {
    return this.buildUserWhatsAppLink(user, this.premiumGrantedMessage(user));
  }

  /** Admin-triggered SMS OTP send — a real, separate send via the backend /otp/send
   * endpoint, independent of the user's own in-app Firebase phone-auth flow
   * (which can only run in that user's own browser session). */
  resendMobileOtp(user: any): void {
    const phone = this.getDisplayPhoneNumber(user);
    if (!phone || phone === '-' || this.resendingMobileOtp) return;
    this.resendingMobileOtp = true;
    this.configService.sendPhoneOtp(phone).subscribe({
      next: () => {
        this.resendingMobileOtp = false;
        this.cd.detectChanges();
        alert(`OTP sent to ${phone}.`);
      },
      error: (err: any) => {
        this.resendingMobileOtp = false;
        this.cd.detectChanges();
        alert('Error sending OTP: ' + (err?.error?.error || err?.error?.message || err?.message || 'Unknown error'));
      },
    });
  }

  /** Mirrors the "Profile Photo" checklist item — driven by open ProfileFlag records (batched server-side into profilePhotoActionRequired), the same source of truth the detail popup's checklist uses. */
  hasVerifiedProfilePhoto(user: any): boolean {
    return !user?.profilePhotoActionRequired;
  }

  /** Public/admin verification trust signal — only approved profiles are verified. */
  isAdminReviewAccepted(user: any): boolean {
    const status = String(user?.verificationStatus || 'not_submitted').trim().toLowerCase();
    return user?.verifiedByTrendStarz === true || status === 'approved';
  }

  /** Mirrors the "Social Profile & Creator Tier" checklist item — driven by open ProfileFlag records (batched server-side into socialTierActionRequired), not just "has a tier value". */
  hasSocialMediaWithTier(user: any): boolean {
    return !user?.socialTierActionRequired;
  }

  hasVerifiedLocation(user: any): boolean {
    const hasLocation = !!(user?.location?.state || user?.location?.district);
    return user?.locationActionRequired !== true && (!!user?.locationVerified || hasLocation);
  }

  hasVerifiedGallery(user: any): boolean {
    return user?.galleryActionRequired !== true && (!!user?.galleryImagesVerified || this.getUserGalleryImageCount(user) > 0);
  }

  hasVerifiedPayment(user: any): boolean {
    return user?.paymentActionRequired !== true && (!!user?.paymentVerified || this.hasUserPaymentMethod(user));
  }

  getDisplayPhoneNumber(user: any): string {
    const raw = String(user?.phoneNumber || '').trim();
    if (!raw) return '-';
    const lower = raw.toLowerCase();
    if (lower.startsWith('firebase:') || lower.startsWith('pending-mobile:')) {
      return '-';
    }
    return raw;
  }

  getMobileVerificationSource(user: any): string {
    if (!this.isMobileVerified(user)) return 'Need to verify';
    const method = String(user?.mobileVerificationMethod || '').trim().toLowerCase();
    if (method === 'otp') return 'Verified by OTP';
    if (method === 'manual') return 'Verified by Admin (Manual)';
    const verifiedBy = String(user?.mobileVerifiedBy || '').trim();
    if (verifiedBy) return `Verified by ${verifiedBy}`;
    return 'Verified';
  }

  updateContactVerification(
    user: any,
    userType: 'influencer' | 'brand' | 'photographer',
    field:
      | 'isEmailVerified'
      | 'isMobileVerified'
      | 'profilePhotoVerified'
      | 'creatorTierVerified'
      | 'locationVerified'
      | 'galleryImagesVerified'
      | 'paymentVerified',
    value: boolean,
  ): void {
    const userId = String(user?._id || '');
    if (!userId) return;
    const label =
      field === 'isEmailVerified'
        ? 'email'
        : field === 'isMobileVerified'
          ? 'mobile'
          : field === 'profilePhotoVerified'
            ? 'profile photo'
            : field === 'creatorTierVerified'
              ? 'creator tier/social links'
              : field === 'locationVerified'
                ? 'location'
                : field === 'galleryImagesVerified'
                  ? 'gallery images'
                  : 'payment method';
    this.showConfirm(`Mark ${label} as ${value ? 'verified' : 'pending verification'}?`, () => {
      const payload: any = {
        [field]: value,
      };
      this.http.patch(
        `${environment.apiBaseUrl}/admin/users/${userType}/${userId}/contact-verification`,
        payload,
        this.getAuthHeaders(),
      )
        .pipe(catchError(err => {
          alert('Error updating contact verification: ' + (err?.error?.message || err?.message || 'Unknown error'));
          return of(null);
        }))
        .subscribe((res: any) => {
          if (!res) return;
          const effectiveValue = field === 'paymentVerified'
            ? !!(savedUser(res)?.paymentVerified ?? value)
            : value;
          if (savedUser(res)) {
            this.mergeUpdatedUser(userType, savedUser(res));
          } else {
            user[field] = effectiveValue;
          }
          if (field === 'isEmailVerified') {
            user.emailVerifiedAt = effectiveValue ? (user.emailVerifiedAt || new Date().toISOString()) : null;
          }
          if (field === 'isMobileVerified') {
            user.mobileVerified = effectiveValue;
            user.mobileVerifiedAt = effectiveValue ? (user.mobileVerifiedAt || new Date().toISOString()) : null;
            user.mobileVerificationMethod = effectiveValue ? (user.mobileVerificationMethod || 'Manual') : '';
            user.mobileVerifiedBy = effectiveValue ? (user.mobileVerifiedBy || 'Admin') : '';
          }
          if (field === 'locationVerified') {
            user.locationVerified = effectiveValue;
            user.locationVerifiedAt = effectiveValue ? (user.locationVerifiedAt || new Date().toISOString()) : null;
            user.locationActionRequired = !effectiveValue;
          }
          if (field === 'paymentVerified') {
            user.paymentVerified = effectiveValue;
            user.paymentVerifiedAt = effectiveValue ? (user.paymentVerifiedAt || new Date().toISOString()) : null;
            user.paymentActionRequired = !effectiveValue;
          }
          if (field === 'profilePhotoVerified') {
            user.profilePhotoVerified = effectiveValue;
            user.profilePhotoActionRequired = !effectiveValue;
            this.mergeUpdatedUser(userType, {
              _id: userId,
              profilePhotoVerified: effectiveValue,
              profilePhotoActionRequired: !effectiveValue,
            });
            if (this.selectedUser && String(this.selectedUser._id || '') === userId) {
              this.selectedUser = {
                ...this.selectedUser,
                profilePhotoVerified: effectiveValue,
                profilePhotoActionRequired: !effectiveValue,
              };
            }
          }
          if (field === 'creatorTierVerified') {
            user.creatorTierVerified = effectiveValue;
            user.socialTierActionRequired = !effectiveValue;
          }
          if (field === 'galleryImagesVerified') {
            user.galleryImagesVerified = effectiveValue;
            user.galleryActionRequired = !effectiveValue;
          }
          if (['creatorTierVerified', 'locationVerified', 'galleryImagesVerified', 'paymentVerified'].includes(field)) {
            const actionField = field === 'creatorTierVerified'
              ? 'socialTierActionRequired'
              : field === 'locationVerified'
                ? 'locationActionRequired'
                : field === 'galleryImagesVerified'
                  ? 'galleryActionRequired'
                  : 'paymentActionRequired';
            this.mergeUpdatedUser(userType, {
              _id: userId,
              [field]: effectiveValue,
              [actionField]: !effectiveValue,
            });
          }
          this.loadSelectedProfileVerification();
          this.fetchUsers();
          this.cd.detectChanges();
        });
    });
  }

  markCommunityNotJoined(user: any, userType: 'influencer' | 'brand' | 'photographer' | null): void {
    const userId = String(user?._id || '');
    if (!userId || !userType) return;
    this.showConfirm('Mark this user as not joined in WhatsApp Community so they can join again?', () => {
      this.http.patch(
        `${environment.apiBaseUrl}/admin/users/${userType}/${userId}/community-status`,
        { communityJoined: false },
        this.getAuthHeaders(),
      )
        .pipe(catchError(err => {
          alert('Error updating WhatsApp community status: ' + (err?.error?.message || err?.message || 'Unknown error'));
          return of(null);
        }))
        .subscribe((res: any) => {
          if (!res) return;
          const updated = savedUser(res) || {};
          user.communityJoined = false;
          user.communityJoinedAt = null;
          user.communityJoinedDate = null;
          user.communityName = updated.communityName ?? '';
          user.communityState = updated.communityState ?? '';
          if (this.selectedUser && String(this.selectedUser._id || '') === userId) {
            this.selectedUser = {
              ...this.selectedUser,
              communityJoined: false,
              communityJoinedAt: null,
              communityJoinedDate: null,
              communityName: '',
              communityState: '',
            };
          }
          this.fetchUsers();
        });
    });
  }

  openVerificationDocsModal(user: any, userType: AdminUserRole): void {
    this.verificationDocsUser = user;
    this.verificationDocsUserType = userType;
    this.verificationDocsDraft = String(user?.verificationAdminNotes || '');
    this.showVerificationDocsModal = true;
  }

  closeVerificationDocsModal(): void {
    this.showVerificationDocsModal = false;
    this.verificationDocsUser = null;
    this.verificationDocsUserType = null;
    this.verificationDocsDraft = '';
  }

  updateProfileDocumentVerificationFromModal(action: 'pending' | 'approve' | 'reject' | 'remove'): void {
    if (!this.verificationDocsUser || !this.verificationDocsUserType) return;
    const user = this.verificationDocsUser;
    const userId = String(user?._id || '');
    if (!userId) return;
    const notes = this.verificationDocsDraft;
    const payload = { action, notes };
    const userType = this.verificationDocsUserType;
    this.http.patch(
      `${environment.apiBaseUrl}/admin/users/${userType}/${userId}/verification`,
      payload,
      this.getAuthHeaders(),
    )
      .pipe(catchError(err => {
        alert('Error updating verification: ' + (err?.error?.message || err?.message || 'Unknown error'));
        return of(null);
      }))
      .subscribe((res: any) => {
        if (!res) return;
        if (savedUser(res)) this.mergeUpdatedUser(userType, savedUser(res));
        this.closeVerificationDocsModal();
        this.fetchUsers(userType);
      });
  }

  setVerificationNotes(user: any, value: string): void {
    const key = String(user?._id || '');
    if (!key) return;
    this.verificationNotesDraft[key] = value;
  }

  updateInfluencerVerification(user: any, action: 'pending' | 'approve' | 'reject' | 'remove') {
    const userId = String(user?._id || '');
    if (!userId) return;
    const notes = this.getVerificationNotes(user);
    const payload = { action, notes };
    const userType = this.inferUserType(user);
    this.http.patch(`${environment.apiBaseUrl}/admin/users/${userType}/${userId}/verification`, payload, this.getAuthHeaders())
      .pipe(catchError(err => {
        alert('Error updating verification: ' + (err?.error?.message || err?.message || 'Unknown error'));
        return of(null);
      }))
      .subscribe((res: any) => {
        if (!res) return;
        if (savedUser(res)) this.mergeUpdatedUser(userType, savedUser(res));
        this.fetchUsers(userType);
      });
  }

  resetFilters(userType: 'influencer' | 'brand' | 'photographer') {
    const empty = { status: '', premium: '', creatorTier: '', category: '', state: '', district: '', signupSource: '', badgeTag: '', userPlatform: '', emailVerified: '', mobileVerified: '', contactVerification: '', registeredFrom: '', registeredTo: '' };
    if (userType === 'influencer') {
      this.influencerFilters = { ...empty };
    } else if (userType === 'brand') {
      this.brandFilters = { ...empty };
    } else {
      this.photographerFilters = { ...empty };
    }
    this.registeredSortOrder = 'newest';
    this.applyFilters(userType);
    this.currentPage = 1;
  }

  getActiveUsers(): any[] {
    if (this.activeTab === 'influencer') return this.filteredInfluencers;
    if (this.activeTab === 'brand') return this.filteredBrands;
    return this.filteredPhotographers;
  }

  /** Lower-case letters/digits only — "Ranga Reddy", "ranga-reddy" and "Rangareddy" match. */
  private searchKey(value: unknown): string {
    return String(value ?? '').toLowerCase().replace(/[^a-z0-9@]+/g, '');
  }

  /** Districts in the loaded users of this tab, limited to the chosen state. */
  get districtsArray(): string[] {
    const state = this.getActiveFilterValue('state');
    const byKey = new Map<string, string>();
    for (const user of this.getUsersByType(this.activeTab)) {
      const district = String(user?.location?.district || '').trim();
      if (!district) continue;
      if (state && user?.location?.state !== state) continue;
      const key = this.searchKey(district);
      if (!byKey.has(key)) byKey.set(key, district);
    }
    return [...byKey.values()].sort((a, b) => a.localeCompare(b));
  }

  private matchesSearch(user: any): boolean {
    const query = this.searchQuery.trim().toLowerCase();
    if (!query) return true;
    const fields = [
      user?._id,
      user?.publicId,
      user?.name,
      user?.brandName,
      user?.username,
      user?.brandUsername,
      user?.email,
      this.getDisplayPhoneNumber(user) !== '-' ? this.getDisplayPhoneNumber(user) : '',
      user?.location?.district,
      user?.location?.state,
    ]
      .filter(Boolean)
      .map((v) => String(v));
    if (fields.join(' ').toLowerCase().includes(query)) return true;
    // Spacing/punctuation-insensitive, field by field (district and state names are typed many ways).
    const key = this.searchKey(query);
    return !!key && fields.some((v) => this.searchKey(v).includes(key));
  }

  getVisibleUsers(): any[] {
    return this.getActiveUsers().filter((user) => this.matchesSearch(user));
  }

  getPagedUsers(): any[] {
    const start = (this.currentPage - 1) * this.pageSize;
    return this.getVisibleUsers().slice(start, start + this.pageSize);
  }

  getTotalVisibleUsers(): number {
    return this.getVisibleUsers().length;
  }

  getVisibleRangeStart(): number {
    return this.getTotalVisibleUsers() ? (this.currentPage - 1) * this.pageSize + 1 : 0;
  }

  getVisibleRangeEnd(): number {
    return Math.min(this.currentPage * this.pageSize, this.getTotalVisibleUsers());
  }

  onPageSizeChange(value: string | number): void {
    this.pageSize = Number(value) || 25;
    this.currentPage = 1;
  }

  hasPreviousPage(): boolean {
    return this.currentPage > 1;
  }

  hasNextPage(): boolean {
    return this.currentPage * this.pageSize < this.getTotalVisibleUsers();
  }

  goToPreviousPage(): void {
    if (!this.hasPreviousPage()) return;
    this.currentPage -= 1;
  }

  goToNextPage(): void {
    if (!this.hasNextPage()) return;
    this.currentPage += 1;
  }

  onPageChange(page: number): void { this.currentPage = page; }

  /** Set from ?open=<id>; opened once, after that tab's list loads. */
  private pendingOpenUserId = '';

  private openPendingUser(users: any[]): void {
    if (!this.pendingOpenUserId) return;
    const user = users.find((u: any) => String(u?._id) === this.pendingOpenUserId);
    if (!user) return;
    this.pendingOpenUserId = '';
    this.openUserDetails(user);
  }

  openUserDetails(user: any): void {
    this.selectedUser = user;
    this.selectedUserType = this.inferUserType(user);
    this.selectedUserInternalNotes = String(user?.verificationAdminNotes || '');
    this.showUserDetailsModal = true;
    this.loadSelectedProfileVerification();
    this.loadSelectedUserCollabScore(user?._id);
    this.loadSelectedUserActions(user?._id);
    this.loadSelectedUserPriceChanges(user?._id);
    this.smEditModalOpen = false;
    this.smEditingIdx = null;
    this.smEditError = null;
  }

  private loadSelectedUserActions(userId: string): void {
    this.selectedUserActions = [];
    if (!userId) return;
    this.http.get<any>(`${environment.apiBaseUrl}/admin/users/${userId}/actions`).subscribe({
      next: (res) => {
        const body = res?.data ?? res;
        if (String(this.selectedUser?._id) === String(userId)) this.selectedUserActions = body?.actions || [];
      },
      error: () => (this.selectedUserActions = []),
    });
  }

  // ── Mobile change waiting for verification (2026-11-10) ──
  pendingMobileBusy = false;
  pendingMobileError = '';

  decidePendingMobile(decision: 'approve' | 'reject'): void {
    const user = this.selectedUser;
    if (!user?._id || this.pendingMobileBusy) return;
    const type = this.inferUserType(user);
    const msg = decision === 'approve'
      ? `Confirm you verified ${user.pendingPhoneNumber}? It replaces ${user.phoneNumber} everywhere, including open campaigns.`
      : `Reject ${user.pendingPhoneNumber}? The account keeps ${user.phoneNumber}.`;
    if (!window.confirm(msg)) return;
    this.pendingMobileBusy = true;
    this.pendingMobileError = '';
    this.http
      .post<any>(`${environment.apiBaseUrl}/admin/users/${type}/${user._id}/pending-mobile/${decision}`, {})
      .subscribe({
        next: (res) => {
          const body = res?.data ?? res;
          const patch: any = { pendingPhoneNumber: '', pendingPhoneRequestedAt: null };
          if (decision === 'approve') {
            patch.previousVerifiedMobile = user.phoneNumber;
            patch.phoneNumber = body?.phoneNumber || user.pendingPhoneNumber;
            patch.isMobileVerified = true;
          }
          for (const u of [this.selectedUser, ...this.influencers, ...this.brands, ...this.photographers]) {
            if (u && String(u._id) === String(user._id)) Object.assign(u, patch);
          }
          this.pendingMobileBusy = false;
          this.cd.detectChanges();
        },
        error: (err) => {
          this.pendingMobileBusy = false;
          this.pendingMobileError = err?.error?.message || 'Could not update the mobile number.';
          this.cd.detectChanges();
        },
      });
  }

  // ── Price changes (2026-11-10): history + approval of prices that doubled ──
  selectedUserPriceChanges: any[] = [];
  priceChangeBusyId = '';
  priceChangeError = '';

  private loadSelectedUserPriceChanges(userId: string): void {
    this.selectedUserPriceChanges = [];
    this.priceChangeError = '';
    if (!userId || this.inferUserType(this.selectedUser) === 'brand') return;
    this.http.get<any>(`${environment.apiBaseUrl}/admin/price-changes/user/${userId}`).subscribe({
      next: (res) => {
        const rows = res?.data ?? res;
        if (String(this.selectedUser?._id) === String(userId)) {
          this.selectedUserPriceChanges = Array.isArray(rows) ? rows : [];
          this.cd.detectChanges();
        }
      },
      error: () => (this.selectedUserPriceChanges = []),
    });
  }

  get pendingPriceChanges(): any[] {
    return this.selectedUserPriceChanges.filter((c) => c?.status === 'pending');
  }

  /** Latest recorded change of one rate (social: per account; service rates: socialAccountId ''). */
  latestPriceChange(rateName: unknown, socialAccountId: unknown = ''): any | null {
    const key = String(rateName ?? '').trim().toLowerCase();
    const account = String(socialAccountId ?? '');
    return (
      this.selectedUserPriceChanges.find(
        (c) =>
          c?.status !== 'pending' &&
          c?.status !== 'replaced' &&
          c?.status !== 'rejected' &&
          String(c?.rateKey || '') === key &&
          String(c?.socialAccountId || '') === account,
      ) || null
    );
  }

  priceChangeStatusLabel(status: string): string {
    switch (status) {
      case 'pending': return 'Waiting for approval';
      case 'approved': return 'Approved';
      case 'rejected': return 'Rejected';
      case 'replaced': return 'Replaced by a later change';
      default: return 'Applied';
    }
  }

  priceChangeRateLabel(c: any): string {
    return [c?.platform, c?.rateName].filter(Boolean).join(' · ') || 'Rate';
  }

  reviewPriceChange(change: any, decision: 'approve' | 'reject'): void {
    if (!change?._id || this.priceChangeBusyId) return;
    let note = '';
    if (decision === 'reject') {
      const answer = window.prompt('Reason for the creator (optional):', '');
      if (answer === null) return;
      note = answer;
    }
    this.priceChangeBusyId = String(change._id);
    this.priceChangeError = '';
    this.http
      .post<any>(`${environment.apiBaseUrl}/admin/price-changes/${change._id}/${decision}`, decision === 'reject' ? { note } : {})
      .subscribe({
        next: () => {
          this.priceChangeBusyId = '';
          if (decision === 'approve') this.applyApprovedPrice(change);
          this.adjustPricePendingCount(-1);
          this.loadSelectedUserPriceChanges(this.selectedUser?._id);
        },
        error: (err) => {
          this.priceChangeBusyId = '';
          this.priceChangeError = err?.error?.message || 'Could not update this price change.';
          this.loadSelectedUserPriceChanges(this.selectedUser?._id);
          this.cd.detectChanges();
        },
      });
  }

  /** Shows the approved price in the open panel without reloading the list. */
  private applyApprovedPrice(change: any): void {
    const key = String(change?.rateName || '').trim().toLowerCase();
    const sameName = (row: any) => String(row?.name || '').trim().toLowerCase() === key;
    const user = this.selectedUser;
    if (!user) return;
    if (change.source === 'pricing' && Array.isArray(user.pricing)) {
      user.pricing = user.pricing.map((r: any) => (sameName(r) ? { ...r, price: change.newPrice } : r));
    } else if (Array.isArray(user.socialMedia)) {
      user.socialMedia = user.socialMedia.map((sm: any) =>
        String(sm?.socialAccountId || '') !== String(change.socialAccountId || '') || !Array.isArray(sm?.contentTypes)
          ? sm
          : { ...sm, contentTypes: sm.contentTypes.map((r: any) => (sameName(r) ? { ...r, price: change.newPrice, priceConfirmedAt: new Date().toISOString() } : r)) },
      );
    }
  }

  private adjustPricePendingCount(delta: number): void {
    const id = String(this.selectedUser?._id || '');
    for (const u of [this.selectedUser, ...this.influencers, ...this.photographers]) {
      if (u && String(u._id) === id) u.pricePendingCount = Math.max(0, Number(u.pricePendingCount || 0) + delta);
    }
  }

  private priceChangedWithin(user: any, days: number): boolean {
    const t = user?.lastPriceChangeAt ? new Date(user.lastPriceChangeAt).getTime() : NaN;
    return Number.isFinite(t) && Date.now() - t <= days * 24 * 3600 * 1000;
  }

  /** "set_premium" → "Set premium", plus the useful details (Premium on/off, duration, reason). */
  formatAdminAction(a: { action: string; details: Record<string, unknown> }): string {
    const name = String(a.action || '').replace(/_/g, ' ');
    const d = a.details || {};
    const bits = [
      d['isPremium'] === true ? 'on' : d['isPremium'] === false ? 'off' : '',
      d['premiumDuration'] ? String(d['premiumDuration']) : '',
      d['reason'] ? `“${String(d['reason'])}”` : '',
    ].filter(Boolean);
    return name.charAt(0).toUpperCase() + name.slice(1) + (bits.length ? ` (${bits.join(', ')})` : '');
  }

  private loadSelectedUserCollabScore(userId: string): void {
    this.selectedUserCollabScore = null;
    if (!userId) return;
    this.selectedUserCollabScoreLoading = true;
    this.collabScoreApi.getAudit(userId).subscribe({
      next: (audit) => {
        this.selectedUserCollabScore = audit;
        this.selectedUserCollabScoreLoading = false;
      },
      error: () => {
        // 404 = never audited yet — an expected state, not a failure.
        this.selectedUserCollabScore = null;
        this.selectedUserCollabScoreLoading = false;
      },
    });
  }

  closeUserDetailsModal(): void {
    this.showUserDetailsModal = false;
    this.selectedUser = null;
    this.selectedUserType = null;
    this.selectedUserInternalNotes = '';
    this.selectedProfileVerification = null;
    this.selectedProfileVerificationLoading = false;
    this.selectedUserCollabScore = null;
    this.selectedUserCollabScoreLoading = false;
  }

  onUserDetailsBackdropClick(event: MouseEvent): void {
    if ((event.target as HTMLElement)?.classList?.contains('modal')) {
      this.closeUserDetailsModal();
    }
  }

  getSelectedUserStatus(): string {
    if (!this.selectedUser?.status) return '-';
    return this.getUserStatusLabel(this.selectedUser);
  }

  getAdminUserType(userType: 'influencer' | 'brand' | 'photographer' | null): 'Influencer' | 'Brand' | 'Photographer' {
    if (userType === 'brand') return 'Brand';
    if (userType === 'photographer') return 'Photographer';
    return 'Influencer';
  }

  loadSelectedProfileVerification(): void {
    if (!this.selectedUser || !this.selectedUserType) return;
    const userId = String(this.selectedUser?._id || '');
    if (!userId) return;
    this.selectedProfileVerificationLoading = true;
    this.selectedProfileVerification = null;
    this.loadSocialAccountVerifications();
    this.loadSocialAccountObservations();
    this.profileVerification
      .getModerationDetail(this.getAdminUserType(this.selectedUserType), userId)
      .pipe(catchError(() => of(null)))
      .subscribe((detail: ProfileVerificationDashboard | null) => {
        this.selectedProfileVerification = detail;
        this.selectedProfileVerificationLoading = false;
        this.cd.detectChanges();
      });
  }

  // ── Stage 3A-1: per-social-account verification (admin-only data) ──────
  // Independent Ownership / Tier decisions per account, addressed by
  // socialAccountId. Never changes the declared tier, creatorTierVerified,
  // flags, badges or discovery.
  readonly socialReviewTypes: SocialReviewType[] = ['ownership', 'tier'];
  socialVerificationByAccount: Record<string, SocialAccountVerification> = {};
  socialVerificationSaving: string | null = null;

  // ── Stage 3A-2: what the platform reports (admin-only, observation only) ──
  // Shown next to the declared data; never compared, never changes tier,
  // handle or verification.
  socialObservationByAccount: Record<string, SocialAccountObservation> = {};
  socialObservationFetching: string | null = null;
  private static readonly OBSERVATION_ERRORS: Record<string, string> = {
    external_account_not_found: 'Account not found on the platform',
    account_mismatch: 'Platform account does not match this handle',
    authorization_required: 'Creator has not connected this account',
    platform_api_error: 'Platform API error',
    rate_limited: 'Platform rate limit — try later',
    unsupported_platform: 'Platform not supported',
    platform_not_configured: 'Platform credentials not configured',
  };

  loadSocialAccountObservations(): void {
    this.socialObservationByAccount = {};
    const userType = this.selectedUserType;
    const userId = String(this.selectedUser?._id || '');
    if (!userType || !userId) return;
    this.http
      .get<ApiEnvelope<{ accounts: SocialAccountObservation[] }>>(
        `${environment.apiBaseUrl}/admin/users/${userType}/${userId}/social-account-observations`,
        this.getAuthHeaders(),
      )
      .pipe(catchError(() => of(null)))
      .subscribe((res) => {
        if (!res || String(this.selectedUser?._id || '') !== userId) return;
        const next: Record<string, SocialAccountObservation> = {};
        for (const account of unwrapApiData(res)?.accounts || []) {
          if (account?.socialAccountId) next[account.socialAccountId] = account;
        }
        this.socialObservationByAccount = next;
        this.cd.detectChanges();
      });
  }

  // ── "Updated since approval" review signal ─────────────────────────────
  // Set by the creator's own saves; cleared by "Mark as reviewed" or approval.
  // Never changes approval, visibility, badges or verification.
  private static readonly CREATOR_UPDATE_SECTION_LABELS: Record<string, string> = {
    socialMedia: 'social media & rates',
    profileImages: 'profile photo',
    brandLogo: 'logo',
    name: 'name',
    username: 'username',
    brandName: 'brand name',
    location: 'location',
    languages: 'languages',
    categories: 'categories',
    influencerCategory: 'category',
    creatorTypes: 'creator type',
    skills: 'skills',
    bio: 'bio',
    description: 'description',
    phoneNumber: 'mobile number',
    email: 'email',
    dateOfBirth: 'date of birth',
    gender: 'gender',
    payout: 'payment details',
    paymentOption: 'payment details',
    verificationDocuments: 'verification documents',
    collaborationAvailability: 'availability',
    products: 'products',
    website: 'website',
  };
  creatorUpdatesMarking = false;

  hasSocialCreatorUpdate(user: any): boolean {
    return Array.isArray(user?.creatorUpdatedFields) && user.creatorUpdatedFields.includes('socialMedia');
  }

  creatorUpdatedSectionsLabel(user: any): string {
    const fields: string[] = Array.isArray(user?.creatorUpdatedFields) ? user.creatorUpdatedFields : [];
    const labels = Array.from(new Set(fields.map((f) =>
      AdminUserTableComponent.CREATOR_UPDATE_SECTION_LABELS[f] || f.replace(/([A-Z])/g, ' $1').toLowerCase(),
    )));
    if (!labels.length) return 'their profile';
    return labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
  }

  creatorUpdateTitle(user: any): string {
    const parts: string[] = [];
    if (user?.creatorUpdatesPending) parts.push(`Changed since approval: ${this.creatorUpdatedSectionsLabel(user)}`);
    if (user?.socialReviewChanged) parts.push('A reviewed social account changed handle/tier');
    return parts.join(' · ');
  }

  markCreatorUpdatesReviewed(): void {
    const user = this.selectedUser;
    const userType = this.selectedUserType;
    const userId = String(user?._id || '');
    if (!user || !userType || !userId) return;
    this.creatorUpdatesMarking = true;
    this.http
      .post<ApiEnvelope<{ creatorUpdatesReviewedAt: string | null }>>(
        `${environment.apiBaseUrl}/admin/users/${userType}/${userId}/creator-updates/reviewed`,
        // The update the admin is looking at — a newer one is never cleared unseen (409).
        { seenUpdatedAt: user.creatorUpdatedAt || null },
        this.getAuthHeaders(),
      )
      .subscribe({
        next: (res) => {
          this.creatorUpdatesMarking = false;
          const cleared = {
            creatorUpdatedFields: [],
            creatorUpdatesPending: false,
            creatorUpdatesReviewedAt: unwrapApiData(res)?.creatorUpdatesReviewedAt ?? null,
          };
          this.selectedUser = { ...this.selectedUser, ...cleared };
          this.mergeUpdatedUser(userType, { ...this.selectedUser });
          this.applyFilters(userType);
          this.cd.detectChanges();
        },
        error: (err: any) => {
          this.creatorUpdatesMarking = false;
          alert('Could not mark as reviewed: ' + (err?.error?.message || err?.message || 'Unknown error'));
          if (err?.status === 409) this.fetchUsers(userType);
          this.cd.detectChanges();
        },
      });
  }

  // ── Stage 3A-3: DECLARED vs VERIFIED vs OBSERVED (read-only, loaded on open) ──
  // Opening it never calls YouTube/Meta and never changes anything; Fetch and
  // Verify/Reject stay the only actions.
  socialComparisonOpen = new Set<string>();
  socialComparisonById: Record<string, SocialAccountComparison> = {};
  socialComparisonLoading: string | null = null;
  socialComparisonError: Record<string, string> = {};

  isSocialComparisonOpen(sm: any): boolean {
    return this.socialComparisonOpen.has(String(sm?.socialAccountId || ''));
  }

  toggleSocialComparison(sm: any): void {
    const id = String(sm?.socialAccountId || '');
    if (!id) return;
    if (this.socialComparisonOpen.has(id)) {
      this.socialComparisonOpen.delete(id);
      this.cd.detectChanges();
      return;
    }
    this.socialComparisonOpen.add(id);
    this.loadSocialComparison(id);
  }

  /** Re-reads an open comparison after Fetch / Verify / Reject so it never shows stale data. */
  private refreshOpenSocialComparison(socialAccountId: string): void {
    if (this.socialComparisonOpen.has(socialAccountId)) this.loadSocialComparison(socialAccountId);
  }

  private loadSocialComparison(socialAccountId: string): void {
    const userType = this.selectedUserType;
    const userId = String(this.selectedUser?._id || '');
    if (!userType || !userId) return;
    this.socialComparisonLoading = socialAccountId;
    delete this.socialComparisonError[socialAccountId];
    this.cd.detectChanges();
    this.http
      .get<ApiEnvelope<{ account: SocialAccountComparison }>>(
        `${environment.apiBaseUrl}/admin/users/${userType}/${userId}/social-accounts/${encodeURIComponent(socialAccountId)}/comparison`,
        this.getAuthHeaders(),
      )
      .subscribe({
        next: (res) => {
          if (String(this.selectedUser?._id || '') !== userId) return;
          const account = unwrapApiData(res)?.account;
          if (account) this.socialComparisonById = { ...this.socialComparisonById, [socialAccountId]: account };
          this.socialComparisonLoading = null;
          this.cd.detectChanges();
        },
        error: (err: any) => {
          this.socialComparisonLoading = null;
          this.socialComparisonError[socialAccountId] = err?.error?.message || 'Could not load the comparison.';
          this.cd.detectChanges();
        },
      });
  }

  socialComparison(sm: any): SocialAccountComparison | null {
    return this.socialComparisonById[String(sm?.socialAccountId || '')] || null;
  }

  /** Same plain-language reasons as the Platform data line (never raw API detail). */
  observationErrorLabel(code: string | null | undefined): string {
    return AdminUserTableComponent.OBSERVATION_ERRORS[code || ''] || 'did not complete';
  }

  comparisonStatusLabel(status: ComparisonStatus | null | undefined): string {
    if (status === 'match') return 'Match';
    if (status === 'mismatch') return 'Mismatch';
    return 'Not available';
  }

  comparisonReviewLabel(review: ComparisonReview | null | undefined, kind: 'ownership' | 'tier'): string {
    if (!review || review.status === 'pending') {
      return review?.changedSinceReview ? 'Pending (changed since review)' : 'Pending / Not reviewed';
    }
    const what = kind === 'ownership'
      ? (review.reviewedHandle ? ` — @${review.reviewedHandle}` : '')
      : (review.reviewedTier ? ` — ${review.reviewedTier}` : '');
    return `${review.status === 'verified' ? 'Verified' : 'Rejected'}${what}`;
  }

  formatCount(n: number | null | undefined): string {
    return n === null || n === undefined ? 'Not available' : n.toLocaleString('en-IN');
  }

  formatFollowerDifference(diff: number | null | undefined): string {
    if (diff === null || diff === undefined) return 'Not available';
    if (diff === 0) return 'No difference';
    return `${diff > 0 ? '+' : '−'}${Math.abs(diff).toLocaleString('en-IN')}`;
  }

  formatComparisonDate(value: string | null | undefined): string {
    return value
      ? new Date(value).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
      : '';
  }

  /**
   * Instagram/Facebook with no creator connection: there is nothing Meta will
   * return, so the admin checks the profile manually instead of clicking Fetch.
   */
  needsManualSocialCheck(sm: any): boolean {
    const info = this.socialObservationByAccount[String(sm?.socialAccountId || '')];
    return !!info?.requiresConnection && info.connected === false;
  }

  manualSocialCheckText(sm: any): string {
    const platform = this.getSocialLabelForPlatform(sm?.platform);
    return `Manual check — creator hasn't connected ${platform}. Open the profile to check followers.`;
  }

  isSocialAccountObservable(sm: any): boolean {
    const key = String(sm?.platformKey || '').toLowerCase();
    return ['youtube', 'instagram', 'facebook'].includes(key);
  }

  socialObservationSummary(sm: any): string {
    const observation = this.socialObservationByAccount[String(sm?.socialAccountId || '')]?.observation;
    const latest = observation?.latest;
    const parts: string[] = [];
    if (latest) {
      // A null count is either cleared by our 30-day retention (YouTube policy) or hidden by the platform.
      const followers = latest.observedFollowersCount !== null
        ? `${latest.observedFollowersCount.toLocaleString('en-IN')} followers`
        : latest.statisticsPurgedAt
          ? 'follower count cleared after 30 days — fetch again for a current count'
          : 'followers hidden';
      parts.push(`${followers} · @${latest.observedHandle} · ${latest.source} · ${new Date(latest.capturedAt).toLocaleString()}`);
    }
    if (observation?.status === 'failed') {
      const reason = AdminUserTableComponent.OBSERVATION_ERRORS[observation.lastError || ''] || 'Failed';
      const when = observation.lastAttemptAt ? ` (${new Date(observation.lastAttemptAt).toLocaleString()})` : '';
      parts.push(`${latest ? 'Last fetch failed' : 'Failed'}: ${reason}${when}`);
    }
    const meta = this.socialObservationByAccount[String(sm?.socialAccountId || '')]?.metaConnection;
    if (meta && !latest) parts.unshift(AdminUserTableComponent.metaConnectionText(meta, sm?.tier));
    return parts.length ? parts.join(' — ') : 'Not fetched yet';
  }

  /** "985 verified followers · via Meta login · checked …", plus the tier they fit when it differs. */
  static metaConnectionText(
    meta: { followers: number | null; checkedAt: string | null; suggestedTier: string | null },
    declaredTier: unknown,
  ): string {
    const followers = meta.followers !== null && meta.followers !== undefined
      ? `${Number(meta.followers).toLocaleString('en-IN')} verified followers`
      : 'Followers not shared yet';
    const when = meta.checkedAt ? ` · checked ${new Date(meta.checkedAt).toLocaleString()}` : '';
    const key = (t: unknown) => String(t ?? '').replace(/\s*\(.*$/, '').toLowerCase().replace(/[^a-z]/g, '');
    const differs = meta.suggestedTier && key(meta.suggestedTier) !== key(declaredTier);
    return `${followers} · via Meta login${when}${differs ? ` → ${meta.suggestedTier}` : ''}`;
  }

  socialObservationUrl(sm: any): string | null {
    const url = this.socialObservationByAccount[String(sm?.socialAccountId || '')]?.observation?.latest?.externalUrl;
    return url && /^https:\/\//.test(url) ? url : null;
  }

  observeSocialAccount(sm: any): void {
    const socialAccountId = String(sm?.socialAccountId || '');
    const userType = this.selectedUserType;
    const userId = String(this.selectedUser?._id || '');
    if (!socialAccountId || !userType || !userId) return;
    this.socialObservationFetching = socialAccountId;
    this.http
      .post<ApiEnvelope<{ account: SocialAccountObservation }>>(
        `${environment.apiBaseUrl}/admin/users/${userType}/${userId}/social-accounts/${encodeURIComponent(socialAccountId)}/observe`,
        {},
        this.getAuthHeaders(),
      )
      .subscribe({
        next: (res) => {
          this.socialObservationFetching = null;
          const account = unwrapApiData(res)?.account;
          if (account?.socialAccountId) {
            const previous = this.socialObservationByAccount[account.socialAccountId];
            this.socialObservationByAccount = {
              ...this.socialObservationByAccount,
              // A Fetch response doesn't re-check the connection; keep what the list said.
              [account.socialAccountId]: {
                ...account,
                connected: account.connected ?? previous?.connected ?? null,
                metaConnection: account.metaConnection ?? previous?.metaConnection ?? null,
              },
            };
          }
          this.refreshOpenSocialComparison(socialAccountId);
          this.cd.detectChanges();
        },
        error: (err: any) => {
          this.socialObservationFetching = null;
          alert('Could not fetch platform data: ' + (err?.error?.message || err?.message || 'Unknown error'));
          if (err?.status === 404) this.fetchUsers(userType);
          this.cd.detectChanges();
        },
      });
  }

  loadSocialAccountVerifications(): void {
    this.socialVerificationByAccount = {};
    // A different user (or a reload) — drop any comparison loaded for the previous one.
    this.socialComparisonOpen.clear();
    this.socialComparisonById = {};
    this.socialComparisonError = {};
    const userType = this.selectedUserType;
    const userId = String(this.selectedUser?._id || '');
    if (!userType || !userId) return;
    this.http
      .get<ApiEnvelope<{ accounts: SocialAccountVerification[] }>>(
        `${environment.apiBaseUrl}/admin/users/${userType}/${userId}/social-account-verifications`,
        this.getAuthHeaders(),
      )
      .pipe(catchError(() => of(null)))
      .subscribe((res) => {
        // Ignore a late response for a user that is no longer selected.
        if (!res || String(this.selectedUser?._id || '') !== userId) return;
        const next: Record<string, SocialAccountVerification> = {};
        for (const account of unwrapApiData(res)?.accounts || []) {
          if (account?.socialAccountId) next[account.socialAccountId] = account;
        }
        this.socialVerificationByAccount = next;
        this.cd.detectChanges();
      });
  }

  private socialDecision(sm: any, reviewType: SocialReviewType): SocialDecision {
    const account = this.socialVerificationByAccount[String(sm?.socialAccountId || '')];
    const decision = reviewType === 'ownership' ? account?.ownershipVerification : account?.tierVerification;
    return decision || { status: 'pending' };
  }

  socialVerificationStatus(sm: any, reviewType: SocialReviewType): SocialDecision['status'] {
    return this.socialDecision(sm, reviewType).status;
  }

  socialVerificationLabel(sm: any, reviewType: SocialReviewType): string {
    const decision = this.socialDecision(sm, reviewType);
    if (decision.status === 'verified') return '✓ Verified';
    if (decision.status === 'rejected') return '✕ Rejected';
    return decision.stale || decision.invalidatedAt ? 'Pending (changed)' : 'Pending';
  }

  /** Decided reviews collapse to the result; "Change" reopens Verify/Reject for that one review. */
  socialDecisionChanging = new Set<string>();

  isSocialDecisionOpen(sm: any, reviewType: SocialReviewType): boolean {
    return this.socialVerificationStatus(sm, reviewType) === 'pending'
      || this.socialDecisionChanging.has(String(sm?.socialAccountId || '') + reviewType);
  }

  toggleSocialDecisionChange(sm: any, reviewType: SocialReviewType): void {
    const key = String(sm?.socialAccountId || '') + reviewType;
    if (this.socialDecisionChanging.has(key)) this.socialDecisionChanging.delete(key);
    else this.socialDecisionChanging.add(key);
    this.cd.detectChanges();
  }

  /** Inline "who / when / why" next to the chip. */
  socialDecisionMeta(sm: any, reviewType: SocialReviewType): string {
    const decision = this.socialDecision(sm, reviewType);
    const who = (d: SocialDecision) => {
      const when = d.decidedAt
        ? new Date(d.decidedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
        : '';
      return [d.decidedByName ? `by ${d.decidedByName}` : '', when].filter(Boolean).join(' · ');
    };
    if (decision.status !== 'pending') {
      const reason = decision.status === 'rejected' && decision.note ? ` — ${decision.note}` : '';
      return `${who(decision)}${reason}`;
    }
    const previous = decision.lastDecision;
    if (!previous?.status || previous.status === 'pending') return '';
    const value = reviewType === 'ownership' ? `@${previous.decidedHandle || ''}` : previous.decidedTier || '';
    const changed =
      decision.invalidatedReason === 'link_broken'
        ? 'link doesn\'t open (confirmed)'
        : reviewType === 'ownership'
          ? 'handle changed'
          : 'tier changed';
    return `${changed} — was ${previous.status === 'verified' ? 'Verified' : 'Rejected'} (${value})`;
  }

  /** Open / confirmed broken-link report for this account (from the verification view). */
  socialLinkReport(sm: any): SocialLinkReport | null {
    const report = this.socialVerificationByAccount[String(sm?.socialAccountId || '')]?.linkReport;
    return report && (report.status === 'open' || report.status === 'confirmed') ? report : null;
  }

  socialLinkReportText(report: SocialLinkReport): string {
    const when = report.firstReportedAt
      ? new Date(report.firstReportedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
      : '';
    return report.status === 'open'
      ? `Hosts say @${report.handle} doesn't open — ${report.count} report${report.count === 1 ? '' : 's'} since ${when}. Open the link to check.`
      : `Confirmed not opening by ${report.resolvedByName || 'admin'} — waiting for the creator to update the handle.`;
  }

  socialLinkResolving: string | null = null;

  resolveSocialLinkReport(sm: any, action: 'confirm' | 'dismiss'): void {
    const socialAccountId = String(sm?.socialAccountId || '');
    const userType = this.selectedUserType;
    const userId = String(this.selectedUser?._id || '');
    if (!socialAccountId || !userType || !userId || this.socialLinkResolving) return;
    const go = () => {
      this.socialLinkResolving = socialAccountId;
      this.http
        .post(
          `${environment.apiBaseUrl}/admin/social-links/resolve`,
          { profileType: userType, profileId: userId, socialAccountId, action },
          this.getAuthHeaders(),
        )
        .subscribe({
          next: () => {
            this.socialLinkResolving = null;
            this.loadSocialAccountVerifications();
          },
          error: (err: any) => {
            this.socialLinkResolving = null;
            alert('Could not save: ' + (err?.error?.message || err?.message || 'Unknown error'));
            this.loadSocialAccountVerifications();
          },
        });
    };
    if (action === 'confirm') {
      this.showConfirm(
        `Confirm the ${this.getSocialLabelForPlatform(sm?.platform)} link @${sm?.handle || ''} doesn't open? Ownership goes back to pending and the creator is asked to update it.`,
        go,
      );
    } else {
      go();
    }
  }

  /** The creator ignored the 90-day "are these still your accounts?" check for 14+ days. */
  get socialConfirmOverdueText(): string {
    const u: any = this.selectedUser;
    const prompted = u?.socialConfirmPromptedAt ? new Date(u.socialConfirmPromptedAt).getTime() : 0;
    if (!prompted) return '';
    const confirmed = u?.socialConfirmedAt ? new Date(u.socialConfirmedAt).getTime() : 0;
    if (confirmed >= prompted || Date.now() - prompted < 14 * 24 * 60 * 60 * 1000) return '';
    return `Hasn't confirmed their social accounts since ${new Date(prompted).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} — check the links.`;
  }

  socialVerificationTitle(sm: any, reviewType: SocialReviewType): string {
    const decision = this.socialDecision(sm, reviewType);
    const describe = (d: SocialDecision | undefined) => {
      if (!d?.decidedAt) return '';
      const value = reviewType === 'ownership' ? `@${d.decidedHandle || ''}` : d.decidedTier || '';
      const when = new Date(d.decidedAt).toLocaleString();
      return `${d.status} ${value} by ${d.decidedByName || 'admin'} on ${when}${d.note ? ` — ${d.note}` : ''}`;
    };
    if (decision.status !== 'pending') return describe(decision);
    const previous = describe(decision.lastDecision);
    return previous ? `Needs review — previously ${previous}` : 'Not reviewed yet';
  }

  decideSocialAccount(sm: any, reviewType: SocialReviewType, status: 'verified' | 'rejected'): void {
    const socialAccountId = String(sm?.socialAccountId || '');
    const userType = this.selectedUserType;
    const userId = String(this.selectedUser?._id || '');
    if (!socialAccountId || !userType || !userId) return;
    const platform = this.getSocialLabelForPlatform(sm?.platform);
    const subject = reviewType === 'ownership'
      ? `${platform} @${sm?.handle || ''} ownership`
      : `${platform} declared tier "${sm?.tier || ''}"`;

    const submit = (note: string) => {
      this.socialVerificationSaving = socialAccountId + reviewType;
      // expected* makes the server refuse (409) if the account changed since this page loaded.
      const body = reviewType === 'ownership'
        ? { status, note, expectedHandle: sm?.handle ?? '' }
        : { status, note, expectedTier: sm?.tier ?? '' };
      this.http
        .patch<ApiEnvelope<{ account: SocialAccountVerification; pricesApproved?: number }>>(
          `${environment.apiBaseUrl}/admin/users/${userType}/${userId}/social-accounts/${encodeURIComponent(socialAccountId)}/${reviewType}-verification`,
          body,
          this.getAuthHeaders(),
        )
        .subscribe({
          next: (res) => {
            this.socialVerificationSaving = null;
            const account = unwrapApiData(res)?.account;
            // Verifying a tier approves waiting prices that fit inside it (2026-11-16).
            const pricesApproved = Number(unwrapApiData(res)?.pricesApproved || 0);
            if (pricesApproved) {
              this.loadSelectedUserPriceChanges(userId);
              alert(`${pricesApproved} waiting price${pricesApproved === 1 ? '' : 's'} inside the ${sm?.tier || ''} range ${pricesApproved === 1 ? 'was' : 'were'} approved and ${pricesApproved === 1 ? 'is' : 'are'} now live.`);
            }
            if (account?.socialAccountId) {
              this.socialVerificationByAccount = {
                ...this.socialVerificationByAccount,
                [account.socialAccountId]: account,
              };
            }
            this.socialDecisionChanging.delete(socialAccountId + reviewType);
            this.refreshOpenSocialComparison(socialAccountId);
            this.cd.detectChanges();
          },
          error: (err: any) => {
            this.socialVerificationSaving = null;
            alert('Could not save the review: ' + (err?.error?.message || err?.message || 'Unknown error'));
            if (err?.status === 409 || err?.status === 404) this.fetchUsers(userType);
            this.loadSocialAccountVerifications();
          },
        });
    };

    if (status === 'rejected') {
      const reason = window.prompt(`Reject ${subject}? Reason (optional):`, '');
      if (reason === null) return;
      submit(reason.trim());
      return;
    }
    this.showConfirm(`Mark ${subject} as verified?`, () => submit(''));
  }

  getProfileVerificationScore(): number {
    const score = Number(this.selectedProfileVerification?.profileQualityScore ?? this.selectedUser?.profileQualityScore ?? 0);
    const completion = Number(this.selectedProfileVerification?.profileCompletion ?? this.selectedUser?.profileCompletion ?? score);
    return Math.min(score, completion);
  }

  getProfileCompletionScore(): number {
    return Number(this.selectedProfileVerification?.profileCompletion ?? this.selectedUser?.profileCompletion ?? 0);
  }

  getProfileTier(): string {
    return String(this.selectedProfileVerification?.profileTier || this.selectedUser?.profileTier || 'Draft');
  }

  getVerificationChecks(): Record<string, any> {
    return this.selectedProfileVerification?.verificationChecks || {};
  }

  getVerificationBadges(): Array<{ label: string; verified: boolean }> {
    const badges = this.selectedProfileVerification?.verificationBadges;
    if (Array.isArray(badges) && badges.length) return badges;
    return [
      { label: 'Email Verified', verified: this.isEmailVerified(this.selectedUser) },
      { label: 'Mobile Verified', verified: this.isMobileVerified(this.selectedUser) },
      { label: 'Identity Verified', verified: !!(this.selectedUser?.identityVerified || this.selectedUser?.identityConfirmed) },
      { label: 'Location Verified', verified: !!this.selectedUser?.locationVerified },
      { label: 'Social Verified', verified: !!(this.selectedUser?.socialVerified || this.selectedUser?.socialProfilesReviewed) },
      { label: 'Payment Verified', verified: !!this.selectedUser?.paymentVerified },
    ];
  }

  getOpenVerificationFlags(): any[] {
    return this.selectedProfileVerification?.actionRequired || [];
  }

  getVerificationIssueText(flag: any): string {
    return String(flag?.message || flag?.flagCode || 'Profile issue');
  }

  getProfileEditRoute(): string {
    if ((this.selectedUserType || this.activeTab) === 'brand') return '/brand-profile';
    if ((this.selectedUserType || this.activeTab) === 'photographer') return '/photographer-profile';
    return '/influencer-profile';
  }

  setVerificationCheck(field: string, value: boolean): void {
    if (!this.selectedUser || !this.selectedUserType) return;
    const userId = String(this.selectedUser?._id || '');
    if (!userId) return;
    this.profileVerification
      .updateChecks(this.getAdminUserType(this.selectedUserType), userId, { [field]: value })
      .pipe(catchError((err) => {
        alert('Error updating verification check: ' + (err?.error?.message || err?.message || 'Unknown error'));
        return of(null);
      }))
      .subscribe((detail: ProfileVerificationDashboard | null) => {
        if (!detail) return;
        this.selectedProfileVerification = detail;
        const checks = detail.verificationChecks || {};
        this.selectedUser = {
          ...this.selectedUser,
          verificationCallCompleted: !!checks['verificationCallCompleted'],
          identityVerified: !!checks['identityVerified'],
          identityConfirmed: !!checks['identityVerified'],
          locationVerified: !!checks['locationVerified'],
          socialVerified: !!checks['socialVerified'],
          socialProfilesReviewed: !!checks['socialVerified'],
          paymentVerified: !!checks['paymentVerified'],
          panVerified: !!checks['panVerified'],
          profileCompletion: detail.profileCompletion,
          profileQualityScore: detail.profileQualityScore,
          profileTier: detail.profileTier,
        };
        this.fetchUsers();
        this.cd.detectChanges();
      });
  }

  private syncSelectedUserFromProfileReview(detail: ProfileVerificationDashboard): void {
    const checks = detail.verificationChecks || {};
    this.selectedUser = {
      ...this.selectedUser,
      verificationCallCompleted: !!checks['verificationCallCompleted'],
      identityVerified: !!checks['identityVerified'],
      identityConfirmed: !!checks['identityVerified'],
      locationVerified: !!checks['locationVerified'],
      socialVerified: !!checks['socialVerified'],
      socialProfilesReviewed: !!checks['socialVerified'],
      paymentVerified: !!checks['paymentVerified'],
      panVerified: !!checks['panVerified'],
      profileCompletion: detail.profileCompletion,
      profileQualityScore: detail.profileQualityScore,
      profileTier: detail.profileTier,
      verificationAdminNotes: this.selectedUserInternalNotes,
    };
  }

  takeSelectedProfileAction(action: string): void {
    if (!this.selectedUser || !this.selectedUserType) return;
    const userId = String(this.selectedUser?._id || '');
    if (!userId) return;
    this.profileVerification
      .action(this.getAdminUserType(this.selectedUserType), userId, action, this.selectedUserInternalNotes)
      .pipe(catchError((err) => {
        alert('Profile review action failed: ' + (err?.error?.message || err?.message || 'Unknown error'));
        return of(null);
      }))
      .subscribe((detail: ProfileVerificationDashboard | null) => {
        if (!detail) return;
        this.selectedProfileVerification = detail;
        this.syncSelectedUserFromProfileReview(detail);
        // Approving also marks the creator's updates as reviewed (server does the same).
        if (action === 'approve' || action === 'approve_warning') {
          this.selectedUser = { ...this.selectedUser, creatorUpdatedFields: [], creatorUpdatesPending: false };
        }
        this.fetchUsers(this.selectedUserType || this.activeTab);
        this.cd.detectChanges();
      });
  }

  updateSelectedProfileFlag(flag: ProfileFlag, status: 'Resolved' | 'Ignored'): void {
    const flagId = flag?._id || flag?.id;
    if (!flagId) return;
    this.profileVerification
      .updateFlag(flagId, { status, reviewNotes: this.selectedUserInternalNotes })
      .pipe(catchError((err) => {
        alert('Profile flag update failed: ' + (err?.error?.message || err?.message || 'Unknown error'));
        return of(null);
      }))
      .subscribe((res) => {
        if (!res) return;
        this.loadSelectedProfileVerification();
      });
  }

  toggleSelectedEmailVerification(): void {
    if (!this.selectedUser || !this.selectedUserType) return;
    const nextValue = !this.isEmailVerified(this.selectedUser);
    this.updateContactVerification(this.selectedUser, this.selectedUserType, 'isEmailVerified', nextValue);
  }

  toggleSelectedMobileVerification(): void {
    if (!this.selectedUser || !this.selectedUserType) return;
    const nextValue = !this.isMobileVerified(this.selectedUser);
    this.updateContactVerification(this.selectedUser, this.selectedUserType, 'isMobileVerified', nextValue);
  }

  toggleSelectedProfilePhotoVerification(): void {
    if (!this.selectedUser || !this.selectedUserType) return;
    const nextValue = !this.isProfilePhotoVerified(this.selectedUser);
    this.updateContactVerification(this.selectedUser, this.selectedUserType, 'profilePhotoVerified', nextValue);
  }

  toggleSelectedPhotoPolicyViolation(): void {
    if (!this.selectedUser || !this.selectedUserType) return;
    const userId = String(this.selectedUser?._id || '');
    if (!userId) return;
    const nextValue = !this.isPhotoPolicyViolation();
    this.showConfirm(
      nextValue
        ? 'Flag this profile photo as a policy violation? This will block campaign invitations.'
        : 'Clear the photo policy violation flag?',
      () => {
        this.http
          .patch(
            `${environment.apiBaseUrl}/admin/users/${this.selectedUserType}/${userId}/contact-verification`,
            { photoPolicy: nextValue },
            this.getAuthHeaders(),
          )
          .pipe(catchError(err => {
            alert('Error updating photo policy flag: ' + (err?.error?.message || err?.message || 'Unknown error'));
            return of(null);
          }))
          .subscribe((res: any) => {
            if (!res) return;
            this.loadSelectedProfileVerification();
            this.fetchUsers();
          });
      },
    );
  }

  toggleSelectedCreatorTierVerification(): void {
    if (!this.selectedUser || !this.selectedUserType) return;
    this.updateContactVerification(this.selectedUser, this.selectedUserType, 'creatorTierVerified', !this.isCreatorTierVerified());
  }

  toggleSelectedLocationVerification(): void {
    if (!this.selectedUser || !this.selectedUserType) return;
    this.updateContactVerification(this.selectedUser, this.selectedUserType, 'locationVerified', !this.isLocationVerified(this.selectedUser));
  }

  toggleSelectedGalleryImagesVerification(): void {
    if (!this.selectedUser || !this.selectedUserType) return;
    this.updateContactVerification(this.selectedUser, this.selectedUserType, 'galleryImagesVerified', !this.isGalleryImagesVerified(this.selectedUser));
  }

  toggleSelectedPaymentVerification(): void {
    if (!this.selectedUser || !this.selectedUserType) return;
    this.updateContactVerification(this.selectedUser, this.selectedUserType, 'paymentVerified', !this.isPaymentMethodVerified(this.selectedUser));
  }

  saveSelectedUserNotes(): void {
    if (!this.selectedUser || !this.selectedUserType) return;
    const userId = String(this.selectedUser?._id || '');
    if (!userId) return;
    const payload = {
      action: this.selectedUser?.verificationStatus || 'pending',
      notes: this.selectedUserInternalNotes,
    };
    this.http
      .patch(`${environment.apiBaseUrl}/admin/users/${this.selectedUserType}/${userId}/verification`, payload, this.getAuthHeaders())
      .pipe(catchError(() => of(null)))
      .subscribe((res: any) => {
        if (!res) return;
        if (savedUser(res)) {
          this.mergeUpdatedUser(this.selectedUserType!, savedUser(res));
        } else {
          this.selectedUser.verificationAdminNotes = this.selectedUserInternalNotes;
          this.selectedUser.profileModerationNotes = this.selectedUserInternalNotes;
        }
        this.cd.detectChanges();
      });
  }

  getTagOptions(userType: 'influencer' | 'brand' | 'photographer'): string[] {
    if (userType === 'influencer') return this.influencerBadgeOptions;
    if (userType === 'brand') return this.brandBadgeOptions;
    return this.photographerBadgeOptions;
  }

  getRegularTagOptions(userType: 'influencer' | 'brand' | 'photographer'): string[] {
    const commissionTags = new Set(this.commissionBadgeOptions);
    return this.getTagOptions(userType).filter((tag) => !commissionTags.has(tag));
  }

  getCommissionTagOptions(userType: 'influencer' | 'brand' | 'photographer'): string[] {
    return this.commissionBadgeOptions;
  }

  private isCommissionTag(tag: string): boolean {
    return this.commissionBadgeOptions.includes(tag);
  }

  private getUserCommissionTagFromBadge(user: any): string {
    const commissionBadgeMap: Record<string, string> = {
      early_access_creator: 'Early Access',
      partner_creator: 'Partner',
      internal_test_creator: 'Internal/Test',
      early_access_brand: 'Early Access',
      partner_brand: 'Partner',
      internal_test_brand: 'Internal/Test',
      early_access_photographer: 'Early Access',
      partner_photographer: 'Partner',
      internal_test_photographer: 'Internal/Test',
      launch_partner: 'Partner',
      zero_commission_creator: 'Early Access',
      zero_commission_brand: 'Early Access',
    };
    return user?.commissionBadge
      ? (commissionBadgeMap[String(user.commissionBadge)] || '')
      : '';
  }

  getUserRegularTags(user: any): string[] {
    const tags = Array.isArray(user?.adminTags)
      ? user.adminTags.filter((tag: any) => !!String(tag || '').trim())
      : [];
    const commissionTags = this.commissionBadgeOptions;
    return Array.from(new Set(tags.filter((tag: string) => !commissionTags.includes(tag))));
  }

  getUserPlatformFeeTags(user: any): string[] {
    const tags = Array.isArray(user?.adminTags)
      ? user.adminTags.filter((tag: any) => !!String(tag || '').trim())
      : [];
    const commissionTags = this.commissionBadgeOptions;
    const commissionTag = this.getUserCommissionTagFromBadge(user);
    const fallbackCommissionTag = commissionTags.find((tag) => tags.includes(tag)) || '';
    const effectiveCommissionTag = commissionTag || fallbackCommissionTag;
    return effectiveCommissionTag ? [effectiveCommissionTag] : [];
  }

  getUserTags(user: any): string[] {
    return [
      ...new Set([
        ...this.getUserRegularTags(user),
        ...this.getUserPlatformFeeTags(user),
      ]),
    ];
  }

  private getAdminReviewStatus(user: any): 'approved' | 'pending' | 'rejected' | 'removed' | 'not_submitted' {
    const status = String(user?.verificationStatus || 'not_submitted').trim().toLowerCase();
    if (user?.verifiedByTrendStarz === true || status === 'approved') return 'approved';
    if (status === 'pending' || user?.adminReviewPending === true) return 'pending';
    if (status === 'rejected') return 'rejected';
    if (status === 'removed') return 'removed';
    return 'not_submitted';
  }

  getTagBadgeClass(tag: string): string {
    const normalized = String(tag || '').toLowerCase();
    if (normalized.includes('featured')) return 'bg-primary';
    if (normalized.includes('founder')) return 'bg-warning text-dark';
    if (normalized.includes('verified')) return 'bg-success';
    if (normalized.includes('internal')) return 'bg-info text-dark';
    if (normalized.includes('partner')) return 'bg-primary';
    if (normalized.includes('early access')) return 'bg-dark';
    return 'bg-secondary';
  }

  getCommissionBenefitText(user: any): string {
    const badge = String(user?.commissionBadge || '');
    const override = user?.commissionOverride;
    if (!badge || !override?.enabled) return '';

    const untilDate = override.validUntil ? new Date(override.validUntil) : null;
    const untilText = untilDate
      ? ` till ${untilDate.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}`
      : '';

    if (badge.includes('early_access')) {
      return `0% platform commission${untilText}`;
    }
    if (badge.includes('internal_test')) {
      return `0% platform commission${untilText}`;
    }
    if (badge.includes('partner')) {
      const value = typeof override.value === 'number' ? override.value : 0;
      const displayPercent = override.overrideType === 'fixed' ? `${value}%` : 'custom';
      return `${displayPercent} platform commission${untilText}`;
    }
    return '';
  }

  openTagModal(user: any, userType: 'influencer' | 'brand' | 'photographer') {
    this.tagUserId = user?._id || null;
    this.tagType = userType;
    this.selectedTagOptions = [...this.getUserTags(user)];
    this.showTagModal = true;
  }

  toggleTagSelection(tag: string) {
    if (!tag) return;
    const isCommissionTag = this.isCommissionTag(tag);
    const siblingTags = isCommissionTag
      ? this.getCommissionTagOptions(this.tagType || this.activeTab)
      : this.getRegularTagOptions(this.tagType || this.activeTab);

    if (this.selectedTagOptions.includes(tag)) {
      this.selectedTagOptions = this.selectedTagOptions.filter((value) => value !== tag);
      return;
    }

    this.selectedTagOptions = [
      ...this.selectedTagOptions.filter((value) => !siblingTags.includes(value)),
      tag,
    ];
  }

  saveTags() {
    if (!this.tagUserId || !this.tagType) {
      return;
    }
    const payload = { adminTags: this.selectedTagOptions };
    this.http.patch(`${environment.apiBaseUrl}/admin/users/${this.tagType}/${this.tagUserId}/tags`, payload, this.getAuthHeaders())
      .pipe(catchError(err => {
        alert('Error updating tags: ' + (err && typeof err === 'object' && 'message' in err ? (err as any).message : String(err)));
        return of(null);
      }))
      .subscribe((res: any) => {
        if (res?.blocked) {
          const warningText = Array.isArray(res?.warnings) && res.warnings.length
            ? `\n\nReason:\n- ${res.warnings.join('\n- ')}`
            : '';
          alert(`Tags were not updated.${warningText}`);
          return;
        }
        if (savedUser(res)) {
          const warnings = (res?.warnings ?? res?.data?.warnings) as string[] | undefined;
          const warningText = Array.isArray(warnings) && warnings.length
            ? `\n\nNote:\n- ${warnings.join('\n- ')}`
            : '';
          alert(`Tags updated successfully!${warningText}`);
          this.showTagModal = false;
          this.tagUserId = null;
          this.tagType = null;
          this.selectedTagOptions = [];
          this.fetchUsers();
          return;
        }
        if (res) {
          this.showTagModal = false;
          this.tagUserId = null;
          this.tagType = null;
          this.selectedTagOptions = [];
          this.fetchUsers();
        }
      });
  }

  closeTagModal() {
    this.showTagModal = false;
    this.tagUserId = null;
    this.tagType = null;
    this.selectedTagOptions = [];
  }

  setTab(tab: 'influencer' | 'brand' | 'photographer') {
    this.activeTab = tab;
    this.currentPage = 1;
    // Reset modal state when switching tabs to avoid blank screen
    this.showPremiumModal = false;
    this.premiumUserId = null;
    this.premiumDuration = '';
    this.premiumType = null;
    this.fetchUsers(tab);
    this.loadActionListCounts(); // fresh counts as admins work through the lists
  }

  // ── Social media edit modal ───────────────────────────────────────────
  loadAdminUserList() {
    this.http.get<AdminUser[]>(
      `${environment.apiBaseUrl}/admin/admin-users`,
      this.getAuthHeaders()
    ).subscribe({ next: (list) => { this.adminUserList = list || []; }, error: () => {} });
  }

  openSocialMediaEdit(idx: number) {
    this.smEditingIdx = idx;
    this.smEditError = null;
    this.smEditModalOpen = true;
    if (!this.adminUserList.length) this.loadAdminUserList();
  }

  cancelSocialMediaEdit() {
    this.smEditModalOpen = false;
    this.smEditingIdx = null;
    this.smEditError = null;
  }

  saveSocialMediaEdit(payload: SocialMediaEditPayload) {
    if (!this.selectedUser || this.smEditingIdx === null) return;
    const idx = this.smEditingIdx;
    const userId = this.selectedUser._id || this.selectedUser.id;
    const userType = this.selectedUserType || this.activeTab;
    this.smEditSaving = true;
    this.smEditError = null;
    // Stage 3A-0: address the account by its stable id; the position-based route
    // only accepts entries that don't have an id yet (before the backfill).
    const socialAccountId = String(this.selectedUser?.socialMedia?.[idx]?.socialAccountId || '');
    const target = socialAccountId
      ? `social-accounts/${encodeURIComponent(socialAccountId)}`
      : `social-media/${idx}`;
    this.http.patch(
      `${environment.apiBaseUrl}/admin/users/${userType}/${userId}/${target}`,
      payload,
      this.getAuthHeaders()
    ).subscribe({
      next: (res: any) => {
        this.smEditSaving = false;
        this.smEditModalOpen = false;
        this.smEditingIdx = null;
        const updatedUser = savedUser(res);
        if (updatedUser) {
          this.mergeUpdatedUser(userType, updatedUser);
          this.loadSelectedProfileVerification();
        }
        this.applyFilters(userType);
        this.updateAllFilterOptions(userType);
        this.cd.detectChanges();
      },
      error: (err: any) => {
        this.smEditSaving = false;
        this.smEditError = err?.error?.message || 'Failed to save. Please try again.';
      }
    });
  }

  getSocialMediaEditLog(): any[] {
    return Array.isArray(this.selectedUser?.socialMediaEditLog)
      ? this.selectedUser.socialMediaEditLog
      : [];
  }

  getConsolidatedSocialMediaChanges(): any[] {
    return this.getSocialMediaEditLog().filter(
      (e: any) => e.oldHandle !== e.newHandle || e.oldTier !== e.newTier
    );
  }

  getTierWithRange(tier: string): string {
    const range = TIER_DESC_MAP[(tier || '').toLowerCase()];
    return range ? `${tier} (${range})` : tier;
  }

  getSocialIconForPlatform(platform: string): string {
    return this.getSocialIcon(this.resolveSocialPlatform({ platform }));
  }

  getSocialLabelForPlatform(platform: string): string {
    return this.getSocialLabel(this.resolveSocialPlatform({ platform }));
  }

  resolveSocialHrefForPlatform(sm: any): string {
    const key = this.resolveSocialPlatform(sm);
    return this.resolveSocialHref(sm, key) || '';
  }
  // ─────────────────────────────────────────────────────────────────────

  /** User id currently being issued a temporary password (disables the button). */
  temporaryPasswordSendingFor: string | null = null;

  /** Mirrors AuthService.TEMP_PASSWORD_REQUEST_WINDOW_HOURS on the backend (which enforces it). */
  private static readonly TEMP_PASSWORD_REQUEST_WINDOW_MS = 24 * 60 * 60 * 1000;

  /**
   * The button unlocks only after the user clicks "Forgot password" (within 24h),
   * and only once per such click. The backend enforces the same rules.
   */
  getTemporaryPasswordState(user: any): { enabled: boolean; hint: string } {
    const requestedAt = user?.passwordResetRequestedAt ? new Date(user.passwordResetRequestedAt).getTime() : 0;
    const issuedAt = user?.tempPasswordIssuedAt ? new Date(user.tempPasswordIssuedAt).getTime() : 0;
    const now = Date.now();
    if (!requestedAt || now - requestedAt > AdminUserTableComponent.TEMP_PASSWORD_REQUEST_WINDOW_MS) {
      return {
        enabled: false,
        hint: 'Ask the user to click "Forgot password" first. This unlocks for 24 hours after they do.',
      };
    }
    if (issuedAt && issuedAt >= requestedAt) {
      return {
        enabled: false,
        hint: `Temporary password sent ${this.formatAgo(issuedAt)}. Ask the user to click "Forgot password" again if they need another.`,
      };
    }
    return { enabled: true, hint: `User clicked "Forgot password" ${this.formatAgo(requestedAt)}.` };
  }

  private formatAgo(timestamp: number): string {
    const minutes = Math.max(0, Math.round((Date.now() - timestamp) / 60000));
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.round(minutes / 60);
    return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  }

  get canIssueTemporaryPassword(): boolean {
    return this.currentAdmin?.role === 'admin' &&
      ['influencer', 'brand', 'photographer'].includes(String(this.selectedRole || ''));
  }

  /**
   * Support action for users locked out after a password reset. The backend sets a
   * random temporary password (MongoDB + Firebase, email marked verified), emails it
   * to the user and forces a change on first login. The admin never sees it.
   */
  sendTemporaryPassword(user: any): void {
    const userId = String(user?._id || '');
    const email = String(user?.email || '');
    if (!userId || !email || this.temporaryPasswordSendingFor) return;
    if (!this.getTemporaryPasswordState(user).enabled) return;
    const ok = confirm(
      `Email a temporary password to ${email}?\n\n` +
      `Their current password will stop working. The temporary password expires in 24 hours ` +
      `and they will have to choose a new one right after logging in.`,
    );
    if (!ok) return;
    this.temporaryPasswordSendingFor = userId;
    this.http.post<any>(
      `${environment.apiBaseUrl}/admin/users/${this.selectedRole}/${userId}/temporary-password`,
      {},
      this.getAuthHeaders(),
    ).subscribe({
      next: (res) => {
        this.temporaryPasswordSendingFor = null;
        // One per "Forgot password" click — lock the button again.
        user.tempPasswordIssuedAt = new Date().toISOString();
        const body = res?.data ?? res;
        alert(body?.message || `Temporary password emailed to ${email}.`);
        this.cd.detectChanges();
      },
      error: (err) => {
        this.temporaryPasswordSendingFor = null;
        alert('Could not send temporary password: ' + (err?.error?.message || err?.message || 'Unknown error'));
        this.cd.detectChanges();
      },
    });
  }

  getAuthHeaders() {
    const token =
      typeof window !== 'undefined'
        ? localStorage.getItem('token') || sessionStorage.getItem('token')
        : '';
    return token ? { headers: { Authorization: `Bearer ${token}` } } : {};
  }

  /**
   * Looks the row up in whichever tab's list currently holds it — decline/
   * delete are always triggered from a row in the active tab, so the pending-
   * payment badge and this confirmation warning never disagree about the
   * same user.
   */
  private findUserById(userId: string): any {
    return [...this.filteredInfluencers, ...this.filteredBrands, ...this.filteredPhotographers]
      .find((u) => String(u?._id) === String(userId));
  }

  private pendingPaymentWarning(userId: string): string {
    const user = this.findUserById(userId);
    return user?.hasPendingPremiumPayment
      ? '\n\nWarning: this user has a payment submitted and awaiting approval in Premium Payments. Review/decide it there first — proceeding here does not touch that payment record.'
      : '';
  }

  acceptUser(userId: string) {
    this.showConfirm('Accept this user?', () => {
      this.http.patch(`${environment.apiBaseUrl}/users/${userId}/accept`, {}, this.getAuthHeaders()).subscribe(() => this.fetchUsers());
    });
  }
  declineUser(userId: string) {
    const reason = (typeof window !== 'undefined' ? window.prompt('Reason for declining (shown to the user so they know what to fix):') : '') || '';
    this.showConfirm(`Decline this user?${this.pendingPaymentWarning(userId)}`, () => {
      this.http.patch(`${environment.apiBaseUrl}/users/${userId}/decline`, { reason }, this.getAuthHeaders()).subscribe(() => this.fetchUsers());
    });
  }
  deleteUser(userId: string) {
    this.showConfirm(
      `Delete this user? They can't log in and are hidden everywhere. You can restore them from Deleted Users; permanent deletion happens there.${this.pendingPaymentWarning(userId)}`,
      () => {
        this.isLoading = true;
        this.http.patch(`${environment.apiBaseUrl}/users/${userId}/delete`, {}, this.getAuthHeaders()).subscribe({
          next: () => {
            this.fetchUsers();
            window.dispatchEvent(new CustomEvent('user-deleted-refresh'));
            setTimeout(() => { this.isLoading = false; }, 500);
          },
          error: (err) => {
            this.isLoading = false;
            alert('Could not delete: ' + (err?.error?.message || err?.message || 'Unknown error'));
          },
        });
      },
    );
  }
  restoreUser(userId: string) {
    this.http.patch(`${environment.apiBaseUrl}/users/${userId}/restore`, {}, this.getAuthHeaders()).subscribe(() => this.fetchUsers());
  }
  setPremium(userId: string, isPremium: boolean, userType: 'influencer' | 'brand' | 'photographer') {
      try {
        this.premiumType = userType;
        if (isPremium) {
          this.premiumUserId = userId;
          this.premiumDuration = '';
          this.premiumIsPremium = true;
          this.showPremiumModal = true;
        } else {
          // Show confirmation before setting free
          if (confirm('Are you sure you want to set this user as Free? This will remove their premium status.')) {
            this.http.patch(`${environment.apiBaseUrl}/users/${userId}/premium`, { isPremium: false, type: userType }, this.getAuthHeaders())
              .pipe(catchError(err => {
                alert('Error setting user as Free: ' + (err && typeof err === 'object' && 'message' in err ? (err as any).message : String(err)));
                return of(null);
              }))
              .subscribe(() => this.fetchUsers());
          }
        }
      } catch (err) {
        let msg = (err && typeof err === 'object' && 'message' in err) ? (err as any).message : String(err);
        alert('Error in setPremium: ' + msg);
      }
  }

  confirmPremium() {
    if (!this.premiumUserId || !this.premiumDuration) {
      alert('Please select a premium duration.');
      return;
    }
    const payload = { isPremium: true, premiumDuration: this.premiumDuration, type: this.premiumType };
    this.http.patch(`${environment.apiBaseUrl}/users/${this.premiumUserId}/premium`, payload, this.getAuthHeaders())
      .pipe(catchError(err => {
        alert('Error setting user as Premium: ' + (err && typeof err === 'object' && 'message' in err ? (err as any).message : String(err)));
        return of(null);
      }))
      .subscribe((res) => {
        // Close modal after success
        this.showPremiumModal = false;
        this.premiumUserId = null;
        this.premiumDuration = '';
        this.premiumType = null;
        this.fetchUsers();
        if (res) {
          alert('User has been set as Premium successfully!');
        }
      });
  }

  closePremiumModal() {
    this.showPremiumModal = false;
    this.premiumUserId = null;
    this.premiumDuration = '';
    this.premiumType = null;
  }

  private readonly push = inject(PushNotificationService);

  async logout() {
    await this.push.detachFromAccount();
    this.session.clearSession();
    window.location.href = '/login';
  }

  // Handle product link click
  onProductClick(user: any, product: any, index: number) {
    // Open product image in new tab if available
    if (typeof product === 'string' && product.startsWith('http')) {
      window.open(product, '_blank');
    } else if (product && product.imageUrl) {
      window.open(product.imageUrl, '_blank');
    } else {
      alert('No image available for this product.');
    }
  }

  updateUserPrice(user: any, userType: 'influencer' | 'brand') {
    const currentPrice = user.promotionalPrice ?? user.price;
    if (user.editPrice === undefined || user.editPrice === currentPrice) return;
    const url = userType === 'influencer'
      ? `${environment.apiBaseUrl}/users/influencer-profile`
      : `${environment.apiBaseUrl}/users/brand-profile`;
    const payload = { promotionalPrice: user.editPrice, _id: user._id };
    this.http.patch(url, payload, this.getAuthHeaders())
      .pipe(catchError(err => {
        alert('Error updating price: ' + (err && typeof err === 'object' && 'message' in err ? (err as any).message : String(err)));
        return of(null);
      }))
      .subscribe((res: any) => {
        if (savedUser(res)) {
          user.promotionalPrice = savedUser(res).promotionalPrice ?? savedUser(res).price;
          user.editPrice = user.promotionalPrice;
          alert('Price updated successfully!');
        } else {
          alert('Price update failed.');
        }
      });
  }

}
