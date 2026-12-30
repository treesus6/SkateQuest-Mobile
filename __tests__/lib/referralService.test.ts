/// <reference path="../../types/testEnvShims.d.ts" />
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { referralService } from '../../lib/referralService';
import { supabase } from '../../lib/supabase';
import { Logger } from '../../lib/logger';

const from = supabase.from as unknown as jest.Mock;
const rpc = supabase.rpc as unknown as jest.Mock;
const row = {
  id: 'ref-1', referrer_id: 'user-1', referred_id: null,
  code: 'SQTEST', claimed: false, created_at: '2026-12-12T00:00:00Z',
};
const fields = 'id,referrer_id,referred_id,code,claimed,created_at';

describe('referral service backend contract', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Logger, 'error').mockImplementation(() => undefined);
  });

  it('reads the current referrals table with the owner filter and maps server data', async () => {
    const order = jest.fn().mockImplementation(async () => ({ data: [row], error: null }));
    const eq = jest.fn().mockReturnValue({ order });
    const select = jest.fn().mockReturnValue({ eq });
    from.mockReturnValueOnce({ select });
    await expect(referralService.getUserReferralCodes('user-1')).resolves.toEqual([
      expect.objectContaining({ id: 'ref-1', user_id: 'user-1', code: 'SQTEST', active: true, claimed: false }),
    ]);
    expect(from).toHaveBeenCalledWith('referrals');
    expect(from).not.toHaveBeenCalledWith('referral_codes');
    expect(select).toHaveBeenCalledWith(fields);
    expect(eq).toHaveBeenCalledWith('referrer_id', 'user-1');
    expect(order).toHaveBeenCalledWith('created_at', { ascending: false });
  });

  it('does not convert a missing schema table into an empty successful feed', async () => {
    const error = { code: 'PGRST205', message: 'Table missing from schema cache' };
    const order = jest.fn().mockImplementation(async () => ({ data: null, error }));
    from.mockReturnValueOnce({ select: jest.fn().mockReturnValue({
      eq: jest.fn().mockReturnValue({ order }),
    }) });
    await expect(referralService.getUserReferralCodes('user-1')).rejects.toMatchObject({
      code: 'GET_CODES_FAILED', cause: error,
    });
  });

  it('requires an actual saved referral row before returning success', async () => {
    const single = jest.fn().mockImplementation(async () => ({ data: null, error: null }));
    const select = jest.fn().mockReturnValue({ single });
    const insert = jest.fn().mockReturnValue({ select });
    from.mockReturnValueOnce({ insert });
    await expect(referralService.createReferralCode('user-1', ' sqtest ')).rejects.toMatchObject({
      code: 'CREATE_CODE_FAILED',
    });
    expect(from).toHaveBeenCalledWith('referrals');
    expect(insert).toHaveBeenCalledWith({
      referrer_id: 'user-1', referred_id: null, code: 'SQTEST', claimed: false,
    });
  });

  it('preserves server rejection rather than reporting a successful redemption', async () => {
    rpc.mockImplementationOnce(async () => ({ data: { success: false, error: 'Already claimed' }, error: null }));
    await expect(referralService.applyReferralCodeOnSignup(' sqtest ', 'user-2')).resolves.toEqual({
      success: false, error: 'Already claimed',
    });
    expect(rpc).toHaveBeenCalledWith('apply_referral_code', { p_code: 'SQTEST', p_user_id: 'user-2' });
  });
});
