import type { RateRange, RateRangeTable } from '../services/collaboration-score-api.service';

/**
 * Usual rate ranges per tier (same table creators see on their profile and the
 * server's price rule uses — GET /api/audit/rate-ranges). Guidance only.
 */

/** "Nano (101-1,000)" → "nano". */
export function tierKey(raw: unknown): string {
  return String(raw ?? '').trim().replace(/\s*\([^)]*\)\s*$/, '').toLowerCase();
}

/** Which range a content type uses: Story, Reel/Shorts, or Video; null for the rest (Photo post…). */
export function rangeKindFor(contentTypeName: unknown): 'story' | 'reel' | 'video' | null {
  const name = String(contentTypeName ?? '').toLowerCase();
  if (name.includes('story')) return 'story';
  if (name.includes('reel') || name.includes('short')) return 'reel';
  if (name.includes('video')) return 'video';
  return null;
}

export function rangeForTier(table: RateRangeTable | null | undefined, tier: unknown, contentTypeName: unknown): RateRange | null {
  const kind = rangeKindFor(contentTypeName);
  const wanted = tierKey(tier);
  if (!table || !kind || !wanted) return null;
  const ranges = Object.entries(table).find(([name]) => tierKey(name) === wanted)?.[1];
  return ranges?.[kind] ?? null;
}

export function formatRateRange(range: RateRange): string {
  const f = (n: number) => '₹' + n.toLocaleString('en-IN');
  return range.max === null ? `${f(range.min)}+` : `${f(range.min)}–${f(range.max)}`;
}

/** Tier name without its follower range: "Nano (101-1,000)" → "Nano". */
export function shortTierName(raw: unknown): string {
  return String(raw ?? '').split(' (')[0].trim();
}
