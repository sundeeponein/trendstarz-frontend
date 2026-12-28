import { campaignTypeSections } from './campaign-types.util';

const brandFree = [
  { key: 'maxActiveCampaigns', label: '', value: 1 },
  { key: 'maxInvitesPerCampaign', label: '', value: 1 },
];
const brandPro = [
  { key: 'maxActiveCampaigns', label: '', value: 3 },
  { key: 'maxInvitesPerCampaign', label: '', value: 5 },
  { key: 'maxBarterCampaignsPerMonth', label: '', value: 2 },
  { key: 'maxInvitesPerBarterCampaign', label: '', value: 2 },
  { key: 'maxAcceptedPerBarterCampaign', label: '', value: 2 },
];

describe('campaignTypeSections', () => {
  it('brands: only sending, with barter and location Premium-only', () => {
    const [send, ...rest] = campaignTypeSections('brand', brandFree, brandPro);
    expect(rest.length).toBe(0);
    const paid = send.rows.find((r) => r.label === 'Paid')!;
    expect(paid.free).toBe('1 campaign a month · 1 invite each');
    expect(paid.premium).toBe('3 campaigns a month (all types) · 5 invites each');
    const barter = send.rows.find((r) => r.label === 'Barter')!;
    expect(barter.freeAllowed).toBeFalse();
    expect(barter.free).toBe('Premium only');
    expect(barter.premium).toBe('Up to 2 a month · 2 invites each · 2 accepted');
  });

  it('creators: accepting first, one monthly limit for all types', () => {
    const free = [...brandFree, { key: 'maxInvitesReceivedPerMonth', label: '', value: 1 }];
    const pro = [...brandPro, { key: 'maxInvitesReceivedPerMonth', label: '', value: 3 }];
    const [receive, send] = campaignTypeSections('influencer', free, pro);
    expect(receive.rows[0].free).toBe('Up to 1 invite a month');
    expect(receive.rows[0].premium).toBe('Up to 3 invites a month');
    expect(receive.rows[0].freeAllowed).toBeTrue();
    expect(receive.note).toContain('does not guarantee invites');
    expect(send.title).toBe('Campaigns you can send as a host');
  });

  it('falls back to the barter defaults when a plan does not set them', () => {
    const [send] = campaignTypeSections('brand', brandFree, [{ key: 'maxActiveCampaigns', label: '', value: 3 }]);
    expect(send.rows.find((r) => r.label === 'Barter')!.premium).toBe('Up to 2 a month · 3 invites each · 1 accepted');
  });
});

import { campaignFeeNote } from './campaign-types.util';

describe('campaignFeeNote', () => {
  it('mentions barter and location fees only when they are on', () => {
    expect(campaignFeeNote({})).toContain('no campaign fee for now');
    expect(campaignFeeNote({ barterPlatformFee: 149, locationPlatformFee: 249 })).toContain('barter ₹149, location visit ₹249');
  });
});
