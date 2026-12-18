import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Meta, Title } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { AnalyticsService } from '../../core/analytics.service';
import { SessionService } from '../../core/session.service';
import { TrendstarzScoreComponent } from './trendstarz-score.component';

describe('TrendstarzScoreComponent', () => {
  let routerSpy: { navigate: jasmine.Spy };
  let sessionSpy: jasmine.SpyObj<SessionService>;
  let analyticsSpy: jasmine.SpyObj<AnalyticsService>;

  beforeEach(async () => {
    sessionSpy = jasmine.createSpyObj<SessionService>('SessionService', ['getToken', 'getUser']);
    analyticsSpy = jasmine.createSpyObj<AnalyticsService>('AnalyticsService', [
      'trackTrendstarzScoreCheckClicked',
      'trackTrendstarzScoreFaqExpanded',
      'trackTrendstarzScorePlatformSectionViewed',
    ]);

    await TestBed.configureTestingModule({
      imports: [TrendstarzScoreComponent],
      providers: [
        provideRouter([]),
        { provide: SessionService, useValue: sessionSpy },
        { provide: AnalyticsService, useValue: analyticsSpy },
        { provide: PLATFORM_ID, useValue: 'browser' },
      ],
    }).compileComponents();
    routerSpy = { navigate: spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true) };
  });

  function createComponent() {
    const fixture = TestBed.createComponent(TrendstarzScoreComponent);
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance };
  }

  it('sets the SEO title and meta description on init', () => {
    sessionSpy.getToken.and.returnValue(null);
    sessionSpy.getUser.and.returnValue(null);
    createComponent();

    const title = TestBed.inject(Title);
    const meta = TestBed.inject(Meta);
    expect(title.getTitle()).toBe('TrendScore by TrendStarz | Measure Your Campaign Readiness');
    expect(meta.getTag('name="description"')?.content).toContain('Discover your TrendScore');
  });

  it('scrolls an anonymous visitor to the free check on this page and tracks loggedIn: false', () => {
    sessionSpy.getToken.and.returnValue(null);
    sessionSpy.getUser.and.returnValue(null);
    const { fixture, component } = createComponent();
    document.body.appendChild(fixture.nativeElement);
    const section: HTMLElement = fixture.nativeElement.querySelector('#score-check');
    spyOn(section, 'scrollIntoView');

    component.checkMyScore();

    expect(section.scrollIntoView).toHaveBeenCalled();
    expect(routerSpy.navigate).not.toHaveBeenCalled();
    expect(analyticsSpy.trackTrendstarzScoreCheckClicked).toHaveBeenCalledWith({
      loggedIn: false,
      destination: '#score-check',
    });
    fixture.nativeElement.remove();
  });

  it('falls back to /audit for an anonymous visitor when the in-page check is not rendered', () => {
    sessionSpy.getToken.and.returnValue(null);
    sessionSpy.getUser.and.returnValue(null);
    const { fixture, component } = createComponent();
    fixture.nativeElement.remove();
    document.getElementById('score-check')?.remove();

    component.checkMyScore();

    expect(routerSpy.navigate).toHaveBeenCalledWith(['/audit']);
    expect(analyticsSpy.trackTrendstarzScoreCheckClicked).toHaveBeenCalledWith({
      loggedIn: false,
      destination: '/audit',
    });
  });

  it('routes a logged-in influencer to /influencer-dashboard', () => {
    sessionSpy.getToken.and.returnValue('token');
    sessionSpy.getUser.and.returnValue({ role: 'influencer' });
    const { component } = createComponent();

    component.checkMyScore();

    expect(routerSpy.navigate).toHaveBeenCalledWith(['/influencer-dashboard']);
    expect(analyticsSpy.trackTrendstarzScoreCheckClicked).toHaveBeenCalledWith({
      loggedIn: true,
      destination: '/influencer-dashboard',
    });
  });

  it('routes a logged-in brand to /brand-dashboard', () => {
    sessionSpy.getToken.and.returnValue('token');
    sessionSpy.getUser.and.returnValue({ role: 'Brand' });
    const { component } = createComponent();

    component.checkMyScore();

    expect(routerSpy.navigate).toHaveBeenCalledWith(['/brand-dashboard']);
  });

  it('routes a logged-in photographer to /photographer-dashboard', () => {
    sessionSpy.getToken.and.returnValue('token');
    sessionSpy.getUser.and.returnValue({ role: 'photographer' });
    const { component } = createComponent();

    component.checkMyScore();

    expect(routerSpy.navigate).toHaveBeenCalledWith(['/photographer-dashboard']);
  });

  it('tracks FAQ expansion with the question text', () => {
    sessionSpy.getToken.and.returnValue(null);
    sessionSpy.getUser.and.returnValue(null);
    const { component } = createComponent();

    component.onFaqToggled({ index: 0, question: 'What is TrendStarz Score?' });

    expect(analyticsSpy.trackTrendstarzScoreFaqExpanded).toHaveBeenCalledWith({
      question: 'What is TrendStarz Score?',
    });
  });

  it('never renders a real score — only the fixed illustrative hero example', () => {
    sessionSpy.getToken.and.returnValue(null);
    sessionSpy.getUser.and.returnValue(null);
    const { component, fixture } = createComponent();

    expect(component.heroExampleScore).toBe(82);
    const noteEl: HTMLElement = fixture.nativeElement.querySelector('.tss-hero-illustration-note');
    expect(noteEl?.textContent).toContain('illustrative only');
  });

  it('keeps future-ready placeholders hidden until an admin feature flag exists', () => {
    sessionSpy.getToken.and.returnValue(null);
    sessionSpy.getUser.and.returnValue(null);
    const { component, fixture } = createComponent();

    expect(component.futureFeaturesEnabled).toBe(false);
    const headings: string[] = Array.from(fixture.nativeElement.querySelectorAll('.tss-section-title')).map(
      (el: any) => el.textContent.trim(),
    );
    expect(headings).not.toContain('Coming Soon');
  });

  it('opens the brand explanation for a logged-in brand, the creator one otherwise', () => {
    sessionSpy.getToken.and.returnValue('token');
    sessionSpy.getUser.and.returnValue({ role: 'Brand' });
    expect(createComponent().component.explainerView).toBe('brands');
    sessionSpy.getUser.and.returnValue({ role: 'influencer' });
    expect(createComponent().component.explainerView).toBe('creators');
  });

  it('no longer claims an AI review, or that re-analysis is possible at any time', () => {
    sessionSpy.getUser.and.returnValue(null);
    const { component } = createComponent();
    expect(JSON.stringify(component.scoreComponents)).not.toContain('AI review');
    expect(JSON.stringify(component.faqs)).not.toContain('at any time');
  });
});
