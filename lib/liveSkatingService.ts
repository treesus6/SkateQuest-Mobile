import { supabase } from './supabase';

type SkaterProfile = { username: string | null; avatar_url: string | null } | null;

export interface SpotPresence {
  id: string;
  user_id: string;
  park_name: string | null;
  message: string | null;
  created_at: string;
  expires_at: string;
  profiles: SkaterProfile;
}

export interface CruisingPresence {
  user_id: string;
  started_at: string;
  expires_at: string;
  profiles?: SkaterProfile;
}

export type LiveSkater = SpotPresence & { mode: 'spot' | 'cruising' };

/** Never invent a map spot for a location-free status. Display at most one
 * current status per account, preferring whichever was set most recently. */
export function mergeLiveSkaters(
  spots: SpotPresence[],
  cruising: CruisingPresence[],
  limit = 50,
  now = Date.now()
): LiveSkater[] {
  const entries: LiveSkater[] = [
    ...spots.map(spot => ({ ...spot, mode: 'spot' as const })),
    ...cruising.map(status => ({
      id: 'cruising:' + status.user_id,
      user_id: status.user_id,
      park_name: null,
      message: null,
      created_at: status.started_at,
      expires_at: status.expires_at,
      profiles: status.profiles ?? null,
      mode: 'cruising' as const,
    })),
  ];
  entries.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const seen = new Set<string>();
  return entries.filter(entry => {
    if (!entry.user_id || !(Date.parse(entry.expires_at) > now) || seen.has(entry.user_id)) return false;
    seen.add(entry.user_id);
    return true;
  }).slice(0, limit);
}

async function readOwn(userId: string): Promise<CruisingPresence | null> {
  const { data, error } = await supabase.from('skating_now')
    .select('user_id,started_at,expires_at').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return data as CruisingPresence | null;
}

export const liveSkatingService = {
  async getActive(limit = 50): Promise<LiveSkater[]> {
    const now = new Date().toISOString();
    const [spots, cruising] = await Promise.all([
      supabase.from('live_checkins')
        .select('id,user_id,park_name,message,created_at,expires_at,profiles(username,avatar_url)')
        .gt('expires_at', now).order('created_at', { ascending: false }).limit(limit),
      supabase.from('skating_now')
        .select('user_id,started_at,expires_at,profiles(username,avatar_url)')
        .gt('expires_at', now).order('started_at', { ascending: false }).limit(limit),
    ]);
    if (spots.error) throw spots.error;
    if (cruising.error) throw cruising.error;
    return mergeLiveSkaters(
      (spots.data ?? []) as unknown as SpotPresence[],
      (cruising.data ?? []) as unknown as CruisingPresence[],
      limit
    );
  },

  async getOwn(userId: string): Promise<CruisingPresence | null> {
    const status = await readOwn(userId);
    return status && Date.parse(status.expires_at) > Date.now() ? status : null;
  },

  async start(userId: string): Promise<CruisingPresence> {
    // The RPC takes no user/location argument; the server binds auth.uid().
    const { data, error } = await supabase.rpc('start_skating_now');
    if (error) throw error;
    const status = await readOwn(userId);
    if (!status || typeof data !== 'string' ||
        Date.parse(status.expires_at) !== Date.parse(data)) {
      throw new Error('Skating status could not be confirmed. Refresh to check your status.');
    }
    return status;
  },

  async stop(userId: string): Promise<void> {
    const { error } = await supabase.from('skating_now').delete().eq('user_id', userId);
    if (error) throw error;
    if (await readOwn(userId)) {
      throw new Error('Your skating status could not be cleared. Please try again.');
    }
  },
};
