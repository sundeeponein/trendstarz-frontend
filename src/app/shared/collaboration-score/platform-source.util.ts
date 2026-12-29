import { PlatformSource } from '../../services/collaboration-score-api.service';

export type SourceViewer = 'creator' | 'brand';

/** Figures and account both confirmed: Meta login, or an admin check on public figures. */
export function platformSourceVerified(s: PlatformSource): boolean {
  return s.source === 'connected' || (s.source === 'public' && !!s.ownershipVerified);
}

/** Shown next to the platform name. */
export function platformSourceLabel(s: PlatformSource, viewer: SourceViewer): string {
  const typedBy = viewer === 'creator' ? 'you' : 'the creator';
  if (s.source === 'connected') return 'Verified via login';
  if (s.source === 'public') return s.ownershipVerified ? 'Verified by TrendStarz' : 'From the public channel';
  return s.ownershipVerified
    ? `Account verified by TrendStarz · figures typed in by ${typedBy}`
    : `Typed in by ${typedBy}`;
}

/** One-line explanation, for a tooltip. */
export function platformSourceHint(s: PlatformSource, viewer: SourceViewer): string {
  if (s.source === 'connected')
    return `Read directly from ${s.platform} after the creator signed in, which also confirms the account is theirs.`;
  if (s.source === 'public')
    return s.ownershipVerified
      ? `TrendStarz checked that this ${s.platform} account belongs to the creator. Figures are read from ${s.platform}.`
      : `Read from ${s.platform} using the channel link on the profile. The link alone doesn't prove the channel is the creator's.`;
  if (s.ownershipVerified)
    return `TrendStarz checked that this ${s.platform} account belongs to the creator. The figures were entered by ${viewer === 'creator' ? 'you' : 'the creator'} and not checked.`;
  return viewer === 'creator'
    ? 'You entered these figures. Connect the account, where possible, to have them verified.'
    : 'Entered by the creator and not checked by TrendStarz.';
}

export function platformSourceIcon(s: PlatformSource): string {
  if (platformSourceVerified(s)) return 'bi-patch-check-fill';
  if (s.ownershipVerified) return 'bi-patch-check';
  if (s.source === 'public') return 'bi-check-circle';
  return 'bi-pencil';
}

/** "18.2K followers" / "25K subscribers", or '' when we have no figure of our own. */
export function platformSourceFollowers(s: PlatformSource): string {
  if (s.followers == null) return '';
  const n = s.followers;
  const short = n >= 1_000_000 ? `${trim(n / 1_000_000)}M` : n >= 1_000 ? `${trim(n / 1_000)}K` : String(n);
  return `${short} ${s.platform === 'YouTube' ? 'subscribers' : 'followers'}`;
}

/** "Checked 20 Dec 2026" in India time, or ''. */
export function platformSourceChecked(s: PlatformSource): string {
  if (!s.checkedAt) return '';
  const d = new Date(s.checkedAt);
  if (isNaN(d.getTime())) return '';
  return `Checked ${d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' })}`;
}

function trim(v: number): string {
  return (Math.round(v * 10) / 10).toString();
}
