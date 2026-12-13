import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { referralService } from '../../lib/referralService';
import { supabase } from '../../lib/supabase';

const mockFrom = jest.mocked(supabase.from);
const mockRpc = jest.mocked(supabase.rpc);
const userId = 'test-skater';
const columns = 'id,referrer_id,referred_id,code,claimed,created_at';
const row = {
  id: 'test-referral',
  referrer_id: userId,
  referred_id: null,
  code: 'SHRED25',
  claimed: false,
  created_at: '2026-12-12T10:00:00Z',
};

describe('referralService production contract', () => {
  beforeEach(() => jest.clearAllMocks());

  function mockList(result: { data: typeof row[] | null; error: unknown }) {
    const order = jest.fn(async () => result);
    const eq = jest.fn(() => ({ order }));
    const select = jest.fn(() => ({ eq }));
    mockFrom.mockReturnValue({ select } as unknown as ReturnType<typeof supabase.from>);
    return { order, eq, select };
  }

  it('lists the signed-in skater’s codes from referrals, not referral_codes', async () => {
    const { order, eq, select } = mockList({ data: [row, { ...row, id: 'claimed', claimed: true }], error: null });
    await expect(referralService.getUserReferralCodes(userId)).resolves.toMatchObject([
      { code: 'SHRED25', user_id: userId, active: true, claimed: false },
      { id: 'claimed', active: false, claimed: true },
    ]);
    expect(mockFrom).toHaveBeenCalledWith('referrals');
    expect(select).toHaveBeenCalledWith(columns);
    expect(eq).toHaveBeenCalledWith('referrer_id', userId);
    expect(order).toHaveBeenCalledWith('created_at', { ascending: false });
  });

  it('distinguishes a successful empty list from an unavailable relation', async () => {
    mockList({ data: [], error: null });
    await expect(referralService.getUserReferralCodes(userId)).resolves.toEqual([]);

    const error = { code: 'PGRST205', message: 'Table not found in schema cache' };
    mockList({ data: null, error });
    await expect(referralService.getUserReferralCodes(userId)).rejects.toMatchObject({
      code: 'GET_CODES_FAILED',
      cause: error,
    });
  });

  it('creates and reads back a normalized code using the same live table', async () => {
    const single = jest.fn(async () => ({ data: row, error: null }));
    const select = jest.fn(() => ({ single }));
    const insert = jest.fn(() => ({ select }));
    mockFrom.mockReturnValue({ insert } as unknown as ReturnType<typeof supabase.from>);

    await expect(referralService.createReferralCode(userId, ' shred25 ')).resolves.toMatchObject({
      id: row.id, code: row.code, user_id: userId,
    });
    expect(mockFrom).toHaveBeenCalledWith('referrals');
    expect(insert).toHaveBeenCalledWith({
      referrer_id: userId, referred_id: null, code: row.code, claimed: false,
    });
    expect(select).toHaveBeenCalledWith(columns);
  });

  it('uses the deployed stats and redemption RPC argument names', async () => {
    mockRpc.mockImplementation((name) => Promise.resolve({
      data: name === 'get_referral_stats' ? { total: 3, claimed: 1 } : { success: true },
      error: null,
    }) as unknown as ReturnType<typeof supabase.rpc>);

    await expect(referralService.getReferralStats(userId)).resolves.toEqual({
      total_referrals: 1, total_xp_earned: 500, active_codes: 2,
    });
    await expect(referralService.applyReferralCodeOnSignup(' shred25 ', userId)).resolves.toEqual({ success: true });
    expect(mockRpc).toHaveBeenNthCalledWith(1, 'get_referral_stats', { p_user_id: userId });
    expect(mockRpc).toHaveBeenNthCalledWith(2, 'apply_referral_code', { p_code: 'SHRED25', p_user_id: userId });
  });
});
