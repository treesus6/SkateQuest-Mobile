import { afterEach, expect, it, jest } from '@jest/globals';
import { skateGameService } from '../../lib/skateGameService';

const mockRpc = jest.fn<() => Promise<unknown>>();
jest.mock('../../lib/supabase', () => ({
  supabase: { rpc: (...args: []) => mockRpc(...args) },
}));
jest.mock('../../lib/logger', () => ({ Logger: { error: jest.fn() } }));

const original = process.env.EXPO_PUBLIC_SKATE_TURN_V2;
const input = {
  gameId: 'game',
  trickName: 'Ollie',
  landed: true,
  expectedTurn: 2,
  expectedPhase: 'match',
} as const;
const args = { p_game_id: 'game', p_trick_name: 'Ollie', p_landed: true, p_media_id: null };

afterEach(() => {
  mockRpc.mockReset();
  if (original === undefined) delete process.env.EXPO_PUBLIC_SKATE_TURN_V2;
  else process.env.EXPO_PUBLIC_SKATE_TURN_V2 = original;
});

it('preserves v1 until the migration is enabled', async () => {
  delete process.env.EXPO_PUBLIC_SKATE_TURN_V2;
  mockRpc.mockResolvedValue({ data: { game_id: 'game', status: 'active' } });
  await skateGameService.submitTurn(input);
  expect(mockRpc).toHaveBeenCalledWith('submit_skate_game_turn', args);
});

it('never falls back to v1 after an ambiguous v2 write', async () => {
  process.env.EXPO_PUBLIC_SKATE_TURN_V2 = 'true';
  mockRpc.mockResolvedValue({ data: null, error: null });
  await expect(skateGameService.submitTurn(input)).rejects.toThrow();
  expect(mockRpc).toHaveBeenCalledTimes(1);
  expect(mockRpc).toHaveBeenCalledWith('submit_skate_game_turn_v2', {
    ...args,
    p_expected_turn: 2,
    p_expected_phase: 'match',
  });
});
