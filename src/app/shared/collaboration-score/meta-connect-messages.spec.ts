import { metaConnectErrorMessage, metaDisconnectMessage } from './meta-connect-messages';

describe('Meta connect messages', () => {
  it('explains a known failure and falls back for anything else', () => {
    expect(metaConnectErrorMessage('account_mismatch')).toContain('not the one on your TrendStarZ profile');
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
