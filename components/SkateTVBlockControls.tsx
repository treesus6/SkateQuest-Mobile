import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { SkateTVBlock } from '../lib/skateTVBlocks';

type Props = { busy: boolean; onChange: (targetId: string, blocked: boolean) => Promise<void> };

export function BlockSkaterButton({ targetId, username, busy, onChange }: Props & { targetId: string; username: string }) {
  const [confirm, setConfirm] = useState(false);
  const [failed, setFailed] = useState(false);
  const inFlight = useRef(false);
  const submit = async () => {
    if (inFlight.current || busy) return;
    inFlight.current = true;
    setFailed(false);
    try { await onChange(targetId, true); setConfirm(false); }
    catch { setFailed(true); }
    finally { inFlight.current = false; }
  };
  return <View>
    {confirm ? <>
      <Text style={s.text}>Hide clips from @{username} on SkateTV? You can unblock them in Blocked skaters.</Text>
      {failed && <Text accessibilityRole="alert" style={s.text}>Block could not be confirmed. Try again.</Text>}
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => void submit()} style={s.button}><Text style={s.action}>Confirm block</Text></Pressable>
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => { setConfirm(false); setFailed(false); }} style={s.button}><Text style={s.action}>Cancel block</Text></Pressable>
    </> : <Pressable accessibilityRole="button" disabled={busy} onPress={() => setConfirm(true)} style={s.button}><Text style={s.action}>Block skater</Text></Pressable>}
  </View>;
}

export function BlockedSkatersPanel({ rows, busy, onChange }: Props & { rows: SkateTVBlock[] }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const inFlight = useRef(false);
  const submit = async (id: string) => {
    if (inFlight.current || busy) return;
    inFlight.current = true;
    setFailed(false);
    try { await onChange(id, false); setConfirm(null); }
    catch { setFailed(true); }
    finally { inFlight.current = false; }
  };
  return <View style={s.panel}>
    <Pressable accessibilityRole="button" onPress={() => setOpen(!open)} style={s.button}><Text style={s.action}>Blocked skaters ({rows.length})</Text></Pressable>
    {open && <>
      {rows.length === 0 && <Text style={s.text}>No blocked skaters.</Text>}
      {rows.map(row => <View key={row.blocked_user_id}>
        <Text style={s.text}>{row.profiles?.username ? '@' + row.profiles.username : 'Unavailable skater (' + row.blocked_user_id.slice(-6) + ')'}</Text>
        {confirm === row.blocked_user_id ? <>
          {failed && <Text accessibilityRole="alert" style={s.text}>Unblock could not be confirmed. Try again.</Text>}
          <Pressable accessibilityRole="button" disabled={busy} onPress={() => void submit(row.blocked_user_id)} style={s.button}><Text style={s.action}>Confirm unblock</Text></Pressable>
          <Pressable accessibilityRole="button" disabled={busy} onPress={() => { setConfirm(null); setFailed(false); }} style={s.button}><Text style={s.action}>Cancel unblock</Text></Pressable>
        </> : <Pressable accessibilityRole="button" disabled={busy} onPress={() => { setConfirm(row.blocked_user_id); setFailed(false); }} style={s.button}><Text style={s.action}>Unblock skater</Text></Pressable>}
      </View>)}
    </>}
  </View>;
}

const s = StyleSheet.create({
  panel: { marginHorizontal: 14, marginTop: 10, borderRadius: 12, padding: 8, backgroundColor: '#F6F0E5' },
  text: { color: '#25252A', fontSize: 14 },
  action: { color: '#07080B', fontSize: 14, fontWeight: '700' },
  button: { minHeight: 44, paddingVertical: 12, paddingHorizontal: 8 },
});
