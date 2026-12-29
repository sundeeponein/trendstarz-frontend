import { ProductTimelineNumbers, previewProductTimeline, productTimelineNumbers } from '../../product-timeline.util';
import { Component, Input, Output, EventEmitter, OnInit, OnChanges, OnDestroy, SimpleChanges, ChangeDetectorRef, inject } from '@angular/core';
import { SessionService } from '../../../core/session.service';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { ReactiveFormsModule, FormBuilder, FormGroup, Validators, FormsModule } from '@angular/forms';
import { Campaign, CampaignInfluencer } from '../campaign.model';
import { ConfigService, HostCommissionPreview } from '../../config.service';
import { environment } from '../../../../environments/environment';
import { UserAvatarComponent } from '../../components/user-avatar/user-avatar.component';
import { TierInfoService } from '../../components/tier-info-modal/tier-info.service';
import { FlowHelpModalService } from '../../components/flow-help-modal/flow-help-modal.service';
import { CampaignGuideModalService, CampaignGuideContent } from '../../components/campaign-guide-modal/campaign-guide-modal.service';
import { CampaignGuideModalComponent } from '../../components/campaign-guide-modal/campaign-guide-modal.component';
import { ConfirmDialogComponent } from '../../confirm-dialog/confirm-dialog.component';
import { TIER_ORDER, TIER_DESC_MAP, normalizeTierLabel, getInfluencerPrimaryTier } from '../../tiers.constants';
import { campaignTargetDistrictOf, campaignTargetLocationPayload } from '../campaign-location.util';
import {
  HostEligibilityBadge,
  HostEligibilityView,
  hostEligibilityBadge,
  passesHostEligibilityFilter,
} from '../host-eligibility.util';
import { primaryInviteFor, recipientInviteState } from '../invite-state.util';
import { ToastService } from '../../toast/toast.service';
import { getRequiredFields, CampaignRequiredFieldsCtx } from '../campaign-required-fields';
import { FREE_CAPABILITIES, PlanCapabilities, PlansService } from '../../plans.service';
import { ChipSelectionGroupComponent } from '../../chip-selection-group/chip-selection-group.component';
import { buildSocialProfileUrl, normalizeSocialHandle } from '../../social-handle.util';
import { MobileBottomActionsComponent } from '../../components/mobile-bottom-actions/mobile-bottom-actions.component';
import { validateImageFile, compressImageFile, isOversizedAfterCompression, OVERSIZE_MESSAGE } from '../../utils/image-upload.util';
import { ACCEPTED_NOT_DISPUTED } from '../../invite-status';
import { busyUntilText } from '../../availability.util';
import { FILE_SHARE_ASPECT_RATIOS, FILE_SHARE_FORMATS, isFileSharePlatform } from '../../file-share-video.util';
import { CollaborationScoreApiService, RateRangeTable } from '../../../services/collaboration-score-api.service';
import { formatRateRange, rangeForTier, rangeKindFor, shortTierName } from '../../rate-range.util';



/** "S, m , M,, XL" → ["S", "m", "XL"]: same cleaning as the server (product-option.util). */
function splitProductOptionChoices(text: unknown): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of String(text ?? '').split(',')) {
    const c = part.replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 30).trim();
    if (!c || seen.has(c.toLowerCase())) continue;
    seen.add(c.toLowerCase());
    out.push(c);
    if (out.length >= 15) break;
  }
  return out;
}

@Component({
  selector: 'app-campaign-form',
  standalone: true,
  imports: [CommonModule, RouterModule, ReactiveFormsModule, FormsModule, UserAvatarComponent, CampaignGuideModalComponent, ConfirmDialogComponent, ChipSelectionGroupComponent, MobileBottomActionsComponent],
  templateUrl: './campaign-form.component.html',
  styleUrls: ['./campaign-form.component.scss']
})
export class CampaignFormComponent implements OnInit, OnChanges, OnDestroy {
  /** Option B (3D-1d): "May be busy until …" on creators marked not available (they can still be invited). */
  readonly busyUntilText = busyUntilText;

  /** When true, render the form as a full page (no modal backdrop) */
  @Input() asPage = false;
  private static readonly MS_PER_DAY = 24 * 60 * 60 * 1000;
  /** Host can't pick a start date sooner than this — leaves room for admin approval, applications/invites, and review. Admin-configurable via AppSettings; these are just fallback defaults until that loads. Public so the template can show the live value in error text. */
  minStartDays = 3;
  /** Longest a campaign's start-to-end window can span. Admin-configurable via AppSettings. */
  maxDurationDays = 15;
  readonly tierOrder: readonly string[] = TIER_ORDER;
  readonly photographerCreatorTypeOptions = [
    'Reel Creator',
    'Product Photographer',
    'Cinematic Creator',
    'Drone Creator',
    'Editor',
  ];
  currentBrandName = '';
    selectionLimitError = '';

    /** Count of still-active invites already sent for this campaign (excludes declined/withdrawn). */
    get invitedCount(): number {
      return (this.campaignInvites || [])
        .filter(i => !['declined', 'withdrawn'].includes(String(i?.status || '').toLowerCase()))
        .length;
    }
    /**
     * Invite-only campaigns need someone to invite — unless this is an edit of a campaign
     * that already has active invites (e.g. the host only changed the dates).
     */
    get canSubmitWithSelection(): boolean {
      if (this.selectedInfluencerIds.size > 0) return true;
      if (this.form?.get('campaignMode')?.value === 'tier_filtered_open') return true;
      return this.isEdit && this.invitedCount > 0;
    }
    /** Total slots taken = invited + currently-selected. */
    get takenSlotsCount(): number {
      return this.invitedCount + this.selectedInfluencerIds.size;
    }

    get inviteSelectionLimit(): number {
      // Barter/location campaigns have their own invite limit (plan limit, default 3).
      if (this.isBarterCampaign) return this.barterLimit('maxInvitesPerBarterCampaign', 3);
      const configured = this.plansService.getLimitValue(this.planCaps, 'maxInvitesPerCampaign');
      if (configured === -1) return -1;
      if (configured > 0) return configured;
      return this.planCaps?.hasPremium || this.hasPremium ? 10 : 1;
    }

    canSelectMoreInfluencers(): boolean {
      if (this.isAcceptanceDeadlinePassed) return false;
      const max = this.inviteSelectionLimit;
      return max === -1 || this.takenSlotsCount < max;
    }
  campaignInvites: any[] = [];
  withdrawingInviteId = '';
  @Input() mode: 'create' | 'edit' = 'create';
  @Input() campaign: Campaign | null = null;
  @Input() preSelectedInfluencers: CampaignInfluencer[] = [];
  /** Last-known card data for selected recipients (see pinnedSelectedRecipients). */
  private selectedRecipientCache = new Map<string, any>();
  @Input() preSelectedRecipientRole: 'influencer' | 'photographer' | null = null;
  @Input() hasPremium: boolean = false;
  /** Plan limit when every campaign slot is already used (new campaigns only); null otherwise. */
  @Input() slotsFullLimit: number | null = null;
  /** e.g. "5 Nov" — when the host's monthly campaign slots reset. */
  @Input() slotsResetLabel = '';
  @Input() creatorRole: 'brand' | 'photographer' | 'influencer' = 'brand';
  @Input() saving = false;
  @Output() save = new EventEmitter<Partial<Campaign> & {
    inviteInfluencerIds?: string[];
    inviteRecipientIds?: string[];
    inviteRecipientRole?: 'influencer' | 'photographer';
  }>();
  @Output() cancel = new EventEmitter<void>();
  form!: FormGroup;
  planCaps: PlanCapabilities = FREE_CAPABILITIES;

  // ── Step 3 invite recipients ─────────────────────────────────
  allInfluencers: any[] = [];
  allPhotographers: any[] = [];
  influencersLoading = false;
  photographersLoading = false;
  influencerSearch = '';
  selectedInfluencerIds = new Set<string>();
  inviteRecipientRole: 'influencer' | 'photographer' = 'influencer';
  filterTier = '';
  filterPlatform = '';
  filterState = '';
  filterDistrict = '';
  /** Step 3: the campaign's target location pre-fills the location filter once; the host can clear it. */
  private inviteLocationPrefilled = false;
  /** Step 3: server labels of who meets this campaign's (unsaved) requirements — informational. */
  inviteEligibility: HostEligibilityView | null = null;
  inviteMeetsRequirementsOnly = false;
  filterVerifiedOnly = false;
  inviteFilterDistricts: any[] = [];
  quickViewRecipient: any | null = null;
  inviteListPage = 1;
  /** Step 3 loads the whole list in the background, 150 per request (the server's maximum), so counts and pages are exact. */
  inviteListLimit = 150;
  /** At most this many requests (1,500 creators) per list. */
  private readonly inviteListMaxPages = 10;
  private inviteFetchSeq = 0;
  /** Step 3 shows 10 creators per page by default (host can pick 20 / 50); Next past the loaded ones fetches more (2026-11-17). */
  readonly invitePageSizes = [10, 20, 50];
  invitePageSize = 10;
  invitePageIndex = 0;
  private advanceAfterLoad = false;
  inviteListHasMore = false;
  loadingMoreInfluencers = false;
  private inviteSearchDebounce: any = null;
  creatorTypeOptions: any[] = [];
  collaborationAvailabilityOptions: any = {};
  lookingForCreatorTypes: string[] = [];
  preferredCollaborationPreference = '';
  photographerPreferredCreatorTypes: string[] = [];
  photographerCollaborationPreference = '';
  photographerEquipmentPreference: string[] = [];
  photographerOpenToTravelOnly = false;
  equipmentOptions: any[] = [];
  readonly maxInfluencerTargetCategories = 5;
  readonly maxPhotographerTargetCategories = 3;
  readonly maxCreatorTypeFilters = 3;
  imagePreview: string | null = null;
  selectedFile: File | null = null;
  resourceImagePreviews: string[] = [];
  selectedResourceImageFiles: File[] = [];
  existingResourceImages: { url: string; public_id: string }[] = [];
  resourcesExpanded = false;

  get resourcesFilledCount(): number {
    let count = 0;
    if (this.imagePreview) count++;
    if (this.resourceImagePreviews.length) count++;
    if (String(this.form?.get('promotionUrl')?.value || '').trim()) count++;
    if (String(this.form?.get('suggestedCaption')?.value || '').trim()) count++;
    if (String(this.form?.get('hashtags')?.value || '').trim()) count++;
    return count;
  }

  toggleResourcesExpanded(): void {
    this.resourcesExpanded = !this.resourcesExpanded;
  }
  readonly promotionUrlTypes = [
    { value: 'website', label: 'Website' },
    { value: 'app_store', label: 'App Store' },
    { value: 'play_store', label: 'Play Store' },
    { value: 'instagram', label: 'Instagram Profile' },
    { value: 'facebook', label: 'Facebook Page' },
    { value: 'youtube', label: 'YouTube Channel' },
    { value: 'whatsapp', label: 'WhatsApp Link' },
    { value: 'other', label: 'Other' },
  ];
  uploading = false;
  submitLocked = false;
  currentStep = 1;
  platformsTouched = false;
  categoriesTouched = false;
  // Dialog state management
  confirmDialogOpen = false;
  confirmDialogTitle = '';
  confirmDialogMessage = '';
  confirmDialogConfirmText = 'Confirm';
  confirmDialogCancelText = 'Cancel';
  confirmDialogVariant: 'primary' | 'danger' | 'warning' = 'primary';
  private confirmDialogCallback: (() => void) | null = null;
  private confirmDialogPurpose: 'save-draft-on-close' | 'upload-failure' | null = null;
  get trustLabels(): string[] {
    const recipient = this.inviteRecipientLabelPlural.toLowerCase();
    return [
      `You pay only for accepted ${recipient}`,
      'Payment secured by TrendStarz',
      'Released after campaign approval',
    ];
  }

  readonly DESCRIPTION_TEMPLATES: Record<string, string> = {
    paid_collab: `What we expect:\n• Create 1 Reel / Short Video showcasing the product\n• Highlight key benefits, usage, or experience in your own style\n• Maintain a natural, audience-friendly tone (no hard selling)\n\nContent Guidelines:\n• Duration: 15–45 seconds\n• Platform: Instagram (Reels) / YouTube Shorts\n• Mention brand handle & use provided hashtags\n• Include CTA: "Check out the link / visit the brand page"\n\nDeliverables:\n• 1 Reel + optional Story (if agreed)\n• Share insights (views, reach, engagement) after posting\n\nTimeline:\n• Content to be posted within 5–7 days / on selected date Range days after product delivery / brief approval\n\nPayment:\n• Fixed payment: ₹XXXX (as agreed)\n• Payment will be processed after content submission/approval\n\nImportant Notes:\n• Content should be original and not reused from past posts\n• Brand reserves the right to request minor edits before posting\n• No offensive or misleading content`,
    product: `We are offering a product-based campaign where influencers receive our product in exchange for content creation.\n\nWhat you'll receive:\n• Free product worth ₹XXXX\n• Delivered to your address after acceptance\n\nWhat we expect:\n• Create 1 Reel / Post featuring the product\n• Showcase real usage, experience, or styling\n• Keep content authentic and engaging\n\nContent Guidelines:\n• Platform: Instagram / YouTube Shorts (as selected)\n• Tag our brand account & use provided hashtags\n• Mention this is a campaign (#gifted / #campaign)\n\nDeliverables:\n• 1 Reel OR Post (based on your selection)\n• Optional Story (if comfortable)\n\nTimeline:\n• Post within 5–7 days / on selected date Range, after receiving the product\n\nImportant Notes:\n• No monetary payment is involved in this campaign\n• Content should be original and not reused\n• Brand may request minor edits before posting`,
    invite_location: `We are inviting creators to visit our location and experience it first-hand.\n\nVisit Details:\n• 📍 Area/Locality: [City / Locality]\n• 📅 Visit window: [Dates]\n• ⏰ Time: [Start – End Time]\n\nWhat you'll experience:\n• Access to our venue/event (e.g., restaurant launch, store opening, experience zone)\n• Complimentary services/products during the visit\n\nHow it works:\n• Pick your visit date when you accept\n• Visit during the scheduled time — we'll check you in, and the campaign is complete\n\nOptional:\n• If you'd like to share your experience, tag our brand account & location (posting is up to you)\n\nImportant Notes:\n• This is an invite-only visit (no product shipping)\n• Confirm your availability before accepting\n• Exact venue details unlock after campaign confirmation`,
  };

  readonly DESCRIPTION_MODE_EXAMPLES: Record<string, string> = {
    invite_only: `Access mode note:\n• Invite only: you will manually shortlist and invite recipients in Step 3.`,
    tier_filtered_open: `Access mode note:\n• Open to all (with filters): eligible influencers can discover and apply; you review applications in Campaigns.`,
  };

  /** Section headings the brand can drop into the description with one click (Step 1). */
  readonly descriptionQuickInserts = ['Product USPs', 'Desired Tone', 'Hashtags & Handles'];

  insertDescriptionSection(label: string): void {
    const ctrl = this.form?.get('description');
    if (!ctrl || ctrl.disabled) return;
    const current = String(ctrl.value || '').replace(/\s+$/, '');
    if (current.includes(`${label}:`)) return;
    ctrl.setValue(`${current}${current ? '\n\n' : ''}${label}:\n• `);
    ctrl.markAsDirty();
  }

  /**
   * Opens a popup with guideline + copyable example brief based on the
   * currently selected campaign type and invite-recipient role. The user can
   * copy individual sections (or all) and paste into the description field.
   */
  openDescriptionGuide(): void {
    const type = this.selectedCampaignType;
    const invitingPhotographers = this.isInvitingPhotographers;
    const audience = invitingPhotographers ? 'photo/videographers' : 'influencers';
    const audienceSingular = invitingPhotographers ? 'creator' : 'influencer';
    const modeKey = String(this.f['campaignMode']?.value || 'invite_only');
    const modeNote = this.DESCRIPTION_MODE_EXAMPLES[modeKey] || '';

    const content: CampaignGuideContent = {
      title: 'Campaign description — guide & examples',
      subtitle: `Read the points below and copy any block into your description. Tailored for ${audience}.`,
      sections: [],
    };

    if (type === 'paid_collab') {
      content.sections.push({
        heading: 'What to cover in your description',
        variant: 'tip',
        copyable: false,
        body: `• Goal of the campaign (launch, awareness, conversions)\n• What the ${audienceSingular} will create — including expected deliverables (e.g. 1 Reel, 2 Stories)\n• Tone and creative direction (do/don't)\n• Any platform / hashtag / CTA requirements\n\nTimeline and payment are captured in the form fields below — you do not need to repeat them in the description.`,
      });
      content.sections.push({
        heading: invitingPhotographers ? 'Sample brief (Paid creative requirement)' : 'Sample brief (Paid campaign)',
        body: invitingPhotographers
          ? `What we expect:\n• 1 short-form video (Reel / Short) showcasing the product\n• Highlight key features in your own style\n• Maintain a natural, audience-friendly tone\n\nContent Guidelines:\n• Duration: 15–45 seconds\n• Vertical 9:16 format preferred\n• Mention brand handle & provided hashtags\n• Include CTA: "Check link in bio / visit our page"`
          : `What we expect:\n• Create 1 Reel / Short Video showcasing the product\n• Highlight key benefits, usage, or experience in your own style\n• Maintain a natural, audience-friendly tone (no hard selling)\n\nContent Guidelines:\n• Duration: 15–45 seconds\n• Platform: Instagram (Reels) / YouTube Shorts\n• Mention brand handle & use provided hashtags\n• Include CTA: "Check out the link / visit the brand page"`,
      });
      content.sections.push({
        heading: 'Important notes',
        body: `• Content should be original and not reused from past posts\n• Brand reserves the right to request minor edits before posting\n• No offensive or misleading content`,
      });
    } else if (type === 'product') {
      const paymentMode = String(this.f['productPaymentMode']?.value || 'product_only');
      content.sections.push({
        heading: invitingPhotographers ? 'What "Product Campaign" means for photo/videographers' : 'What "Product Campaign" means',
        variant: 'tip',
        copyable: false,
        body: invitingPhotographers
          ? `Product Campaign — You send a free product to the creator in exchange for a professional shoot / honest review content. No cash payment — the product itself is the compensation. Best suited for unboxing edits, product photography, lifestyle integrations and review reels.`
          : `Product Campaign — You send a free product to the influencer in exchange for an honest review or post. No cash payment — the product itself is the compensation. Best for unboxing, reviews, and lifestyle integrations.`,
      });
      content.sections.push({
        heading: 'Sample brief (Product campaign)',
        body: invitingPhotographers
          ? `We are offering a product-based creative requirement where photo/videographers receive our product to produce shoot content.\n\nWhat you'll receive:\n• Free product worth ₹XXXX\n• Delivered to your shoot address after acceptance\n\nWhat we expect:\n• 1 Reel / Short Video OR a photo set featuring the product\n• Showcase product styling, detailing, real usage\n• Provide raw + edited deliverables as agreed`
          : `We are offering a product-based campaign where influencers receive our product in exchange for content creation.\n\nWhat you'll receive:\n• Free product worth ₹XXXX\n• Delivered to your address after acceptance\n\nWhat we expect:\n• Create 1 Reel / Post featuring the product\n• Showcase real usage, experience, or styling\n• Keep content authentic and engaging`,
      });
      content.sections.push({
        heading: 'Important notes',
        body: paymentMode === 'product_only'
          ? `• ${invitingPhotographers ? 'No monetary payment is involved — the product is the compensation' : 'No monetary payment is involved in this campaign'}\n• Content should be original and not reused\n• Brand may request minor edits before posting`
          : `• In addition to the product, a cash component will be paid as per the campaign budget\n• Content should be original and not reused\n• Brand may request minor edits before posting`,
      });
      content.sections.push({
        heading: 'Shipping address',
        variant: 'info',
        copyable: false,
        body: `If "Product shipping required" is set to Yes, the accepted ${audienceSingular} will be asked to confirm their delivery address after accepting your invite. You do not need to collect it here.`,
      });
    } else if (type === 'invite_location') {
      content.sections.push({
        heading: 'What to cover',
        variant: 'tip',
        copyable: false,
        body: `• Area / locality and date + time window\n• What is provided on-site (access, food, services)\n• Expected coverage (stories, reel, post)\n• Tagging and hashtag requirements`,
      });
      content.sections.push({
        heading: 'Sample brief (Invite to location)',
        body: `We are inviting ${audience} to attend an exclusive on-location experience and create engaging content around it.\n\nEvent Details:\n• 📍 Area / Locality: [City / Locality]\n• 📅 Date: [Event Date]\n• ⏰ Time: [Start – End Time]\n\nWhat you'll experience:\n• Access to our venue/event\n• Complimentary services/products during the visit\n\nWhat we expect:\n• Visit the location during the scheduled time\n• Create live or post-event content\n• Capture ambience, product/service and overall vibe`,
      });
      content.sections.push({
        heading: 'Important notes',
        body: `• This is an invite-only campaign (no product shipping)\n• ${invitingPhotographers ? 'Creators' : 'Influencers'} must confirm availability before acceptance\n• Only ${audience} who attend the location will be eligible for campaign benefits`,
      });
    } else {
      content.sections.push({
        heading: 'Tips for writing a clear description',
        variant: 'tip',
        copyable: false,
        body: `• State the goal of the campaign\n• Describe the content you expect (format, tone) and expected deliverables\n• Mention any platform / hashtag / CTA requirements\n• Timeline and payment go in the fields below — no need to repeat here.`,
      });
    }

    if (modeNote) {
      content.sections.push({
        heading: 'Access mode',
        variant: 'info',
        copyable: false,
        body: modeNote,
      });
    }

    this.guideModal.open(content);
  }

  // ── Photographer-specific ────────────────────────────────────
  readonly PHOTOGRAPHER_SERVICES = [
    'Reel Shoot', 'Video Editing', 'Product Photography',
    'Fashion Shoot', 'Drone Shoot', 'YouTube Video Shoot',
  ];
  readonly PHOTOGRAPHER_PRICING_OPTIONS = [
    'Starting Price', 'Per Hour', 'Per Project', 'Negotiable',
  ];
  readonly PHOTOGRAPHER_DELIVERABLES = [
    'Raw Footage', 'Edited Reels', 'Photos', 'Cinematic Video', 'Shorts',
  ];
  private readonly DEFAULT_PLATFORM_OPTIONS = [
    { name: 'Instagram',   contentTypes: [{ name: 'Post', visible: true }, { name: 'Reel', visible: true }, { name: 'Story', visible: true }, { name: 'Live', visible: true }] },
    { name: 'YouTube',     contentTypes: [{ name: 'Video', visible: true }, { name: 'Shorts', visible: true }, { name: 'Live', visible: true }] },
    { name: 'X / Twitter', contentTypes: [{ name: 'Post', visible: true }, { name: 'Thread', visible: true }] },
    { name: 'Facebook',    contentTypes: [{ name: 'Post', visible: true }, { name: 'Reel', visible: true }, { name: 'Story', visible: true }, { name: 'Live', visible: true }] },
    { name: 'LinkedIn',    contentTypes: [{ name: 'Post', visible: true }, { name: 'Article', visible: true }] },
  ];
  private campaignTypeOptionsCache: Array<{ value: string; label: string; premiumOnly?: boolean; enabled?: boolean }> = [];
  private campaignTypeOptionsCacheKey = '';
  readonly SHOOT_LOCATION_TYPES_BRAND_TO_PHOTOGRAPHER = [
    { value: 'client_location', label: 'At brand location' },
    { value: 'pickup_point', label: 'At event venue' },
    { value: 'outdoor', label: 'Outdoor location' },
    { value: 'indoor', label: 'Studio arranged by brand' },
  ];
  readonly SHOOT_LOCATION_TYPES_PHOTOGRAPHER_TO_INFLUENCER = [
    { value: 'studio', label: 'At photographer studio' },
    { value: 'outdoor', label: 'Outdoor location' },
    { value: 'client_location', label: 'Client location' },
    { value: 'pickup_point', label: 'Event venue' },
  ];
  selectedPhotographerServices: string[] = [];
  selectedPhotographerPricing: string[] = [];
  selectedPhotographerDeliverables: string[] = [];
  photographerPricingPrices: { [key: string]: number | null } = {}; // Map of pricing type to price

  categoriesList: any[] = [];
  categoriesExpanded = false;
  readonly categoriesInitialVisibleCount = 8;

  get visibleCategoriesList(): any[] {
    if (this.categoriesExpanded || this.categoriesList.length <= this.categoriesInitialVisibleCount) {
      return this.categoriesList;
    }
    const top = this.categoriesList.slice(0, this.categoriesInitialVisibleCount);
    const topNames = new Set(top.map((c: any) => String(c?.name || c || '').trim()));
    const selectedExtras = this.categoriesList.filter((c: any) => {
      const name = String(c?.name || c || '').trim();
      return !topNames.has(name) && this.selectedCategories.includes(name);
    });
    return [...top, ...selectedExtras];
  }

  get hasMoreCategories(): boolean {
    return this.categoriesList.length > this.visibleCategoriesList.length;
  }

  states: any[] = [];
  languageOptions: string[] = [];

  /** Stage 3B-1: requirements are offered on every campaign this form creates for influencers. */
  get showCreatorRequirements(): boolean {
    return !this.isPhotographerCreator;
  }

  get isRequirementGating(): boolean {
    return this.f['campaignMode']?.value === 'tier_filtered_open';
  }

  isLanguageSelected(lang: string): boolean {
    const list: string[] = this.form.get('languages')?.value || [];
    return list.some((l) => l.toLowerCase() === lang.toLowerCase());
  }

  toggleLanguage(lang: string): void {
    const ctrl = this.form.get('languages');
    const list: string[] = [...(ctrl?.value || [])];
    const idx = list.findIndex((l) => l.toLowerCase() === lang.toLowerCase());
    if (idx >= 0) list.splice(idx, 1);
    else list.push(lang);
    ctrl?.setValue(list);
    ctrl?.markAsDirty();
  }
  districts: any[] = [];
  targetDistricts: any[] = [];
  selectedCategories: string[] = [];
  selectedPlatforms: string[] = [];
  activePlatformTab = '';
  platformDeliverables: { platform: string; contentTypes: { name: string; enabled: boolean; price: number | null; aspectRatio?: string }[] }[] = [];
  /** Commission / platform fee this host is charged now (server, same rules as the payment). */
  hostFees: HostCommissionPreview | null = null;
  /** Video (File Share): email the creator shares the file with; empty = host's login email. */
  fileShareAccessEmail = '';
  readonly fileShareAspectRatios = FILE_SHARE_ASPECT_RATIOS;
  readonly isFileSharePlatform = isFileSharePlatform;
  platformsList: any[] = [];
  campaignTypeConfigs: Array<{
    key: string;
    label: string;
	    ownerType: 'brand' | 'photographer';
	    enabled: boolean;
	    premiumOnly: boolean;
	    sortOrder: number;
	  }> = [];
  accessModes: Array<{
    value: 'invite_only' | 'tier_filtered_open';
    label: string;
    premiumOnly?: boolean;
    enabled?: boolean;
  }> = [
    { value: 'invite_only', label: 'Invite only — you pick & invite creators' },
    { value: 'tier_filtered_open', label: 'Open to all (with filters) — creators apply' },
  ];
  protected tierInfo = inject(TierInfoService);
  protected flowHelp = inject(FlowHelpModalService);
  protected guideModal = inject(CampaignGuideModalService);
  private readonly session = inject(SessionService);
  constructor(
    private fb: FormBuilder,
    private config: ConfigService,
    private cd: ChangeDetectorRef,
    private toast: ToastService,
    private plansService: PlansService,
  ) {}

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['saving'] && changes['saving'].currentValue === false) {
      this.submitLocked = false;
    }

    // If the campaign input arrives or changes after init (routed edit),
    // apply values to the form and hydrate selection state.
    if (changes['campaign'] && !changes['campaign'].isFirstChange()) {
      const newCampaign = changes['campaign'].currentValue as any;
      if (newCampaign) {
        // If form already exists, patch values and re-run hydrations.
        if (this.form) {
          // Patch simple scalar controls
          try {
            const patch: any = {
              title: newCampaign.title || '',
              description: newCampaign.description || '',
              script: newCampaign.script || '',
              campaignType: newCampaign.campaignType || 'paid_collab',
              inviteRecipientRole: newCampaign.inviteRecipientRole || 'influencer',
              campaignMode: newCampaign.campaignMode || 'invite_only',
              status: newCampaign.status || 'draft',
              pricePerInfluencer: (function(c:any){ const existingPaise = Number((c as any)?.pricePerInfluencer || 0); if (existingPaise > 0) return Math.floor(existingPaise / 100); const budgetMin = Number(c?.budgetMin || 0); return budgetMin > 0 ? budgetMin : null; })(newCampaign),
              maxInfluencers: newCampaign.maxInfluencers || null,
              minInfluencers: newCampaign.minInfluencers || 1,
              timelineStart: this.formatDate(newCampaign.timelineStart),
              timelineEnd: this.formatDate(newCampaign.timelineEnd),
              minInfluencerTier: newCampaign.minInfluencerTier || '',
              languages: Array.isArray(newCampaign.languages) ? [...newCampaign.languages] : [],
              targetState: newCampaign.targetState || '',
              targetDistrict: campaignTargetDistrictOf(newCampaign),
              platformPreference: newCampaign.platformPreference || '',
              shootLocationType: newCampaign.shootLocationType || '',
              shootLocationAddress: newCampaign.shootLocationAddress || '',
              shootLocationMapUrl: newCampaign.shootLocationMapUrl || '',
              shootLocationNotes: newCampaign.shootLocationNotes || '',
              venueName: newCampaign.venueName || '',
              venueAddress: newCampaign.venueAddress || newCampaign.shootLocationAddress || '',
              venueCity: newCampaign.venueCity || '',
              venueDistrict: newCampaign.venueDistrict || '',
              venueState: newCampaign.venueState || '',
              venueGoogleMapUrl: newCampaign.venueGoogleMapUrl || newCampaign.shootLocationMapUrl || '',
              productValue: (function(paise: number){ return paise > 0 ? Math.floor(paise / 100) : null; })(Number(newCampaign.productValue || 0)),
              productDescription: newCampaign.productDescription || '',
              productPaymentMode: newCampaign.productPaymentMode || 'product_only',
              productPaymentAmount: (function(paise: number){ return paise > 0 ? Math.floor(paise / 100) : null; })(Number(newCampaign.productPaymentAmount || 0)),
              productShippingRequired: !!newCampaign.productShippingRequired,
              productOptionQuestion: newCampaign.productOptionQuestion || '',
              productOptionChoicesText: (newCampaign.productOptionChoices || []).join(', '),
              inviteBenefits: newCampaign.inviteBenefits || '',
              promotionUrlType: newCampaign.promotionUrlType || '',
              promotionUrl: newCampaign.promotionUrl || '',
              suggestedCaption: newCampaign.suggestedCaption || '',
              hashtags: newCampaign.hashtags || '',
            };
            this.form.patchValue(patch, { emitEvent: false });
          } catch (e) {
            // ignore patch errors
          }

          // Images and resources
          if (newCampaign.image?.url) this.imagePreview = newCampaign.image.url;
          if (Array.isArray(newCampaign.resourceImages)) {
            this.existingResourceImages = newCampaign.resourceImages;
            this.resourceImagePreviews = this.existingResourceImages.map((img: any) => img.url);
          }

          // Hydrate selection chips and related arrays
          this.hydrateSelectionStateFromCampaign(newCampaign);
          this.applyFieldLocks();

          // If editing and campaign id present, fetch invites and full snapshot
          if (newCampaign._id) {
            this.fetchCampaignInvites();
            this.config.getCampaignById(newCampaign._id).subscribe({
              next: (fullCampaign: any) => {
                if (!fullCampaign || !fullCampaign._id) return;
                this.hydrateSelectionStateFromCampaign(fullCampaign);
                this.cd.detectChanges();
              },
              error: () => {
                // non-blocking
              }
            });
          }
          this.cd.detectChanges();
        }
      }
    }
  }

  ngOnInit() {
    this.currentBrandName = this.readCurrentBrandName();
    this.scoreApi.getRateRanges().subscribe({
      next: (res) => { this.rateRanges = res?.tiers || null; this.cd.detectChanges(); },
      error: () => { this.rateRanges = null; },
    });
    this.plansService.getMyCapabilities().subscribe({
      next: (caps) => {
        this.planCaps = caps || FREE_CAPABILITIES;
        this.cd.detectChanges();
      },
      error: () => {
        this.planCaps = FREE_CAPABILITIES;
      },
    });
    this.config.getAppSettings().subscribe((settings) => {
      this.minStartDays = settings.minCampaignStartDays ?? 3;
      this.maxDurationDays = settings.maxCampaignDurationDays ?? 15;
      this.productTimelineNumbers = productTimelineNumbers(settings);
      this.form?.updateValueAndValidity();
      this.cd.detectChanges();
    });
    this.form = this.fb.group({
      title: [this.campaign?.title || '', [Validators.required, Validators.minLength(3)]],
      brandName: [this.currentBrandName],
      description: [this.campaign?.description || ''],
      script: [this.campaign?.script || ''],
      campaignType: [(this.campaign as any)?.campaignType || 'paid_collab', [Validators.required]],
      inviteRecipientRole: [
        this.isPhotographerCreator
          ? 'influencer'
          : this.isInfluencerCreator
            ? 'photographer'
            : ((this.campaign as any)?.inviteRecipientRole || 'influencer'),
        [Validators.required],
      ],
      campaignMode: [(this.campaign as any)?.campaignMode || 'invite_only', [Validators.required]],
      postingDeadlineMode: [(this.campaign as any)?.postingDeadlineMode || 'grace_24h', [Validators.required]],
      status: [this.campaign?.status || 'draft'],
      pricePerInfluencer: [this.getInitialPricePerInfluencer(), [Validators.required, Validators.min(1)]],
      // A shortlist handed over from Search pre-fills the slot count so its invitees fit.
      maxInfluencers: [(this.campaign as any)?.maxInfluencers || (this.preSelectedInfluencers?.length || null), [Validators.required, Validators.min(1)]],
      minInfluencers: [
        (this.campaign as any)?.minInfluencers || 1,
        [Validators.min(1)],
      ],
      // Auto-derived from timelineStart right after the form is built — see syncAcceptanceDeadlineControl.
      acceptanceDeadline: [''],
      timelineStart: [this.formatDate(this.campaign?.timelineStart), Validators.required],
      timelineEnd: [this.formatDate(this.campaign?.timelineEnd), Validators.required],
      minInfluencerTier: [(this.campaign as any)?.minInfluencerTier || ''],
      // Stage 3B-1: optional creator languages (from the languages master list).
      languages: [Array.isArray((this.campaign as any)?.languages) ? [...(this.campaign as any).languages] : []],
      targetState: [(this.campaign as any)?.targetState || ''],
      targetDistrict: [campaignTargetDistrictOf(this.campaign)],
      platformPreference: [this.campaign?.platformPreference || ''],
      shootLocationType: [(this.campaign as any)?.shootLocationType || ''],
      shootLocationAddress: [(this.campaign as any)?.shootLocationAddress || ''],
      shootLocationMapUrl: [(this.campaign as any)?.shootLocationMapUrl || ''],
      shootLocationNotes: [(this.campaign as any)?.shootLocationNotes || ''],
      venueName: [(this.campaign as any)?.venueName || ''],
      venueAddress: [(this.campaign as any)?.venueAddress || (this.campaign as any)?.shootLocationAddress || ''],
      venueCity: [(this.campaign as any)?.venueCity || ''],
      venueDistrict: [(this.campaign as any)?.venueDistrict || ''],
      venueState: [(this.campaign as any)?.venueState || ''],
      venueGoogleMapUrl: [(this.campaign as any)?.venueGoogleMapUrl || (this.campaign as any)?.shootLocationMapUrl || ''],
      productValue: [this.getInitialProductValue()],
      productDescription: [(this.campaign as any)?.productDescription || ''],
      productPaymentMode: [(this.campaign as any)?.productPaymentMode || 'product_only'],
      productPaymentAmount: [this.getInitialProductPaymentAmount()],
      productShippingRequired: [!!(this.campaign as any)?.productShippingRequired],
      productOptionQuestion: [(this.campaign as any)?.productOptionQuestion || ''],
      productOptionChoicesText: [((this.campaign as any)?.productOptionChoices || []).join(', ')],
      inviteBenefits: [(this.campaign as any)?.inviteBenefits || ''],
      promotionUrlType: [(this.campaign as any)?.promotionUrlType || ''],
      promotionUrl: [(this.campaign as any)?.promotionUrl || ''],
      suggestedCaption: [(this.campaign as any)?.suggestedCaption || ''],
      hashtags: [(this.campaign as any)?.hashtags || ''],
    }, { validators: [this.dateRangeValidator, this.minMaxInfluencerValidator] });

    this.syncAcceptanceDeadlineControl(this.f['timelineStart']?.value);
    for (const key of ['campaignType', 'productPaymentMode', 'maxInfluencers']) {
      this.form.get(key)?.valueChanges.subscribe(() => this.clampBarterParticipants());
    }
    this.clampBarterParticipants();
    this.form.get('timelineStart')?.valueChanges.subscribe((startVal: string) => {
      this.syncAcceptanceDeadlineControl(startVal);
    });

    this.applyCampaignTypeValidators(String(this.f['campaignType']?.value || ''));
    this.inviteRecipientRole = this.isPhotographerCreator
      ? 'influencer'
      : this.isInfluencerCreator
        ? 'photographer'
        : (this.preSelectedRecipientRole || (String(this.f['inviteRecipientRole']?.value || 'influencer') === 'photographer' ? 'photographer' : 'influencer'));
    if (!this.hasFixedInviteRecipientRole && this.preSelectedRecipientRole) {
      this.form.get('inviteRecipientRole')?.setValue(this.preSelectedRecipientRole, { emitEvent: false });
    }
    this.selectedInfluencerIds = new Set(
      (this.preSelectedInfluencers || [])
        .map((recipient) => String(recipient?.id || ''))
        .filter(Boolean),
    );
    for (const recipient of this.preSelectedInfluencers || []) {
      const id = String(recipient?.id || '');
      if (!id) continue;
      this.selectedRecipientCache.set(id, {
        ...(recipient.profile || {}),
        _id: id,
        fullName: recipient.profile?.fullName || recipient.name,
        username: recipient.profile?.username || recipient.username,
      });
    }
    this.loadCampaignTypeConfigs();
    this.loadCampaignAccessModeConfigs();
    // Coerce non-premium brands back to paid_collab if a premium-only type is somehow selected
    if (
      !this.hasPremium &&
      this.isPremiumOnlyType(String(this.f['campaignType']?.value || '')) &&
      !this.isStoredCampaignType(String(this.f['campaignType']?.value || ''))
    ) {
      this.ensureCampaignTypeSelection();
    }
    this.form.get('campaignType')?.valueChanges.subscribe((type: string) => {
      const t = String(type || '');
      if (!this.hasPremium && this.isPremiumOnlyType(t) && !this.isStoredCampaignType(t)) {
        // Block selection at the form level (UI also disables the option, but be defensive)
        this.ensureCampaignTypeSelection();
        return;
      }
      this.applyCampaignTypeValidators(t);
    });
    this.form.get('productPaymentMode')?.valueChanges.subscribe(() => {
      this.applyCampaignTypeValidators(String(this.f['campaignType']?.value || ''));
    });
    // Remote shoots (creative_project) skip the address requirement \u2014 re-run validators
    // whenever the shoot location type changes.
    this.form.get('shootLocationType')?.valueChanges.subscribe(() => {
      this.applyCampaignTypeValidators(String(this.f['campaignType']?.value || ''));
    });

    this.form.get('inviteRecipientRole')?.valueChanges.subscribe((role: string) => {
      const normalized: 'influencer' | 'photographer' = role === 'photographer' ? 'photographer' : 'influencer';
      this.inviteRecipientRole = this.isPhotographerCreator
        ? 'influencer'
        : this.isInfluencerCreator
          ? 'photographer'
          : normalized;
      // Recipient change can flip whether shoot-location is required (brand→photographer needs it for paid/location).
      this.applyCampaignTypeValidators(String(this.f['campaignType']?.value || ''));
      this.selectedInfluencerIds.clear();
      this.selectionLimitError = '';
      this.clearSmartMatchingFilters();
      this.clearPhotographerSmartMatchingFilters();
      this.loadRecipientCategories();
      if (this.currentStep === 3) {
        this.loadInviteEligibilityPreview();
        this.loadInviteRecipients();
      }
      this.cd.detectChanges();
    });

    // Stage 3B-1: language options for the optional creator-language requirement.
    this.config.getLanguages().subscribe({
      next: (data: any[]) => {
        this.languageOptions = (Array.isArray(data) ? data : [])
          .map((l: any) => String(l?.name || '').trim())
          .filter(Boolean);
        this.cd.detectChanges();
      },
      error: () => { this.languageOptions = []; },
    });

    // Load states and (when state selected) districts
    this.config.getStates().subscribe({
      next: (data: any[]) => {
        this.states = Array.isArray(data) ? data : [];
        // If editing with an existing venueState, fetch venue districts
        const currentState = this.form.get('venueState')?.value;
        if (currentState) this.loadDistrictsFor(currentState);
        // If editing with an existing targetState, fetch target districts
        const currentTargetState = this.form.get('targetState')?.value;
        if (currentTargetState) this.loadTargetDistrictsFor(currentTargetState);
        this.cd.detectChanges();
      },
      error: () => { this.states = []; }
    });

    this.form.get('venueState')?.valueChanges.subscribe((stateName: string) => {
      // Reset district when state changes (but only if user changed it after init)
      const existingDistrict = (this.campaign as any)?.venueDistrict || '';
      const isEditingSameState = this.isEdit && stateName === ((this.campaign as any)?.venueState || '');
      if (!isEditingSameState) {
        this.form.get('venueDistrict')?.setValue('', { emitEvent: false });
      }
      this.loadDistrictsFor(stateName);
      // Re-apply edit-mode preset once districts load
      if (isEditingSameState && existingDistrict) {
        setTimeout(() => this.form.get('venueDistrict')?.setValue(existingDistrict, { emitEvent: false }), 0);
      }
    });

    this.form.get('targetState')?.valueChanges.subscribe((stateName: string) => {
      this.form.get('targetDistrict')?.setValue('', { emitEvent: false });
      this.loadTargetDistrictsFor(stateName);
    });

    this.form.get('campaignMode')?.valueChanges.subscribe(() => {
      this.normalizeMinParticipantsField();
      this.applyCampaignTypeValidators(String(this.f['campaignType']?.value || ''));
    });

    this.form.get('maxInfluencers')?.valueChanges.subscribe(() => {
      this.normalizeMinParticipantsField();
    });

    this.form.get('venueAddress')?.valueChanges.subscribe((value: string) => {
      if (!(this.isInvitingPhotographers || this.isPhotographerCreator)) return;
      this.form.get('shootLocationAddress')?.setValue(value || '', { emitEvent: false });
    });

    this.form.get('venueGoogleMapUrl')?.valueChanges.subscribe((value: string) => {
      if (!(this.isInvitingPhotographers || this.isPhotographerCreator)) return;
      this.form.get('shootLocationMapUrl')?.setValue(value || '', { emitEvent: false });
    });

    if (this.campaign?.image?.url) {
      this.imagePreview = this.campaign.image.url;
    }
    if (Array.isArray((this.campaign as any)?.resourceImages)) {
      this.existingResourceImages = (this.campaign as any).resourceImages;
      this.resourceImagePreviews = this.existingResourceImages.map((img) => img.url);
    }
    if (this.resourcesFilledCount > 0) {
      this.resourcesExpanded = true;
    }

    // Pre-populate selection chips for edit mode from the current object.
    if (this.campaign) {
      this.hydrateSelectionStateFromCampaign(this.campaign as any);
    }

    // Apply field locks immediately based on current campaign status.
    this.applyFieldLocks();

    // If editing, fetch current invites and a full campaign snapshot by id.
    // Some list views provide partial objects, which can miss required chip selections.
    if (this.isEdit && this.campaign?._id) {
      this.fetchCampaignInvites();
      this.config.getCampaignById(this.campaign._id).subscribe({
        next: (fullCampaign: any) => {
          if (!fullCampaign || !fullCampaign._id) return;
          this.hydrateSelectionStateFromCampaign(fullCampaign);
          this.cd.detectChanges();
        },
        error: () => {
          // Non-blocking: initial campaign input is still used.
        },
      });
    }

    this.loadRecipientCategories();
    this.config.getCreatorTypeOptions().subscribe({
      next: (items: any[]) => {
        this.creatorTypeOptions = Array.isArray(items) ? items : [];
        this.cd.detectChanges();
      },
      error: () => {
        this.creatorTypeOptions = [];
        this.cd.detectChanges();
      },
    });

    this.config.getCollaborationAvailabilityOptions().subscribe({
      next: (options: any) => {
        this.collaborationAvailabilityOptions = options || {};
        this.cd.detectChanges();
      },
      error: () => {
        this.collaborationAvailabilityOptions = {};
        this.cd.detectChanges();
      },
    });

    this.config.getEquipmentOptions().subscribe({
      next: (items: any[]) => {
        this.equipmentOptions = this.mergeOptionNames(
          Array.isArray(items) ? items.map((item: any) => item?.name || item?.label || item) : [],
          ['Sony', 'Canon', 'DJI Drone', 'Gimbal'],
        ).map((name) => ({ name }));
        this.cd.detectChanges();
      },
      error: () => {
        this.equipmentOptions = ['Sony', 'Canon', 'DJI Drone', 'Gimbal'].map((name) => ({ name }));
        this.cd.detectChanges();
      },
    });

    this.config.getHostCommissionPreview().subscribe((fees) => {
      this.hostFees = fees;
      this.cd.detectChanges();
    });

    this.config.getSocialMedia('campaign').subscribe(data => {
      this.platformsList = Array.isArray(data) ? data : [];
      this.cd.detectChanges();
    });

    this.normalizeMinParticipantsField();

    this.loadOwnerVerification();
    this.initLocalDraftAutosave();
  }

  ngOnDestroy(): void {
    if (this.autosaveTimer) clearInterval(this.autosaveTimer);
  }

  // ── Owner verification badge (Step 1 "Brand name" card) ─────────
  /** null = unknown/not loaded; true when TrendStarz admin has approved the owner's profile. */
  ownerVerified: boolean | null = null;

  private loadOwnerVerification(): void {
    if (this.isInfluencerCreator) return;
    const source$ = this.isPhotographerCreator
      ? this.config.getPhotographerProfileById()
      : this.config.getBrandProfileById();
    source$.subscribe((profile: any) => {
      if (!profile) return;
      this.ownerVerified = String(profile?.verificationStatus || '').toLowerCase() === 'approved'
        || profile?.verifiedByTrendStarz === true;
      this.cd.detectChanges();
    });
  }

  get ownerVerifiedLabel(): string {
    return this.isPhotographerCreator ? 'Verified Creator' : 'Verified Brand';
  }

  // ── Title length ─────────────────────────────────────────────────
  /** 80-char cap for new titles; never shorter than an existing saved title. */
  get titleMaxLength(): number {
    return Math.max(80, String(this.campaign?.title || '').length);
  }

  get titleLength(): number {
    return String(this.f?.['title']?.value || '').length;
  }

  // ── Campaign template (fills the description for the chosen type) ─
  get campaignTemplateText(): string {
    if (this.isPhotographerCreator || this.isInvitingPhotographers) return '';
    return this.DESCRIPTION_TEMPLATES[this.selectedCampaignType] || '';
  }

  useCampaignTemplate(): void {
    const text = this.campaignTemplateText;
    const ctrl = this.form?.get('description');
    if (!text || !ctrl || ctrl.disabled) return;
    const apply = () => {
      ctrl.setValue(text);
      ctrl.markAsDirty();
      this.cd.detectChanges();
    };
    if (!String(ctrl.value || '').trim()) {
      apply();
      return;
    }
    this.confirmDialogTitle = 'Replace description?';
    this.confirmDialogMessage = 'Your current campaign description will be replaced with the template for this campaign type.';
    this.confirmDialogConfirmText = 'Replace';
    this.confirmDialogCancelText = 'Keep mine';
    this.confirmDialogVariant = 'warning';
    this.confirmDialogPurpose = null;
    this.confirmDialogCallback = apply;
    this.confirmDialogOpen = true;
    this.cd.detectChanges();
  }

  // ── Local draft autosave (create mode, this browser only) ────────
  private autosaveTimer: any = null;
  private lastAutosaveJson = '';
  /** Time of the last local autosave — drives the header badge. */
  localDraftSavedAt: Date | null = null;
  /** A draft found on load, waiting for the user to restore or discard it. */
  localDraftOffer: { savedAt: Date; data: any } | null = null;

  private get localDraftKey(): string {
    let uid = '';
    try {
      const u = JSON.parse(localStorage.getItem('user') || '{}');
      uid = String(u?.userId || u?._id || u?.id || '');
    } catch { /* ignore */ }
    return `ts:campaign-draft:v1:${uid || 'anon'}`;
  }

  private initLocalDraftAutosave(): void {
    if (typeof window === 'undefined' || this.isEdit || this.campaign) return;
    try {
      const raw = localStorage.getItem(this.localDraftKey);
      if (raw) {
        const data = JSON.parse(raw);
        const savedAt = new Date(data?.savedAt || 0);
        const fresh = Date.now() - savedAt.getTime() < 14 * 24 * 3600 * 1000;
        if (data?.v === 1 && fresh) this.localDraftOffer = { savedAt, data };
        else localStorage.removeItem(this.localDraftKey);
      }
    } catch { /* storage unavailable — autosave silently off */ }
    this.autosaveTimer = setInterval(() => this.autosaveLocalDraft(), 4000);
  }

  private buildLocalDraftSnapshot(): any {
    const { brandName, status, ...formValue } = this.form.getRawValue();
    return {
      v: 1,
      form: formValue,
      selectedCategories: this.selectedCategories,
      lookingForCreatorTypes: this.lookingForCreatorTypes,
      preferredCollaborationPreference: this.preferredCollaborationPreference,
      photographerPreferredCreatorTypes: this.photographerPreferredCreatorTypes,
      photographerCollaborationPreference: this.photographerCollaborationPreference,
      photographerEquipmentPreference: this.photographerEquipmentPreference,
      selectedPhotographerServices: this.selectedPhotographerServices,
      selectedPhotographerPricing: this.selectedPhotographerPricing,
      selectedPhotographerDeliverables: this.selectedPhotographerDeliverables,
      photographerPricingPrices: this.photographerPricingPrices,
      platformDeliverables: this.platformDeliverables,
      fileShareAccessEmail: this.fileShareAccessEmail,
    };
  }

  private autosaveLocalDraft(): void {
    if (!this.form || this.localDraftOffer || this.submitLocked) return;
    const snap = this.buildLocalDraftSnapshot();
    const hasContent = !!String(snap.form?.title || '').trim()
      || !!String(snap.form?.description || '').trim()
      || snap.selectedCategories.length > 0;
    if (!hasContent) return;
    const json = JSON.stringify(snap);
    if (json === this.lastAutosaveJson) return;
    try {
      const savedAt = new Date();
      localStorage.setItem(this.localDraftKey, JSON.stringify({ ...snap, savedAt: savedAt.toISOString() }));
      this.lastAutosaveJson = json;
      this.localDraftSavedAt = savedAt;
      this.cd.detectChanges();
    } catch { /* quota/private mode — skip */ }
  }

  restoreLocalDraft(): void {
    const data = this.localDraftOffer?.data;
    this.localDraftOffer = null;
    if (!data) return;
    const type = String(data.form?.campaignType || this.f['campaignType'].value);
    if (!this.hasPremium && this.isPremiumOnlyType(type)) delete data.form.campaignType;
    this.form.patchValue(data.form || {});
    this.selectedCategories = [...(data.selectedCategories || [])];
    this.lookingForCreatorTypes = [...(data.lookingForCreatorTypes || [])];
    this.preferredCollaborationPreference = data.preferredCollaborationPreference || '';
    this.photographerPreferredCreatorTypes = [...(data.photographerPreferredCreatorTypes || [])];
    this.photographerCollaborationPreference = data.photographerCollaborationPreference || '';
    this.photographerEquipmentPreference = [...(data.photographerEquipmentPreference || [])];
    this.selectedPhotographerServices = [...(data.selectedPhotographerServices || [])];
    this.selectedPhotographerPricing = [...(data.selectedPhotographerPricing || [])];
    this.selectedPhotographerDeliverables = [...(data.selectedPhotographerDeliverables || [])];
    this.photographerPricingPrices = { ...(data.photographerPricingPrices || {}) };
    this.platformDeliverables = Array.isArray(data.platformDeliverables) ? data.platformDeliverables : [];
    this.fileShareAccessEmail = String(data.fileShareAccessEmail || '');
    this.selectedPlatforms = this.platformDeliverables.map((pd) => pd.platform);
    this.activePlatformTab = this.selectedPlatforms[0] || '';
    this.applyCampaignTypeValidators(String(this.f['campaignType'].value || ''));
    this.form.markAsDirty();
    this.toast.success('Your unsaved campaign has been restored.');
    this.cd.detectChanges();
  }

  discardLocalDraft(): void {
    this.localDraftOffer = null;
    this.clearLocalDraft();
  }

  private clearLocalDraft(): void {
    this.lastAutosaveJson = '';
    this.localDraftSavedAt = null;
    try { if (typeof window !== 'undefined') localStorage.removeItem(this.localDraftKey); } catch { /* ignore */ }
  }

  // ── Save as Draft (any step) ─────────────────────────────────────
  private static readonly DRAFT_FIELD_LABELS: Record<string, string> = {
    pricePerInfluencer: 'Payment per participant',
    venueAddress: 'Venue area / locality',
    venueState: 'Venue state',
    venueDistrict: 'Venue district',
    venueCity: 'Venue city',
    inviteBenefits: 'Location & benefits',
    productDescription: 'Product details',
    productPaymentAmount: 'Cash component',
    shootLocationType: 'Shoot location type',
    shootLocationAddress: 'Shoot location address',
  };

  /**
   * Saves the campaign as a draft from any step. Only the title plus the
   * fields the backend requires for the chosen campaign type are needed
   * (drafts don't need the full form). Never sends invites and never
   * submits for review — that stays on the explicit Step 3 actions.
   */
  async saveAsDraft(): Promise<void> {
    if (this.saving || this.uploading || this.submitLocked) return;
    const title = this.f['title'];
    if (title.invalid) {
      title.markAsTouched();
      if (this.currentStep !== 1) this.goToStep(1);
      this.toast.error('Add a campaign title (at least 3 characters) to save a draft.');
      return;
    }
    const required = getRequiredFields({
      campaignType: String(this.f['campaignType']?.value || ''),
      campaignMode: String(this.f['campaignMode']?.value || 'invite_only'),
      ownerType: this.isPhotographerCreator ? 'photographer' : 'brand',
      inviteRecipientRole: this.inviteRecipientRole === 'photographer' ? 'photographer' : 'influencer',
      productPaymentMode: String(this.form.get('productPaymentMode')?.value || 'product_only'),
      shootLocationType: String(this.form.get('shootLocationType')?.value || ''),
    });
    const missing = required.filter((name) => {
      const ctrl = this.form.get(name);
      if (!ctrl) return false;
      if (ctrl.invalid) return true;
      const v = ctrl.value;
      return v === null || v === undefined || (typeof v === 'string' && !v.trim());
    });
    if (missing.length) {
      missing.forEach((name) => this.form.get(name)?.markAsTouched());
      const labels = missing.map((name) => CampaignFormComponent.DRAFT_FIELD_LABELS[name] || name);
      this.toast.error(`To save this campaign type as a draft, also fill: ${labels.join(', ')}.`);
      return;
    }

    this.uploading = true;
    const v = this.form.value;
    const originalStatus = String(this.campaign?.status || 'draft').toLowerCase();
    const keepStatus = this.isEdit && ['pending_review', 'pending'].includes(originalStatus);
    const base: any = {
      ...v,
      pricePerInfluencer: v.pricePerInfluencer ? Math.round(Number(v.pricePerInfluencer) * 100) : 0,
      minInfluencers: Number(v.minInfluencers || 1),
      status: keepStatus ? originalStatus : (this.isEdit ? originalStatus : 'draft'),
      // T1: the selected district goes to targetDistrict (see campaign-location.util).
      ...campaignTargetLocationPayload(v.targetState, v.targetDistrict),
    };
    base.acceptanceDeadline = base.acceptanceDeadline ? new Date(base.acceptanceDeadline).toISOString() : undefined;
    this.sanitizeCampaignTypeFields(base);
    try {
      if (this.selectedFile) base.image = await this.uploadToCloudinary(this.selectedFile);
      else if (this.isEdit && this.campaign?.image) base.image = this.campaign.image;
      const uploaded = this.selectedResourceImageFiles.length
        ? await Promise.all(this.selectedResourceImageFiles.map((file) => this.uploadToCloudinary(file, this.campaignImagesFolder)))
        : [];
      base.resourceImages = [...this.existingResourceImages, ...uploaded];
    } catch {
      this.uploading = false;
      this.toast.error('Image upload failed. Remove or replace the image, then save the draft again.');
      this.cd.detectChanges();
      return;
    }
    const payload: any = this.buildSavePayload(base);
    // A draft never sends invites — selections are kept only in this form.
    delete payload.inviteInfluencerIds;
    delete payload.inviteRecipientIds;
    this.uploading = false;
    this.submitLocked = true;
    this.clearLocalDraft();
    this.save.emit(payload);
  }

  get isEdit(): boolean { return this.mode === 'edit'; }

  /** True once admin has approved the campaign (status = active or completed). */
  get isApproved(): boolean {
    const s = String(this.campaign?.status || '');
    // "pending" = paused by the host after approval: the same locks apply (server rule).
    return s === 'active' || s === 'pending' || s === 'completed';
  }

  /** True once at least one influencer has confirmed (accepted) participation. */
  get hasAcceptedInvite(): boolean {
    return (this.campaignInvites || []).some(i =>
      ACCEPTED_NOT_DISPUTED
        .includes(String(i?.status || '').toLowerCase())
    );
  }

  /** Fields locked after admin approval. */
  get isApprovalLocked(): boolean { return this.isEdit && this.isApproved; }

  /** Fields locked after any influencer confirms (subset of approval-locked). */
  get isAcceptanceLocked(): boolean { return this.isApprovalLocked && this.hasAcceptedInvite; }

  /** After approval (incl. paused) the dates may change once, and only before anyone accepts. */
  get isDateChangeRestricted(): boolean {
    const s = String(this.campaign?.status || '');
    return this.isEdit && ['active', 'pending', 'completed'].includes(s);
  }

  get datesAlreadyChanged(): boolean { return !!(this.campaign as any)?.datesChangedAt; }

  get isDatesLocked(): boolean {
    return this.isDateChangeRestricted && (this.hasAcceptedInvite || this.datesAlreadyChanged);
  }

  get isPhotographerCreator(): boolean {
    return this.creatorRole === 'photographer';
  }

  get isInfluencerCreator(): boolean {
    return this.creatorRole === 'influencer';
  }

  get hasFixedInviteRecipientRole(): boolean {
    return this.isPhotographerCreator || this.isInfluencerCreator;
  }

  /**
   * Disable/enable form controls based on campaign status and acceptance state.
   * Called after form build and after invites load (acceptance state may change).
   */
  applyFieldLocks(): void {
    if (!this.form) return;

    const setLock = (fields: string[], locked: boolean) => {
      for (const f of fields) {
        const ctrl = this.form.get(f);
        if (!ctrl) continue;
        locked ? ctrl.disable({ emitEvent: false }) : ctrl.enable({ emitEvent: false });
      }
    };

    // Fields locked once admin approves (active/completed)
    const approvalLockedFields = [
      'title', 'campaignType', 'pricePerInfluencer',
      'budgetMin', 'budgetMax',
      'productPaymentMode', 'productPaymentAmount', 'productShippingRequired',
      'productOptionQuestion', 'productOptionChoicesText',
      // Who it's for — community posts quote these (server: assertTargetingLocked).
      'campaignMode', 'targetState', 'targetDistrict', 'minInfluencerTier',
    ];
    setLock(approvalLockedFields, this.isApprovalLocked);

    // Fields additionally locked once any influencer has accepted
    const acceptanceLockedFields = [
      'description',
      'script',
      'inviteBenefits',
      'productDescription',
      'venueName', 'venueAddress', 'venueCity', 'venueDistrict',
      'venueState', 'venueGoogleMapUrl', 'postingDeadlineMode',
    ];
    setLock(acceptanceLockedFields, this.isAcceptanceLocked);

    setLock(['timelineStart', 'timelineEnd'], this.isDatesLocked);
  }

  /** True when the acceptance deadline has passed — no more invites allowed. */
  get isAcceptanceDeadlinePassed(): boolean {
    // A new campaign (including a duplicate) gets its deadline from the start date
    // chosen in this form — never the deadline copied from the source campaign.
    const deadline = this.isEdit
      ? (this.campaign as any)?.acceptanceDeadline
      : this.computeAcceptanceDeadline(this.f['timelineStart']?.value);
    if (!deadline) return false;
    return new Date(deadline) < new Date();
  }

  /**
   * Whether the shoot-location block should be shown.
   * - Photographer-led collabs: always (photographer specifies their studio/site).
   * - Brand → Photographer invites: only for Paid Collab and Invite to Location
   *   (Product Collab ships product TO the photographer's studio — no shoot site needed).
   */
  get showShootLocationBlock(): boolean {
    if (this.isPhotographerCreator) return true;
    if (!this.isInvitingPhotographers) return false;
    const type = String(this.form?.get('campaignType')?.value || '');
    return type === 'paid_collab' || type === 'invite_location';
  }

  get useStructuredVenueFields(): boolean {
    return this.showShootLocationBlock
      && String(this.form?.get('shootLocationType')?.value || '') !== 'remote'
      && (this.isInvitingPhotographers || this.isPhotographerCreator);
  }

  get shootLocationAudienceLabel(): string {
    return this.isInvitingPhotographers ? 'photographer' : 'influencer';
  }

  get formTitleNoun(): string {
    if (this.isPhotographerCreator) return 'Campaign Request';
    return this.isInvitingPhotographers ? 'Creative Requirement' : 'Campaign';
  }

  get detailsStepLabel(): string {
    if (this.isPhotographerCreator) return 'Campaign details';
    return this.isInvitingPhotographers ? 'Creative requirement details' : 'Campaign details';
  }

  get requirementsStepLabel(): string {
    return this.isInvitingPhotographers ? 'Creative brief' : 'Requirements';
  }

  get inviteStepLabel(): string {
    if (this.isPhotographerCreator) return 'Invite influencers';
    return this.isInvitingPhotographers ? 'Invite photographers' : 'Invite influencers';
  }

  get campaignTypeFieldLabel(): string {
    if (this.isPhotographerCreator) return 'Campaign Type';
    return this.isInvitingPhotographers ? 'Requirement Type' : 'Campaign Type';
  }

  /**
   * Role-aware label for the shoot-location *type* dropdown. The underlying
   * form control name (`shootLocationType`) is photographer-centric; the
   * label is neutralised for non-photographer flows.
   */
  get shootLocationTypeLabel(): string {
    if (this.isInvitingPhotographers) return 'Shoot location type';
    if (this.isPhotographerCreator) return 'Shoot location type';
    return 'On-site location type';
  }

  /** Role-aware placeholder for the shoot-location *type* dropdown. */
  get shootLocationTypePlaceholder(): string {
    if (this.isInvitingPhotographers || this.isPhotographerCreator) {
      return 'Select shoot location type';
    }
    return 'Select on-site location type';
  }

  get shootLocationTypeOptions(): Array<{ value: string; label: string }> {
    if (this.isInvitingPhotographers) {
      return this.SHOOT_LOCATION_TYPES_BRAND_TO_PHOTOGRAPHER;
    }
    if (this.isPhotographerCreator) {
      return this.SHOOT_LOCATION_TYPES_PHOTOGRAPHER_TO_INFLUENCER;
    }
    return this.SHOOT_LOCATION_TYPES_BRAND_TO_PHOTOGRAPHER;
  }

  /** Role-aware label for the shoot-location *address* textarea. */
  get shootLocationAddressLabel(): string {
    if (this.isInvitingPhotographers || this.isPhotographerCreator) {
      return 'Shoot area / locality';
    }
    return 'On-site / meeting area';
  }

  /** Role-aware required-error label for the shoot-location address. */
  get shootLocationAddressErrorLabel(): string {
    if (this.isInvitingPhotographers || this.isPhotographerCreator) {
      return 'Shoot area / locality is required';
    }
    return 'On-site area is required';
  }

  get campaignModeFieldLabel(): string {
    if (this.isPhotographerCreator) return 'Campaign access mode';
    return this.isInvitingPhotographers ? 'Requirement access mode' : 'Campaign access mode';
  }

  get inviteRecipientLabelSingular(): string {
    if (this.isPhotographerCreator) return 'Influencer';
    return this.inviteRecipientRole === 'photographer' ? 'Photo/Videographer' : 'Influencer';
  }

  get inviteRecipientLabelPlural(): string {
    if (this.isPhotographerCreator) return 'Influencers';
    return this.inviteRecipientRole === 'photographer' ? 'Photo/Videographers' : 'Influencers';
  }

  get inviteCandidates(): any[] {
    return this.inviteRecipientRole === 'photographer' ? this.allPhotographers : this.allInfluencers;
  }

  get showInfluencerSmartMatching(): boolean {
    return this.inviteRecipientRole === 'influencer';
  }

  get collaborationPreferenceOptions(): any[] {
    return this.collaborationAvailabilityOptions?.influencer?.preferences || [];
  }

  get showPhotographerSmartMatching(): boolean {
    return this.inviteRecipientRole === 'photographer';
  }

  get photographerCollaborationPreferenceOptions(): any[] {
    return this.collaborationAvailabilityOptions?.photographer?.preferences || [];
  }

  get isInvitingPhotographers(): boolean {
    return !this.isPhotographerCreator && this.inviteRecipientRole === 'photographer';
  }

  get inviteSelectionStepLabel(): string {
    return this.isPhotographerCreator ? 'Invite influencers' : `Invite ${this.inviteRecipientLabelPlural.toLowerCase()}`;
  }

  private loadRecipientCategories() {
    const role = this.isInvitingPhotographers ? 'photographer' : 'influencer';
    this.config.getCategories(role).subscribe({
      next: (data: any[]) => {
        this.categoriesList = Array.isArray(data) ? data : [];
        this.cd.detectChanges();
      },
      error: () => {
        if (role === 'photographer') {
          this.config.getCategories('influencer').subscribe({
            next: (fallback: any[]) => {
              this.categoriesList = Array.isArray(fallback) ? fallback : [];
              this.cd.detectChanges();
            },
            error: () => {
              this.categoriesList = [];
              this.cd.detectChanges();
            },
          });
        } else {
          this.categoriesList = [];
          this.cd.detectChanges();
        }
      },
    });
  }

  private loadCampaignTypeConfigs(): void {
    this.config.getCampaignTypeConfigs().subscribe({
      next: (items) => {
        this.campaignTypeConfigs = Array.isArray(items) ? items : [];
        this.ensureCampaignTypeSelection();
        this.cd.detectChanges();
      },
      error: () => {
        this.campaignTypeConfigs = [];
        this.ensureCampaignTypeSelection();
        this.cd.detectChanges();
      },
    });
  }

  private loadCampaignAccessModeConfigs(): void {
    this.config.getCampaignAccessModeConfigs().subscribe({
      next: (items) => {
        this.accessModes = this.normalizeCampaignModeOptions(items);
        this.ensureCampaignModeSelection();
        this.cd.detectChanges();
      },
      error: () => {
        this.accessModes = this.normalizeCampaignModeOptions([]);
        this.ensureCampaignModeSelection();
        this.cd.detectChanges();
      },
    });
  }

  private buildSyntheticCampaignTypeOption(
    ownerType: 'brand' | 'photographer',
    type: string,
  ): { value: string; label: string; premiumOnly?: boolean; enabled?: boolean } | null {
    const key = String(type || '').trim();
    if (!key) return null;

    const defaultLabel = key
      .split('_')
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ');

    return {
      value: key,
      label: ownerType === 'photographer' && key === 'paid_collab' ? 'Paid Shoot' : defaultLabel,
      premiumOnly: false,
      enabled: true,
    };
  }

  /** The type this (already saved) campaign has — never auto-switched on edit. */
  isStoredCampaignType(type: string): boolean {
    const saved = this.campaign as any;
    return !!saved?._id && !!type && String(saved?.campaignType || '') === String(type);
  }

  private ensureCampaignTypeSelection(): void {
    const selected = String(this.f['campaignType']?.value || '').trim();
    const options = this.getCampaignTypeOptions();
    if (!options.length) return;

    const isSelectable = (opt: { premiumOnly?: boolean; enabled?: boolean }) =>
      opt.enabled !== false && (this.hasPremium || !opt.premiumOnly);

    const selectedOption = options.find((opt) => opt.value === selected);
    if (selectedOption && isSelectable(selectedOption)) return;
    // An existing campaign keeps its saved type. Premium status arrives after the
    // form starts (and may have lapsed); switching here turned saved Product
    // campaigns into Paid collab on edit. The server only re-checks a changed type.
    if (this.isStoredCampaignType(selected)) return;

    const fallback = options.find((opt) => isSelectable(opt)) || options[0];
    if (!fallback) return;

    this.form.patchValue({ campaignType: fallback.value }, { emitEvent: false });
    this.applyCampaignTypeValidators(String(fallback.value || ''));
  }

  private normalizeCampaignModeOptions(items: Array<any>): Array<{
    value: 'invite_only' | 'tier_filtered_open';
    label: string;
    premiumOnly?: boolean;
    enabled?: boolean;
  }> {
    const source = Array.isArray(items) && items.length ? items : [
      { key: 'invite_only', label: 'Invite only', enabled: true, premiumOnly: false },
      { key: 'tier_filtered_open', label: 'Open to all', enabled: true, premiumOnly: false },
    ];
    return source
      .map((item: any) => {
        const value: 'invite_only' | 'tier_filtered_open' =
          String(item?.key || item?.value) === 'tier_filtered_open' ? 'tier_filtered_open' : 'invite_only';
        const defaultLabel = value === 'tier_filtered_open'
          ? 'Open to all (with filters) — creators apply'
          : 'Invite only — you pick & invite creators';
        return {
          value,
          label: String(item?.label || defaultLabel).trim(),
          premiumOnly: item?.premiumOnly === true,
          enabled: item?.enabled !== false,
        };
      })
      .filter((item, index, list) => list.findIndex((other) => other.value === item.value) === index);
  }

  private ensureCampaignModeSelection(): void {
    // Locked after approval: never switch a live campaign's mode behind the host's back.
    if (this.isApprovalLocked) return;
    const selected = String(this.form?.get('campaignMode')?.value || 'invite_only');
    const canUse = (mode: { value: string; enabled?: boolean; premiumOnly?: boolean }) =>
      mode.enabled !== false && (this.hasPremium || !mode.premiumOnly);
    const selectedMode = this.accessModes.find((mode) => mode.value === selected);
    if (selectedMode && canUse(selectedMode)) return;
    const fallback = this.accessModes.find(canUse) || this.accessModes[0];
    if (fallback) {
      this.form.get('campaignMode')?.setValue(fallback.value, { emitEvent: true });
    }
  }

  getCampaignTypeOptions(): Array<{ value: string; label: string; premiumOnly?: boolean; enabled?: boolean }> {
    const ownerType: 'brand' | 'photographer' = this.isPhotographerCreator ? 'photographer' : 'brand';
    const selected = String(this.form?.get('campaignType')?.value || '').trim();
    const sourceForKey = (this.campaignTypeConfigs || [])
      .filter((item) => item.ownerType === ownerType)
      .map((item) => `${item.key}:${item.enabled !== false ? '1' : '0'}:${item.premiumOnly === true ? '1' : '0'}:${item.sortOrder}`)
      .join('|');
    const cacheKey = `${ownerType}::${selected}::${sourceForKey}`;
    if (cacheKey === this.campaignTypeOptionsCacheKey && this.campaignTypeOptionsCache.length) {
      return this.campaignTypeOptionsCache;
    }

    const source = (this.campaignTypeConfigs || [])
      .filter((item) => item.ownerType === ownerType)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label));

    if (!source.length) {
      const fallback = this.buildSyntheticCampaignTypeOption(ownerType, selected);
      this.campaignTypeOptionsCache = fallback ? [fallback] : [];
      this.campaignTypeOptionsCacheKey = cacheKey;
      return this.campaignTypeOptionsCache;
    }

    const enabledItems = source.filter((item) => item.enabled !== false);
    const selectedDisabledItem = source.find((item) => item.key === selected && item.enabled === false);
    const finalItems = selectedDisabledItem ? [...enabledItems, selectedDisabledItem] : enabledItems;

    this.campaignTypeOptionsCache = finalItems.map((item) => ({
      value: item.key,
      label: item.label,
      premiumOnly: item.premiumOnly === true,
      enabled: item.enabled !== false,
    }));
    this.campaignTypeOptionsCacheKey = cacheKey;
    return this.campaignTypeOptionsCache;
  }

  get f() { return this.form.controls; }
  get selectedCampaignType(): string {
    return String(this.f['campaignType']?.value || 'paid_collab');
  }

  /** Product-only barter or invite-to-location (unpaid): smaller limits, see barter-limits.util on the server. */
  get isBarterCampaign(): boolean {
    const type = this.selectedCampaignType;
    if (type === 'invite_location') return true;
    return type === 'product' && this.f['productPaymentMode']?.value !== 'product_plus_payment';
  }

  /**
   * What the host pays on top of the creator amount, so the total isn't first seen
   * at payment: commission % (+ GST on it) on paid amounts, or the flat platform
   * fee per confirmed creator on product-only / location campaigns. Null = nothing extra.
   */
  get hostFeeNote(): { label: string; perCreator: number; total: number } | null {
    const fees = this.hostFees;
    if (!fees) return null;
    const gst = Number(fees.gstPercent || 0);
    const maxInf = Number(this.f['maxInfluencers']?.value || 0);
    if (this.isBarterCampaign) {
      const feePaise = this.selectedCampaignType === 'invite_location'
        ? fees.locationPlatformFeePaise
        : fees.productPlatformFeePaise;
      if (!(feePaise > 0)) return null;
      const perCreator = Math.round(feePaise * (1 + gst / 100)) / 100;
      return {
        label: `Platform fee ₹${(feePaise / 100).toLocaleString('en-IN')} per confirmed ${this.inviteRecipientLabelSingular.toLowerCase()} · GST ${gst}%`,
        perCreator,
        total: maxInf > 0 ? perCreator * maxInf : 0,
      };
    }
    const percent = fees.platformFeeEnabled ? Number(fees.commissionPercent || 0) : 0;
    const price = this.isPerContentPricingFlow && this.hasSelectedContentTypePricing
      ? this.selectedContentTypeMaxPriceRupees
      : Number(this.f['pricePerInfluencer']?.value || 0);
    if (!(percent > 0) || !(price > 0)) return null;
    // Rounded per creator in paise, like the stored transactions.
    const commissionPaise = Math.round((price * 100 * percent) / 100);
    const gstPaise = Math.round((commissionPaise * gst) / 100);
    const perCreator = (price * 100 + commissionPaise + gstPaise) / 100;
    return {
      label: `Platform commission ${percent}%${fees.isPremium ? ' (Premium rate)' : ''} · GST ${gst}% on commission`,
      perCreator,
      total: maxInf > 0 ? perCreator * maxInf : 0,
    };
  }

  /** A barter plan limit; the server's default when the plan doesn't set it. */
  barterLimit(key: string, fallback: number): number {
    const row = (this.planCaps?.limits || []).find((l: any) => l?.key === key);
    const v = Number(row?.value);
    return row && Number.isFinite(v) ? v : fallback;
  }

  /** Most accepted creators a barter/location campaign may have (null = no cap). */
  get barterAcceptCap(): number | null {
    if (!this.isBarterCampaign) return null;
    const cap = this.barterLimit('maxAcceptedPerBarterCampaign', 1);
    return cap > 0 ? cap : null;
  }

  /** Keep max/min participants within the barter cap (the server enforces it too). */
  private clampBarterParticipants(): void {
    const cap = this.barterAcceptCap;
    if (!cap || !this.form) return;
    for (const key of ['maxInfluencers', 'minInfluencers']) {
      const ctrl = this.form.get(key);
      if (ctrl && Number(ctrl.value) > cap) ctrl.setValue(cap, { emitEvent: false });
    }
  }

  get isBrandToInfluencerFlow(): boolean {
    return !this.isPhotographerCreator && !this.isInvitingPhotographers;
  }

  get isPerContentPricingFlow(): boolean {
    if (this.isBrandToInfluencerFlow && this.selectedCampaignType === 'paid_collab') {
      return true;
    }
    if (this.isPhotographerCreator && this.selectedCampaignType === 'reel_collab') {
      return true;
    }
    return false;
  }

  get shouldShowPlatformSelection(): boolean {
    if (this.isInvitingPhotographers) return false;
    if (this.isPhotographerCreator) return this.selectedCampaignType === 'reel_collab';
    return true;
  }

  get shouldRequireFlatPricePerParticipant(): boolean {
    const t = this.selectedCampaignType;
    // Location visits: the visit is the whole job; TrendStarZ handles no money for it (2026-11-11).
    if (t === 'invite_location') return false;
    if (this.isPhotographerCreator) {
      return t === 'paid_collab' || t === 'creative_project';
    }
    return this.isInvitingPhotographers && t === 'paid_collab';
  }

  get shouldShowFlatPricePerParticipantField(): boolean {
    if (this.shouldRequireFlatPricePerParticipant) return true;
    return this.isPhotographerCreator && this.selectedCampaignType === 'portfolio_collab';
  }

  get isFlatPricePerParticipantOptional(): boolean {
    return this.isPhotographerCreator && this.selectedCampaignType === 'portfolio_collab';
  }

  get enabledContentTypesCount(): number {
    return (this.platformDeliverables || [])
      .flatMap((pd) => (pd?.contentTypes || []))
      .filter((ct: any) => !!ct?.enabled)
      .length;
  }

  get hasEnabledContentTypes(): boolean {
    return this.enabledContentTypesCount > 0;
  }

  get hasFileSharePlatform(): boolean {
    return (this.platformDeliverables || []).some((pd) => isFileSharePlatform(pd.platform));
  }

  /** Every enabled Video (File Share) format needs an aspect ratio. */
  get fileShareAspectRatioMissing(): boolean {
    return (this.platformDeliverables || [])
      .filter((pd) => isFileSharePlatform(pd.platform))
      .flatMap((pd) => pd.contentTypes || [])
      .some((ct) => ct.enabled && !ct.aspectRatio);
  }

  fileShareFormatHint(name: string): string {
    return FILE_SHARE_FORMATS.find((f) => f.name === name)?.hint || '';
  }

  get hasValidEnabledContentTypePricing(): boolean {
    const enabled = (this.platformDeliverables || [])
      .flatMap((pd) => (pd?.contentTypes || []))
      .filter((ct: any) => !!ct?.enabled);
    if (!enabled.length) return false;
    return enabled.every((ct: any) => Number(ct?.price || 0) > 0);
  }

  get selectedContentTypePricesRupees(): number[] {
    return (this.platformDeliverables || [])
      .flatMap((pd) => (pd?.contentTypes || []))
      .filter((ct: any) => !!ct?.enabled && Number(ct?.price || 0) > 0)
      .map((ct: any) => Number(ct.price || 0));
  }

  get hasSelectedContentTypePricing(): boolean {
    return this.selectedContentTypePricesRupees.length > 0;
  }

  get selectedContentTypeMinPriceRupees(): number {
    const prices = this.selectedContentTypePricesRupees;
    if (!prices.length) return 0;
    return Math.min(...prices);
  }

  get selectedContentTypeMaxPriceRupees(): number {
    const prices = this.selectedContentTypePricesRupees;
    if (!prices.length) return 0;
    return Math.max(...prices);
  }

  getTierOptionLabel(tier: string): string {
    const normalized = normalizeTierLabel(tier);
    const key = normalized.toLowerCase();
    const desc = TIER_DESC_MAP[key] || '';
    if (!desc) return normalized || String(tier || '');
    return `${normalized} (${desc})`;
  }

  get estimatedBudgetRupees(): number {
    const maxInf = Number(this.f['maxInfluencers']?.value || 0);
    if (this.isPerContentPricingFlow && this.hasSelectedContentTypePricing) {
      // Recipient picks one enabled content type during acceptance.
      // Max potential payout uses the highest enabled content-type price.
      return this.selectedContentTypeMaxPriceRupees * maxInf;
    }
    const price = Number(this.f['pricePerInfluencer']?.value || 0);
    return price * maxInf;
  }

  get inviteOnlyPotentialPayoutRupees(): number {
    if (this.isPerContentPricingFlow && this.hasSelectedContentTypePricing) {
      return this.takenSlotsCount * this.selectedContentTypeMaxPriceRupees;
    }
    return this.takenSlotsCount * Number(this.f['pricePerInfluencer']?.value || 0);
  }

  private getInitialPricePerInfluencer(): number | null {
    const existingPaise = Number((this.campaign as any)?.pricePerInfluencer || 0);
    if (existingPaise > 0) return Math.floor(existingPaise / 100);
    const budgetMin = Number(this.campaign?.budgetMin || 0);
    return budgetMin > 0 ? budgetMin : null;
  }

  private getInitialProductValue(): number | null {
    const paise = Number((this.campaign as any)?.productValue || 0);
    return paise > 0 ? Math.floor(paise / 100) : null;
  }

  private getInitialProductPaymentAmount(): number | null {
    const paise = Number((this.campaign as any)?.productPaymentAmount || 0);
    return paise > 0 ? Math.floor(paise / 100) : null;
  }

  private dateRangeValidator = (group: FormGroup) => {
    const start = group.get('timelineStart')?.value;
    const end = group.get('timelineEnd')?.value;
    if (!start || !end) return null;
    const startDate = new Date(start);
    const endDate = new Date(end);
    if (endDate < startDate) return { invalidDateRange: true };

    // Lead time applies to a NEW or CHANGED start date only. Editing a running
    // campaign keeps its (now past) start date — that must not block the
    // steps or the save (the backend applies the same rule).
    const originalStart = (this.campaign as any)?.startDate || (this.campaign as any)?.timelineStart;
    const startUnchanged = this.isEdit && !!originalStart && this.formatDate(originalStart) === this.formatDate(start);
    if (!startUnchanged) {
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);
      const minStart = new Date(today.getTime() + this.minStartDays * CampaignFormComponent.MS_PER_DAY);
      if (startDate < minStart) return { invalidStartDate: true };
    }

    const maxDurationMs = this.maxDurationDays * CampaignFormComponent.MS_PER_DAY;
    if (endDate.getTime() - startDate.getTime() > maxDurationMs) return { invalidDuration: true };

    return null;
  };

  private minMaxInfluencerValidator = (group: FormGroup) => {
    const rawMin = group.get('minInfluencers')?.value;
    const min = Number(rawMin || 0);
    const max = Number(group.get('maxInfluencers')?.value || 0);
    if (!rawMin || !max) return null;
    return min <= max ? null : { invalidMinMaxInfluencers: true };
  };

  get shouldShowMinimumParticipantsField(): boolean {
    return false;
  }

  get minimumParticipantsDisplayValue(): number {
    const min = Number(this.f['minInfluencers']?.value || 0);
    return min > 0 ? min : 1;
  }

  private normalizeMinParticipantsField(): void {
    if (!this.form) return;
    this.f['minInfluencers']?.setValue(1, { emitEvent: false });
  }

  private readCurrentBrandName(): string {
    if (typeof window === 'undefined') return '';
    const keys = ['user', 'currentUser'];
    for (const key of keys) {
      const raw = localStorage.getItem(key) || sessionStorage.getItem(key);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        const name = String(parsed?.brandName || parsed?.name || '').trim();
        if (name) return name;
      } catch {
        // Ignore malformed cached values.
      }
    }
    return '';
  }

  /** Deliverables are no longer collected in this form — preserve whatever an
   * existing campaign already has saved (edit mode); new campaigns start empty. */
  private getInfluencerDeliverables(): string[] {
    return Array.isArray((this.campaign as any)?.deliverables) ? (this.campaign as any).deliverables : [];
  }

  private asStringArray(value: any): string[] {
    if (!Array.isArray(value)) return [];
    return value
      .map((item: any) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object') {
          return String(item?.name || item?.label || item?.key || item?.pricingType || '').trim();
        }
        return '';
      })
      .filter((item: string) => !!item);
  }

  private toRupeesFromPaise(value: any): number | null {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return null;
    // Persisted values are usually paise; keep small values as-is to avoid
    // accidental conversion when legacy rows already store rupees.
    return n >= 1000 ? Math.round(n / 100) : n;
  }

  private hydrateSelectionStateFromCampaign(campaign: any): void {
    if (!campaign || typeof campaign !== 'object') return;

    const categories = this.asStringArray(campaign.categories);
    const deliverables = this.asStringArray(campaign.deliverables);

    if (this.isPhotographerCreator) {
      this.selectedPhotographerServices = [...categories];
      this.selectedPhotographerDeliverables = [...deliverables];
      // Target (influencer) Categories has no free array field of its own
      // here — `categories` already holds Services Offered for this role.
      // `targetTiers` has no frontend writer anywhere else, so it's reused
      // as storage for this instead of a schema change.
      this.selectedCategories = this.asStringArray(campaign.targetTiers);

      const pricingRows = Array.isArray(campaign.platforms) ? campaign.platforms : [];
      const pricingNames: string[] = [];
      const pricingMap: { [key: string]: number | null } = {};

      for (const row of pricingRows) {
        if (typeof row === 'string') {
          const name = row.trim();
          if (name) pricingNames.push(name);
          continue;
        }
        if (row && typeof row === 'object') {
          const name = String(row?.pricingType || row?.name || row?.label || '').trim();
          if (!name) continue;
          pricingNames.push(name);
          const rupees = this.toRupeesFromPaise(row?.price);
          if (rupees !== null) pricingMap[name] = rupees;
        }
      }

      this.selectedPhotographerPricing = Array.from(new Set(pricingNames));
      this.photographerPricingPrices = { ...pricingMap };
    } else {
      this.selectedCategories = [...categories];
      if (this.isInvitingPhotographers) {
        // Services Required / Deliverables are saved on the campaign's
        // `platforms` / `deliverables` fields for this flow (no schema
        // change — those fields are otherwise unused when inviting
        // photographers, since shouldShowPlatformSelection is false here).
        this.selectedPhotographerServices = this.asStringArray(campaign.platforms);
        this.selectedPhotographerDeliverables = [...deliverables];
      }
    }
    // Both hosts save platforms here (photographer: per-content pricing flow).
    this.hydratePlatformDeliverablesFromCampaign(campaign);
  }

  /** Platforms, content types (incl. Video (File Share) aspect ratios) and the share email. */
  private hydratePlatformDeliverablesFromCampaign(campaign: any): void {
    const existingSocialMedia = campaign.socialMedia;
    if (!Array.isArray(existingSocialMedia) || !existingSocialMedia.length) return;
    this.platformDeliverables = existingSocialMedia.map((sm: any) => ({
      platform: sm.platform,
      contentTypes: (sm.contentTypes || []).map((ct: any) => ({
        name: ct.name,
        enabled: ct.enabled ?? false,
        price: ct.price ?? null,
        ...(isFileSharePlatform(sm.platform) ? { aspectRatio: ct.aspectRatio || '' } : {}),
      })),
    }));
    this.fileShareAccessEmail = String(campaign.fileShareAccessEmail || '');
    this.selectedPlatforms = this.platformDeliverables.map((pd) => pd.platform);
    this.activePlatformTab = this.selectedPlatforms[0] || '';
  }

  // ── Stepper helpers ──────────────────────────────────────────

  /** A disabled control is locked by the field-lock system; treat it as passing. */
  private controlOk(name: string): boolean {
    const c = this.f[name];
    return !c || c.disabled || c.valid;
  }

  step1Valid(): boolean {
    const isLocation = this.selectedCampaignType === 'invite_location';
    const needsStructuredVenueAddress = this.useStructuredVenueFields;
    const photographerLocationValid = !this.isPhotographerCreator || this.controlOk('shootLocationType');
    return !!(
      this.controlOk('title') &&
      this.controlOk('campaignType') &&
      (this.isPhotographerCreator || this.controlOk('inviteRecipientRole')) &&
      this.f['timelineStart'].value &&
      this.f['timelineEnd'].value &&
      photographerLocationValid &&
      (!needsStructuredVenueAddress || (
        this.controlOk('venueAddress') && this.controlOk('venueState') && this.controlOk('venueDistrict') && this.controlOk('venueCity')
      )) &&
      (!isLocation || (this.controlOk('venueAddress') && this.controlOk('venueState') && this.controlOk('venueDistrict') && this.controlOk('venueCity') && this.controlOk('inviteBenefits'))) &&
      !this.form.errors?.['invalidDateRange'] &&
      !this.form.errors?.['invalidStartDate'] &&
      !this.form.errors?.['invalidDuration']
    );
  }

  step2Valid(): boolean {
    const requiredControls = ['pricePerInfluencer', 'maxInfluencers', 'productDescription', 'productPaymentAmount'];
    const hasMissingRequiredControl = requiredControls.some((name) => {
      const control = this.form.get(name);
      // Disabled controls are locked — treat as passing even if they have validators
      return !!control && !control.disabled && control.hasValidator(Validators.required) && control.invalid;
    });
    if (hasMissingRequiredControl) return false;

    if (this.isPhotographerCreator) {
      const priceValid = !this.shouldRequireFlatPricePerParticipant
        || this.f['pricePerInfluencer'].disabled
        || (this.f['pricePerInfluencer'].value > 0 && this.f['pricePerInfluencer'].valid);
      const platformValid = !this.shouldShowPlatformSelection
        || (this.platformDeliverables.length > 0 && this.hasEnabledContentTypes && !this.fileShareAspectRatioMissing);
      const perContentPriceValid = !this.isPerContentPricingFlow || this.hasValidEnabledContentTypePricing;
      return !!(
        priceValid &&
        this.controlOk('maxInfluencers') &&
        this.f['maxInfluencers'].value > 0 &&
        !this.form.errors?.['invalidMinMaxInfluencers'] &&
        platformValid &&
        perContentPriceValid &&
        this.selectedPhotographerServices.length > 0 &&
        this.selectedPhotographerDeliverables.length > 0 &&
        this.selectedCategories.length > 0
      );
    }
    const priceValid = !this.shouldRequireFlatPricePerParticipant
      || this.f['pricePerInfluencer'].disabled
      || (this.f['pricePerInfluencer'].value > 0 && this.f['pricePerInfluencer'].valid);
    const platformValid = !this.shouldShowPlatformSelection
      || (this.platformDeliverables.length > 0 && this.hasEnabledContentTypes && !this.fileShareAspectRatioMissing);
    const perContentPriceValid = !this.isPerContentPricingFlow || this.hasValidEnabledContentTypePricing;
    return !!(
      priceValid &&
      this.controlOk('maxInfluencers') &&
      this.f['maxInfluencers'].value > 0 &&
      !this.form.errors?.['invalidMinMaxInfluencers'] &&
      this.selectedCategories.length > 0 &&
      (!this.isInvitingPhotographers || (this.selectedPhotographerServices.length > 0 && this.selectedPhotographerDeliverables.length > 0)) &&
      platformValid &&
      perContentPriceValid
    );
  }

  step2BlockingReason(): string {
    if (this.step2Valid()) return '';

    const fieldMessages: Array<{ name: string; message: string }> = [
      {
        name: 'pricePerInfluencer',
        message: 'Enter a valid payment per participant.',
      },
      { name: 'maxInfluencers', message: 'Enter max participants (at least 1).' },
      { name: 'productDescription', message: 'Add product details.' },
      { name: 'productPaymentAmount', message: 'Enter product cash component amount.' },
    ];

    for (const field of fieldMessages) {
      const control = this.form.get(field.name);
      if (control?.hasValidator(Validators.required) && control.invalid) {
        return field.message;
      }
    }

    if (this.form.errors?.['invalidMinMaxInfluencers']) {
      return 'Minimum participants cannot be greater than max participants.';
    }

    if (this.isPhotographerCreator) {
      if (this.shouldShowPlatformSelection && this.platformDeliverables.length === 0) {
        return 'Select at least one platform.';
      }
      if (this.shouldShowPlatformSelection && !this.hasEnabledContentTypes) {
        return 'Enable at least one content type.';
      }
      if (this.shouldShowPlatformSelection && this.fileShareAspectRatioMissing) {
        return 'Choose an aspect ratio for each video format.';
      }
      if (this.isPerContentPricingFlow && !this.hasValidEnabledContentTypePricing) {
        return 'Enter a valid price for each enabled content type.';
      }
      if (this.selectedPhotographerServices.length === 0) {
        return 'Select at least one service.';
      }
      if (this.selectedPhotographerDeliverables.length === 0) {
        return 'Select at least one deliverable.';
      }
      if (this.selectedCategories.length === 0) {
        return `Select at least one target ${this.inviteRecipientLabelSingular.toLowerCase()} category.`;
      }
      return 'Complete all mandatory fields to continue.';
    }

    if (this.selectedCategories.length === 0) {
      return `Select at least one target ${this.inviteRecipientLabelSingular.toLowerCase()} category.`;
    }

    if (this.isInvitingPhotographers && this.selectedPhotographerServices.length === 0) {
      return 'Select at least one required service.';
    }
    if (this.isInvitingPhotographers && this.selectedPhotographerDeliverables.length === 0) {
      return 'Select at least one deliverable.';
    }

    if (this.shouldShowPlatformSelection && this.platformDeliverables.length === 0) {
      return 'Select at least one platform.';
    }
    if (this.shouldShowPlatformSelection && !this.hasEnabledContentTypes) {
      return 'Enable at least one content type.';
    }
    if (this.shouldShowPlatformSelection && this.fileShareAspectRatioMissing) {
      return 'Choose an aspect ratio for each video format.';
    }
    if (this.isPerContentPricingFlow && !this.hasValidEnabledContentTypePricing) {
      return 'Enter a valid price for each enabled content type.';
    }

    return 'Complete all mandatory fields to continue.';
  }

  isPremiumOnlyType(type: string): boolean {
    const t = String(type || '').trim();
    if (!t) return false;
    const ownerType: 'brand' | 'photographer' = this.isPhotographerCreator ? 'photographer' : 'brand';
    const source = this.campaignTypeConfigs || [];
    const config = source.find((item) => item.ownerType === ownerType && item.key === t);
    return !!config?.premiumOnly;
  }

  private applyCampaignTypeValidators(type: string): void {
    // Build the shared context — single source of truth for what's required.
    const ctx: CampaignRequiredFieldsCtx = {
      campaignType: type,
      campaignMode: String(this.f['campaignMode']?.value || 'invite_only'),
      ownerType: this.isPhotographerCreator ? 'photographer' : 'brand',
      inviteRecipientRole: this.inviteRecipientRole === 'photographer' ? 'photographer' : 'influencer',
      productPaymentMode: String(this.form.get('productPaymentMode')?.value || 'product_only'),
      shootLocationType: String(this.form.get('shootLocationType')?.value || ''),
    };
    const required = new Set(getRequiredFields(ctx));

    // Extra per-field constraints (min length / min value) layered on top of
    // the shared required flag.
    const extra: Record<string, any[]> = {
      pricePerInfluencer: [Validators.min(1)],
      venueAddress: [Validators.minLength(5)],
      inviteBenefits: [Validators.minLength(3)],
      productDescription: [Validators.minLength(3)],
      productPaymentAmount: [Validators.min(1)],
      shootLocationAddress: [Validators.minLength(3)],
    };

    const managedFields = [
      'pricePerInfluencer',
      'venueAddress', 'venueState', 'venueDistrict', 'venueCity', 'inviteBenefits',
      'productDescription', 'productPaymentAmount',
      'shootLocationType', 'shootLocationAddress',
    ];

    for (const name of managedFields) {
      const control = this.form.get(name);
      if (!control) continue;
      const validators = [] as any[];
      if (required.has(name)) validators.push(Validators.required);
      const needsStructuredVenueAddress = this.useStructuredVenueFields;
      if (needsStructuredVenueAddress && ['venueAddress', 'venueState', 'venueDistrict', 'venueCity'].includes(name)) {
        validators.push(Validators.required);
      }
      if (extra[name]) validators.push(...extra[name]);
      control.setValidators(validators);
      control.updateValueAndValidity({ emitEvent: false });
    }

  }

  private loadDistrictsFor(stateValue: string) {
    if (!stateValue) {
      this.districts = [];
      this.cd.detectChanges();
      return;
    }
    const sel = (this.states || []).find((s: any) => s?.name === stateValue || s?._id === stateValue || s?.id === stateValue);
    const stateName = sel?.name || stateValue;
    const stateId = sel?._id || sel?.id || '';
    this.config.getDistricts(stateName, stateId).subscribe({
      next: (data: any[]) => { this.districts = Array.isArray(data) ? data : []; this.cd.detectChanges(); },
      error: () => { this.districts = []; this.cd.detectChanges(); }
    });
  }

  private loadTargetDistrictsFor(stateValue: string) {
    if (!stateValue) {
      this.targetDistricts = [];
      this.cd.detectChanges();
      return;
    }
    const sel = (this.states || []).find((s: any) => s?.name === stateValue || s?._id === stateValue || s?.id === stateValue);
    const stateName = sel?.name || stateValue;
    const stateId = sel?._id || sel?.id || '';
    this.config.getDistricts(stateName, stateId).subscribe({
      next: (data: any[]) => { this.targetDistricts = Array.isArray(data) ? data : []; this.cd.detectChanges(); },
      error: () => { this.targetDistricts = []; this.cd.detectChanges(); }
    });
  }

  /** Admin numbers for the product timeline (defaults until settings load). */
  productTimelineNumbers: ProductTimelineNumbers = productTimelineNumbers(null);

  /**
   * Product campaigns that ship: accept-by / ship-by / earliest post date for the
   * chosen start — the same dates the server stores (product-timeline.util).
   * Shown only when the campaign gets the timeline (new campaigns and drafts).
   */
  get productTimelinePreview(): { acceptBy: Date; shipBy: Date; earliestPost: Date; minDays: number; tooShort: boolean } | null {
    if (this.f['campaignType']?.value !== 'product' || this.f['productShippingRequired']?.value !== true) return null;
    const saved: any = this.campaign;
    if (saved?._id && !saved?.productTimeline && !['draft', 'pending_review', 'needs_changes'].includes(String(saved?.status || 'draft'))) {
      return null;
    }
    const start = this.f['timelineStart']?.value;
    if (!start) return null;
    const p = previewProductTimeline(start, this.productTimelineNumbers);
    const end = this.f['timelineEnd']?.value;
    return { ...p, tooShort: !!end && end < p.earliestPost.toISOString().slice(0, 10) };
  }

  get productOptionChoicesPreview(): string[] {
    return splitProductOptionChoices(this.form?.get('productOptionChoicesText')?.value);
  }

  private sanitizeCampaignTypeFields(payload: any): any {
    const t = String(payload?.campaignType || '');
    // Preserve shoot-location fields for photographer-led collabs, and for brand→photographer invites
    // where the requirement type is Paid Collab or Invite to Location. Strip for everything else.
    const keepShootLocation = this.isPhotographerCreator
      || (this.isInvitingPhotographers && (t === 'paid_collab' || t === 'invite_location'));
    if (!keepShootLocation) {
      payload.shootLocationType = undefined;
      payload.shootLocationAddress = undefined;
      payload.shootLocationMapUrl = undefined;
      payload.shootLocationNotes = undefined;
    }
    if ((this.isInvitingPhotographers || this.isPhotographerCreator) && this.useStructuredVenueFields) {
      const addrParts = [payload.venueAddress, payload.venueCity, payload.venueDistrict, payload.venueState]
        .map((v: any) => String(v || '').trim())
        .filter(Boolean);
      if (addrParts.length) {
        payload.shootLocationAddress = addrParts.join(', ');
      }
      if (!payload.shootLocationMapUrl && payload.venueGoogleMapUrl) {
        payload.shootLocationMapUrl = payload.venueGoogleMapUrl;
      }
    }

    if (!(t === 'invite_location' || this.useStructuredVenueFields)) {
      payload.venueName = undefined;
      payload.venueAddress = undefined;
      payload.venueCity = undefined;
      payload.venueDistrict = undefined;
      payload.venueState = undefined;
      payload.venueGoogleMapUrl = undefined;
      payload.inviteBenefits = undefined;
    }
    // Product question (size etc.): sent as a clean list; never sent once approval
    // locks it (the server keeps the stored one).
    const optionQuestion = String(payload.productOptionQuestion || '').replace(/\s+/g, ' ').trim();
    const optionChoices = splitProductOptionChoices(payload.productOptionChoicesText);
    delete payload.productOptionChoicesText;
    if (this.isApprovalLocked) {
      delete payload.productOptionQuestion;
    } else if (t === 'product' && payload.productShippingRequired === true && optionQuestion) {
      payload.productOptionQuestion = optionQuestion;
      payload.productOptionChoices = optionChoices;
    } else {
      payload.productOptionQuestion = '';
      payload.productOptionChoices = [];
    }
    if (t !== 'product') {
      payload.productValue = undefined;
      payload.productDescription = undefined;
      payload.productPaymentMode = undefined;
      payload.productPaymentAmount = undefined;
    } else {
      // Convert rupees → paise for product money fields
      if (payload.productValue !== undefined && payload.productValue !== null && payload.productValue !== '') {
        payload.productValue = Math.round(Number(payload.productValue) * 100);
      } else {
        payload.productValue = undefined;
      }
      if (payload.productPaymentMode === 'product_plus_payment'
        && payload.productPaymentAmount !== undefined
        && payload.productPaymentAmount !== null
        && payload.productPaymentAmount !== '') {
        payload.productPaymentAmount = Math.round(Number(payload.productPaymentAmount) * 100);
      } else {
        payload.productPaymentAmount = undefined;
        if (payload.productPaymentMode !== 'product_plus_payment') {
          payload.productPaymentMode = 'product_only';
        }
      }
    }
    // Keep flat payout only for flows that use it. Per-content flows should not
    // send pricePerInfluencer, so agreed amount resolves from selected content type.
    const keepFlatPrice = this.shouldRequireFlatPricePerParticipant
      || (this.isPhotographerCreator && t === 'portfolio_collab' && Number(payload.pricePerInfluencer || 0) > 0);
    if (!keepFlatPrice) {
      payload.pricePerInfluencer = undefined;
    } else if (!payload.pricePerInfluencer || Number(payload.pricePerInfluencer) <= 0) {
      payload.pricePerInfluencer = undefined;
    }
    return payload;
  }

  goToStep(step: number) {
    if (step === 2 && !this.step1Valid()) {
      this.form.markAllAsTouched();
      return;
    }
    if (step === 3 && !this.step2Valid()) {
      this.form.get('pricePerInfluencer')?.markAsTouched();
      this.form.get('maxInfluencers')?.markAsTouched();
      this.form.get('minInfluencers')?.markAsTouched();
      this.categoriesTouched = true;
      this.platformsTouched = true;
      this.cd.detectChanges();
      return;
    }
    this.currentStep = step;
    if (step === 3) {
      this.prefillInviteLocationFromRequirements();
      this.loadInviteEligibilityPreview();
      this.loadInviteRecipients();
      // Always fetch invites when entering step 3 in edit mode
      if (this.isEdit && this.campaign?._id) {
        this.fetchCampaignInvites();
      }
    }
  }

  nextStep() { this.goToStep(this.currentStep + 1); }
  prevStep() { this.currentStep = Math.max(1, this.currentStep - 1); }

  // ── Categories ───────────────────────────────────────────────
  setTargetCategories(values: string[]): void {
    this.selectedCategories = this.uniqueStrings(values).slice(0, this.maxTargetCategories);
    this.categoriesTouched = true;
    // Invite candidates are fetched/scoped using the target categories, so
    // force a fresh fetch next time step 3 is opened instead of reusing a
    // page loaded under the old category selection.
    this.allInfluencers = [];
    this.inviteListHasMore = false;
    this.cd.detectChanges();
  }

  get maxTargetCategories(): number {
    return this.inviteRecipientRole === 'photographer'
      ? this.maxPhotographerTargetCategories
      : this.maxInfluencerTargetCategories;
  }
  private cappedTargetCategories(): string[] {
    const source = this.isPhotographerCreator
      ? this.selectedPhotographerServices
      : this.selectedCategories;
    const limit = this.isPhotographerCreator
      ? this.maxPhotographerTargetCategories
      : this.maxTargetCategories;
    return this.uniqueStrings(source).slice(0, limit);
  }

  private uniqueStrings(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of value) {
      const text = String(item || '').trim();
      const key = text.toLowerCase();
      if (!text || seen.has(key)) continue;
      seen.add(key);
      out.push(text);
    }
    return out;
  }

  // ── Photographer-specific toggles ────────────────────────────
  togglePhotographerService(s: string) {
    const idx = this.selectedPhotographerServices.indexOf(s);
    if (idx >= 0) this.selectedPhotographerServices.splice(idx, 1);
    else this.selectedPhotographerServices.push(s);
  }
  togglePhotographerPricing(p: string) {
    const idx = this.selectedPhotographerPricing.indexOf(p);
    if (idx >= 0) {
      this.selectedPhotographerPricing.splice(idx, 1);
      delete this.photographerPricingPrices[p]; // Clean up price when unselected
    } else {
      this.selectedPhotographerPricing.push(p);
      this.photographerPricingPrices[p] = null; // Initialize price field
    }
  }
  togglePhotographerDeliverable(d: string) {
    const idx = this.selectedPhotographerDeliverables.indexOf(d);
    if (idx >= 0) this.selectedPhotographerDeliverables.splice(idx, 1);
    else this.selectedPhotographerDeliverables.push(d);
  }



  // ── Invite recipients (step 3) ───────────────────────────────
  getRecipientId(recipient: any): string {
    return String(recipient?._id || recipient?.id || '').trim();
  }

  loadInviteRecipients() {
    if (this.inviteRecipientRole === 'photographer' && !this.isPhotographerCreator) {
      if (this.allPhotographers.length > 0) return;
      this.photographersLoading = true;
      this.config.getPhotographers().subscribe({
        next: (data: any[]) => {
          // Fully booked this month: the server would refuse the invite, so don't list them.
          this.allPhotographers = (Array.isArray(data) ? data : [])
            .map((p: any) => ({ ...p, _id: p?._id || p?.id || '' }))
            .filter((p: any) => !!String(p?._id || '').trim() && p?.monthlySlotsFull !== true);
          this.photographersLoading = false;
          this.cd.detectChanges();
        },
        error: () => { this.photographersLoading = false; this.cd.detectChanges(); }
      });
      return;
    }

    if (this.allInfluencers.length > 0) return;
    this.fetchInfluencerInvitePage(true);
  }

  /**
   * Fetches one page of invitable influencers from the server, with the
   * active search text / category / creator-type sent as query params so
   * matching isn't limited to whichever page happens to already be loaded.
   */
  private fetchInfluencerInvitePage(reset: boolean) {
    if (reset) {
      this.inviteFetchSeq++;
      this.inviteListPage = 1;
      this.allInfluencers = [];
      this.inviteListHasMore = false;
      this.invitePageIndex = 0;
      this.advanceAfterLoad = false;
    }
    const seq = this.inviteFetchSeq;
    if (reset) this.influencersLoading = true;
    else this.loadingMoreInfluencers = true;

    this.config.getInfluencers({
      page: this.inviteListPage,
      limit: this.inviteListLimit,
      // Send all campaign categories as a comma-separated string so the
      // backend matches influencers who have ANY of them (not just the first).
      category: this.selectedCategories.length ? this.selectedCategories.join(',') : undefined,
      creatorType: this.lookingForCreatorTypes[0] || undefined,
      state: this.filterState || undefined,
      district: this.filterDistrict || undefined,
      q: this.influencerSearch.trim() || undefined,
      campaignEligible: true,
    }).subscribe({
      next: (data: any[]) => {
        // A newer search/filter started meanwhile: this answer is for the old list.
        if (seq !== this.inviteFetchSeq) return;
        const rows = (Array.isArray(data) ? data : [])
          .map((p: any) => ({ ...p, _id: p?._id || p?.id || '' }))
          .filter((p: any) => !!String(p?._id || '').trim());
        const before = this.inviteListRows.length;
        this.allInfluencers = reset ? rows : [...this.allInfluencers, ...rows];
        this.inviteListHasMore = rows.length >= this.inviteListLimit && this.inviteListPage < this.inviteListMaxPages;
        this.influencersLoading = false;
        this.loadingMoreInfluencers = false;
        // "Next" on the last loaded page: show the next page once it arrived.
        if (this.advanceAfterLoad && this.inviteListRows.length > before) {
          this.advanceAfterLoad = false;
          this.goToInvitePage(this.invitePageIndex + 1);
        }
        // Keep loading the rest in the background, so the total and the pages are exact.
        if (this.inviteListHasMore) {
          this.inviteListPage++;
          this.fetchInfluencerInvitePage(false);
        } else {
          this.advanceAfterLoad = false;
        }
        this.cd.detectChanges();
      },
      error: () => {
        if (seq !== this.inviteFetchSeq) return;
        this.advanceAfterLoad = false;
        this.influencersLoading = false;
        this.loadingMoreInfluencers = false;
        this.cd.detectChanges();
      },
    });
  }

  loadMoreInviteRecipients(): void {
    if (this.inviteRecipientRole === 'photographer' || !this.inviteListHasMore || this.loadingMoreInfluencers) return;
    this.inviteListPage++;
    this.fetchInfluencerInvitePage(false);
  }

  /** Debounced re-fetch as the brand types in the invite search box. */
  onInviteSearchChange(): void {
    if (this.inviteRecipientRole === 'photographer') return;
    if (this.inviteSearchDebounce) clearTimeout(this.inviteSearchDebounce);
    this.inviteSearchDebounce = setTimeout(() => this.fetchInfluencerInvitePage(true), 350);
  }

  /** Category/creator-type selects re-fetch immediately (no debounce needed). */
  onInviteCategoryOrTypeChange(): void {
    if (this.inviteRecipientRole === 'photographer') return;
    this.fetchInfluencerInvitePage(true);
  }

  /**
   * The campaign's own target location (venue for photographer invites — the
   * same field eligibility checks) pre-fills the step-3 location filter the
   * first time step 3 opens, so the list starts with creators who can meet it.
   * The host can clear or change it; it is never re-applied over their choice.
   */
  private prefillInviteLocationFromRequirements(): void {
    if (this.inviteLocationPrefilled) return;
    this.inviteLocationPrefilled = true;
    if (this.filterState || this.filterDistrict) return;
    const v = this.form.value;
    const invitingPhotographers = this.isInvitingPhotographers;
    const state = String((invitingPhotographers ? v.venueState || v.targetState : v.targetState) || '').trim();
    if (!state) return;
    const district = String((invitingPhotographers ? v.venueDistrict || v.targetDistrict : v.targetDistrict) || '').trim();
    this.filterState = state;
    this.filterDistrict = district;
    this.loadInviteFilterDistrictsFor(state);
    // A list loaded before (e.g. edit mode) must be refetched with the new filter.
    if (this.allInfluencers.length && this.inviteRecipientRole !== 'photographer') {
      this.fetchInfluencerInvitePage(true);
    }
  }

  /** Only the fields the server's matching reads — taken from the same builder the save uses. */
  private requirementsPreviewBody(): Record<string, unknown> {
    const v = this.form.value;
    const p = this.buildSavePayload({ ...v });
    return {
      inviteRecipientRole: p.inviteRecipientRole,
      campaignMode: v.campaignMode,
      campaignType: v.campaignType,
      platforms: p.platforms,
      categories: p.categories,
      targetTiers: p.targetTiers,
      socialMedia: p.socialMedia,
      minInfluencerTier: v.minInfluencerTier,
      ...campaignTargetLocationPayload(v.targetState, v.targetDistrict),
      venueState: v.venueState,
      venueDistrict: v.venueDistrict,
      languages: v.languages,
    };
  }

  /** Labels for every approved creator against the requirements set in step 2 (unsaved). */
  private loadInviteEligibilityPreview(): void {
    this.inviteEligibility = null;
    if (this.isInvitingPhotographers) return; // not checkable for photographer recipients yet
    this.config.previewCampaignCreatorEligibility(this.requirementsPreviewBody()).subscribe((view) => {
      this.inviteEligibility = view;
      this.cd.detectChanges();
    });
  }

  get showInviteEligibility(): boolean {
    return !!this.inviteEligibility?.supported && !this.isInvitingPhotographers;
  }

  inviteEligibilityBadge(recipient: any): HostEligibilityBadge | null {
    return hostEligibilityBadge(this.inviteEligibility, this.getRecipientId(recipient));
  }

  onInviteStateFilterChange(): void {
    this.filterDistrict = '';
    this.loadInviteFilterDistrictsFor(this.filterState);
    if (this.inviteRecipientRole !== 'photographer') this.fetchInfluencerInvitePage(true);
  }

  onInviteDistrictFilterChange(): void {
    if (this.inviteRecipientRole !== 'photographer') this.fetchInfluencerInvitePage(true);
  }

  private loadInviteFilterDistrictsFor(stateValue: string): void {
    if (!stateValue) {
      this.inviteFilterDistricts = [];
      this.cd.detectChanges();
      return;
    }
    const sel = (this.states || []).find((s: any) => s?.name === stateValue || s?._id === stateValue || s?.id === stateValue);
    const stateName = sel?.name || stateValue;
    const stateId = sel?._id || sel?.id || '';
    this.config.getDistricts(stateName, stateId).subscribe({
      next: (data: any[]) => { this.inviteFilterDistricts = Array.isArray(data) ? data : []; this.cd.detectChanges(); },
      error: () => { this.inviteFilterDistricts = []; this.cd.detectChanges(); }
    });
  }

  /**
   * Selected recipients, pinned above the list in Step 3. They stay visible
   * even when not on a loaded page or outside the current filters (e.g. a
   * shortlist handed over from Search) so the user always sees who is picked.
   */
  get pinnedSelectedRecipients(): any[] {
    if (!this.selectedInfluencerIds.size) return [];
    const byId = new Map<string, any>();
    for (const inf of this.inviteCandidates) byId.set(this.getRecipientId(inf), inf);
    return [...this.selectedInfluencerIds]
      .map((id) => byId.get(id) || this.selectedRecipientCache.get(id))
      .filter(Boolean);
  }

  /**
   * Step 3 list in a stable order: selected recipients that aren't in the
   * current results first (e.g. handed over from Search), then the results.
   * Ticking someone no longer moves them, so the page doesn't jump
   * (2026-11-17); the "Selected" strip above the list shows every pick.
   */
  get inviteListRows(): any[] {
    const filtered = this.filteredInfluencers;
    const shown = new Set(filtered.map((inf) => this.getRecipientId(inf)));
    const outside = this.pinnedSelectedRecipients.filter((inf) => !shown.has(this.getRecipientId(inf)));
    return outside.length ? [...outside, ...filtered] : filtered;
  }

  get invitePageCount(): number {
    return Math.max(1, Math.ceil(this.inviteListRows.length / this.invitePageSize));
  }

  /** The page on screen (kept inside the list when filters shrink it). */
  get inviteCurrentPage(): number {
    return Math.min(this.invitePageIndex, this.invitePageCount - 1);
  }

  get invitePageRows(): any[] {
    const start = this.inviteCurrentPage * this.invitePageSize;
    return this.inviteListRows.slice(start, start + this.invitePageSize);
  }

  /** "11–20 of 137" (the page buttons show the page count). */
  get invitePageLabel(): string {
    const total = this.inviteListRows.length;
    if (!total) return '';
    const start = this.inviteCurrentPage * this.invitePageSize + 1;
    const end = Math.min(total, start + this.invitePageSize - 1);
    return `${start}–${end} of ${total}`;
  }

  /** Page buttons: first, last, and the 3 around the current page; -1 = "…". */
  get invitePageNumbers(): number[] {
    const count = this.invitePageCount;
    if (count <= 7) return Array.from({ length: count }, (_, i) => i);
    const cur = this.inviteCurrentPage;
    const from = Math.max(1, Math.min(cur - 1, count - 4));
    const to = Math.min(count - 2, Math.max(cur + 1, 3));
    const out: number[] = [0];
    if (from > 1) out.push(-1);
    for (let p = from; p <= to; p++) out.push(p);
    if (to < count - 2) out.push(-1);
    out.push(count - 1);
    return out;
  }

  get inviteCanGoNext(): boolean {
    return this.inviteCurrentPage < this.invitePageCount - 1 || (this.inviteRecipientRole === 'influencer' && this.inviteListHasMore);
  }

  /** New page size: stay on the page that holds the first creator now on screen. */
  setInvitePageSize(size: number): void {
    const firstShown = this.inviteCurrentPage * this.invitePageSize;
    this.invitePageSize = this.invitePageSizes.includes(Number(size)) ? Number(size) : 10;
    this.invitePageIndex = Math.floor(firstShown / this.invitePageSize);
    this.cd.detectChanges();
  }

  goToInvitePage(index: number): void {
    this.invitePageIndex = Math.max(0, Math.min(index, this.invitePageCount - 1));
    this.cd.detectChanges();
    if (typeof document !== 'undefined') {
      document.getElementById('cf-invite-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  nextInvitePage(): void {
    if (this.inviteCurrentPage < this.invitePageCount - 1) {
      this.goToInvitePage(this.inviteCurrentPage + 1);
      return;
    }
    if (this.inviteRecipientRole !== 'influencer' || !this.inviteListHasMore || this.loadingMoreInfluencers) return;
    this.invitePageIndex = this.inviteCurrentPage;
    this.advanceAfterLoad = true;
    this.loadMoreInviteRecipients();
  }

  /** Picks shown as chips above the list (every page). */
  get selectedRecipientChips(): Array<{ id: string; name: string }> {
    return this.pinnedSelectedRecipients.map((inf) => ({
      id: this.getRecipientId(inf),
      name: inf.fullName || inf.name || inf.username || 'Creator',
    }));
  }

  get filteredInfluencers(): any[] {
    // Search text, category, and creator-type are now applied server-side
    // (see fetchInfluencerInvitePage) so matching isn't limited to whatever
    // page happens to already be loaded. Tier/platform/smart-matching have
    // no backend filter support yet, so they still narrow client-side over
    // whatever pages are currently loaded.
    let list = this.inviteCandidates.filter((recipient) => this.isCampaignVerifiedRecipient(recipient));
    // Invited creators (either role) stay in the list with a status badge
    // instead of disappearing — answers "did I already invite this person?"
    // rather than just hiding the evidence.
    // Photographers aren't fetched with server-side filtering (the whole
    // list is loaded up front), so search/category/type stay client-side
    // for that path only.
    if (this.inviteRecipientRole === 'photographer') {
      const q = this.influencerSearch.toLowerCase().trim();
      if (q) {
        list = list.filter(inf =>
          (inf.fullName || inf.name || '').toLowerCase().includes(q) ||
          (inf.username || '').toLowerCase().includes(q) ||
          (inf.location?.state || '').toLowerCase().includes(q) ||
          (inf.categories || inf.skills || []).some((c: string) => c.toLowerCase().includes(q))
        );
      }
    }
    // The campaign's target categories (set once in step 2) are the single
    // source of truth for who shows up here — no separate category filter.
    if (this.selectedCategories.length) {
      list = list.filter(inf => this.selectedCategories.some((cat) => this.recipientHasExactCategory(inf, cat)));
    }
    // Services Required (set once in step 2) is a hard requirement for
    // photographer invites, matched against the candidate's listed skills.
    if (this.showPhotographerSmartMatching && this.selectedPhotographerServices.length) {
      list = list.filter(inf => this.valuesOverlap(Array.isArray(inf?.skills) ? inf.skills : [], this.selectedPhotographerServices));
    }
    if (this.showInfluencerSmartMatching && this.hasAnySmartMatchingFilter()) {
      list = list.filter(inf => this.creatorMatchesSmartFilters(inf));
    }
    if (this.showInviteEligibility) {
      list = list.filter(inf =>
        passesHostEligibilityFilter(this.inviteEligibility, this.getRecipientId(inf), this.inviteMeetsRequirementsOnly),
      );
    }
    if (this.showPhotographerSmartMatching && this.hasAnyPhotographerSmartMatchingFilter()) {
      list = list.filter(inf => this.photographerMatchesSmartFilters(inf));
    }
    if (this.filterTier) {
      const activeTier = this.normalizeTierLabel(this.filterTier);
      list = list.filter(inf => this.getInfluencerTier(inf) === activeTier);
    }
    if (this.filterPlatform) {
      list = list.filter(inf =>
        (inf.socialMedia || []).some((s: any) =>
          (s.platform || '').toLowerCase().includes(this.filterPlatform.toLowerCase())
        )
      );
    }
    if (this.filterState) {
      list = list.filter(inf => String(inf?.location?.state || '').toLowerCase() === this.filterState.toLowerCase());
    }
    if (this.filterDistrict) {
      list = list.filter(inf => String(inf?.location?.district || '').toLowerCase() === this.filterDistrict.toLowerCase());
    }
    if (this.filterVerifiedOnly) {
      list = list.filter(inf => !!inf?.verifiedByTrendStarz);
    }
    // Default ranking, always applied (not just when a smart filter is set):
    // verified creators first, then best match (if smart filters are active),
    // then premium as a tiebreaker. "Verified first" alone already improves
    // list quality with no filters touched.
    list = [...list].sort((a, b) => {
      const verifiedDiff = (Number(b?.verifiedByTrendStarz) || 0) - (Number(a?.verifiedByTrendStarz) || 0);
      if (verifiedDiff !== 0) return verifiedDiff;
      if (this.showInfluencerSmartMatching) {
        const scoreDiff = this.getSmartMatchScore(b) - this.getSmartMatchScore(a);
        if (scoreDiff !== 0) return scoreDiff;
      } else if (this.showPhotographerSmartMatching) {
        const scoreDiff = this.getPhotographerSmartMatchScore(b) - this.getPhotographerSmartMatchScore(a);
        if (scoreDiff !== 0) return scoreDiff;
      }
      return (Number(b?.isPremium) || 0) - (Number(a?.isPremium) || 0);
    });
    return list;
  }
  fetchCampaignInvites() {
    if (!this.campaign?._id) return;
    this.config.getInvitesByCampaign(this.campaign._id).subscribe(invites => {
      this.campaignInvites = Array.isArray(invites) ? invites : [];
      const inferredRole = this.inferInviteRecipientRoleFromCampaignInvites();
      if (inferredRole && inferredRole !== this.inviteRecipientRole) {
        this.inviteRecipientRole = inferredRole;
        this.form?.patchValue({ inviteRecipientRole: inferredRole }, { emitEvent: false });
        if (this.currentStep === 3) {
          this.loadInviteRecipients();
        }
      }
      // Re-apply locks now that we know the actual acceptance state.
      this.applyFieldLocks();
      this.cd.detectChanges();
    });
  }

  private inferInviteRecipientRoleFromCampaignInvites(): 'influencer' | 'photographer' | null {
    if (!Array.isArray(this.campaignInvites) || this.campaignInvites.length === 0) return null;
    const photographerRows = this.campaignInvites.filter((invite: any) => this.isPhotographerRecipientInvite(invite)).length;
    const influencerRows = this.campaignInvites.length - photographerRows;
    if (photographerRows > 0 && photographerRows >= influencerRows) return 'photographer';
    if (influencerRows > 0) return 'influencer';
    return null;
  }

  isPhotographerRecipientInvite(invite: any): boolean {
    const role = String(invite?.recipientRole || invite?.role || invite?.campaignId?.inviteRecipientRole || invite?.campaignId?.recipientRole || '').trim().toLowerCase();
    if (role === 'photographer') return true;
    if (role === 'influencer') return false;
    if (this.inviteRecipientRole === 'photographer' || this.isPhotographerCreator) return true;
    return !!invite?.photographerId && !invite?.influencerId;
  }

  getInviteRecipient(invite: any): any {
    if (!invite) return null;
    if (this.isPhotographerRecipientInvite(invite)) {
      const rawId = String(invite?.photographerId?._id || invite?.photographerId || invite?.influencerId?._id || invite?.influencerId || '').trim();
      return invite?.photographerId || this.allPhotographers.find((p: any) => String(p?._id || p?.id || '') === rawId) || invite?.influencerId || null;
    }
    const rawId = String(invite?.influencerId?._id || invite?.influencerId || invite?.photographerId?._id || invite?.photographerId || '').trim();
    return invite?.influencerId || this.allInfluencers.find((p: any) => String(p?._id || p?.id || '') === rawId) || invite?.photographerId || null;
  }

  getInviteRecipientName(invite: any): string {
    const recipient = this.getInviteRecipient(invite);
    return String(recipient?.fullName || recipient?.name || recipient?.username || '').trim() || (this.isPhotographerRecipientInvite(invite) ? 'Photo/Videographer' : 'Influencer');
  }

  /** Only pending/invited/accepted invites can be withdrawn — locked once work has started. */
  canWithdrawInvite(inv: any): boolean {
    const removableStatuses = new Set(['pending', 'invited', 'accepted']);
    return removableStatuses.has(String(inv?.status || '').toLowerCase());
  }

  withdrawCampaignInvite(inv: any): void {
    if (!inv?._id || this.withdrawingInviteId) return;
    const name = this.getInviteRecipientName(inv);
    if (!confirm(`Withdraw the invite sent to ${name}? This frees up a slot to invite someone else.`)) return;
    this.withdrawingInviteId = String(inv._id);
    this.config.withdrawInvite(inv._id).subscribe({
      next: () => {
        inv.status = 'withdrawn';
        this.withdrawingInviteId = '';
        this.toast.success(`Invite to ${name} withdrawn.`);
        this.cd.detectChanges();
      },
      error: (err: any) => {
        this.withdrawingInviteId = '';
        this.toast.error(err?.error?.message || 'Failed to withdraw invite.');
        this.cd.detectChanges();
      },
    });
  }

  getInviteRecipientAvatar(invite: any): string {
    return this.getInfluencerAvatar(this.getInviteRecipient(invite));
  }

  getInviteRecipientUsername(invite: any): string {
    return String(this.getInviteRecipient(invite)?.username || '').trim();
  }

  private normalizeTierLabel(tier: string): string { return normalizeTierLabel(tier); }

  getInfluencerTier(inf: any): string { return getInfluencerPrimaryTier(inf); }

  getAvailableTierFilters(): string[] {
    const found = new Set<string>();
    this.inviteCandidates.filter((recipient) => this.isCampaignVerifiedRecipient(recipient)).forEach(inf => {
      const t = this.getInfluencerTier(inf);
      if (t) found.add(t);
    });
    return this.tierOrder.filter(t => found.has(t));
  }

  private isDefaultAvatarUrl(url: string): boolean {
    const u = (url || '').toLowerCase();
    return u.includes('default-profile')
      || u.includes('default-avatar')
      || u.includes('default_profile')
      || u.includes('defaultprofile')
      || u.includes('placeholder')
      || u.includes('profile-brands')
      || u.includes('trendstarz-logo')
      || u.includes('/logo')
      || u.includes('logo.')
      || u.includes('brand-logo')
      || u.includes('site-logo')
      || (u.includes('trendstarz') && u.includes('logo'));
  }

  getInfluencerAvatar(inf: any): string {
    const candidates: string[] = [];
    if (Array.isArray(inf?.profileImages) && inf.profileImages.length > 0) {
      if (typeof inf.profileImages[0]?.url === 'string') candidates.push(inf.profileImages[0].url);
      if (typeof inf.profileImages[0] === 'string') candidates.push(inf.profileImages[0]);
    }
    if (typeof inf?.profileImage === 'string') candidates.push(inf.profileImage);
    if (typeof inf?.profilePicture === 'string') candidates.push(inf.profilePicture);
    if (typeof inf?.avatar === 'string') candidates.push(inf.avatar);

    for (const candidate of candidates) {
      const trimmed = (candidate || '').trim();
      if (trimmed && !this.isDefaultAvatarUrl(trimmed)) return trimmed;
    }
    return '';
  }

  getInfluencerInitials(inf: any): string {
    const name = String(inf?.fullName || inf?.name || inf?.username || '?').trim();
    if (!name) return '?';
    const parts = name.split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].charAt(0).toUpperCase() || '?';
    const first = parts[0].charAt(0).toUpperCase() || '';
    const last = parts[parts.length - 1].charAt(0).toUpperCase() || '';
    return (first + last) || first || '?';
  }

  getInitialsColor(name: string): string {
    const colors = ['#e8612d', '#2b6cb0', '#22b37a', '#805ad5', '#d69e2e', '#c53030', '#2c7a7b', '#b7791f'];
    const n = String(name || '').trim();
    if (!n) return colors[0];
    let hash = 0;
    for (let i = 0; i < n.length; i++) hash = n.charCodeAt(i) + ((hash << 5) - hash);
    return colors[Math.abs(hash) % colors.length];
  }

  getPlatformTags(inf: any): string[] {
    const social = Array.isArray(inf?.socialMedia) ? inf.socialMedia : [];
    const normalized = social.map((s: any) => {
      const p = String(s?.platform || '').toLowerCase();
      const lbl = p.includes('youtube') ? 'YT'
        : p.includes('instagram') ? 'IG'
        : p === 'x' || p.includes('twitter') ? 'X'
        : p.includes('facebook') ? 'FB'
        : p.includes('linkedin') ? 'IN'
        : p.includes('tiktok') ? 'TT'
        : String(s?.platform || '').slice(0, 2).toUpperCase();
      const tier = String(s?.tier || '').trim() || 'Not set';
      return { lbl, tier };
    });

    const order = ['IG', 'YT', 'X', 'FB', 'IN', 'TT'];
    normalized.sort((a: any, b: any) => {
      const ia = order.indexOf(a.lbl);
      const ib = order.indexOf(b.lbl);
      const va = ia === -1 ? 99 : ia;
      const vb = ib === -1 ? 99 : ib;
      return va - vb;
    });

    return normalized.slice(0, 2).map((x: any) => `${x.lbl} · ${x.tier}`);
  }

  getRecipientDisplayName(recipient: any): string {
    return String(recipient?.fullName || recipient?.name || recipient?.username || this.inviteRecipientLabelSingular).trim();
  }

  getLocationLabel(recipient: any): string {
    const location = recipient?.location || {};
    return [location?.district, location?.state].map((part: any) => String(part || '').trim()).filter(Boolean).join(' | ');
  }

  getProfileBadges(recipient: any): string[] {
    const badges = [
      ...(Array.isArray(recipient?.categories) ? recipient.categories : []),
      ...(Array.isArray(recipient?.skills) ? recipient.skills : []),
      ...(Array.isArray(recipient?.creatorTypes) ? recipient.creatorTypes : []),
    ];
    return this.uniqueStrings(badges).slice(0, 8);
  }

  canViewProfileBadges(): boolean {
    return this.hasPremium ||
      this.planCaps?.hasPremium === true ||
      this.plansService.getFeatureValue(this.planCaps, 'advancedSearchFilters');
  }

  canViewRecipientSocial(recipient: any): boolean {
    if (recipient?.socialMediaRestricted === true) return false;
    // Once someone is actually invited/accepted, the brand is managing a real
    // collaboration, not browsing candidates — unlock regardless of plan.
    if (this.isInfluencerInvited(recipient)) return true;
    return this.hasPremium ||
      this.planCaps?.hasPremium === true ||
      this.plansService.getFeatureValue(this.planCaps, 'viewSocialLinks') ||
      this.plansService.getFeatureValue(this.planCaps, 'socialMediaVisibility');
  }

  getRecipientSocialPlatforms(recipient: any): any[] {
    return Array.isArray(recipient?.socialMedia) ? recipient.socialMedia : [];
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

  // ── Usual rates + "above your offer" (2026-12-28): guidance for the host, nothing is blocked ──
  private readonly scoreApi = inject(CollaborationScoreApiService);
  rateRanges: RateRangeTable | null = null;

  /**
   * "Usual for Nano creators: ₹150–₹500" under a content-type price — the tier from
   * Creator requirements, else the three most common tiers. Null for content types
   * with no usual range (Photo post…).
   */
  usualRateHint(contentTypeName: string): string | null {
    if (!this.rateRanges || !rangeKindFor(contentTypeName)) return null;
    const tier = String(this.form?.get('minInfluencerTier')?.value || '').trim();
    if (tier) {
      const range = rangeForTier(this.rateRanges, tier, contentTypeName);
      return range ? `Usual for ${shortTierName(tier)} creators: ${formatRateRange(range)}` : null;
    }
    const parts = ['Starter', 'Nano', 'Micro']
      .map((t) => { const r = rangeForTier(this.rateRanges, t, contentTypeName); return r ? `${t} ${formatRateRange(r)}` : null; })
      .filter(Boolean);
    return parts.length ? `Usual: ${parts.join(' · ')}` : null;
  }

  /**
   * "Reel ₹100 · above your offer" when this creator's starting rate for an offered
   * content type (same platform) is higher than the offer. Without per-content prices,
   * their lowest rate is compared with the price per participant.
   */
  aboveOfferBadge(recipient: any): string | null {
    const socials = this.getRecipientSocialPlatforms(recipient);
    if (!socials.length) return null;
    const key = (s: unknown) => String(s ?? '').trim().toLowerCase();
    if (this.isPerContentPricingFlow) {
      for (const pd of this.platformDeliverables || []) {
        const sm = socials.find((s: any) => key(s?.platform) === key(pd?.platform));
        if (!sm) continue;
        for (const offered of (pd?.contentTypes || []).filter((c: any) => c?.enabled && Number(c?.price) > 0)) {
          const rate = this.getSocialContentTypes(sm).find((c: any) => key(c?.name) === key(offered.name));
          if (rate && Number(rate.price) > Number(offered.price)) {
            return `${offered.name} ₹${Number(rate.price).toLocaleString('en-IN')} · above your offer`;
          }
        }
      }
      return null;
    }
    const offer = Number(this.form?.get('pricePerInfluencer')?.value || 0);
    if (!(offer > 0)) return null;
    const prices = socials.flatMap((s: any) => this.getSocialContentTypes(s)).map((c: any) => Number(c.price));
    const lowest = prices.length ? Math.min(...prices) : 0;
    return lowest > offer ? `Starting ₹${lowest.toLocaleString('en-IN')} · above your offer` : null;
  }

  getSocialContentTypes(sm: any): any[] {
    if (!Array.isArray(sm?.contentTypes)) return [];
    return sm.contentTypes.filter((ct: any) => {
      const price = Number(ct?.price);
      if (!Number.isFinite(price) || price <= 0) return false;
      if ('enabled' in ct) return ct.enabled === true;
      if ('selected' in ct) return ct.selected === true;
      return true;
    });
  }

  openRecipientQuickView(recipient: any): void {
    // Already-invited/accepted people are always viewable (matches canViewRecipientSocial),
    // and Premium brands aren't metered here — only a Free brand opening a NEW candidate's
    // quick view consumes today's dailyProfileViewLimit credit.
    if (this.isInfluencerInvited(recipient) || this.hasPremium || this.planCaps?.hasPremium === true) {
      this.quickViewRecipient = recipient;
      return;
    }
    const id = this.getRecipientId(recipient);
    if (!id) {
      this.quickViewRecipient = recipient;
      return;
    }
    const role = this.inviteRecipientRole === 'photographer' ? 'photographer' : 'influencer';
    this.config.checkProfileViewQuota(id, role).subscribe({
      next: () => {
        this.quickViewRecipient = recipient;
        this.cd.detectChanges();
      },
      error: (err: any) => {
        this.toast.error(err?.error?.message || "You've reached today's profile view limit. Upgrade to Premium for more.");
        this.cd.detectChanges();
      },
    });
  }

  closeRecipientQuickView(): void {
    this.quickViewRecipient = null;
  }

  private isCampaignVerifiedRecipient(recipient: any): boolean {
    return this.truthyFlag(recipient?.isEmailVerified ?? recipient?.emailVerified)
      && this.truthyFlag(
        recipient?.isMobileVerified
          ?? recipient?.mobileVerified
          ?? recipient?.phoneVerified
          ?? recipient?.isPhoneVerified,
      );
  }

  private truthyFlag(value: any): boolean {
    if (value === true) return true;
    if (typeof value === 'string') return ['true', '1', 'yes', 'verified'].includes(value.trim().toLowerCase());
    if (typeof value === 'number') return value === 1;
    return false;
  }

  private getRecipientCategoryValues(recipient: any): string[] {
    const values = [
      ...(Array.isArray(recipient?.categories) ? recipient.categories : []),
      ...(Array.isArray(recipient?.skills) ? recipient.skills : []),
    ];
    const seen = new Set<string>();
    return values
      .map((item: any) => String(item || '').trim())
      .filter((item: string) => {
        const key = item.toLowerCase();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }

  private recipientHasExactCategory(recipient: any, category: string): boolean {
    const selected = String(category || '').trim().toLowerCase();
    if (!selected) return true;
    return this.getRecipientCategoryValues(recipient).some((item) => item.toLowerCase() === selected);
  }

  private mergeOptionNames(source: any[], fallback: string[]): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    [...source, ...fallback].forEach((item: any) => {
      const name = String(item || '').trim();
      const key = name.toLowerCase();
      if (!name || seen.has(key)) return;
      seen.add(key);
      out.push(name);
    });
    return out;
  }

  setSmartMatchValues(field: 'lookingForCreatorTypes', values: string[]): void {
    this[field] = this.uniqueStrings(values).slice(0, this.maxCreatorTypeFilters);
    this.cd.detectChanges();
  }

  clearSmartMatchingFilters(): void {
    this.lookingForCreatorTypes = [];
    this.preferredCollaborationPreference = '';
  }

  togglePhotographerSmartMatchValue(field: 'photographerPreferredCreatorTypes' | 'photographerEquipmentPreference', value: string): void {
    const clean = String(value || '').trim();
    if (!clean) return;
    const list = [...this[field]];
    const idx = list.indexOf(clean);
    if (idx >= 0) list.splice(idx, 1);
    else list.push(clean);
    this[field] = list;
    this.cd.detectChanges();
  }

  isPhotographerSmartMatchSelected(field: 'photographerPreferredCreatorTypes' | 'photographerEquipmentPreference', value: string): boolean {
    return this[field].includes(String(value || '').trim());
  }

  setPhotographerPreferredCreatorTypes(values: string[]): void {
    this.photographerPreferredCreatorTypes = this.uniqueStrings(values).slice(0, this.maxCreatorTypeFilters);
    this.cd.detectChanges();
  }

  setSingleFilter(field: 'filterTier' | 'filterPlatform', values: string[]): void {
    this[field] = String(values?.[0] || '').trim();
  }

  get platformFilterOptions(): Array<{ value: string; name: string }> {
    return [
      { value: 'instagram', name: 'Instagram' },
      { value: 'youtube', name: 'YouTube' },
    ];
  }

  /**
   * Clears only the temporary, browsing-time "Additional Filters" (state,
   * district, platform, tier, verified-only). Looking For / Preferred
   * Creator Type / Equipment / Target Categories are campaign requirements
   * set in step 2 — they're shown read-only here and changed via "Change",
   * not cleared from this panel.
   */
  clearInviteRecipientFilters(): void {
    const hadServerFilter = !!(this.filterState || this.filterDistrict);
    this.filterState = '';
    this.filterDistrict = '';
    this.inviteFilterDistricts = [];
    this.filterTier = '';
    this.filterPlatform = '';
    this.filterVerifiedOnly = false;
    if (hadServerFilter && this.inviteRecipientRole !== 'photographer') this.fetchInfluencerInvitePage(true);
  }

  hasInviteRecipientFilters(): boolean {
    return !!(
      this.filterState ||
      this.filterDistrict ||
      this.filterTier ||
      this.filterPlatform ||
      this.filterVerifiedOnly
    );
  }

  clearPhotographerSmartMatchingFilters(): void {
    this.photographerPreferredCreatorTypes = [];
    this.photographerCollaborationPreference = '';
    this.photographerEquipmentPreference = [];
    this.photographerOpenToTravelOnly = false;
  }

  hasAnyPhotographerSmartMatchingFilter(): boolean {
    return this.photographerPreferredCreatorTypes.length > 0 ||
      !!this.photographerCollaborationPreference ||
      this.photographerEquipmentPreference.length > 0 ||
      this.photographerOpenToTravelOnly;
  }

  hasAnySmartMatchingFilter(): boolean {
    return this.lookingForCreatorTypes.length > 0 || !!this.preferredCollaborationPreference;
  }

  private valuesOverlap(source: any, selected: string[]): boolean {
    if (!selected.length) return true;
    const values = Array.isArray(source) ? source : [];
    const normalized = new Set(values.map((item: any) => String(item || '').trim().toLowerCase()).filter(Boolean));
    return selected.some(item => {
      const selectedValue = String(item || '').trim().toLowerCase();
      if (!selectedValue) return false;
      return Array.from(normalized).some((value) =>
        value === selectedValue ||
        value.includes(selectedValue.replace(/\s+creator$/, '').replace(/\s+photographer$/, '')) ||
        selectedValue.includes(value)
      );
    });
  }

  private creatorMatchesSmartFilters(inf: any): boolean {
    if (!this.showInfluencerSmartMatching || !this.lookingForCreatorTypes.length) return true;
    const creatorTypes = Array.isArray(inf?.creatorTypes) ? inf.creatorTypes : [];
    return this.valuesOverlap(creatorTypes, this.lookingForCreatorTypes);
  }

  private getSmartMatchScore(inf: any): number {
    if (!this.showInfluencerSmartMatching) return 0;
    const creatorTypes = Array.isArray(inf?.creatorTypes) ? inf.creatorTypes : [];
    const availability = inf?.collaborationAvailability || {};
    let score = 0;
    if (this.valuesOverlap(creatorTypes, this.lookingForCreatorTypes)) score += this.lookingForCreatorTypes.length ? 30 : 0;
    if (
      this.preferredCollaborationPreference &&
      String(availability?.preference || '').trim().toLowerCase() === this.preferredCollaborationPreference.trim().toLowerCase()
    ) {
      score += 40;
    }
    return score;
  }

  private photographerMatchesSmartFilters(creator: any): boolean {
    if (!this.showPhotographerSmartMatching || !this.hasAnyPhotographerSmartMatchingFilter()) return true;
    const skills = Array.isArray(creator?.skills) ? creator.skills : [];
    const equipment = Array.isArray(creator?.equipment) ? creator.equipment : [];
    const availability = creator?.collaborationAvailability || {};
    if (this.photographerPreferredCreatorTypes.length && !this.valuesOverlap(skills, this.photographerPreferredCreatorTypes)) return false;
    if (this.photographerEquipmentPreference.length && !this.valuesOverlap(equipment, this.photographerEquipmentPreference)) return false;
    if (this.photographerOpenToTravelOnly && availability?.openToTravel !== true) return false;
    return true;
  }

  private getPhotographerSmartMatchScore(creator: any): number {
    if (!this.showPhotographerSmartMatching) return 0;
    const skills = Array.isArray(creator?.skills) ? creator.skills : [];
    const equipment = Array.isArray(creator?.equipment) ? creator.equipment : [];
    const availability = creator?.collaborationAvailability || {};
    let score = 0;
    if (this.selectedPhotographerServices.length && this.valuesOverlap(skills, this.selectedPhotographerServices)) score += 35;
    if (this.photographerPreferredCreatorTypes.length && this.valuesOverlap(skills, this.photographerPreferredCreatorTypes)) score += 30;
    if (this.photographerEquipmentPreference.length && this.valuesOverlap(equipment, this.photographerEquipmentPreference)) score += 20;
    if (
      this.photographerCollaborationPreference &&
      String(availability?.preference || '').trim().toLowerCase() === this.photographerCollaborationPreference.trim().toLowerCase()
    ) {
      score += 40;
    }
    if (this.photographerOpenToTravelOnly && availability?.openToTravel === true) score += 25;
    return score;
  }

  switchInviteRecipientRole(role: 'influencer' | 'photographer') {
    if (this.isPhotographerCreator) return;
    this.form.patchValue({ inviteRecipientRole: role });
  }


  toggleInfluencerSelect(id: string) {
    if (!id) {
      this.toast.error(`Unable to identify this ${this.inviteRecipientLabelSingular.toLowerCase()}. Please refresh and try again.`);
      return;
    }
    const max = this.inviteSelectionLimit;
    this.selectionLimitError = '';
    if (this.selectedInfluencerIds.has(id)) {
      this.selectedInfluencerIds.delete(id);
      return;
    }
    if (max !== -1 && this.takenSlotsCount >= max) {
      this.selectionLimitError = `Your plan allows up to ${max} invites per campaign (already invited: ${this.invitedCount}).`;
      this.toast.error(this.selectionLimitError);
      return;
    }
    this.selectedInfluencerIds.add(id);
    const picked = this.inviteCandidates.find((inf) => this.getRecipientId(inf) === id);
    if (picked) this.selectedRecipientCache.set(id, picked);
  }


  onImgError(event: Event) {
    (event.target as HTMLImageElement).style.display = 'none';
  }

  // ── Platform multi-select ─────────────────────────────────────
  getPlatformOptions(): any[] {
    if (this.platformsList.length) return this.platformsList;
    return this.DEFAULT_PLATFORM_OPTIONS;
  }

  isPlatformSelected(name: string): boolean {
    return this.selectedPlatforms.includes(name);
  }

  togglePlatform(p: { name: string; contentTypes?: any[] }) {
    const idx = this.selectedPlatforms.indexOf(p.name);
    if (idx >= 0) {
      this.selectedPlatforms.splice(idx, 1);
      this.platformDeliverables = this.platformDeliverables.filter(pd => pd.platform !== p.name);
      // switch active tab to the first remaining platform
      this.activePlatformTab = this.selectedPlatforms[0] || '';
    } else {
      this.selectedPlatforms.push(p.name);
      const found = this.getPlatformOptions().find(pl => pl.name === p.name) || p;
      // Video (File Share) formats live in code (admin only shows/hides the platform).
      const cts = isFileSharePlatform(p.name)
        ? FILE_SHARE_FORMATS.map((ct) => ({ name: ct.name, enabled: false, price: null as number | null, aspectRatio: '' }))
        : (found.contentTypes || [])
          .filter((ct: any) => ct.visible !== false)
          .map((ct: any) => ({ name: ct.name, enabled: false, price: null as number | null }));
      this.platformDeliverables.push({ platform: p.name, contentTypes: cts });
      // auto-activate newly added platform tab
      this.activePlatformTab = p.name;
    }
    this.cd.markForCheck();
  }

  getEnabledCount(pd: { contentTypes: { enabled: boolean }[] }): number {
    return pd.contentTypes.filter(ct => ct.enabled).length;
  }

  getPlatformTotal(pd: { contentTypes: { enabled: boolean; price: number | null }[] }): number {
    return pd.contentTypes
      .filter(ct => ct.enabled && ct.price)
      .reduce((sum, ct) => sum + (ct.price || 0), 0);
  }

  getPlatformIcon(name: string): string {
    const n = (name || '').toLowerCase();
    if (isFileSharePlatform(name)) return 'bi bi-cloud-arrow-up';
    if (n.includes('instagram')) return 'bi bi-instagram';
    if (n.includes('youtube')) return 'bi bi-youtube';
    if (n.includes('twitter') || n.includes('x')) return 'bi bi-twitter-x';
    if (n.includes('facebook')) return 'bi bi-facebook';
    if (n.includes('linkedin')) return 'bi bi-linkedin';
    if (n.includes('tiktok')) return 'bi bi-tiktok';
    return 'bi bi-share';
  }

  // ── Image upload ─────────────────────────────────────────────
  private formatDate(dateStr?: string): string {
    if (!dateStr) return '';
    return new Date(dateStr).toISOString().split('T')[0];
  }

  // ── Campaign date rules ──────────────────────────────────────
  // Acceptance deadline = start date - 1 day, 11:59 PM, auto-derived for
  // both Invite Only and Open to All campaigns — the host never sets it.
  // Computed off the plain Y-M-D parts (not a parsed local Date) so it can't
  // shift a day depending on the viewer's timezone.
  private parseDateParts(dateStr?: string): { y: number; m: number; d: number } | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || ''));
    if (!match) return null;
    return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
  }

  private computeAcceptanceDeadline(startDateStr?: string): Date | null {
    const parts = this.parseDateParts(startDateStr);
    if (!parts) return null;
    // 23:59:59 India time on the day before the start (same rule as the server).
    const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
    return new Date(Date.UTC(parts.y, parts.m - 1, parts.d - 1, 23, 59, 59, 999) - IST_OFFSET_MS);
  }

  private minStartDateValue(): string {
    // Today's date in India (same rule as the server).
    const istNow = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
    const today = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()));
    const min = new Date(today.getTime() + this.minStartDays * CampaignFormComponent.MS_PER_DAY);
    return min.toISOString().split('T')[0];
  }

  get minStartDate(): string {
    return this.minStartDateValue();
  }

  get maxEndDate(): string {
    const parts = this.parseDateParts(this.f['timelineStart']?.value);
    if (!parts) return '';
    const max = new Date(Date.UTC(parts.y, parts.m - 1, parts.d + this.maxDurationDays));
    return max.toISOString().split('T')[0];
  }

  get acceptanceDeadlineDisplay(): string {
    const deadline = this.computeAcceptanceDeadline(this.f['timelineStart']?.value);
    if (!deadline) return 'Set automatically once you choose a start date';
    return deadline.toLocaleString('en-US', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Kolkata',
    });
  }

  private syncAcceptanceDeadlineControl(startDateStr?: string): void {
    const deadline = this.computeAcceptanceDeadline(startDateStr);
    this.form.get('acceptanceDeadline')?.setValue(deadline ? deadline.toISOString() : '', { emitEvent: false });
  }

  async onFileSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    if (!input.files?.length) return;
    const file = input.files[0];
    const validationError = validateImageFile(file);
    if (validationError) {
      this.toast.error(validationError);
      input.value = '';
      return;
    }
    const compressedFile = await compressImageFile(file, 'cover');
    if (isOversizedAfterCompression(compressedFile)) {
      this.toast.error(OVERSIZE_MESSAGE);
      input.value = '';
      return;
    }
    this.selectedFile = compressedFile;
    const reader = new FileReader();
    reader.onload = () => { this.imagePreview = reader.result as string; };
    reader.readAsDataURL(this.selectedFile);
  }

  removeImage() {
    this.imagePreview = null;
    this.selectedFile = null;
  }

  async onResourceImagesSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    if (!input.files?.length) return;
    for (const file of Array.from(input.files)) {
      const validationError = validateImageFile(file);
      if (validationError) {
        this.toast.error(validationError);
        continue;
      }
      const compressedFile = await compressImageFile(file, 'gallery');
      if (isOversizedAfterCompression(compressedFile)) {
        this.toast.error(OVERSIZE_MESSAGE);
        continue;
      }
      this.selectedResourceImageFiles.push(compressedFile);
      const reader = new FileReader();
      reader.onload = () => { this.resourceImagePreviews.push(reader.result as string); };
      reader.readAsDataURL(compressedFile);
    }
    input.value = '';
  }

  removeResourceImage(index: number) {
    this.resourceImagePreviews.splice(index, 1);
    // Newly selected files are appended after existing ones in the preview list.
    const newFileIndex = index - this.existingResourceImages.length;
    if (newFileIndex >= 0) {
      this.selectedResourceImageFiles.splice(newFileIndex, 1);
    } else {
      this.existingResourceImages.splice(index, 1);
    }
  }

  // ── Submit ───────────────────────────────────────────────────
  skipAndSave() {
    if (this.saving || this.uploading || this.submitLocked) return;
    // For tier_filtered_open publish immediately; otherwise save as draft
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.toast.error('Some fields need attention before this can be saved. Please check the highlighted fields above.');
      return;
    }
    this.uploading = true;
    const v = this.form.value;
    const pricePerInfluencerPaise = v.pricePerInfluencer ? Math.round(Number(v.pricePerInfluencer) * 100) : 0;
    const isTierOpen = v.campaignMode === 'tier_filtered_open';
    const originalStatus = String(this.campaign?.status || 'draft').toLowerCase();
    const keepPendingReview = this.isEdit && originalStatus === 'pending_review';
    const keepPending = this.isEdit && originalStatus === 'pending';
    const payload: any = {
      ...v,
      pricePerInfluencer: pricePerInfluencerPaise,
      minInfluencers: Number(v.minInfluencers || 1),
      // "Save as Draft" never auto-promotes a draft/needs_changes/rejected
      // campaign to pending_review — that only happens via the explicit
      // "Submit for Review" action. tier_filtered_open campaigns publish
      // immediately from this same button, so they're the one exception.
      status: (isTierOpen || keepPendingReview)
        ? 'pending_review'
        : (keepPending ? 'pending' : originalStatus),
      deliverables: this.isPhotographerCreator || this.isInvitingPhotographers
        ? this.selectedPhotographerDeliverables
        : this.getInfluencerDeliverables(),
      // T1: the selected district goes to targetDistrict (see campaign-location.util).
      ...campaignTargetLocationPayload(v.targetState, v.targetDistrict),
      categories: this.cappedTargetCategories(),
      // Target (influencer) Categories for the photographer-creator's own
      // listing has no free field of its own (`categories` already holds
      // Services Offered for this role) — reuse `targetTiers`, which has no
      // frontend writer elsewhere.
      targetTiers: this.isPhotographerCreator ? this.selectedCategories : undefined,
      // For the invite-photographers flow, `platforms` is otherwise unused
      // (no schema change) so it carries "Services Required" instead.
      platforms: this.isPhotographerCreator
        ? (this.isPerContentPricingFlow
            ? this.platformDeliverables.map(pd => pd.platform)
            : this.selectedPhotographerPricing.map(p => ({ pricingType: p, price: Math.round((this.photographerPricingPrices[p] || 0) * 100) })))
        : (this.isInvitingPhotographers ? this.selectedPhotographerServices : this.platformDeliverables.map(pd => pd.platform)),
      socialMedia: this.isPhotographerCreator
        ? (this.isPerContentPricingFlow
            ? this.platformDeliverables.map(pd => ({
                platform: pd.platform,
                contentTypes: pd.contentTypes.map(ct => ({
                  name: ct.name,
                  enabled: ct.enabled,
                  price: ct.price,
                  ...(isFileSharePlatform(pd.platform) ? { aspectRatio: ct.aspectRatio || undefined } : {}),
                }))
              }))
            : [])
        : (this.isInvitingPhotographers ? [] : this.platformDeliverables.map(pd => ({
            platform: pd.platform,
            contentTypes: pd.contentTypes.map(ct => ({
              name: ct.name,
              enabled: ct.enabled,
              price: ct.price,
              ...(isFileSharePlatform(pd.platform) ? { aspectRatio: ct.aspectRatio || undefined } : {}),
            }))
          }))),
      fileShareAccessEmail: this.hasFileSharePlatform ? this.fileShareAccessEmail.trim() : undefined,
    };
    payload.acceptanceDeadline = payload.acceptanceDeadline
      ? new Date(payload.acceptanceDeadline).toISOString()
      : undefined;
    this.sanitizeCampaignTypeFields(payload);
    this.uploading = false;
    this.submitLocked = true;
    this.clearLocalDraft();
    this.save.emit(payload);
    this.selectedInfluencerIds.clear();
  }

  async onSubmit() {
    if (this.saving || this.uploading || this.submitLocked) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.toast.error('Some fields need attention before this can be saved. Please check the highlighted fields above.');
      return;
    }
    if (!this.canSubmitWithSelection) {
      this.toast.error(`Please select at least one ${this.inviteRecipientLabelSingular.toLowerCase()} to invite.`);
      this.uploading = false;
      return;
    }
    // Block new invites once acceptance deadline has passed
    if (this.selectedInfluencerIds.size > 0 && this.isAcceptanceDeadlinePassed) {
      this.toast.error('Acceptance deadline has passed. No more invites can be sent for this campaign.');
      return;
    }
    this.uploading = true;
    const v = this.form.value;
    // Convert pricePerInfluencer (entered in rupees) to paise for backend
    const pricePerInfluencerPaise = v.pricePerInfluencer ? Math.round(Number(v.pricePerInfluencer) * 100) : 0;
    const payload: any = {
      ...v,
      pricePerInfluencer: pricePerInfluencerPaise,
      minInfluencers: Number(v.minInfluencers || 1),
      status: this.resolveSubmitStatus(),
      deliverables: this.getInfluencerDeliverables(),
    };
    payload.acceptanceDeadline = payload.acceptanceDeadline
      ? new Date(payload.acceptanceDeadline).toISOString()
      : undefined;
    this.sanitizeCampaignTypeFields(payload);
    if (this.selectedFile) {
      try {
        payload.image = await this.uploadToCloudinary(this.selectedFile);
      } catch {
        this.uploading = false;
        this.showUploadFailureDialog();
        return;
      }
    } else if (this.isEdit && this.campaign?.image) {
      payload.image = this.campaign.image;
    }
    try {
      const uploadedResourceImages = this.selectedResourceImageFiles.length
        ? await Promise.all(this.selectedResourceImageFiles.map((file) => this.uploadToCloudinary(file, this.campaignImagesFolder)))
        : [];
      payload.resourceImages = [...this.existingResourceImages, ...uploadedResourceImages];
    } catch {
      this.uploading = false;
      this.showUploadFailureDialog();
      return;
    }
    this.uploading = false;
    this.submitLocked = true;
    this.clearLocalDraft();
    this.save.emit(this.buildSavePayload(payload));
    if (this.isEdit && this.campaign?._id) {
      this.fetchCampaignInvites();
    }
  }

  private resolveSubmitStatus(): string {
    if (this.isEdit && this.campaign) {
      const current = String(this.campaign.status || '');
      // active: backend VALID_TRANSITIONS does not allow active → pending_review
      // (that path is admin-only). Keep active so edits/invites don't break the campaign.
      // pending: brand paused the campaign; stay paused — they can resume separately.
      if (current === 'active' || current === 'pending') return current;
      // needs_changes / rejected → re-submit for admin review.
    }
    return 'pending_review';
  }

  private buildSavePayload(payload: any) {
    return {
      ...payload,
      categories: this.cappedTargetCategories(),
      // Target (influencer) Categories for the photographer-creator's own
      // listing has no free field of its own (`categories` already holds
      // Services Offered for this role) — reuse `targetTiers`, which has no
      // frontend writer elsewhere.
      targetTiers: this.isPhotographerCreator ? this.selectedCategories : undefined,
      // For the invite-photographers flow, `platforms` is otherwise unused
      // (no schema change) so it carries "Services Required" instead.
      platforms: this.isPhotographerCreator
        ? (this.isPerContentPricingFlow
            ? this.platformDeliverables.map(pd => pd.platform)
            : this.selectedPhotographerPricing.map(p => ({ pricingType: p, price: Math.round((this.photographerPricingPrices[p] || 0) * 100) })))
        : (this.isInvitingPhotographers ? this.selectedPhotographerServices : this.platformDeliverables.map(pd => pd.platform)),
      socialMedia: this.isPhotographerCreator
        ? (this.isPerContentPricingFlow
            ? this.platformDeliverables.map(pd => ({
                platform: pd.platform,
                contentTypes: pd.contentTypes.map(ct => ({
                  name: ct.name,
                  enabled: ct.enabled,
                  price: ct.price,
                  ...(isFileSharePlatform(pd.platform) ? { aspectRatio: ct.aspectRatio || undefined } : {}),
                }))
              }))
            : [])
        : (this.isInvitingPhotographers ? [] : this.platformDeliverables.map(pd => ({
            platform: pd.platform,
            contentTypes: pd.contentTypes.map(ct => ({
              name: ct.name,
              enabled: ct.enabled,
              price: ct.price,
              ...(isFileSharePlatform(pd.platform) ? { aspectRatio: ct.aspectRatio || undefined } : {}),
            }))
          }))),
      fileShareAccessEmail: this.hasFileSharePlatform ? this.fileShareAccessEmail.trim() : undefined,
      deliverables: this.isPhotographerCreator || this.isInvitingPhotographers
        ? this.selectedPhotographerDeliverables
        : this.getInfluencerDeliverables(),
      inviteInfluencerIds: this.selectedInfluencerIds.size > 0
        ? Array.from(this.selectedInfluencerIds).slice(0, this.inviteSelectionLimit === -1 ? this.selectedInfluencerIds.size : this.inviteSelectionLimit)
        : undefined,
      inviteRecipientIds: this.selectedInfluencerIds.size > 0
        ? Array.from(this.selectedInfluencerIds).slice(0, this.inviteSelectionLimit === -1 ? this.selectedInfluencerIds.size : this.inviteSelectionLimit)
        : undefined,
      inviteRecipientRole: this.isPhotographerCreator ? 'influencer' : (this.inviteRecipientRole === 'photographer' ? 'photographer' : 'influencer'),
      // Display names for the invite results dialog (the page strips this before saving).
      inviteRecipientNames: this.selectedRecipientNames(),
    };
  }

  /** id → display name for the currently selected recipients. */
  private selectedRecipientNames(): Record<string, string> {
    const names: Record<string, string> = {};
    for (const r of this.pinnedSelectedRecipients) {
      const id = this.getRecipientId(r);
      if (!id) continue;
      names[id] =
        this.getInviteRecipientName({ photographerId: r, recipientRole: this.inviteRecipientRole }) ||
        String(r?.fullName || r?.name || r?.username || '').trim();
    }
    return names;
  }

  private get campaignImagesFolder(): string {
    return this.isEdit && this.campaign?._id
      ? `campaigns/${this.campaign._id}/images`
      : 'campaigns/_pending/images';
  }

  private async uploadToCloudinary(file: File, folder = this.campaignImagesFolder): Promise<{ url: string; public_id: string }> {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('folder', folder);
    const res = await fetch(
      `${environment.apiBaseUrl}/auth/upload-image`,
      {
        method: 'POST',
        body: formData,
        // Lets the server accept this campaign's folder (anonymous uploads go to staging only).
        headers: this.session.getToken() ? { Authorization: `Bearer ${this.session.getToken()}` } : undefined,
      }
    );
    if (!res.ok) {
      throw new Error('Image upload failed');
    }
    const data = await res.json();
    const payload = data?.data || data || {};
    if ((payload.secure_url || payload.url) && payload.public_id) {
      return { url: payload.secure_url || payload.url, public_id: payload.public_id };
    }
    throw new Error('Image upload failed');
  }

  onCancel() {
    if (this.shouldPromptSaveDraft()) {
      this.confirmDialogTitle = 'Save Campaign as Draft?';
      this.confirmDialogMessage = 'You have unsaved campaign changes. Save as a draft so you can continue later?';
      this.confirmDialogConfirmText = 'Save as Draft';
      this.confirmDialogCancelText = 'Dismiss';
      this.confirmDialogVariant = 'primary';
      this.confirmDialogPurpose = 'save-draft-on-close';
      this.confirmDialogCallback = () => this.saveDraftWithoutValidation();
      this.confirmDialogOpen = true;
      this.cd.detectChanges();
    } else {
      this.cancel.emit();
    }
  }

  onConfirmDialogConfirm() {
    this.confirmDialogOpen = false;
    if (this.confirmDialogCallback) {
      this.confirmDialogCallback();
      this.confirmDialogCallback = null;
    }
    this.confirmDialogPurpose = null;
  }

  onConfirmDialogCancel() {
    const purpose = this.confirmDialogPurpose;
    this.confirmDialogOpen = false;
    this.confirmDialogCallback = null;
    this.confirmDialogPurpose = null;
    // If this was a save-draft prompt on close, discard changes and close now.
    if (purpose === 'save-draft-on-close') {
      this.cancel.emit();
    }
  }

  // (X) button: dismiss only this popup and let the user keep editing the campaign form.
  onConfirmDialogClose() {
    this.confirmDialogOpen = false;
    this.confirmDialogCallback = null;
    this.confirmDialogPurpose = null;
  }

  private shouldPromptSaveDraft(): boolean {
    if (!this.form) return false;
    if (this.form.dirty) return true;
    if (this.selectedFile) return true;
    if (this.imagePreview) return true;
    return false;
  }

  private saveDraftWithoutValidation() {
    if (this.saving || this.uploading || this.submitLocked) return;
    const v = this.form.value;
    const isOpenCampaign = this.f['campaignMode']?.value === 'tier_filtered_open';
    const originalStatus = String(this.campaign?.status || 'draft').toLowerCase();
    const keepPendingReview = this.isEdit && originalStatus === 'pending_review';
    const keepPending = this.isEdit && originalStatus === 'pending';
    const pricePerInfluencerPaise = v.pricePerInfluencer ? Math.round(Number(v.pricePerInfluencer) * 100) : 0;
    const payload: any = {
      ...v,
      pricePerInfluencer: pricePerInfluencerPaise,
      minInfluencers: Number(v.minInfluencers || 1),
      status: (isOpenCampaign || keepPendingReview)
        ? 'pending_review'
        : (keepPending ? 'pending' : originalStatus),
      deliverables: this.isPhotographerCreator
        ? this.selectedPhotographerDeliverables
        : this.getInfluencerDeliverables(),
    };
    payload.acceptanceDeadline = payload.acceptanceDeadline
      ? new Date(payload.acceptanceDeadline).toISOString()
      : undefined;
    this.sanitizeCampaignTypeFields(payload);
    payload.image = this.isEdit && this.campaign?.image ? this.campaign.image : undefined;
    this.uploading = false;
    this.toast.success('Campaign saved as draft. You can continue editing it later.');
    this.submitLocked = true;
    this.clearLocalDraft();
    this.save.emit(this.buildSavePayload(payload));
  }

  private showUploadFailureDialog() {
    this.confirmDialogTitle = 'Image Upload Failed';
    this.confirmDialogMessage = 'The image upload failed. Save this campaign as a draft so you can fix it later, or cancel to keep editing and remove/replace the image.';
    this.confirmDialogConfirmText = 'Save as Draft';
    this.confirmDialogCancelText = 'Keep Editing';
    this.confirmDialogVariant = 'warning';
    this.confirmDialogPurpose = 'upload-failure';
    this.confirmDialogCallback = () => this.handleImageUploadFailure();
    this.confirmDialogOpen = true;
    this.cd.detectChanges();
  }

  private handleImageUploadFailure() {
    if (this.saving || this.submitLocked) return;
    const v = this.form.value;
    const isOpenCampaign = this.f['campaignMode']?.value === 'tier_filtered_open';
    const originalStatus = String(this.campaign?.status || 'draft').toLowerCase();
    const keepPendingReview = this.isEdit && originalStatus === 'pending_review';
    const keepPending = this.isEdit && originalStatus === 'pending';
    const pricePerInfluencerPaise = v.pricePerInfluencer ? Math.round(Number(v.pricePerInfluencer) * 100) : 0;
    const payload: any = {
      ...v,
      pricePerInfluencer: pricePerInfluencerPaise,
      minInfluencers: Number(v.minInfluencers || 1),
      status: (isOpenCampaign || keepPendingReview)
        ? 'pending_review'
        : (keepPending ? 'pending' : originalStatus),
      deliverables: this.isPhotographerCreator
        ? this.selectedPhotographerDeliverables
        : this.getInfluencerDeliverables(),
    };
    payload.acceptanceDeadline = payload.acceptanceDeadline
      ? new Date(payload.acceptanceDeadline).toISOString()
      : undefined;
    this.sanitizeCampaignTypeFields(payload);
    payload.image = this.isEdit && this.campaign?.image ? this.campaign.image : undefined;
    this.uploading = false;
    this.toast.warning('Campaign saved as draft so you can fix the image later.');
    this.submitLocked = true;
    this.clearLocalDraft();
    this.save.emit(this.buildSavePayload(payload));
  }

  /** Holds an invite that is still in play (see invite-state.util for the re-invite rule). */
  isInfluencerInvited(inf: any): boolean {
    return recipientInviteState(this.campaignInvites, this.getRecipientId(inf)) === 'active';
  }

  /** Declined this campaign's invite — not re-invitable. */
  isInfluencerDeclined(inf: any): boolean {
    return recipientInviteState(this.campaignInvites, this.getRecipientId(inf)) === 'declined';
  }

  /** Only withdrawn/expired invites — can be selected and invited again. */
  isInfluencerPreviouslyWithdrawn(inf: any): boolean {
    return recipientInviteState(this.campaignInvites, this.getRecipientId(inf)) === 'withdrawn';
  }

  /** Maps a candidate's invite record (if any) to a status label/style for the card. */
  getInviteStatusBadge(inf: any): { label: string; cssClass: string } | null {
    // An active invite describes the creator best (a re-invite after a withdrawal).
    const invite = primaryInviteFor(this.campaignInvites, this.getRecipientId(inf));
    if (!invite) return null;
    const status = String(invite?.status || '').toLowerCase();
    if (status === 'declined') return { label: 'Declined', cssClass: 'bg-secondary' };
    if (status === 'withdrawn') return { label: 'Withdrawn', cssClass: 'bg-secondary' };
    if (status === 'disputed') {
      return { label: 'Disputed', cssClass: 'bg-danger' };
    }
    if (ACCEPTED_NOT_DISPUTED.includes(status)) {
      return { label: 'Accepted', cssClass: 'bg-success' };
    }
    return { label: 'Invited', cssClass: 'bg-success' };
  }

  /** Active-filter "clear just this one" suggestions for the step-3 empty state. */
  activeFilterClearSuggestions(): Array<{ label: string; clear: () => void }> {
    const suggestions: Array<{ label: string; clear: () => void }> = [];
    if (this.filterState || this.filterDistrict) {
      suggestions.push({
        label: 'Clear State / District',
        clear: () => {
          this.filterState = '';
          this.filterDistrict = '';
          this.inviteFilterDistricts = [];
          if (this.inviteRecipientRole !== 'photographer') this.fetchInfluencerInvitePage(true);
        },
      });
    }
    if (this.filterTier) {
      suggestions.push({ label: 'Clear Tier', clear: () => { this.filterTier = ''; } });
    }
    if (this.filterPlatform) {
      suggestions.push({ label: 'Clear Platform', clear: () => { this.filterPlatform = ''; } });
    }
    if (this.filterVerifiedOnly) {
      suggestions.push({ label: 'Clear Verified Only', clear: () => { this.filterVerifiedOnly = false; } });
    }
    return suggestions;
  }

  containsContactInfo(value: string | null | undefined): boolean {
    if (!value) return false;
    const patterns = [
      /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/,
      /\b\d{10}\b|\+?91[\s\-]?\d{10}/,
      /https?:\/\/\S+|www\.\S+/i,
      /\bwhatsapp\b|\bwa\.me\b|\bt\.me\b|\btelegram\b/i,
    ];
    return patterns.some(p => p.test(value));
  }
}
