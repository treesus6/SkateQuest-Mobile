import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { getPassportRecap, PassportRecap } from '../lib/skatePassportRecap';
import { useAuthStore } from '../stores/useAuthStore';
import { useNavigation } from '../lib/useNavigation';
import Logger from '../lib/logger';
const labels = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
export default function PassportRecapPanel() {
  const user = useAuthStore(state => state.user?.id);
  const navigation = useNavigation();
  const thisYear = new Date().getUTCFullYear();
  const [year, setYear] = useState(thisYear);
  const [snapshot, setData] = useState<{ owner: string; recap: PassportRecap } | null>(null);
  const data =
    snapshot && snapshot.owner === user && snapshot.recap.year === year ? snapshot.recap : null;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const request = useRef(0);
  const current = useRef(user);
  current.current = user;
  const load = useCallback(async () => {
    const id = ++request.current;
    if (!user) {
      setData(null);
      return;
    }
    setData(null);
    setError(false);
    setLoading(true);
    try {
      const recap = await getPassportRecap(year);
      if (id === request.current && current.current === user) setData({ owner: user, recap });
    } catch (e) {
      if (id === request.current && current.current === user) {
        Logger.error('Passport recap load failed', e);
        setError(true);
      }
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [user, year]);
  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        request.current++;
      };
    }, [load])
  );
  if (!user) return null;
  const max = Math.max(1, ...(data?.months.map(m => m.active_minutes) ?? []));
  const stats = data
    ? [
        ['SESSIONS', data.sessions],
        ['ACTIVE MINUTES', data.active_minutes],
        ['MAPPED SPOTS', data.mapped_spots],
        ['APPROVED CLIPS', data.verified_proofs],
        ['VERIFIED TRICK TYPES', data.distinct_tricks],
        ['HUNT STAMPS', data.hunt_stamps],
        ['HUNT PROOFS', data.hunt_proofs],
        ['CREW SPOTS SCORED', data.crew_territory_spots],
        ['CREW BATTLE VOTES', data.crew_battle_votes],
      ]
    : [];
  return (
    <View style={s.box}>
      <Text style={s.kicker}>YOUR PRIVATE SKATE HISTORY</Text>
      <View style={s.row}>
        <Text style={s.title}>{year} RECAP.</Text>
        <View style={s.row}>
          <Pressable
            accessibilityRole="button"
            disabled={year <= thisYear - 10}
            onPress={() => setYear(y => Math.max(thisYear - 10, y - 1))}
            style={s.nav}
          >
            <Text style={s.navText}>‹</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={year >= thisYear}
            onPress={() => setYear(y => Math.min(thisYear, y + 1))}
            style={s.nav}
          >
            <Text style={s.navText}>›</Text>
          </Pressable>
        </View>
      </View>
      <Text style={s.copy}>
        From finished server-timed sessions, community-approved proofs and your own passport
        activity. This recap isn't public.
      </Text>
      {loading && <ActivityIndicator color="#D8F04B" />}
      {error && (
        <Pressable onPress={() => void load()}>
          <Text accessibilityRole="alert" style={s.copy}>
            Recap unavailable. Tap to retry.
          </Text>
        </Pressable>
      )}
      {data && (
        <>
          {data.week && year === thisYear && (
            <View style={s.stat}>
              <Text style={s.kicker}>THIS WEEK · SINCE MONDAY UTC</Text>
              <Text style={s.copy}>
                {data.week.active_minutes} active min · {data.week.sessions} sessions
              </Text>
              <Text style={s.copy}>
                {data.week.trick_logs} trick logs · {data.week.mapped_spots} mapped spots
              </Text>
            </View>
          )}
          <View style={s.grid}>
            {stats.map(([k, v]) => (
              <View key={k} style={s.stat}>
                <Text style={s.number}>{v}</Text>
                <Text style={s.kicker}>{k}</Text>
              </View>
            ))}
          </View>
          <Text style={s.kicker}>ACTIVE MINUTES BY MONTH (UTC)</Text>
          <View style={s.chart}>
            {data.months.map(m => (
              <View
                style={s.column}
                key={m.month}
                accessibilityLabel={`${m.month}: ${m.active_minutes} active minutes`}
              >
                <Text style={s.small}>{m.active_minutes}</Text>
                <View style={s.track}>
                  <View style={[s.bar, { height: `${(m.active_minutes / max) * 100}%` }]} />
                </View>
                <Text style={s.small}>{labels[m.month - 1]}</Text>
              </View>
            ))}
          </View>
          <Text style={s.kicker}>MOST-SKATED MAPPED SPOTS</Text>
          {data.top_spots.length ? (
            data.top_spots.map(spot => (
              <View style={s.row} key={spot.id}>
                <Text style={[s.copy, { flex: 1 }]}>{spot.name}</Text>
                <Text style={s.copy}>
                  {spot.active_minutes} min · {spot.sessions} sessions
                </Text>
              </View>
            ))
          ) : (
            <Text style={s.copy}>No completed mapped sessions in this year yet.</Text>
          )}
        </>
      )}
      <Pressable
        style={s.button}
        accessibilityRole="button"
        onPress={() => navigation.navigate('SpotHunts')}
      >
        <Text style={s.buttonText}>FIND NEW PASSPORT STAMPS</Text>
      </Pressable>
    </View>
  );
}
const s = StyleSheet.create({
  box: {
    margin: 14,
    padding: 16,
    gap: 12,
    backgroundColor: '#13171D',
    borderColor: '#343B46',
    borderWidth: 1,
    borderRadius: 18,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  title: { color: '#F5F0E7', fontWeight: '900', fontSize: 30 },
  kicker: { color: '#D8F04B', fontWeight: '900', fontSize: 10, letterSpacing: 0.8 },
  copy: { color: '#A6AFBC', fontSize: 12, lineHeight: 18 },
  nav: { backgroundColor: '#303744', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 5 },
  navText: { color: '#F5F0E7', fontSize: 23, fontWeight: '900' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  stat: {
    backgroundColor: '#212832',
    borderRadius: 10,
    padding: 10,
    minWidth: 96,
    flexGrow: 1,
    gap: 6,
  },
  number: { color: '#F5F0E7', fontSize: 20, fontWeight: '900' },
  chart: { flexDirection: 'row', gap: 2 },
  column: { flex: 1, alignItems: 'center', gap: 4 },
  track: {
    height: 72,
    width: '75%',
    justifyContent: 'flex-end',
    backgroundColor: '#303744',
    borderRadius: 3,
    overflow: 'hidden',
  },
  bar: { backgroundColor: '#D8F04B', width: '100%' },
  small: { color: '#A6AFBC', fontSize: 8 },
  button: { backgroundColor: '#D8F04B', padding: 12, borderRadius: 8 },
  buttonText: { color: '#07080B', fontSize: 11, fontWeight: '900' },
});
