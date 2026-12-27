/** Why connecting Instagram/Facebook didn't work — codes from the backend's meta-account-picker.ts. */
const MESSAGES: Record<string, string> = {
  cancelled: 'Connection cancelled. You can connect any time.',
  expired: 'That took too long. Please press Connect again.',
  no_page:
    'No Facebook Page was shared. Facebook only lets apps read Pages, not personal profiles. If you only have a personal profile, create a free Page (Facebook → Menu → Pages → Create), then connect again and select it.',
  no_instagram:
    'We couldn\'t find an Instagram Business or Creator account linked to the Facebook Page you shared. In Instagram, switch to a Business or Creator account (free) and link it to your Facebook Page, then connect again and select that Page.',
  account_mismatch:
    'The account you connected is not the one on your TrendStarz profile. Correct the username on your profile, or select the right account, then connect again.',
  choose_account: 'We found more than one account. Add the username to your TrendStarz profile first, then connect again.',
};

/** Handles named back in the address bar: kept to plain username characters, at most 3. */
function cleanHandles(value: string | null | undefined): string[] {
  return String(value || '')
    .split(',')
    .map((h) => h.replace(/[^A-Za-z0-9._ -]/g, '').trim().slice(0, 60))
    .filter(Boolean)
    .slice(0, 3);
}

export function metaConnectErrorMessage(
  code: string,
  details: { found?: string | null; expected?: string | null } = {},
): string {
  if (code === 'account_mismatch') {
    const found = cleanHandles(details.found);
    const expected = cleanHandles(details.expected)[0];
    if (found.length && expected) {
      return `Facebook gave us ${found.join(', ')}, but your TrendStarz profile says ${expected}. Put the account you want to connect on your profile, or select that account when Facebook asks, then connect again.`;
    }
  }
  return Object.prototype.hasOwnProperty.call(MESSAGES, code)
    ? MESSAGES[code]
    : 'Could not connect that account. Please try again.';
}

/**
 * After a disconnect. Both connect through one Facebook login: when our access is still there
 * (Meta failed, or Facebook was disconnected while Instagram still needs the login), say where it is.
 */
export function metaDisconnectMessage(label: string, metaAccessRemoved?: boolean): string {
  if (metaAccessRemoved !== false) return `${label} disconnected.`;
  return label === 'Facebook'
    ? 'Facebook disconnected and its data deleted here. TrendStarz stays in Facebook → Settings → Business integrations while your Instagram is connected, because Instagram uses the same Facebook login. If Instagram isn\'t connected, you can remove TrendStarz there.'
    : `${label} disconnected and its data deleted here. To remove TrendStarz at Meta too, open Facebook → Settings → Business integrations.`;
}
