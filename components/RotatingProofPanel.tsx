import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { rotatingProofService, SkillProofCard } from '../lib/rotatingProofService';
import { useAuthStore } from '../stores/useAuthStore';
import { useNavigation } from '../lib/useNavigation';
import Logger from '../lib/logger';
export default function RotatingProofPanel() {
  const user = useAuthStore(state => state.user?.id);
  const navigation = useNavigation();
  const [cards, setCards] = useState<SkillProofCard[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const lock = useRef(false);
  const seq = useRef(0);
  const current = useRef(user);
  current.current = user;
  const load = useCallback(async () => {
    const ticket = ++seq.current;
    if (!user) {
      setCards([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await rotatingProofService.list();
      if (ticket === seq.current && current.current === user) setCards(result);
    } catch (e) {
      if (ticket === seq.current && current.current === user) {
        setCards([]);
        setError('Rotating challenge board unavailable. Tap refresh to retry.');
        Logger.error('Rotating skill proof load failed', e);
      }
    } finally {
      if (ticket === seq.current) setLoading(false);
    }
  }, [user]);
  useFocusEffect(
    useCallback(() => {
      setCards([]);
      void load();
      return () => {
        seq.current++;
      };
    }, [load])
  );
  const submit = async (card: SkillProofCard) => {
    if (!user || lock.current || card.completed || card.pending) return;
    lock.current = true;
    setBusy(card.id);
    setError(null);
    try {
      const challengeId = card.challenge_id ?? (await rotatingProofService.start(card.id));
      if (current.current !== user) return;
      navigation.navigate('UploadMedia', { challengeId, initialTrickName: card.trick });
    } catch (e) {
      if (current.current === user) {
        setError(e instanceof Error ? e.message : 'Failed to start the challenge.');
        Logger.error('Rotating skill proof start failed', e);
      }
    } finally {
      if (current.current === user) {
        lock.current = false;
        setBusy(null);
      }
    }
  };
  if (!user) return null;
  return (
    <View style={s.panel}>
      <View style={s.row}>
        <Text style={s.kicker}>ROTATING // SKILL PROOF</Text>
        <Pressable onPress={() => void load()}>
          <Text style={s.kicker}>REFRESH</Text>
        </Pressable>
      </View>
      <Text style={s.title}>FILM THE LINE.</Text>
      <Text style={s.copy}>
        Two fresh trick choices daily and a weekly line. Start a challenge to keep it for up to 14
        days while your clip is judged.
      </Text>
      {loading && <ActivityIndicator color="#D8F04B" />}
      {error && (
        <Text accessibilityRole="alert" style={s.copy}>
          {error}
        </Text>
      )}
      {cards.map(card => (
        <View style={s.card} key={card.id}>
          <Text style={s.kicker}>
            {card.cadence.toUpperCase()} · LEVEL {card.difficulty} · {card.reward} XP
          </Text>
          <Text style={s.titleSmall}>{card.title}</Text>
          <Text style={s.copy}>{card.criteria}</Text>
          {card.completed || card.pending ? (
            <Text style={s.kicker}>
              {card.completed ? 'VERIFIED' : 'AWAITING COMMUNITY APPROVAL'}
            </Text>
          ) : (
            <Pressable
              accessibilityRole="button"
              disabled={busy !== null}
              style={s.button}
              onPress={() => void submit(card)}
            >
              <Text style={s.buttonText}>
                {busy === card.id
                  ? 'STARTING…'
                  : card.challenge_id
                    ? 'SUBMIT CLIP'
                    : 'START & FILM'}
              </Text>
            </Pressable>
          )}
        </View>
      ))}
      <Pressable
        accessibilityRole="button"
        style={s.button}
        onPress={() => navigation.navigate('SpotHunts')}
      >
        <Text style={s.buttonText}>FIND REAL PARK CHALLENGES</Text>
      </Pressable>
    </View>
  );
}
const s = StyleSheet.create({
  panel: { margin: 14, gap: 10 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  kicker: { color: '#D8F04B', fontWeight: '900', fontSize: 11, letterSpacing: 0.8 },
  title: { color: '#F5F0E7', fontSize: 25, fontWeight: '900' },
  titleSmall: { color: '#F5F0E7', fontSize: 19, fontWeight: '900' },
  copy: { color: '#A6AFBC', fontSize: 13, lineHeight: 19 },
  card: {
    gap: 8,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: '#343B46',
    backgroundColor: '#13171D',
    padding: 14,
  },
  button: { backgroundColor: '#D8F04B', borderRadius: 9, padding: 12 },
  buttonText: { color: '#07080B', fontWeight: '900', fontSize: 11 },
});
