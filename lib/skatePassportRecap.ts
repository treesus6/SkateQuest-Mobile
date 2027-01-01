import { supabase } from './supabase';
import { ServiceError } from './serviceError';
export type PassportRecap = {
  year: number;
  week?: {
    sessions: number;
    active_minutes: number;
    trick_logs: number;
    mapped_spots: number;
  } | null;
  sessions: number;
  active_minutes: number;
  mapped_spots: number;
  verified_proofs: number;
  distinct_tricks: number;
  crew_battle_votes: number;
  crew_territory_spots: number;
  hunt_stamps: number;
  hunt_proofs: number;
  top_spots: { id: string; name: string; sessions: number; active_minutes: number }[];
  months: { month: number; sessions: number; active_minutes: number }[];
};
const rec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const count = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
function valid(v: unknown, year: number): v is PassportRecap {
  if (
    !rec(v) ||
    v.year !== year ||
    (v.week != null &&
      (!rec(v.week) ||
        !count(v.week.sessions) ||
        !count(v.week.active_minutes) ||
        !count(v.week.trick_logs) ||
        !count(v.week.mapped_spots))) ||
    ![
      'sessions',
      'active_minutes',
      'mapped_spots',
      'verified_proofs',
      'distinct_tricks',
      'crew_battle_votes',
      'crew_territory_spots',
      'hunt_stamps',
      'hunt_proofs',
    ].every(k => count(v[k]))
  )
    return false;
  return (
    Array.isArray(v.top_spots) &&
    v.top_spots.length <= 5 &&
    v.top_spots.every(
      s =>
        rec(s) &&
        typeof s.id === 'string' &&
        typeof s.name === 'string' &&
        count(s.sessions) &&
        count(s.active_minutes)
    ) &&
    Array.isArray(v.months) &&
    v.months.length === 12 &&
    v.months.every(
      (m, i) => rec(m) && m.month === i + 1 && count(m.sessions) && count(m.active_minutes)
    )
  );
}
export async function getPassportRecap(year: number): Promise<PassportRecap> {
  const { data, error } = await supabase.rpc('get_skate_passport_recap', { p_year: year });
  if (error) throw new ServiceError(error.message, 'PASSPORT_RECAP_LOAD', error);
  if (!valid(data, year)) throw new ServiceError('Invalid skate recap', 'PASSPORT_RECAP_INVALID');
  return data;
}
