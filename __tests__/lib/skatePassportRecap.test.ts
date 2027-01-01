/// <reference path="../../types/testEnvShims.d.ts" />
import { it, expect } from '@jest/globals';
import { getPassportRecap } from '../../lib/skatePassportRecap';
import { supabase } from '../../lib/supabase';
const rpc = supabase.rpc as unknown as { mockResolvedValue: (value: any) => void };
const data = {
  year: 2026,
  sessions: 5,
  active_minutes: 90,
  mapped_spots: 2,
  verified_proofs: 1,
  distinct_tricks: 1,
  crew_battle_votes: 1,
  crew_territory_spots: 0,
  hunt_stamps: 1,
  hunt_proofs: 0,
  top_spots: [{ id: 'spot', name: 'Park', sessions: 3, active_minutes: 60 }],
  months: Array.from({ length: 12 }, (_, i) => ({
    month: i + 1,
    sessions: 0,
    active_minutes: 0,
  })),
};

it('requests only the year and accepts server-derived recap', async () => {
  rpc.mockResolvedValue({ data, error: null });
  await expect(getPassportRecap(2026)).resolves.toEqual(data);
  expect(supabase.rpc).toHaveBeenCalledWith('get_skate_passport_recap', { p_year: 2026 });
});
it('rejects a missing recap rather than showing invented zero activity', async () => {
  rpc.mockResolvedValue({ data: null, error: null });
  await expect(getPassportRecap(2026)).rejects.toThrow('Invalid skate recap');
});
it('rejects a stale year or out-of-order monthly activity', async () => {
  rpc.mockResolvedValue({ data, error: null });
  await expect(getPassportRecap(2025)).rejects.toThrow('Invalid skate recap');
  rpc.mockResolvedValue({ data: { ...data, months: [...data.months].reverse() }, error: null });
  await expect(getPassportRecap(2026)).rejects.toThrow('Invalid skate recap');
});
it('surfaces RPC errors even when a response includes data', async () => {
  rpc.mockResolvedValue({ data, error: { message: 'Authentication required' } });
  await expect(getPassportRecap(2026)).rejects.toThrow('Authentication required');
});
it('accepts optional weekly stats but rejects malformed totals', async () => {
  const week = { sessions: 1, active_minutes: 2, mapped_spots: 0, trick_logs: 3 };
  rpc.mockResolvedValue({ data: { ...data, week }, error: null });
  await expect(getPassportRecap(2026)).resolves.toMatchObject({ week });
  rpc.mockResolvedValue({ data: { ...data, week: { ...week, active_minutes: -1 } }, error: null });
  await expect(getPassportRecap(2026)).rejects.toThrow('Invalid skate recap');
});
