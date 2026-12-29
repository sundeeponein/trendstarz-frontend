import { CommonModule, isPlatformBrowser } from '@angular/common';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Inject, OnInit, PLATFORM_ID } from '@angular/core';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { CampaignTypesTableComponent } from '../../shared/campaign-types-table/campaign-types-table.component';
import { FaqAccordionComponent } from '../../shared/components/faq-accordion/faq-accordion.component';
import { TRENDSTARZ_FAQ_ITEMS } from '../../shared/components/faq-accordion/faq-content.constants';
import { FREE_CAPABILITIES, Plan, PlanFeature, PlanLimit, PlansService, visiblePlanLimits } from '../../shared/plans.service';
import { publicPremiumPrice, PublicPrice } from './plans-pricing.util';

export type PlansRole = 'brand' | 'influencer' | 'photographer';
const ROLE_PARAM: Record<string, PlansRole> = { brands: 'brand', creators: 'influencer', photographers: 'photographer' };
const PARAM_FOR: Record<PlansRole, string> = { brand: 'brands', influencer: 'creators', photographer: 'photographers' };
const FAQ_QUESTIONS = [
  'What campaign types are there?',
  'Can Free brands run barter or location campaigns?',
  'Can Free creators accept barter or location invites?',
];

/**
 * Public Plans page (2026-12-28): Free vs Premium per role, the campaign types
 * table (no commission rates), without the payment step. Shows the standard price plus offers
 * open to everyone (discounts, standing bonus months); audience-targeted founder
 * bonuses stay on the logged-in Premium page.
 */
@Component({
  selector: 'app-plans',
  standalone: true,
  imports: [CommonModule, RouterModule, CampaignTypesTableComponent, FaqAccordionComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './plans.component.html',
  styleUrls: ['./plans.component.scss'],
})
export class PlansComponent implements OnInit {
  readonly roles: Array<{ key: PlansRole; label: string }> = [
    { key: 'brand', label: 'Brands' },
    { key: 'influencer', label: 'Creators' },
    { key: 'photographer', label: 'Photographers' },
  ];
  readonly durations = [
    { key: '1m' as const, label: '1 Month' },
    { key: '3m' as const, label: '3 Months' },
    { key: '1y' as const, label: '1 Year' },
  ];
  readonly faqs = TRENDSTARZ_FAQ_ITEMS.filter((f) => FAQ_QUESTIONS.includes(f.question));

  role: PlansRole = 'brand';
  duration: '1m' | '3m' | '1y' = '1y';
  plans: Plan[] = [];
  loading = true;
  userRole: string | null = null;

  constructor(
    private plansService: PlansService,
    private route: ActivatedRoute,
    private router: Router,
    private cdr: ChangeDetectorRef,
    @Inject(PLATFORM_ID) private platformId: object,
  ) {}

  ngOnInit(): void {
    if (isPlatformBrowser(this.platformId)) {
      try {
        const user = JSON.parse(localStorage.getItem('user') || 'null');
        this.userRole = user?.role ? String(user.role).toLowerCase() : null;
      } catch {
        this.userRole = null;
      }
    }
    const fromParam = ROLE_PARAM[String(this.route.snapshot.queryParamMap.get('for') || '')];
    const fromUser = this.userRole === 'brand' || this.userRole === 'photographer' ? this.userRole : this.userRole === 'influencer' ? 'influencer' : null;
    this.role = fromParam || (fromUser as PlansRole) || 'brand';
    this.loadPlans();
  }

  selectRole(role: PlansRole): void {
    if (role === this.role) return;
    this.role = role;
    void this.router.navigate([], { queryParams: { for: PARAM_FOR[role] }, replaceUrl: true });
    this.loadPlans();
  }

  private loadPlans(): void {
    this.loading = true;
    this.plans = [];
    const role = this.role;
    this.plansService.getActivePlans(role).subscribe((plans) => {
      if (role !== this.role) return;
      this.plans = plans;
      this.loading = false;
      this.cdr.markForCheck();
    });
  }

  get freePlan(): Plan | null {
    return this.plans.find((p) => p.price.monthly === 0) ?? null;
  }

  get premiumPlan(): Plan | null {
    return this.plans.find((p) => p.price.monthly > 0) ?? null;
  }

  get freeFeatures(): PlanFeature[] {
    return this.freePlan?.features?.length ? this.freePlan.features : FREE_CAPABILITIES.features;
  }

  get freeLimitsRaw(): PlanLimit[] {
    return this.freePlan?.limits?.length ? this.freePlan.limits : FREE_CAPABILITIES.limits;
  }

  get freeLimits(): PlanLimit[] {
    return visiblePlanLimits(this.freeLimitsRaw);
  }

  get premiumLimits(): PlanLimit[] {
    return visiblePlanLimits(this.premiumPlan?.limits);
  }

  get price(): PublicPrice | null {
    return this.premiumPlan ? publicPremiumPrice(this.premiumPlan, this.duration) : null;
  }

  get premiumTitle(): string {
    if (this.role === 'influencer') return 'Premium Creator Membership';
    return this.premiumPlan?.name || 'Premium';
  }

  get isLoggedIn(): boolean {
    return !!this.userRole;
  }

  /** Upgrade only on the tab matching the visitor's own account. */
  get canUpgradeHere(): boolean {
    return this.userRole === this.role;
  }

  get registerRoute(): string {
    return this.role === 'brand' ? '/register-brand' : this.role === 'photographer' ? '/register-photographer' : '/register-influencer';
  }
}
