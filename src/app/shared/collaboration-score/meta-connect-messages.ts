/** Why connecting Instagram/Facebook didn't work — codes from the backend's meta-account-picker.ts. */
const MESSAGES: Record<string, string> = {
  cancelled: 'Connection cancelled. You can connect any time.',
  expired: 'That took too long. Please press Connect again.',
  no_page: 'No Facebook Page was shared. Please connect again and select your Page when Facebook asks.',
  no_instagram:
    'This is a personal Instagram account. In Instagram settings, switch it to a Business or Creator account (free), then connect again.',
  account_mismatch:
    'The account you connected is not the one on your TrendStarZ profile. Correct the username on your profile, or select the right account, then connect again.',
  choose_account: 'We found more than one account. Add the username to your TrendStarZ profile first, then connect again.',
};

export function metaConnectErrorMessage(code: string): string {
  return Object.prototype.hasOwnProperty.call(MESSAGES, code)
    ? MESSAGES[code]
    : 'Could not connect that account. Please try again.';
}

/** After a disconnect: say so when our access still has to be removed there too (Instagram offers no way for us to do it). */
export function metaDisconnectMessage(label: string, metaAccessRemoved?: boolean): string {
  return metaAccessRemoved === false
    ? `${label} disconnected and its data deleted here. To remove TrendStarZ at ${label} too, open ${
        label === 'Instagram' ? 'Instagram → Settings → Website permissions → Apps and websites' : 'Facebook → Settings → Business integrations'
      }.`
    : `${label} disconnected.`;
}
