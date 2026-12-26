import { CommonModule } from '@angular/common';
import { Component, Input } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { CollaborationScoreUiUtilsService } from '../../services/collaboration-score-ui-utils.service';
import { ExamplePlatform, scoreExample, ScoreExampleInput, ScoreExampleResult } from './score-example.util';

export type ScoreExplainerView = 'creators' | 'brands';

/** "How it works for you" on the TrendScore page: one view for creators, one for brands. */
@Component({
  selector: 'app-score-explainer',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './score-explainer.component.html',
  styleUrls: ['./score-explainer.component.scss'],
})
export class ScoreExplainerComponent {
  @Input() view: ScoreExplainerView = 'creators';
  /** Live admin setting; null until known, and then nothing is said about AI. */
  @Input() aiInUse: boolean | null = null;
  @Input() connectAvailable = { instagram: false, facebook: false };

  readonly platforms: ExamplePlatform[] = ['Instagram', 'Facebook', 'YouTube'];
  readonly rhythms = [
    { value: 100, label: 'Very regularly' },
    { value: 80, label: 'Fairly regularly' },
    { value: 60, label: 'Some gaps' },
    { value: 40, label: 'Long gaps' },
    { value: 20, label: 'Very long gaps' },
    { value: 10, label: 'Nothing for over 60 days' },
  ];
  readonly completions = [100, 80, 60, 40];
  readonly tipRules = [
    { part: 'Profile Completion', tip: 'Add your photo, bio, location and payout details' },
    { part: 'Content Quality', tip: 'Focus on content that earns more likes and comments' },
    { part: 'Posting Consistency', tip: 'Post steadily instead of in bursts' },
    { part: 'Professional Branding', tip: 'Fill in your bio, categories and prices' },
    { part: 'Campaign Readiness', tip: 'Finish the missing step, such as verifying your mobile' },
  ];

  form: ScoreExampleInput = {
    platform: 'Instagram',
    audience: 8000,
    interactions: 300,
    rhythm: 80,
    completion: 60,
    photo: true,
    bio: true,
    categories: true,
    prices: false,
    approved: true,
  };

  constructor(private readonly scoreUi: CollaborationScoreUiUtilsService) {}

  get result(): ScoreExampleResult {
    return scoreExample(this.form, this.scoreUi.scoreWeights);
  }

  levelLabel(score: number): string {
    return this.scoreUi.scoreTierLabel(score);
  }

  /** "Instagram and Facebook connection is coming soon." — empty once both work. */
  get connectComingSoon(): string {
    const waiting = [
      !this.connectAvailable.instagram && 'Instagram',
      !this.connectAvailable.facebook && 'Facebook',
    ].filter(Boolean);
    return waiting.length ? `${waiting.join(' and ')} connection is coming soon.` : '';
  }
}
