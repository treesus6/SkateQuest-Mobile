import { supabase } from './supabase';
import { ServiceError } from './serviceError';
export interface SkillProofCard {
  id: string;
  cadence: 'daily' | 'weekly';
  title: string;
  trick: string;
  criteria: string;
  difficulty: number;
  reward: number;
  challenge_id: string | null;
  completed: boolean;
  pending: boolean;
}
const rec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const valid = (v: unknown): v is SkillProofCard =>
  rec(v) &&
  typeof v.id === 'string' &&
  (v.cadence === 'daily' || v.cadence === 'weekly') &&
  typeof v.title === 'string' &&
  typeof v.trick === 'string' &&
  typeof v.criteria === 'string' &&
  typeof v.difficulty === 'number' &&
  Number.isInteger(v.difficulty) &&
  v.difficulty >= 1 &&
  v.difficulty <= 5 &&
  typeof v.reward === 'number' &&
  Number.isInteger(v.reward) &&
  v.reward > 0 &&
  v.reward <= 200 &&
  (typeof v.challenge_id === 'string' || v.challenge_id === null) &&
  typeof v.completed === 'boolean' &&
  typeof v.pending === 'boolean';
export const rotatingProofService = {
  async list(): Promise<SkillProofCard[]> {
    const { data, error } = await supabase.rpc('list_rotating_proof_challenges');
    if (error) throw new ServiceError(error.message, 'SKILL_PROOF_LIST', error);
    if (!Array.isArray(data) || data.length > 3 || !data.every(valid))
      throw new ServiceError('Invalid rotating challenge list', 'SKILL_PROOF_INVALID');
    return data;
  },
  async start(id: string): Promise<string> {
    const { data, error } = await supabase.rpc('start_rotating_proof_challenge', { p_slot_id: id });
    if (error) throw new ServiceError(error.message, 'SKILL_PROOF_START', error);
    if (!rec(data) || typeof data.challenge_id !== 'string')
      throw new ServiceError('Invalid proof challenge', 'SKILL_PROOF_INVALID');
    return data.challenge_id;
  },
};
