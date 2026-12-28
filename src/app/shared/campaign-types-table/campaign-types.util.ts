import { PlanLimit } from '../plans.service';

/**
 * "Campaign types" table on the Premium page (2026-12-28): who can send and receive
 * Paid, Product + Paid, Barter and Location campaigns, from the live plan limits.
 * Mirrors the server rules: Product + Paid, barter and location need Premium to
 * create; any creator can accept any type, within one monthly receive limit
 * (maxInvitesReceivedPerMonth, falling back to maxInvitesPerCampaign as the server
 * does); barter defaults match backend barter-limits.util (2 a month, 3 invites, 1 accepted).
 */
export interface CampaignTypeRow {
  label: string;
  hint?: string;
  free: string;
  premium: string;
  freeAllowed: boolean;
}

export interface CampaignTypeSection {
  title: string;
  /** Shown under this section, e.g. that invites aren't guaranteed. */
  note?: string;
  rows: CampaignTypeRow[];
}

/** "3 invites a month" → "Up to 3 invites a month" (an unlimited or empty value is left as it is). */
function upTo(text: string): string {
  return /^\d/.test(text) ? `Up to ${text}` : text;
}

const BARTER_DEFAULTS = { perMonth: 2, invites: 3, accepted: 1 };

function limit(limits: PlanLimit[] | null | undefined, key: string): number | null {
  const row = (limits || []).find((l) => l?.key === key);
  const n = Number(row?.value);
  return row && Number.isFinite(n) ? n : null;
}

function count(n: number | null, one: string, many: string): string {
  if (n === null) return '';
  if (n === -1) return `Unlimited ${many}`;
  return `${n} ${n === 1 ? one : many}`;
}

export function campaignTypeSections(
  role: string,
  freeLimits: PlanLimit[] | null | undefined,
  premiumLimits: PlanLimit[] | null | undefined,
): CampaignTypeSection[] {
  const isCreator = role !== 'brand';
  const freeCampaigns = limit(freeLimits, 'maxActiveCampaigns');
  const proCampaigns = limit(premiumLimits, 'maxActiveCampaigns');
  const freeInvites = limit(freeLimits, 'maxInvitesPerCampaign');
  const proInvites = limit(premiumLimits, 'maxInvitesPerCampaign');
  const barterMonth = Math.min(
    limit(premiumLimits, 'maxBarterCampaignsPerMonth') ?? BARTER_DEFAULTS.perMonth,
    proCampaigns === null || proCampaigns === -1 ? Number.MAX_SAFE_INTEGER : proCampaigns,
  );
  const barterInvites = limit(premiumLimits, 'maxInvitesPerBarterCampaign') ?? BARTER_DEFAULTS.invites;
  const barterAccepted = limit(premiumLimits, 'maxAcceptedPerBarterCampaign') ?? BARTER_DEFAULTS.accepted;

  const paidLine = (campaigns: number | null, invites: number | null, allTypes: boolean) =>
    [count(campaigns, 'campaign a month', 'campaigns a month') + (allTypes && campaigns !== null ? ' (all types)' : ''),
     count(invites, 'invite each', 'invites each')]
      .filter(Boolean)
      .join(' · ') || 'Yes';
  const barterLine = [
    `Up to ${barterMonth} a month`,
    count(barterInvites, 'invite each', 'invites each'),
    `${barterAccepted} accepted`,
  ].join(' · ');

  const send: CampaignTypeSection = {
    title: isCreator ? 'Campaigns you can send as a host' : 'Campaigns you can send',
    rows: [
      { label: 'Paid', hint: 'You pay the creator through TrendStarz', free: paidLine(freeCampaigns, freeInvites, false), premium: paidLine(proCampaigns, proInvites, true), freeAllowed: true },
      { label: 'Product + Paid', hint: 'A product plus a cash amount', free: 'Premium only', premium: 'Yes · counts as a paid campaign', freeAllowed: false },
      { label: 'Barter', hint: 'A product in exchange for a post, no cash', free: 'Premium only', premium: barterLine, freeAllowed: false },
      { label: 'Location visit', hint: 'The creator visits your store, café or venue', free: 'Premium only', premium: barterLine + ' (shared with barter)', freeAllowed: false },
    ],
  };
  if (!isCreator) return [send];

  const received = (limits: PlanLimit[] | null | undefined) =>
    limit(limits, 'maxInvitesReceivedPerMonth') ?? limit(limits, 'maxInvitesPerCampaign');
  const freeReceived = received(freeLimits);
  const proReceived = received(premiumLimits);
  const receive: CampaignTypeSection = {
    title: 'Invites you can accept',
    note:
      'These are limits, not a promise of invites. Invites depend on brands: their campaigns, budget and requirements, and on how well your profile fits them. TrendStarz does not guarantee invites, paid campaigns or earnings, on Free or Premium.',
    rows: [
      {
        label: 'Paid, Product + Paid, Barter and Location visit',
        hint: 'One monthly limit covers all types together',
        free: upTo(count(freeReceived, 'invite a month', 'invites a month')) || 'Yes',
        premium: upTo(count(proReceived, 'invite a month', 'invites a month')) || 'Yes',
        freeAllowed: true,
      },
    ],
  };
  return [receive, send];
}

/** The public fee settings this page needs (from GET auth/app-settings). */
export interface PublicFeeSettings {
  barterPlatformFee?: number;
  locationPlatformFee?: number;
}

/** Line under the campaign types table: commission on cash, and any barter / location fee. */
export function campaignFeeNote(settings: PublicFeeSettings | null | undefined): string {
  const barter = Number(settings?.barterPlatformFee) || 0;
  const location = Number(settings?.locationPlatformFee) || 0;
  const base = 'TrendStarz charges a commission only on cash paid through it.';
  if (!barter && !location) return `${base} Barter and location visits have no campaign fee for now.`;
  const parts = [
    barter ? `barter ₹${barter}` : 'barter no fee',
    location ? `location visit ₹${location}` : 'location visit no fee',
  ];
  return `${base} Per confirmed creator: ${parts.join(', ')}.`;
}
