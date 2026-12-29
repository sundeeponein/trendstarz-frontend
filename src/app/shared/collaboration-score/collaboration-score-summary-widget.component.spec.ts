import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { CollaborationScoreSummaryWidgetComponent } from './collaboration-score-summary-widget.component';

describe('CollaborationScoreSummaryWidgetComponent', () => {
  function createComponent() {
    const fixture = TestBed.createComponent(CollaborationScoreSummaryWidgetComponent);
    return { fixture, component: fixture.componentInstance };
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [CollaborationScoreSummaryWidgetComponent],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
  });

  it('shows the no-audit empty state and emits generateScore on click', () => {
    const { fixture, component } = createComponent();
    component.audit = null;
    component.loading = false;
    fixture.detectChanges();

    const emitSpy = spyOn(component.generateScore, 'emit');
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('.cssw-cta');
    expect(button.textContent).toContain('Generate FREE Score');
    button.click();

    expect(emitSpy).toHaveBeenCalled();
  });

  it('shows the score summary with a View Report link when an audit exists', () => {
    const { fixture, component } = createComponent();
    component.audit = {
      collaborationScore: 82,
      campaignReadiness: 'Campaign Ready',
      createdAt: '2026-07-26T00:00:00.000Z',
    } as any;
    component.loading = false;
    fixture.detectChanges();

    const badge: HTMLElement = fixture.nativeElement.querySelector('.cssw-score-badge');
    const link: HTMLAnchorElement = fixture.nativeElement.querySelector('a[routerLink="/dashboard/trendstarz-score"]');
    expect(badge.textContent).toContain('82');
    expect(fixture.nativeElement.textContent).toContain('Campaign Ready');
    expect(link).toBeTruthy();
  });

  it('disables the generate button while a request is in flight', () => {
    const { fixture, component } = createComponent();
    component.audit = null;
    component.generating = true;
    fixture.detectChanges();

    const button: HTMLButtonElement = fixture.nativeElement.querySelector('.cssw-cta');
    expect(button.disabled).toBe(true);
    expect(button.textContent).toContain('Generating');
  });

  it('shows a loading state instead of empty/summary while loading', () => {
    const { fixture } = createComponent();
    const component = fixture.componentInstance;
    component.loading = true;
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.cssw-loading')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.cssw-cta')).toBeFalsy();
    expect(fixture.nativeElement.querySelector('.cssw-score-badge')).toBeFalsy();
  });

  describe('Connect offer', () => {
    function flushFlags(http: HttpTestingController, connectAvailable: any, platformsEnabled: any = { instagram: true, facebook: true }) {
      http.expectOne((r) => r.url.endsWith('/audit/platform-flags')).flush({ platformsEnabled, connectAvailable });
    }

    function setup() {
      const { fixture, component } = createComponent();
      component.audit = null;
      component.loading = false;
      fixture.detectChanges(); // ngOnInit
      return { fixture, component, http: TestBed.inject(HttpTestingController) };
    }

    it('stays hidden and asks nothing more while Connect is switched off', () => {
      const { fixture, http } = setup();
      flushFlags(http, { instagram: false, facebook: false });
      http.expectNone((r) => r.url.endsWith('/audit/connections'));
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.cssw-connect')).toBeFalsy();
      http.verify();
    });

    it('offers both platforms with the free line once Connect is on and nothing is connected', () => {
      const { fixture, http } = setup();
      flushFlags(http, { instagram: true, facebook: true });
      http.expectOne((r) => r.url.endsWith('/audit/connections')).flush({ instagram: null, facebook: null });
      http.expectOne((r) => r.url.endsWith('/audit/free-connect-score')).flush({ instagram: true, facebook: true });
      fixture.detectChanges();
      const box: HTMLElement = fixture.nativeElement.querySelector('.cssw-connect');
      expect(box.textContent).toContain('Get your real TrendScore, free');
      expect(box.textContent).toContain('Your first score after connecting is free.');
      expect(box.textContent).toContain("personal Instagram accounts can't be connected");
      expect(box.textContent).toContain('How to get ready');
      const labels = Array.from(box.querySelectorAll('.cssw-connect-btn')).map((b) => b.textContent!.trim());
      expect(labels).toEqual(['Connect Instagram', 'Connect Facebook Page']);
      http.verify();
    });

    it('offers only what is not connected, without the free promise once it was used', () => {
      const { fixture, http } = setup();
      flushFlags(http, { instagram: true, facebook: true });
      http.expectOne((r) => r.url.endsWith('/audit/connections')).flush({ instagram: { handle: 'me' }, facebook: null });
      http.expectOne((r) => r.url.endsWith('/audit/free-connect-score')).flush({ instagram: false, facebook: false });
      fixture.detectChanges();
      const box: HTMLElement = fixture.nativeElement.querySelector('.cssw-connect');
      expect(box.textContent).toContain('Make your TrendScore more accurate');
      expect(box.textContent).not.toContain('TrendScore, free');
      expect(box.textContent).not.toContain('first score after connecting is free');
      expect(box.querySelectorAll('.cssw-connect-btn').length).toBe(1);
      http.verify();
    });

    it('hides once everything is connected, or a platform is switched off in admin', () => {
      const { fixture, http } = setup();
      flushFlags(http, { instagram: true, facebook: true }, { instagram: true, facebook: false });
      http.expectOne((r) => r.url.endsWith('/audit/connections')).flush({ instagram: { handle: 'me' }, facebook: null });
      http.expectOne((r) => r.url.endsWith('/audit/free-connect-score')).flush({ instagram: false, facebook: true });
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.cssw-connect')).toBeFalsy();
      http.verify();
    });

    it('shows a message when the connection cannot start', () => {
      const { fixture, component, http } = setup();
      flushFlags(http, { instagram: true, facebook: false });
      http.expectOne((r) => r.url.endsWith('/audit/connections')).flush({ instagram: null, facebook: null });
      http.expectOne((r) => r.url.endsWith('/audit/free-connect-score')).flush({ instagram: true, facebook: true });
      fixture.detectChanges();
      component.connect('instagram');
      http.expectOne((r) => r.url.endsWith('/audit/connect/instagram')).flush('x', { status: 500, statusText: 'err' });
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.cssw-connect-error')).toBeTruthy();
      expect(component.connecting).toBeNull();
      http.verify();
    });
  });
});
