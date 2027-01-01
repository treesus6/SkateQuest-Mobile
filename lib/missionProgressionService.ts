import { supabase } from './supabase';
import { ServiceError } from './serviceError';

export const missionActions = [
  'sessions',
  'map',
  'challenges',
  'trick-bingo',
  'spot-mission-routes',
  'crew-battles',
] as const;
export type MissionAction = (typeof missionActions)[number];
export type ProgressionMission = {
  id: string;
  title: string;
  description: string;
  target: number;
  progress: number;
  reward: number;
  claimed: boolean;
  action: MissionAction;
  expires_at: string;
};
export type ProgressionBoard = {
  day: string;
  week: string;
  streak: number;
  bonus_unlock_target: number;
  daily: ProgressionMission[];
  bonus: ProgressionMission[];
  weekly: ProgressionMission[];
};
export type ProgressionClaim = {
  success: boolean;
  xp_awarded: number;
  already_claimed?: boolean;
  progress?: number;
  required?: number;
  error?: string;
};
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const integer = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const date = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
function validMission(value: unknown): value is ProgressionMission {
  return (
    record(value) &&
    typeof value.id === 'string' &&
    typeof value.title === 'string' &&
    typeof value.description === 'string' &&
    integer(value.target) &&
    value.target > 0 &&
    integer(value.progress) &&
    value.progress <= value.target &&
    integer(value.reward) &&
    value.reward > 0 &&
    value.reward <= 300 &&
    typeof value.claimed === 'boolean' &&
    typeof value.expires_at === 'string' &&
    Number.isFinite(Date.parse(value.expires_at)) &&
    missionActions.includes(value.action as MissionAction)
  );
}
function validBoard(value: unknown): value is ProgressionBoard {
  if (
    !record(value) ||
    !date(value.day) ||
    !date(value.week) ||
    !integer(value.streak) ||
    value.bonus_unlock_target !== 3 ||
    !Array.isArray(value.daily) ||
    !Array.isArray(value.bonus) ||
    !Array.isArray(value.weekly)
  )
    return false;
  if (value.daily.length > 4 || value.bonus.length > 2 || value.weekly.length > 3) return false;
  const missions = [...value.daily, ...value.bonus, ...value.weekly];
  return missions.every(validMission) && new Set(missions.map(m => m.id)).size === missions.length;
}
function validClaim(value: unknown): value is ProgressionClaim {
  return (
    record(value) &&
    typeof value.success === 'boolean' &&
    integer(value.xp_awarded) &&
    value.xp_awarded <= 300 &&
    (value.success || value.xp_awarded === 0) &&
    (value.error === undefined || typeof value.error === 'string') &&
    (value.already_claimed === undefined || typeof value.already_claimed === 'boolean') &&
    (value.progress === undefined || integer(value.progress)) &&
    (value.required === undefined || integer(value.required))
  );
}
export const missionProgressionService = {
  async getBoard(): Promise<ProgressionBoard> {
    const { data, error } = await supabase.rpc('get_mission_progression');
    if (error) throw new ServiceError(error.message, 'MISSION_PROGRESSION_LOAD', error);
    if (!validBoard(data))
      throw new ServiceError('Invalid mission board', 'MISSION_PROGRESSION_INVALID');
    return data;
  },
  async claim(id: string): Promise<ProgressionClaim> {
    const { data, error } = await supabase.rpc('claim_progression_mission', { p_mission_id: id });
    if (error) throw new ServiceError(error.message, 'MISSION_PROGRESSION_CLAIM', error);
    if (!validClaim(data))
      throw new ServiceError('Invalid mission claim response', 'MISSION_PROGRESSION_INVALID');
    return data;
  },
};
