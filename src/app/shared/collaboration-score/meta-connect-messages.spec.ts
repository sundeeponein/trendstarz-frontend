import { metaConnectErrorMessage, metaDisconnectMessage } from './meta-connect-messages';

describe('Meta connect messages', () => {
  it('explains a known failure and falls back for anything else', () => {
    expect(metaConnectErrorMessage('account_mismatch')).toContain('not the one on your TrendStarz profile');
    expect(metaConnectErrorMessage('no_page')).toContain('not personal profiles');
    expect(metaConnectErrorMessage('account_mismatch', { found: 'dearchef_official,<b>x</b>', expected: 'dearchef' })).toBe(
      'Facebook gave us dearchef_official, bxb, but your TrendStarz profile says dearchef. Put the account you want to connect on your profile, or select that account when Facebook asks, then connect again.',
    );
    expect(metaConnectErrorMessage('account_mismatch', { found: '', expected: 'dearchef' })).toContain('not the one');
    expect(metaConnectErrorMessage('toString')).toBe('Could not connect that account. Please try again.');
  });

  it('says where to remove us when our access is still listed there', () => {
    expect(metaDisconnectMessage('Instagram', true)).toBe('Instagram disconnected.');
    expect(metaDisconnectMessage('Instagram')).toBe('Instagram disconnected.');
    expect(metaDisconnectMessage('Instagram', false)).toContain('Facebook → Settings → Business integrations');
    expect(metaDisconnectMessage('Facebook', false)).toContain('same Facebook login');
    expect(metaDisconnectMessage('Facebook', false)).toContain('Business integrations');
  });
});
