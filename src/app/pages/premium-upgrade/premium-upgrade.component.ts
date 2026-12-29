// Helper for template to cast string to DurationType
// Helper for template to cast string to DurationType
type DurationType = '1m' | '3m' | '1y' | '';
export function toDurationType(val: string): DurationType {
  if (val === '1m' || val === '3m' || val === '1y' || val === '') return val as DurationType;
  return '';
}
import {
  Component,
  OnInit,
  OnDestroy,
  Inject,
  PLATFORM_ID,
  ChangeDetectorRef,
} from '@angular/core';
import { isPlatformBrowser, CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { FREE_CAPABILITIES, PlansService, Plan, PlanFeature, PlanLimit, visiblePlanLimits } from '../../shared/plans.service';
import { PaymentCheckoutComponent, BreakdownRow } from '../../shared/payment-checkout/payment-checkout.component';
import { MonetizationApiService } from '../../services/monetization-api.service';
import { ConfigService } from '../../shared/config.service';
import { matchesFounderOfferAudience } from '../../shared/founder-offer/founder-offer.util';
import { paymentAmountRupees } from '../../shared/payment-amount.util';
import { CampaignTypesTableComponent } from '../../shared/campaign-types-table/campaign-types-table.component';
import { campaignFeeNote as buildCampaignFeeNote } from '../../shared/campaign-types-table/campaign-types.util';




@Component({
  selector: 'app-premium-upgrade',
  standalone: true,
  imports: [CommonModule, FormsModule, PaymentCheckoutComponent, CampaignTypesTableComponent],
  templateUrl: './premium-upgrade.component.html',
  styleUrls: ['./premium-upgrade.component.scss'],
})
export class PremiumUpgradeComponent implements OnInit, OnDestroy {
      // --- ₹ Savings for UI ---
    selectedDuration: any = null;
    selectedRole: string = 'influencer';
    upgrading = false;
    processingRazorpay = false;
    upgradeError = '';
    upiCopied = false;
    upiRef: string = '';
    couponCode: string = '';
    couponApplied = false;
    couponError = '';
    discountAmount = 0;
    planDiscountPercent = 0;
    /** Admin-configured standing bonus months for the selected duration (e.g. "pay 1 month, get 2"), granted to every purchase of this cycle. */
    bonusMonths = 0;
    /** Extra Founder Offer bonus months, stacked on top of bonusMonths above — only shown if this user still matches the audience checkboxes. */
    founderBonusMonths = 0;
    /** This user's registration date, used only to preview Founder Offer eligibility — the backend re-checks independently at payment approval. */
    registeredAt: string | Date | null = null;
    myPayments: any[] = [];
    discountLabel?: string;

    // Admin-configured gateway mode + actual key-presence on the server.
    paymentGatewayMode: 'manual' | 'razorpay_fallback' | 'razorpay_only' = 'razorpay_fallback';
    razorpayConfigured = false;
    paymentMethodTab: 'razorpay' | 'manual' = 'razorpay';

    // Razorpay can never be shown if the server has no keys configured, regardless
    // of the admin setting — avoids rendering a button that would just error out.
    get effectiveGatewayMode(): 'manual' | 'razorpay_fallback' | 'razorpay_only' {
      return this.razorpayConfigured ? this.paymentGatewayMode : 'manual';
    }

    selectPaymentMethodTab(tab: 'razorpay' | 'manual') {
      this.paymentMethodTab = tab;
    }

    getPaymentDisplayAmount(payment: any): number {
      return paymentAmountRupees(payment);
    }
    readonly upiId = 'trendstarzin@kotak';
    readonly isProduction = environment.production;

    readonly durations = [
      { key: '1m', label: '1 Month', sublabel: '', priceKey: 'monthly' },
      { key: '3m', label: '3 Months', sublabel: 'Save 10%', priceKey: 'monthly3' },
      { key: '1y', label: '1 Year', sublabel: 'Best value', priceKey: 'yearly' },
    ];
    selectedDurationKey: string = '1m';

    get monthSavings(): number {
      return (this.selectedPlan?.price.monthly ?? 0) * 1 - (this.selectedPlan?.price.monthly ?? 0);
    }
    get quarterlySavings(): number {
      return (this.selectedPlan?.price.monthly ?? 0) * 3 - (this.selectedPlan?.price.quarterly ?? 0);
    }
    get yearlySavings(): number {
      return (this.selectedPlan?.price.monthly ?? 0) * 12 - (this.selectedPlan?.price.yearly ?? 0);
    }

    constructor(
      private http: HttpClient,
      private router: Router,
      private cdr: ChangeDetectorRef,
      private plansService: PlansService,
      private monetizationApi: MonetizationApiService,
      private configService: ConfigService,
      @Inject(PLATFORM_ID) private platformId: object,
    ) {}

    ngOnInit(): void {
      this.loadMyPayments();
      this.loadMyRegistration();
      this.configService.getAppSettings().subscribe(settings => {
        this.paymentGatewayMode = settings.paymentGatewayMode;
        this.razorpayConfigured = settings.razorpayConfigured;
        this.campaignFeeNote = buildCampaignFeeNote(settings);
        this.paymentMethodTab = this.effectiveGatewayMode === 'manual' ? 'manual' : 'razorpay';
        this.cdr.markForCheck();
      });
      // Set selectedRole based on logged-in user
      const user = this.getCurrentUser();
      if (user?.role === 'brand') {
        this.selectedRole = 'brand';
      } else if (user?.role === 'photographer') {
        this.selectedRole = 'photographer';
      } else {
        this.selectedRole = 'influencer';
      }
      // Fetch plans from API
      this.plansService.getActivePlans(this.selectedRole).subscribe((plans: Plan[]) => {
        this.plans = plans;
        const paidPlan = plans.find(p => p.price.monthly > 0) ?? plans[0];
        if (paidPlan) {
          this.selectedPlan = paidPlan;
          this.selectedDurationKey = '1m';
          this.updateDuration();
          this.applyPlanDiscount();
        }
        this.cdr.detectChanges();
      });
    }
  step: 'plan' | 'payment' | 'success' = 'plan';
  paymentTab: 'upi' | 'qr' = 'upi';
  plans: Plan[] = [];
  selectedPlan: Plan | null = null;

  get freePlan(): Plan | null {
    return this.plans.find(plan => plan.price.monthly === 0) ?? null;
  }

  get paidPlans(): Plan[] {
    return this.plans.filter(plan => plan.price.monthly > 0);
  }

  get displayPaidPlan(): Plan | null {
    if (this.selectedPlan?.price.monthly && this.selectedPlan.price.monthly > 0) {
      return this.selectedPlan;
    }
    return this.paidPlans[0] ?? this.selectedPlan ?? null;
  }

  get roleDisplayName(): string {
    if (this.selectedRole === 'brand') return 'Brand';
    if (this.selectedRole === 'photographer') return 'Photographer';
    return 'Creator';
  }

  get freePlanName(): string {
    const type = this.selectedRole === 'photographer'
      ? 'Photographer'
      : this.selectedRole === 'brand'
        ? 'Brand'
        : 'Creator';
    return `${type} Free`;
  }

  get proPlanName(): string {
    const type = this.selectedRole === 'photographer'
      ? 'Photographer'
      : this.selectedRole === 'brand'
        ? 'Brand'
        : 'Creator';
    return `${type} Pro`;
  }

  get freeFeatures(): PlanFeature[] {
    return this.freePlan?.features?.length
      ? this.freePlan.features
      : [
          { key: 'publicProfile', label: `Public ${this.roleDisplayName.toLowerCase()} profile`, value: true },
          ...FREE_CAPABILITIES.features,
        ];
  }

  get freeLimits(): PlanLimit[] {
    return visiblePlanLimits(
      this.freePlan?.limits?.length ? this.freePlan.limits : FREE_CAPABILITIES.limits,
    );
  }

  get paidFeatures(): PlanFeature[] {
    const plan = this.displayPaidPlan;
    if (!plan?.features?.length) return [];
    return plan.features;
  }

  get paidLimits(): PlanLimit[] {
    return visiblePlanLimits(this.displayPaidPlan?.limits);
  }

  /** Free limits when no Free plan is configured (campaign types table). */
  readonly freeCapabilityLimits = FREE_CAPABILITIES.limits;
  /** Line under the campaign types table (commission and any barter / location fee). */
  campaignFeeNote = buildCampaignFeeNote(null);

  get freeImageRetentionDays(): number {
    return this.freePlan?.policies?.imageRetentionDaysAfterExpiry
      ?? FREE_CAPABILITIES.policies.imageRetentionDaysAfterExpiry;
  }

  get selectedDurationPrice(): number {
    return this.selectedDuration?.price ?? this.displayPaidPlan?.price.monthly ?? 0;
  }

  get durationPeriodLabel(): string {
    if (this.selectedDurationKey === '3m') return '3mo';
    if (this.selectedDurationKey === '1y') return 'yr';
    return 'mo';
  }

  /** Influencers buy the "Premium Creator Membership"; other roles keep their plan name. */
  get isCreatorMembership(): boolean {
    return this.selectedRole === 'influencer';
  }

  /** Full product name for the order bar, checkout chip and UPI note. */
  get paidPlanTitle(): string {
    if (this.isCreatorMembership) return 'Premium Creator Membership';
    return (this.selectedPlan?.name || this.proPlanName) + ' Premium';
  }

  /** "10 Nov" while the price offer has an admin end date (sent as 23:59 IST of that day). */
  get offerEndsLabel(): string {
    const raw = this.displayPaidPlan?.founderOfferEndsAt;
    if (!raw || this.planDiscountPercent <= 0 || this.couponApplied) return '';
    const endsAt = new Date(raw);
    if (!Number.isFinite(endsAt.getTime()) || endsAt.getTime() < Date.now()) return '';
    return endsAt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
  }

  get bestOfferLabel(): string {
    if (this.discountLabel) return this.discountLabel;
    if (this.planDiscountPercent > 0) return 'Limited Time Offer';
    if (this.bonusMonths > 0 || this.founderBonusMonths > 0) return 'Bonus Duration Offer';
    return 'Limited Time Offer';
  }

  // Select a plan and duration
  selectPlan(plan: Plan, duration: any) {
    this.selectedPlan = plan;
    this.selectedDuration = duration;
  }

  // Select a plan card (called from template click)
  selectPlanCard(plan: Plan) {
    this.selectedPlan = plan;
    this.selectedDurationKey = '1m';
    this.updateDuration();
    this.resetCoupon();
    this.applyPlanDiscount();
  }

  // Select a duration key (1m, 3m, 1y)
  selectDuration(key: string) {
    this.selectedDurationKey = key;
    this.updateDuration();
    this.resetCoupon();
    this.applyPlanDiscount();
  }

  updateDuration() {
    const plan = this.selectedPlan;
    if (!plan) return;
    // Map duration key to price and offer
    let price = 0;
    let label = '';
    let offerKey = '';
    let bonusKey = '';
    let founderBonusKey = '';
    let baseMonths = 1;
    if (this.selectedDurationKey === '1y') {
      price = plan.price.yearly;
      label = 'Yearly';
      offerKey = 'discountYearly';
      bonusKey = 'bonusMonthsYearly';
      founderBonusKey = 'founderBonusMonthsYearly';
      baseMonths = 12;
    } else if (this.selectedDurationKey === '3m') {
      price = plan.price.quarterly;
      label = '3 Months';
      offerKey = 'discountQuarterly';
      bonusKey = 'bonusMonthsQuarterly';
      founderBonusKey = 'founderBonusMonthsQuarterly';
      baseMonths = 3;
    } else {
      price = plan.price.monthly;
      label = 'Monthly';
      offerKey = 'discountMonthly';
      bonusKey = 'bonusMonthsMonthly';
      founderBonusKey = 'founderBonusMonthsMonthly';
      baseMonths = 1;
    }
    this.selectedDuration = { key: this.selectedDurationKey, label, price };
    this.baseMonths = baseMonths;

    // Find admin-configured discount for this duration
    let discountPercent = 0;
    let bonusMonths = 0;
    let founderBonusMonths = 0;
    if (plan.offers && Array.isArray(plan.offers)) {
      // Look for a matching offer key (e.g., discountMonthly, discountQuarterly, discountYearly)
      const offer = plan.offers.find((o: any) => o.key === offerKey);
      if (offer && offer.value > 0) {
        discountPercent = offer.value;
      }
      const bonus = plan.offers.find((o: any) => o.key === bonusKey);
      if (bonus && bonus.value > 0) {
        bonusMonths = bonus.value;
      }
      // Founder Offer bonus stacks on top of the standing bonus above, but only
      // for users who still match the audience checkboxes — the backend
      // re-checks this independently at payment-approval time.
      if (matchesFounderOfferAudience(plan, this.registeredAt)) {
        const founderBonus = plan.offers.find((o: any) => o.key === founderBonusKey);
        if (founderBonus && founderBonus.value > 0) {
          founderBonusMonths = founderBonus.value;
        }
      }
    }
    // Store the discount percent for use in calculation
    this.planDiscountPercent = discountPercent;
    this.bonusMonths = bonusMonths;
    this.founderBonusMonths = founderBonusMonths;
    this.applyPlanDiscount();
  }

  /** Months actually paid for at the selected duration (1/3/12), before any bonus. */
  baseMonths = 1;

  get totalMonths(): number {
    return this.baseMonths + this.bonusMonths + this.founderBonusMonths;
  }

  applyPlanDiscount() {
    // planDiscountPercent is already set by updateDuration() for the currently
    // selected duration (discountMonthly/discountQuarterly/discountYearly).
    this.discountLabel = this.selectedPlan?.discountLabel || '';
    if (this.couponApplied) return;
    this.discountAmount = Math.round((this.selectedDuration?.price ?? 0) * (this.planDiscountPercent / 100));
  }

  get finalPrice(): number {
    return Math.max(0, (this.selectedDuration?.price ?? 0)  - this.discountAmount);
  }

  // Breakdown rows for shared <app-payment-checkout>
  get paymentBreakdown(): BreakdownRow[] {
    const dur = this.selectedDuration;
    if (!dur) return [];
    const rows: BreakdownRow[] = [
      { label: this.selectedPlan?.name + ' · ' + (dur.label || ''), value: '₹' + dur.price },
    ];
    if (this.discountAmount > 0) {
      const label = this.couponApplied
        ? 'Coupon discount'
        : (this.discountLabel || `Discount (${this.planDiscountPercent}%)`);
      rows.push({ label, value: '− ₹' + this.discountAmount, free: true });
    }
    if (this.bonusMonths > 0) {
      rows.push({ label: 'Bonus duration', value: `+${this.bonusMonths} month${this.bonusMonths > 1 ? 's' : ''} free`, free: true });
    }
    if (this.founderBonusMonths > 0) {
      rows.push({ label: 'Founder Offer bonus', value: `+${this.founderBonusMonths} month${this.founderBonusMonths > 1 ? 's' : ''} free`, free: true });
    }
    rows.push({ label: 'Total', value: '₹' + this.finalPrice, strong: true });
    return rows;
  }

  get paymentTransactionNote(): string {
    return this.paidPlanTitle;
  }

  getContactVisibilityLabel(plan: Plan): string {
    const featureKey = plan.userType === 'BRAND' ? 'viewContactDetails' : 'contactVisibility';
    const feature = plan.features?.find(f => f.key === featureKey);
    if (!feature?.value) {
      return 'Contact details hidden';
    }
    return plan.userType === 'BRAND'
      ? 'Unlock influencer contact details (per invite)'
      : 'Contact details visible to brands';
  }

  applyCoupon() {
    this.couponError = '';
    // Same rule as checkout: coupons only when no offer discount is running.
    if (this.planDiscountPercent > 0) {
      this.couponError = "Coupons can't be used while an offer is running.";
      return;
    }
    // Simple coupon: TRENDSTARZ10 = 10% off
    const code = this.couponCode.trim().toUpperCase();
    if (code === 'TRENDSTARZ10') {
      this.discountAmount = Math.round((this.selectedDuration?.price ?? 0) * 0.1);
      this.couponApplied = true;
    } else if (code === 'TRENDSTARZ20') {
      this.discountAmount = Math.round((this.selectedDuration?.price ?? 0) * 0.2);
      this.couponApplied = true;
    } else {
      this.couponError = 'Invalid or expired coupon code.';
      this.couponApplied = false;
      // Re-apply plan discount if coupon is removed
      this.applyPlanDiscount();
    }
  }

  resetCoupon() {
    this.couponCode = '';
    this.couponApplied = false;
    this.couponError = '';
    this.applyPlanDiscount();
  }


  private loadMyRegistration() {
    const token = this.getToken();
    if (!token) return;
    const headers = new HttpHeaders({ Authorization: `Bearer ${token}` });
    this.http.get(`${environment.apiBaseUrl}/auth/me/registration`, { headers }).subscribe({
      next: (res: any) => {
        this.registeredAt = res?.firstRegisteredAt || null;
        this.updateDuration();
      },
      error: () => { this.registeredAt = null; },
    });
  }

  loadMyPayments() {
    const token = this.getToken();
    if (!token) return;
    const headers = new HttpHeaders({ Authorization: `Bearer ${token}` });
    this.http.get(`${environment.apiBaseUrl}/payment/my`, { headers }).subscribe({
      next: (res: any) => {
        this.myPayments = Array.isArray(res?.payments) ? res.payments : [];
        this.cdr.detectChanges();
      },
      error: () => {
        this.myPayments = [];
      },
    });
  }

  ngOnDestroy() {
    // Cleanup if needed
  }



  public get upiQrUrl(): string {
    const plan = this.selectedPlan;
    if (!plan || !this.selectedDuration) return '';
    // Use finalPrice for QR
    const upiString = `upi://pay?pa=${this.upiId}&pn=TrendstarZ&am=${this.finalPrice}&cu=INR&tn=${encodeURIComponent(plan.name + ' Premium')}`;
    return `https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(upiString)}`;
  }




  // Returns the CTA label for the upgrade button
  public getCtaLabel(): string {
    if (!this.selectedPlan || !this.selectedDuration) return 'Proceed to Payment →';
    if (this.selectedDuration.price === 0) return 'Continue with Free Plan →';
    return `Proceed to Payment →`;
  }

  public goToPayment() {
    if (!this.selectedDuration) {
      this.upgradeError = 'Please select a plan to continue.';
      return;
    }
    this.upgradeError = '';
    this.upiRef = '';
    this.step = 'payment';
    this.paymentTab = 'upi'; // ← Start with UPI tab
  }

  public setTab(tab: 'upi' | 'qr') {
    this.paymentTab = tab;
    this.upgradeError = '';
  }

  // ─── UPI / QR manual fallback ─────────────────────────────────────────────
  public payByUpi() {
    if (!this.upiRef.trim()) {
      this.upgradeError = 'Please enter the UPI Transaction ID after completing payment.';
      return;
    }
    this.upgrading = true;
    this.upgradeError = '';
    this.recordUpiPayment();
  }

  public copyUpiId() {
    if (isPlatformBrowser(this.platformId)) {
      navigator.clipboard.writeText(this.upiId).then(() => {
        this.upiCopied = true;
        setTimeout(() => (this.upiCopied = false), 2000);
      });
    }
  }

  private recordUpiPayment() {
    const token = this.getToken();
    if (!token) { this.upgradeError = 'Not logged in.'; this.upgrading = false; return; }
    const user = this.getCurrentUser();
    const userType = user?.role === 'brand'
      ? 'Brand'
      : user?.role === 'photographer'
        ? 'Photographer'
        : 'Influencer';
    const headers = new HttpHeaders({ Authorization: `Bearer ${token}` });
    this.http
      .post(
        `${environment.apiBaseUrl}/payment`,
        {
          transactionId: this.upiRef.trim(),
          premiumDuration: this.selectedDuration?.key ?? this.selectedDuration,
          userType,
          paymentMethod: this.paymentTab,
          couponCode: this.couponApplied ? this.couponCode.trim().toUpperCase() : undefined,
          finalAmount: this.finalPrice,
        },
        { headers },
      )
      .subscribe({
        next: () => this.onSuccess(),
        error: (err) => {
          this.upgrading = false;
          this.upgradeError = err?.error?.message || 'Failed to record payment. Please try again.';
          this.cdr.detectChanges();
        },
      });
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

  async payByRazorpay() {
    if (!this.selectedPlan) {
      this.upgradeError = 'Please select a plan first.';
      return;
    }
    this.processingRazorpay = true;
    this.upgradeError = '';
    try {
      const billingCycle =
        this.selectedDurationKey === '1y'
          ? 'yearly'
          : this.selectedDurationKey === '3m'
            ? 'quarterly'
            : 'monthly';
      const orderRes = await firstValueFrom(
        this.monetizationApi.createSubscriptionOrder(
          String((this.selectedPlan as any)?._id || ''),
          billingCycle,
          this.finalPrice,
          this.couponApplied ? this.couponCode.trim().toUpperCase() : undefined,
        ),
      );
      const order = orderRes?.order;
      if (!order?.orderId || !order?.keyId) {
        this.upgradeError = 'Failed to initialize Razorpay order.';
        return;
      }

      const loaded = await this.ensureRazorpayLoaded();
      if (!loaded) {
        this.upgradeError = 'Failed to load Razorpay checkout.';
        return;
      }

      await new Promise<void>((resolve, reject) => {
        const rz = new (window as any).Razorpay({
          key: order.keyId,
          amount: order.amount,
          currency: order.currency || 'INR',
          name: 'TrendstarZ',
          description: 'Premium subscription',
          order_id: order.orderId,
          handler: async (resp: any) => {
            try {
              await firstValueFrom(
                this.monetizationApi.verifyRazorpayPayment({
                  orderId: resp?.razorpay_order_id,
                  paymentId: resp?.razorpay_payment_id,
                  signature: resp?.razorpay_signature,
                  paymentType: 'subscription',
                }),
              );
              this.onSuccess();
              resolve();
            } catch (e: any) {
              reject(new Error(e?.error?.message || 'Payment verification failed'));
            }
          },
          modal: {
            ondismiss: () => reject(new Error('Payment cancelled.')),
          },
          theme: { color: '#f59e0b' },
        });
        rz.open();
      });
    } catch (err: any) {
      this.upgradeError = err?.message || err?.error?.message || 'Razorpay payment failed. Please use manual UPI.';
    } finally {
      this.processingRazorpay = false;
      this.cdr.detectChanges();
    }
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────
  private onSuccess() {
    this.upgrading = false;
    this.step = 'success';
    this.cdr.detectChanges();
    // Show a toast/snackbar for instant feedback
    if (isPlatformBrowser(this.platformId)) {
      const toast = document.createElement('div');
      toast.innerText = 'Payment recorded! Pending admin approval.';
      toast.style.position = 'fixed';
      toast.style.bottom = '32px';
      toast.style.left = '50%';
      toast.style.transform = 'translateX(-50%)';
      toast.style.background = '#323232';
      toast.style.color = '#fff';
      toast.style.padding = '16px 32px';
      toast.style.borderRadius = '8px';
      toast.style.fontSize = '1.1rem';
      toast.style.zIndex = '9999';
      toast.style.boxShadow = '0 2px 8px rgba(0,0,0,0.15)';
      document.body.appendChild(toast);
      setTimeout(() => toast.remove(), 4000);
    }
    // Delay redirect to profile for 7 seconds
    setTimeout(() => this.goToProfile(), 7000);
  }

  private getToken(): string | null {
    if (!isPlatformBrowser(this.platformId)) return null;
    return localStorage.getItem('token') || sessionStorage.getItem('token');
  }

  private getCurrentUser(): any {
    try {
      return JSON.parse(localStorage.getItem('user') || '{}');
    } catch { return {}; }
  }

  public goToProfile() {
    if (!isPlatformBrowser(this.platformId)) return;
    const user = this.getCurrentUser();
    if (user?.role === 'brand') {
      this.router.navigate(['/brand-profile']);
      return;
    }
    if (user?.role === 'photographer') {
      this.router.navigate(['/photographer-profile']);
      return;
    }
    this.router.navigate(['/influencer-profile']);
  }
}
