/// <reference path="../../types/testEnvShims.d.ts" />
import { it, expect } from '@jest/globals';
import { rotatingProofService } from '../../lib/rotatingProofService';
import { supabase } from '../../lib/supabase';
const rpc = supabase.rpc as unknown as { mockResolvedValue: (v: any) => void };
it('returns server-issued proof challenges and starts the actual slot', async () => {
  const challenge = {
    id: 'slot-1',
    cadence: 'daily',
    title: 'Ollie',
    trick: 'Ollie',
    criteria: 'Land and roll away',
    difficulty: 1,
    reward: 50,
    challenge_id: null,
    completed: false,
    pending: false,
  };
  rpc.mockResolvedValue({ data: [challenge], error: null });
  await expect(rotatingProofService.list()).resolves.toEqual([challenge]);
  rpc.mockResolvedValue({
    data: { challenge_id: 'challenge-1', already_started: false },
    error: null,
  });
  await expect(rotatingProofService.start('slot-1')).resolves.toBe('challenge-1');
  expect(supabase.rpc).toHaveBeenCalledWith('start_rotating_proof_challenge', {
    p_slot_id: 'slot-1',
  });
});
it('surfaces failed start without fabricating a challenge id', async () => {
  rpc.mockResolvedValue({ data: null, error: { message: 'Challenge choice is not available' } });
  await expect(rotatingProofService.start('slot-1')).rejects.toThrow('not available');
});
