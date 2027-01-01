import { supabase } from './supabase';

export type SkateTVBlock = { blocked_user_id: string; profiles: { username?: string | null } | null };

async function requireActor(actorId: string) {
  const { data, error } = await supabase.auth.getUser();
  if (error || !actorId || data.user?.id !== actorId) throw new Error('Sign in again to manage blocks');
}

export async function readSkateTVBlocks(actorId: string): Promise<SkateTVBlock[]> {
  await requireActor(actorId);
  const { data, error } = await supabase.from('blocked_users')
    .select('blocked_user_id,profiles!blocked_users_blocked_user_id_fkey(username)')
    .eq('user_id', actorId).not('blocked_user_id', 'is', null);
  if (error) throw error;
  return (data ?? []) as unknown as SkateTVBlock[];
}

export async function setSkateTVBlock(actorId: string, targetId: string, blocked: boolean): Promise<SkateTVBlock[]> {
  await requireActor(actorId);
  if (!targetId || actorId === targetId) throw new Error('Choose another skater');
  if (blocked) {
    const { error } = await supabase.from('blocked_users').insert({ user_id: actorId, blocked_user_id: targetId });
    if (error && error.code !== '23505') throw error;
  } else {
    const { error } = await supabase.from('blocked_users').delete().eq('user_id', actorId).eq('blocked_user_id', targetId);
    if (error) throw error;
  }
  const rows = await readSkateTVBlocks(actorId);
  if (rows.some(row => row.blocked_user_id === targetId) !== blocked) throw new Error('Block state not confirmed');
  return rows;
}
