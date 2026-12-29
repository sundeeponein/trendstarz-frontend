import { CollaborationScoreWeights } from '../../services/collaboration-score-api.service';

export type ExamplePlatform = 'Instagram' | 'Facebook' | 'YouTube';

export interface ScoreExampleInput {
  platform: ExamplePlatform;
  /** Followers, or views on a typical video for YouTube. */
  audience: number;
  /** Likes + comments on a typical post. */
  interactions: number;
  /** Posting consistency score of the chosen rhythm. */
  rhythm: number;
  completion: number;
  photo: boolean;
  bio: boolean;
  categories: boolean;
  prices: boolean;
  approved: boolean;
}

export interface ScoreExampleResult {
  total: number;
  /** Likes + comments as a % of followers (views for YouTube). */
  ratePercent: number;
  parts: { label: string; value: number }[];
  tips: string[];
}

const SCORES = [100, 80, 60, 40];
/** Lowest % for each of SCORES. */
const BANDS: Record<ExamplePlatform, number[]> = {
  Instagram: [6, 3, 1.5, 0.5],
  Facebook: [3, 1.5, 0.75, 0.25],
  YouTube: [8, 4, 2, 1],
};

/**
 * Simplified one-platform example for the public TrendScore page. Never a real score.
 * Mirrors the backend rules (collaboration-score-rules.service.ts and
 * follower-engagement.util.ts) for an influencer — keep them in sync.
 */
export function scoreExample(input: ScoreExampleInput, weights: CollaborationScoreWeights): ScoreExampleResult {
  const audience = Math.max(0, Number(input.audience) || 0);
  const interactions = Math.max(0, Number(input.interactions) || 0);
  const ratePercent = audience ? (interactions * 100) / audience : 0;

  const band = BANDS[input.platform].findIndex((from) => ratePercent >= from);
  let content = !audience ? 30 : band < 0 ? 20 : SCORES[band];
  if (input.platform !== 'YouTube' && audience > 0 && audience < 100) content = Math.min(content, 60);

  const rhythm = Number(input.rhythm);
  const completion = Number(input.completion);
  const brandingPoints =
    (input.photo ? 30 : 0) + (input.bio ? 20 : 0) + (input.categories ? 20 : 0) + (input.prices ? 20 : 0);
  const branding = Math.round((brandingPoints / 90) * 100);
  const readiness = input.approved ? 100 : 60; // one missing requirement

  const total = Math.round(
    (content * weights.contentQuality +
      rhythm * weights.postingConsistency +
      branding * weights.professionalBranding +
      readiness * weights.campaignReadiness +
      completion * weights.profileCompletion) /
      100,
  );

  const tips: string[] = [];
  if (completion < 80) tips.push('Complete your profile: photo, bio, location and payout details.');
  if (content < 70) tips.push('Focus on content that earns more likes and comments.');
  if (rhythm < 40) tips.push('Post more steadily, without long gaps.');
  if (branding < 60) tips.push('Fill in your bio, categories and prices.');
  if (readiness < 70) tips.push('Verify your email and mobile, and get your profile approved.');

  return {
    total,
    ratePercent: Math.round(ratePercent * 100) / 100,
    parts: [
      { label: 'Content Quality', value: content },
      { label: 'Posting Consistency', value: rhythm },
      { label: 'Professional Branding', value: branding },
      { label: 'Campaign Readiness', value: readiness },
      { label: 'Profile Completion', value: completion },
    ],
    tips,
  };
}
