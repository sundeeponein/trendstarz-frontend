import { Component, signal, OnInit, PLATFORM_ID, Inject, inject, Injector } from '@angular/core';
import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { NavigationEnd, RouterOutlet, Router } from '@angular/router';
import { Meta, Title } from '@angular/platform-browser';
import { SwUpdate, VersionReadyEvent } from '@angular/service-worker';
import { filter } from 'rxjs';
import { SessionService } from './core/session.service';
import { WarmupService } from './core/warmup.service';
import { PushNotificationService } from './core/push-notification.service';
import { AnalyticsService } from './core/analytics.service';
import { ConfigService } from './shared/config.service';
import { ToastHostComponent } from './shared/toast/toast-host.component';
import { TierInfoModalComponent } from './shared/components/tier-info-modal/tier-info-modal.component';
import { FlowHelpModalComponent } from './shared/components/flow-help-modal/flow-help-modal.component';
import { FlowHelpModalService } from './shared/components/flow-help-modal/flow-help-modal.service';
import { PwaInstallBannerComponent } from './shared/pwa-install-banner/pwa-install-banner.component';
import { ResetPasswordModalComponent } from './shared/components/reset-password-modal/reset-password-modal.component';
import { TermsConsentModalComponent } from './shared/components/terms-consent-modal/terms-consent-modal.component';
import { ToastService } from './shared/toast/toast.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, ToastHostComponent, TierInfoModalComponent, FlowHelpModalComponent, PwaInstallBannerComponent, ResetPasswordModalComponent, TermsConsentModalComponent],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App implements OnInit {
  protected readonly title = signal('TrendStarz');
  private readonly injector = inject(Injector);
  private lastPushSubscriptionKey: string | null = null;
  private lastSessionOpenedPing = 0;
  private readonly toast = inject(ToastService);
  /** Read by the template: the help modal is only loaded once it is opened. */
  protected readonly flowHelp = inject(FlowHelpModalService);
  /** Logged in with an admin-issued temporary password → must choose a new one before using the app. */
  mustChangePassword = false;
  /** Account made before the sign-up consent checkbox → asked once to agree (server decides). */
  consentNeeded = false;

  constructor(
    private session: SessionService,
    private router: Router,
    private warmup: WarmupService,
    private pushService: PushNotificationService,
    private analytics: AnalyticsService,
    private config: ConfigService,
    private titleService: Title,
    private meta: Meta,
    private swUpdate: SwUpdate,
    @Inject(DOCUMENT) private document: Document,
    @Inject(PLATFORM_ID) private platformId: object,
  ) {}

  onConsentAccepted(): void {
    this.consentNeeded = false;
    this.toast.success('Thanks — you can carry on.');
  }

  async onConsentLogout(): Promise<void> {
    this.consentNeeded = false;
    try { await this.pushService.detachFromAccount(); } catch { /* optional */ }
    this.session.clearSession();
    this.router.navigate(['/']);
  }

  onTemporaryPasswordChanged(): void {
    const user = this.session.getUser();
    if (user) this.session.setUser({ ...user, mustChangePassword: false });
    this.mustChangePassword = false;
    this.toast.success('Password changed. Use your new password from now on.');
  }

  ngOnInit() {
    this.session.loadUserFromStorage();
    this.setupSeo();
    this.setupAnalyticsTracking();

    if (isPlatformBrowser(this.platformId)) {
      this.loadScoreThresholds();
      this.setupServiceWorkerUpdates();
      this.markOpenedWhenVisible();
      this.session.user$.subscribe((user) => {
        this.mustChangePassword = !!(user as any)?.mustChangePassword;
        if (!user) {
          this.lastPushSubscriptionKey = null;
          this.consentNeeded = false;
          return;
        }

        this.markSessionOpened();
        const role = this.normalizeRole((user as any).role);
        const identity = String((user as any).id || (user as any)._id || (user as any).email || role);
        const key = `${role}:${identity}`;
        if (this.lastPushSubscriptionKey === key) return;
        this.lastPushSubscriptionKey = key;

        if (this.pushService.localPreference !== 'disabled') {
          // Defer slightly so login/navigation settles before asking notification permission.
          setTimeout(() => this._initPush(role), 1200);
        }
      });

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') this.markOpenedWhenVisible();
      });
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && this.session.getUser()) {
          this.markSessionOpened();
        }
      });
    }
  }

  private markSessionOpened(): void {
    const now = Date.now();
    if (now - this.lastSessionOpenedPing < 10 * 60 * 1000) return;
    this.lastSessionOpenedPing = now;
    this.config.markSessionOpened().subscribe({
      next: (res) => {
        const user = this.session.getUser();
        if (user && res?.consentNeeded === true) this.consentNeeded = true;
        if (!user || !res?.lastOpenedAt) return;
        this.session.setUser({ ...user, lastOpenedAt: res.lastOpenedAt });
      },
      error: () => {},
    });
  }

  /** Live admin badge thresholds + weights, so every TrendScore label and breakdown matches the backend. */
  // Loaded on demand (dynamic import) so the TrendScore services stay out of the initial bundle.
  private async loadScoreThresholds(): Promise<void> {
    try {
      const [{ CollaborationScoreApiService }, { CollaborationScoreUiUtilsService }] = await Promise.all([
        import('./services/collaboration-score-api.service'),
        import('./services/collaboration-score-ui-utils.service'),
      ]);
      const scoreApi = this.injector.get(CollaborationScoreApiService);
      const scoreUi = this.injector.get(CollaborationScoreUiUtilsService);
      scoreApi.getPlatformFlags().subscribe({
        next: (flags) => {
          scoreUi.setThresholds(flags?.scoreThresholds);
          scoreUi.setWeights(flags?.scoreWeights);
        },
        error: () => {}, // keep the defaults
      });
    } catch {
      // keep the defaults
    }
  }

  private markOpenedWhenVisible(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    if (this.document.visibilityState !== 'visible') return;
    if (!this.session.getUser()) return;
    this.markSessionOpened();
  }

  // The service worker (ngsw-worker.js) prefetch-caches JS/CSS chunks
  // (ngsw-config.json's "app" assetGroup) so the app works offline — but with
  // no update handling, an already-open tab keeps running whatever bundle it
  // first loaded, forever: reloading, hard-refreshing, or even a stale-tab
  // race can silently re-render OLD component code against fresh API data,
  // which is exactly what caused the Collaboration Score Settings page to
  // appear to "revert" saved values after every deploy. Reloading as soon as
  // a new version installs guarantees every tab is always running the
  // version that was actually just deployed.
  //
  // Tabs left open also check every 30 minutes and when brought back into view.
  // A version found later is applied at the next page change or while the tab is
  // hidden — never mid-form, where a reload would lose what the user typed.
  private setupServiceWorkerUpdates(): void {
    if (!this.swUpdate.isEnabled) return;
    const startedAt = Date.now();
    let pending = false;
    const reload = () => this.swUpdate.activateUpdate().then(() => this.document.location.reload());

    this.swUpdate.versionUpdates
      .pipe(filter((evt): evt is VersionReadyEvent => evt.type === 'VERSION_READY'))
      .subscribe(() => {
        if (Date.now() - startedAt < 15000 || this.document.visibilityState === 'hidden') reload();
        else pending = true;
      });
    this.router.events
      .pipe(filter((event) => event instanceof NavigationEnd))
      .subscribe(() => {
        if (pending) reload();
      });

    const check = () => this.swUpdate.checkForUpdate().catch(() => {});
    this.document.addEventListener('visibilitychange', () => {
      if (this.document.visibilityState === 'hidden' && pending) reload();
      else if (this.document.visibilityState === 'visible') check();
    });
    setInterval(check, 30 * 60 * 1000);
    check();
  }

  private setupAnalyticsTracking(): void {
    const getCurrentPath = () => this.router.url || '/';

    // Track initial app load pageview.
    this.analytics.trackPageView(getCurrentPath());

    this.router.events
      .pipe(filter((event) => event instanceof NavigationEnd))
      .subscribe(() => {
        this.analytics.trackPageView(getCurrentPath());
      });
  }

  private setupSeo(): void {
    this.applySeoForUrl(this.router.url || '/');
    this.router.events
      .pipe(filter((event) => event instanceof NavigationEnd))
      .subscribe(() => this.applySeoForUrl(this.router.url || '/'));
  }

  private applySeoForUrl(url: string): void {
    const normalizedPath = this.normalizePath(url);
    const seo = this.getSeoForPath(normalizedPath);
    const canonicalUrl = `https://trendstarz.in${normalizedPath}`;

    this.titleService.setTitle(seo.title);
    this.meta.updateTag({ name: 'description', content: seo.description });
    this.meta.updateTag({ name: 'robots', content: seo.robots || 'index, follow' });
    this.meta.updateTag({ property: 'og:type', content: 'website' });
    this.meta.updateTag({ property: 'og:site_name', content: 'TrendStarz' });
    this.meta.updateTag({ property: 'og:title', content: seo.ogTitle || seo.title });
    this.meta.updateTag({ property: 'og:description', content: seo.ogDescription || seo.description });
    this.meta.updateTag({ property: 'og:url', content: canonicalUrl });
    this.meta.updateTag({ name: 'twitter:card', content: 'summary_large_image' });
    this.meta.updateTag({ name: 'twitter:title', content: seo.ogTitle || seo.title });
    this.meta.updateTag({ name: 'twitter:description', content: seo.ogDescription || seo.description });
    this.updateCanonical(canonicalUrl);
  }

  private normalizePath(url: string): string {
    const withoutQuery = String(url || '/').split('?')[0].split('#')[0] || '/';
    if (withoutQuery === '/') return '/';
    return withoutQuery.endsWith('/') ? withoutQuery.slice(0, -1) : withoutQuery;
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

  private getSeoForPath(path: string): {
    title: string;
    description: string;
    ogTitle?: string;
    ogDescription?: string;
    robots?: string;
  } {
    const map: Record<string, { title: string; description: string; robots?: string }> = {
      '/': {
        title: 'TrendStarz - Connect Brands & Influencers in India',
        description: 'TrendStarz helps brands collaborate with influencers across Instagram, YouTube and more in India.',
      },
      '/welcome': {
        title: 'TrendStarz - Connect Brands & Influencers in India',
        description: 'TrendStarz helps brands collaborate with influencers across Instagram, YouTube and more in India.',
      },
      '/search': {
        title: 'Search Influencers & Brands | TrendStarz',
        description: 'Discover influencers and brands on TrendStarz by category, platform, and audience fit.',
      },
      '/plans': {
        title: 'Plans for Brands & Creators | TrendStarz',
        description: 'Compare TrendStarz Free and Premium: campaign types (paid, product, barter, location visit), limits and fees for brands, influencers and photographers.',
      },
      '/faqs': {
        title: 'Frequently Asked Questions | TrendStarz',
        description: 'Search answers about TrendStarz accounts, campaigns, payments, and future features.',
      },
      '/features': {
        title: 'How TrendStarz Works for Brands & Influencers',
        description: 'See how TrendStarz helps influencers and brands collaborate with transparent workflows.',
      },
      '/how-it-works': {
        title: 'How TrendStarz Works for Brands & Influencers',
        description: 'See how TrendStarz helps influencers and brands collaborate with transparent workflows.',
      },
      '/how-it-works/influencers': {
        title: 'How TrendStarz Works for Influencers',
        description: 'Learn how influencers can build profiles, set rates, and get discovered by brands.',
      },
      '/how-it-works/brands': {
        title: 'How TrendStarz Works for Brands',
        description: 'Learn how brands can find verified creators and run campaigns with confidence.',
      },
      '/how-it-works/photographers': {
        title: 'How TrendStarz Works for Photographers',
        description: 'Learn how photographers can receive campaign requests, confirm deliverables, and complete shoots on TrendStarz.',
      },
      '/features/influencers': {
        title: 'How TrendStarz Works for Influencers',
        description: 'Learn how influencers can build profiles, set rates, and get discovered by brands.',
      },
      '/features/brands': {
        title: 'How TrendStarz Works for Brands',
        description: 'Learn how brands can find verified creators and run campaigns with confidence.',
      },
      '/features/photographers': {
        title: 'How TrendStarz Works for Photographers',
        description: 'Learn how photographers can receive campaign requests, confirm deliverables, and complete shoots on TrendStarz.',
      },
      '/register-influencer': {
        title: 'Influencer Registration | TrendStarz',
        description: 'Join TrendStarz as an influencer and create your profile to collaborate with brands.',
      },
      '/register-brand': {
        title: 'Brand Registration | TrendStarz',
        description: 'Join TrendStarz as a brand and discover verified influencers for your campaigns.',
      },
      '/register-photographer': {
        title: 'Photographer Registration | TrendStarz',
        description: 'Join TrendStarz as a photographer and create your profile to find campaign opportunities with brands and creators.',
      },
      '/auth/login': {
        title: 'Login | TrendStarz',
        description: 'Login to your TrendStarz account to manage your profile and campaigns.',
        robots: 'noindex, nofollow',
      },
      '/login': {
        title: 'Login | TrendStarz',
        description: 'Login to your TrendStarz account to manage your profile and campaigns.',
        robots: 'noindex, nofollow',
      },
      '/verify-email': {
        title: 'Verify Email | TrendStarz',
        description: 'Verify your email to activate your TrendStarz account.',
        robots: 'noindex, nofollow',
      },
      '/forgot-password': {
        title: 'Forgot Password | TrendStarz',
        description: 'Reset your TrendStarz account password securely.',
        robots: 'noindex, nofollow',
      },
      '/reset-password': {
        title: 'Reset Password | TrendStarz',
        description: 'Set a new password for your TrendStarz account.',
        robots: 'noindex, nofollow',
      },
      '/privacy-policy': {
        title: 'Privacy Policy | TrendStarz',
        description: 'Read the Privacy Policy for TrendStarz platform usage and data practices.',
      },
      '/terms-and-conditions': {
        title: 'Terms & Conditions | TrendStarz',
        description: 'Read the terms governing use of TrendStarz platform.',
      },
      '/refund-policy': {
        title: 'Refund Policy | TrendStarz',
        description: 'Read the refund policy for TrendStarz Premium plans and campaign payments.',
      },
      '/contact': {
        title: 'Contact Us | TrendStarz',
        description: 'Contact the TrendStarz team for support, partnerships, and account queries.',
      },
    };

    const exact = map[path];
    if (exact) return exact;

    if (path.startsWith('/influencer/')) {
      return {
        title: 'Influencer Profile | TrendStarz',
        description: 'View influencer profile details and campaign highlights on TrendStarz.',
      };
    }

    if (path.startsWith('/brand/')) {
      return {
        title: 'Brand Profile | TrendStarz',
        description: 'View brand profile and campaign details on TrendStarz.',
      };
    }

    if (path.startsWith('/photographer/')) {
      return {
        title: 'Photographer Profile | TrendStarz',
        description: 'View photographer and videographer profile details on TrendStarz.',
      };
    }

    const humanPath = path
      .replace(/^\//, '')
      .split('/')
      .filter(Boolean)
      .map((segment) => segment.replace(/-/g, ' '))
      .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
      .join(' | ');

    return {
      title: humanPath ? `${humanPath} | TrendStarz` : 'TrendStarz',
      description: 'TrendStarz helps brands and influencers collaborate across campaigns in India.',
      robots: 'noindex, nofollow',
    };
  }

  private normalizeRole(role: any): 'brand' | 'influencer' | 'photographer' | 'admin' {
    const value = String(role || '').toLowerCase().trim();
    if (value === 'brand') return 'brand';
    if (value === 'admin') return 'admin';
    if (value === 'photographer' || value === 'videographer' || value === 'photovideographer') return 'photographer';
    return 'influencer';
  }

  private async _initPush(role?: 'brand' | 'influencer' | 'photographer' | 'admin'): Promise<void> {
    try {
      const user = this.session.getUser();
      if (!user) return; // only subscribe logged-in users
      const resolvedRole = role ?? this.normalizeRole((user as any).role);
      await this.pushService.requestSubscription(resolvedRole);
    } catch { /* silent — push is optional */ }
  }
}
