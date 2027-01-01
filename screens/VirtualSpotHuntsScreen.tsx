import React, { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import QRCode from 'react-native-qrcode-svg';
import { useFocusEffect } from 'expo-router';
import { useNavigation } from '../lib/useNavigation';
import { useAuthStore } from '../stores/useAuthStore';
import {
  getHuntLocation,
  HuntDifficulty,
  VirtualHunt,
  virtualMarkerPayload,
  virtualSpotHuntService,
} from '../lib/virtualSpotHuntService';
import Logger from '../lib/logger';

export default function VirtualSpotHuntsScreen() {
  const user = useAuthStore(state => state.user?.id);
  return <VirtualSpotHuntsContent key={user ?? 'signed-out'} user={user} />;
}

function VirtualSpotHuntsContent({user}: {user?:string}) {
  const navigation = useNavigation();
  const [hunts, setHunts] = useState<VirtualHunt[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [marker, setMarker] = useState<{ id: string; token: string; expires_at: string } | null>(
    null
  );
  const [busy, setBusy] = useState<string | null>(null);
  const lock = useRef(false);
  const sequence = useRef(0);
  const current = useRef(user);
  current.current = user;
  const load = useCallback(async () => {
    const seq = ++sequence.current;
    if (!user) {
      setHunts([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await virtualSpotHuntService.list();
      if (seq === sequence.current && current.current === user) setHunts(result);
    } catch {
      if (seq === sequence.current && current.current === user) {
        setHunts([]);
        setError('Could not load the spot hunts. Try again.');
        Logger.error('Virtual hunt list failed');
      }
    } finally {
      if (seq === sequence.current) setLoading(false);
    }
  }, [user]);
  useFocusEffect(
    useCallback(() => {
      setMarker(null);
      setHunts([]);
      setError(null);
      setBusy(null);
      lock.current = false;
      void load();
      return () => {
        sequence.current++;
      };
    }, [load])
  );
  const find = async (hunt: VirtualHunt) => {
    if (!user || lock.current) return;
    lock.current = true;
    setBusy(hunt.id);
    setError(null);
    setMarker(null);
    try {
      const loc = await getHuntLocation();
      if (current.current !== user) return;
      const result = await virtualSpotHuntService.requestMarker(hunt.id, loc);
      if (current.current !== user) return;
      if (result.already_discovered) {
        await load();
        return;
      }
      if (result.token && result.expires_at)
        setMarker({ id: hunt.id, token: result.token, expires_at: result.expires_at });
    } catch (e) {
      if (current.current === user) {
        setError(e instanceof Error ? e.message : 'Could not verify your location.');
        Logger.warn('Virtual hunt marker failed');
      }
    } finally {
      if (current.current === user) {
        lock.current = false;
        setBusy(null);
      }
    }
  };
  const scan = async (difficulty: HuntDifficulty) => {
    if (!user || !marker || lock.current) return;
    lock.current = true;
    setBusy(marker.id);
    setError(null);
    try {
      const location = await getHuntLocation();
      if (current.current !== user) return;
      await virtualSpotHuntService.redeem(marker.token, location, difficulty);
      if (current.current !== user) return;
      setMarker(null);
      await load();
    } catch (e) {
      if (current.current === user) {
        setError(e instanceof Error ? e.message : 'Could not unlock this challenge.');
        Logger.warn('Virtual hunt redeem failed');
      }
    } finally {
      if (current.current === user) {
        lock.current = false;
        setBusy(null);
      }
    }
  };
  if (!user)
    return (
      <SafeAreaView style={s.container}>
        <Text style={s.title}>Sign in to find skate hunts.</Text>
      </SafeAreaView>
    );
  return (
    <SafeAreaView style={s.container}>
      <ScrollView
        contentContainerStyle={s.content}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={() => void load()} tintColor="#D8F04B" />
        }
      >
        <Text style={s.kicker}>VIRTUAL GEOCACHE // SKATEQUEST</Text>
        <Text style={s.heading}>FIND IT.\nSKATE IT.</Text>
        <Text style={s.copy}>
          Follow a clue to an officially listed public skatepark. While there, unlock its virtual QR
          marker and choose your own challenge. Your passport stamp is saved privately; XP requires
          approved footage. Never enter closed or private areas. Respect posted hours and skate
          within your ability.
        </Text>
        {error && (
          <Text accessibilityRole="alert" style={s.error}>
            {error}
          </Text>
        )}
        {loading && !hunts.length && <ActivityIndicator color="#D8F04B" />}
        {!loading && !hunts.length && !error && (
          <Text style={s.copy}>
            No curated hunts are available yet. Existing spot routes are still available.
          </Text>
        )}
        <Text style={s.kicker}>
          PASSPORT STAMPS {hunts.filter(h => h.challenge_id).length} FOUND ·{' '}
          {hunts.filter(h => h.completed).length} VERIFIED
        </Text>
        {hunts.map(hunt => (
          <View key={hunt.id} style={s.card}>
            <Text style={s.kicker}>
              {hunt.region.toUpperCase()} ·{' '}
              {hunt.completed ? 'VERIFIED' : hunt.challenge_id ? 'FOUND' : 'HIDDEN'}
            </Text>
            <Text style={s.title}>{hunt.park_name ?? 'Mystery skatepark'}</Text>
            <Text style={s.copy}>{hunt.clue}</Text>
            {!hunt.challenge_id && (
              <>
                <Text style={s.copy}>
                  Search area (approx.): {hunt.area_latitude.toFixed(2)},{' '}
                  {hunt.area_longitude.toFixed(2)}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  style={s.secondary}
                  onPress={() =>
                    navigation.navigate('Map', {
                      huntLat: String(hunt.area_latitude),
                      huntLng: String(hunt.area_longitude),
                    })
                  }
                >
                  <Text style={s.secondaryText}>OPEN MAP AREA</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy !== null}
                  style={s.button}
                  onPress={() => void find(hunt)}
                >
                  <Text style={s.buttonText}>
                    {busy === hunt.id ? 'CHECKING LOCATION…' : 'FIND VIRTUAL MARKER'}
                  </Text>
                </Pressable>
              </>
            )}
            {marker?.id === hunt.id && (
              <View style={s.marker}>
                <QRCode
                  value={virtualMarkerPayload(marker.token)}
                  size={132}
                  quietZone={8}
                  backgroundColor="#FFFFFF"
                  color="#07080B"
                />
                <Text style={s.copy}>
                  Marker found. Scan it here on the same phone, or use the QR scanner on a second
                  device signed into the same account. Valid for three minutes.
                </Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy !== null}
                  style={s.button}
                  onPress={() => void scan('starter')}
                >
                  <Text style={s.buttonText}>SCAN · STARTER CHALLENGE</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy !== null}
                  style={s.secondary}
                  onPress={() => void scan('advanced')}
                >
                  <Text style={s.secondaryText}>SCAN · ADVANCED CHALLENGE</Text>
                </Pressable>
              </View>
            )}
            {hunt.challenge_id && (
              <>
                <Text style={s.title}>{hunt.trick}</Text>
                <Text style={s.copy}>{hunt.challenge_description}</Text>
                <Text style={s.kicker}>
                  {hunt.completed ? 'PROOF VERIFIED' : 'STAMP SAVED · VIDEO PROOF REQUIRED'}
                </Text>
                {!hunt.completed && (
                  <Pressable
                    accessibilityRole="button"
                    style={s.button}
                    onPress={() =>
                      navigation.navigate('UploadMedia', {
                        challengeId: hunt.challenge_id,
                        initialTrickName: hunt.trick ?? '',
                      })
                    }
                  >
                    <Text style={s.buttonText}>SUBMIT THE PARK CHALLENGE</Text>
                  </Pressable>
                )}
              </>
            )}
          </View>
        ))}
        <Pressable
          accessibilityRole="button"
          style={s.secondary}
          onPress={() => navigation.navigate('SpotMissionRoutes')}
        >
          <Text style={s.secondaryText}>EXPLORE GPS SPOT ROUTES</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#07080B' },
  content: { padding: 18, gap: 14, paddingBottom: 70 },
  heading: { fontSize: 42, fontWeight: '900', color: '#F5F0E7', lineHeight: 42 },
  kicker: { fontSize: 11, letterSpacing: 1, fontWeight: '900', color: '#D8F04B' },
  title: { fontSize: 22, fontWeight: '900', color: '#F5F0E7' },
  copy: { fontSize: 14, lineHeight: 21, color: '#A6AFBC' },
  card: {
    padding: 16,
    gap: 12,
    borderRadius: 18,
    backgroundColor: '#13171D',
    borderColor: '#343B46',
    borderWidth: 1,
  },
  button: { padding: 13, borderRadius: 10, backgroundColor: '#D8F04B' },
  buttonText: { fontSize: 12, fontWeight: '900', color: '#07080B' },
  secondary: { padding: 12, borderRadius: 10, borderWidth: 1, borderColor: '#79818C' },
  secondaryText: { color: '#F5F0E7', fontWeight: '900', fontSize: 12 },
  marker: {
    gap: 10,
    alignItems: 'flex-start',
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#212832',
  },
  error: {
    fontSize: 14,
    padding: 12,
    color: '#F5F0E7',
    backgroundColor: '#4A2925',
    borderRadius: 10,
  },
});
