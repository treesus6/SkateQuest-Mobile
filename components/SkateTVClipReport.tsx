import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { moderationService, type UserReport } from '../lib/moderationService';

const reasons: { label: string; value: UserReport['report_type'] }[] = [
  { label: 'Harassment', value: 'harassment' },
  { label: 'Inappropriate content', value: 'inappropriate_content' },
  { label: 'Spam', value: 'spam' },
  { label: 'Other', value: 'other' },
];

export function SkateTVClipReport({ actorId, clip }: {
  actorId: string;
  clip: { id: string; user_id: string; title: string };
}) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<UserReport['report_type'] | null>(null);
  const [reason, setReason] = useState('');
  const [status, setStatus] = useState<'idle' | 'saving' | 'error' | 'sent'>('idle');
  const inFlight = useRef(false);

  if (!actorId || !clip.user_id || actorId === clip.user_id) return null;

  const submit = async () => {
    if (inFlight.current || !category || !reason.trim()) return;
    inFlight.current = true;
    setStatus('saving');
    try {
      await moderationService.reportSkateTVClip(actorId, clip, category, reason);
      setStatus('sent');
      setOpen(false);
      setReason('');
      setCategory(null);
    } catch {
      setStatus('error');
    } finally {
      inFlight.current = false;
    }
  };

  return (
    <View style={styles.wrapper}>
      {status === 'sent' ? (
        <Text accessibilityRole="alert" style={styles.text}>Clip report confirmed. Moderators can review it.</Text>
      ) : !open ? (
        <Pressable accessibilityRole="button" onPress={() => setOpen(true)} style={styles.control}>
          <Text style={styles.action}>Report clip</Text>
        </Pressable>
      ) : (
        <View style={styles.form}>
          <Text style={styles.title}>Report this clip</Text>
          <Text style={styles.text}>{clip.title}</Text>
          <Text style={styles.text}>Choose a reason. Do not include private contact details.</Text>
          {reasons.map(item => (
            <Pressable key={item.value} accessibilityRole="button" accessibilityState={{ selected: category === item.value, disabled: status === 'saving' }} disabled={status === 'saving'} onPress={() => setCategory(item.value)} style={[styles.control, category === item.value && styles.selected]}>
              <Text style={styles.action}>{item.label}</Text>
            </Pressable>
          ))}
          <TextInput accessibilityLabel="Report details" placeholder="What happened?" placeholderTextColor="#5E5A52" value={reason} onChangeText={setReason} editable={status !== 'saving'} multiline maxLength={500} style={styles.input} />
          {status === 'error' && <Text accessibilityRole="alert" style={styles.text}>Clip report could not be confirmed. Please try again.</Text>}
          <Pressable accessibilityRole="button" disabled={!category || !reason.trim() || status === 'saving'} onPress={() => void submit()} style={[styles.control, (!category || !reason.trim() || status === 'saving') && styles.disabled]}>
            <Text style={styles.action}>{status === 'saving' ? 'Sending…' : 'Submit clip report'}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" disabled={status === 'saving'} onPress={() => { setOpen(false); setCategory(null); setReason(''); setStatus('idle'); }} style={styles.control}>
            <Text style={styles.action}>Cancel report</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { marginTop: 8 },
  form: { gap: 6, paddingVertical: 6 },
  title: { color: '#07080B', fontSize: 16, fontWeight: '700' },
  text: { color: '#25252A', fontSize: 14 },
  action: { color: '#07080B', fontSize: 14, fontWeight: '700' },
  control: { paddingVertical: 12, paddingHorizontal: 8, minHeight: 44, borderRadius: 8 },
  selected: { backgroundColor: '#D9F34A', borderWidth: 1, borderColor: '#07080B' },
  disabled: { opacity: 0.5 },
  input: { color: '#07080B', padding: 10, borderWidth: 1, borderColor: '#62605A', borderRadius: 8, minHeight: 72 },
});
