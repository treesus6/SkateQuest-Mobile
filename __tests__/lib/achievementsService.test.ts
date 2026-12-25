/// <reference path="../../types/testEnvShims.d.ts" />
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { achievementsService } from '../../lib/achievementsService';
const mockRpc = jest.fn();
jest.mock('../../lib/supabase', () => ({supabase: {rpc: (...args: unknown[]) => mockRpc(...args)}}));
describe('achievement RPC compatibility', () => {
  beforeEach(() => jest.clearAllMocks());
  it('normalizes the production id shape and the new achievement_id shape', async () => {
    mockRpc.mockResolvedValue({data:[{id:'first',name:'First Session'},{achievement_id:'second',name:'Marathon Skater'},{name:'invalid'}],error:null});
    await expect(achievementsService.checkAndUnlockAchievements('user')).resolves.toEqual([
      {id:'first',achievement_id:'first',name:'First Session'},
      {id:'second',achievement_id:'second',name:'Marathon Skater'},
    ]);
  });
  it('does not fabricate badge IDs when a legacy RPC returns a count', async () => {
    mockRpc.mockResolvedValue({data:2,error:null});
    await expect(achievementsService.checkAndUnlockAchievements('user')).resolves.toEqual([]);
  });
});
