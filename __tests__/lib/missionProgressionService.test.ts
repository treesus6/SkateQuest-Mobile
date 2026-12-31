/// <reference path="../../types/testEnvShims.d.ts" />
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { missionProgressionService } from '../../lib/missionProgressionService';
import { supabase } from '../../lib/supabase';
const rpc = supabase.rpc as unknown as { mockResolvedValue: (v: any) => void };
const mission = {
  id: 'm1',
  title: 'First Push',
  description: 'Skate 15 minutes',
  target: 15,
  progress: 10,
  reward: 35,
  claimed: false,
  action: 'sessions',
  expires_at: '2027-01-01T00:00:00Z',
};
const board = {
  day: '2026-12-31',
  week: '2026-12-28',
  streak: 2,
  bonus_unlock_target: 3,
  daily: [mission],
  bonus: [],
  weekly: [],
};
describe('mission progression service', () => {
  beforeEach(() => jest.clearAllMocks());
  it('loads a server verified board without a user ID argument', async () => {
    rpc.mockResolvedValue({ data: board, error: null });
    await expect(missionProgressionService.getBoard()).resolves.toEqual(board);
    expect(supabase.rpc).toHaveBeenCalledWith('get_mission_progression');
  });
  it('rejects malformed progress instead of showing fake XP or navigation', async () => {
    rpc.mockResolvedValue({
      data: { ...board, daily: [{ ...mission, progress: 16, action: 'https://evil.invalid' }] },
      error: null,
    });
    await expect(missionProgressionService.getBoard()).rejects.toThrow('Invalid mission board');
  });
  it('claims only the server assigned mission id and respects real award', async () => {
    rpc.mockResolvedValue({
      data: { success: true, xp_awarded: 0, already_claimed: true, progress: 15, required: 15 },
      error: null,
    });
    await expect(missionProgressionService.claim('m1')).resolves.toMatchObject({
      xp_awarded: 0,
      already_claimed: true,
    });
    expect(supabase.rpc).toHaveBeenCalledWith('claim_progression_mission', { p_mission_id: 'm1' });
  });
  it('does not treat server rejection as a successful claim', async () => {
    rpc.mockResolvedValue({
      data: { success: false, error: 'Mission expired', xp_awarded: 0 },
      error: null,
    });
    await expect(missionProgressionService.claim('m1')).resolves.toMatchObject({
      success: false,
      error: 'Mission expired',
    });
  });
  it('surfaces transport failure', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'offline' } });
    await expect(missionProgressionService.getBoard()).rejects.toThrow('offline');
  });
});
