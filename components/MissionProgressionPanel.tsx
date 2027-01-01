import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import {
  missionProgressionService,
  ProgressionBoard,
  ProgressionMission,
  MissionAction,
} from '../lib/missionProgressionService';
import { useAuthStore } from '../stores/useAuthStore';
import Logger from '../lib/logger';

const actionRoutes: Record<
  MissionAction,
  '/sessions' | '/map' | '/challenges' | '/trick-bingo' | '/spot-mission-routes' | '/crew-battles'
> = {
  sessions: '/sessions',
  map: '/map',
  challenges: '/challenges',
  'trick-bingo': '/trick-bingo',
  'spot-mission-routes': '/spot-mission-routes',
  'crew-battles': '/crew-battles',
};
const actionLabels: Record<MissionAction, string> = {
  sessions: 'LOG A SESSION',
  map: 'OPEN SPOT MAP',
  challenges: 'VIEW CHALLENGES',
  'trick-bingo': 'OPEN TRICK BINGO',
  'spot-mission-routes': 'FIND A SPOT ROUTE',
  'crew-battles': 'VIEW CREW BATTLES',
};

export default function MissionProgressionPanel({ refreshKey }: { refreshKey: number }) {
  const userId = useAuthStore(state => state.user?.id);
  const router = useRouter();
  const [board, setBoard] = useState<ProgressionBoard | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [claiming, setClaiming] = useState<string | null>(null);
  const request = useRef(0);
  const claimLock = useRef(false);
  const currentUser = useRef(userId);
  currentUser.current = userId;
  const load = useCallback(async () => {
    const ticket = ++request.current;
    if (!userId) {
      setBoard(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await missionProgressionService.getBoard();
      if (ticket === request.current && currentUser.current === userId) {
        setBoard(result);
        return result;
      }
    } catch (e) {
      if (ticket !== request.current || currentUser.current !== userId) return;
      Logger.error('Mission progression load failed', e);
      setBoard(null);
      setError('Could not load your rotating missions. Your existing quests are still below.');
    } finally {
      if (ticket === request.current) setLoading(false);
    }
  }, [userId]);
  useEffect(() => {
    setBoard(null);
    setNotice(null);
    setError(null);
    setClaiming(null);
    claimLock.current = false;
    return () => {
      request.current++;
    };
  }, [userId]);
  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        request.current++;
      };
    }, [load, refreshKey])
  );
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') void load();
    });
    return () => sub.remove();
  }, [load]);
  // Keep UTC rollover and delayed community proof in sync while the board is open.
  useEffect(() => {
    if (!userId) return;
    const interval = setInterval(() => void load(), 60000);
    return () => clearInterval(interval);
  }, [load, userId]);
  const claim = async (mission: ProgressionMission) => {
    if (!userId || claimLock.current || mission.claimed) return;
    claimLock.current = true;
    setClaiming(mission.id);
    setNotice(null);
    try {
      const result = await missionProgressionService.claim(mission.id);
      if (currentUser.current !== userId) return;
      const refreshed = await load();
      if (currentUser.current !== userId) return;
      const confirmed =
        refreshed &&
        [...refreshed.daily, ...refreshed.bonus, ...refreshed.weekly].some(
          item => item.id === mission.id && item.claimed
        );
      if (!result.success) {
        setNotice(result.error || 'Progress is not verified yet.');
      } else if (!confirmed) {
        setNotice('Claim sent. Refresh to confirm your XP.');
      } else {
        setNotice(
          result.already_claimed
            ? 'Already verified. No additional XP awarded.'
            : `Mission cleared. +${result.xp_awarded} XP earned.`
        );
      }
    } catch (e) {
      if (currentUser.current !== userId) return;
      Logger.error('Mission progression claim failed', e);
      setNotice('Could not verify your mission. Refresh before trying again.');
    } finally {
      if (currentUser.current === userId) {
        claimLock.current = false;
        setClaiming(null);
      }
    }
  };
  const renderMission = (mission: ProgressionMission) => {
    const ready = mission.progress >= mission.target && !mission.claimed;
    return (
      <View key={mission.id} style={styles.card}>
        <View style={styles.row}>
          <Text style={styles.title}>{mission.title}</Text>
          <Text style={styles.xp}>+{mission.reward} XP</Text>
        </View>
        <Text style={styles.copy}>{mission.description}</Text>
        <View style={styles.row}>
          <Text style={styles.progress}>
            {mission.claimed ? 'VERIFIED' : `${mission.progress} / ${mission.target}`}
          </Text>
          <Text style={styles.copy}>
            {mission.claimed ? 'CLEARED' : ready ? 'READY TO CLAIM' : 'IN PROGRESS'}
          </Text>
        </View>
        <View style={styles.track}>
          <View
            style={[
              styles.fill,
              { width: `${Math.min(100, (mission.progress / mission.target) * 100)}%` },
            ]}
          />
        </View>
        {!mission.claimed && (
          <View style={styles.actions}>
            {!ready && (
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push(actionRoutes[mission.action])}
                style={styles.button}
              >
                <Text style={styles.buttonText}>{actionLabels[mission.action]}</Text>
              </Pressable>
            )}
            <Pressable
              accessibilityRole="button"
              disabled={claiming !== null}
              onPress={() => void claim(mission)}
              style={[styles.button, ready && styles.claimButton]}
            >
              <Text style={[styles.buttonText, ready && styles.claimText]}>
                {claiming === mission.id ? 'VERIFYING…' : ready ? 'CLAIM XP' : 'CHECK PROGRESS'}
              </Text>
            </Pressable>
          </View>
        )}
      </View>
    );
  };
  if (!userId) return null;
  const count = board?.daily.filter(m => m.claimed).length ?? 0;
  return (
    <View style={styles.panel}>
      <View style={styles.row}>
        <Text style={styles.eyebrow}>ROTATING // MISSIONS</Text>
        <Pressable accessibilityRole="button" onPress={() => void load()}>
          <Text style={styles.refresh}>REFRESH</Text>
        </Pressable>
      </View>
      <Text style={styles.heading}>THE NEXT LEVEL.</Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push('/spot-hunts' as never)}
        style={styles.claimButton}
      >
        <Text style={[styles.claimText, styles.buttonText, { padding: 14 }]}>
          VIRTUAL SPOT HUNTS · FIND PARK CHALLENGES
        </Text>
      </Pressable>
      {loading && !board && <ActivityIndicator color="#D8F04B" />}
      {error && (
        <Text accessibilityRole="alert" style={styles.notice}>
          {error}
        </Text>
      )}
      {notice && (
        <Text accessibilityRole="alert" style={styles.notice}>
          {notice}
        </Text>
      )}
      {board && (
        <>
          <Text style={styles.copy}>
            UTC reset at midnight · {board.streak} day streak. Choose any{' '}
            {board.bonus_unlock_target} daily missions to unlock the bonus round.
          </Text>
          <Text style={styles.section}>
            DAILY STACK {count}/{board.daily.length}
          </Text>
          {board.daily.map(renderMission)}
          <Text style={styles.section}>BONUS ROUND</Text>
          {board.bonus.length ? (
            board.bonus.map(renderMission)
          ) : (
            <Text style={styles.lock}>
              Clear {Math.max(0, board.bonus_unlock_target - count)} more daily missions to unlock
              two fresh goals.
            </Text>
          )}
          <Text style={styles.section}>WEEKLY HEADLINERS</Text>
          {board.weekly.map(renderMission)}
          <Text style={styles.eyebrow}>ORIGINAL DAILY QUESTS ↓</Text>
        </>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  panel: { marginHorizontal: 14, marginTop: 20, gap: 8 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  eyebrow: { color: '#E36D3F', fontSize: 10, fontWeight: '900', letterSpacing: 1.4 },
  refresh: { color: '#D8F04B', fontSize: 12, fontWeight: '900', padding: 7 },
  heading: { color: '#F5F0E7', fontSize: 28, fontWeight: '900' },
  section: { color: '#D8F04B', fontWeight: '900', fontSize: 15, marginTop: 9 },
  card: {
    padding: 14,
    borderWidth: 1,
    borderColor: '#343B46',
    borderRadius: 16,
    backgroundColor: '#13171D',
    gap: 8,
  },
  title: { color: '#F5F0E7', fontSize: 17, fontWeight: '900', flex: 1 },
  xp: { color: '#D8F04B', fontSize: 12, fontWeight: '900' },
  copy: { color: '#A6AFBC', fontSize: 12, lineHeight: 18 },
  progress: { color: '#F5F0E7', fontWeight: '900' },
  track: { height: 7, borderRadius: 9, overflow: 'hidden', backgroundColor: '#303744' },
  fill: { height: '100%', backgroundColor: '#D8F04B' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { borderColor: '#4C5663', borderWidth: 1, borderRadius: 8, padding: 10 },
  buttonText: { color: '#F5F0E7', fontSize: 11, fontWeight: '900' },
  claimButton: { backgroundColor: '#D8F04B', borderColor: '#D8F04B' },
  claimText: { color: '#07080B' },
  notice: {
    color: '#F5F0E7',
    backgroundColor: '#292E35',
    fontSize: 13,
    padding: 12,
    borderRadius: 8,
  },
  lock: {
    color: '#A6AFBC',
    borderColor: '#343B46',
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    fontSize: 12,
  },
});
