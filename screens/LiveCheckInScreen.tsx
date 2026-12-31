import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Crosshair, Clock3, MapPin, Radio, Send, ShieldCheck, Users } from 'lucide-react-native';
import { supabase } from '../lib/supabase';
import { spotsService } from '../lib/spotsService';
import { getVerifiedCoordinates, VerifiedCoordinates } from '../lib/verifiedLocation';
import { useAuthStore } from '../stores/useAuthStore';
import { liveSkatingService, CruisingPresence, LiveSkater } from '../lib/liveSkatingService';
import { Logger } from '../lib/logger';

interface NearbySpot {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  distance_meters?: number | null;
}

export default function LiveCheckInScreen() {
  const { user } = useAuthStore();
  const [checkins, setCheckins] = useState<LiveSkater[]>([]);
  const [ownCruising, setOwnCruising] = useState<CruisingPresence | null>(null);
  const [ownKnown, setOwnKnown] = useState(false);
  const [ownError, setOwnError] = useState(false);
  const [cruiseBusy, setCruiseBusy] = useState(false);
  const [feedError, setFeedError] = useState('');
  const [statusText, setStatusText] = useState('');
  const [statusError, setStatusError] = useState(false);
  const requestId = useRef(0);
  const [nearbySpots, setNearbySpots] = useState<NearbySpot[]>([]);
  const [selectedSpotId, setSelectedSpotId] = useState('');
  const [verifiedPosition, setVerifiedPosition] = useState<VerifiedCoordinates | null>(null);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [locating, setLocating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const loadCheckins = useCallback(async () => {
    const userId = user?.id;
    if (!userId) return;
    const request = ++requestId.current;
    try {
      const [active, own] = await Promise.allSettled([
        liveSkatingService.getActive(),
        liveSkatingService.getOwn(userId),
      ]);
      if (request !== requestId.current || useAuthStore.getState().user?.id !== userId) return;
      if (active.status === 'fulfilled') {
        setCheckins(active.value);
        setFeedError('');
      } else {
        // A failed refresh cannot re-authorize last seen peer locations.
        // Hide cached peers, including any whose status or block changed.
        Logger.error('Live skating feed failed to load', active.reason);
        setCheckins([]);
        setFeedError('Could not refresh the live scene.');
      }
      if (own.status === 'fulfilled') {
        setOwnCruising(own.value);
        setOwnKnown(true);
        setOwnError(false);
      } else {
        Logger.error('Own skating status failed to load', own.reason);
        setOwnCruising(null);
        setOwnKnown(false);
        setOwnError(true);
      }
    } finally {
      if (request === requestId.current) setRefreshing(false);
    }
  }, [user?.id]);

  useEffect(() => {
    setCheckins([]);
    setOwnCruising(null);
    setOwnKnown(false);
    setOwnError(false);
    setFeedError('');
    setStatusText('');
    setStatusError(false);
    void loadCheckins();
    const interval = setInterval(() => void loadCheckins(), 30000);
    return () => {
      requestId.current++;
      clearInterval(interval);
    };
  }, [loadCheckins]);

  const toggleCruising = async () => {
    if (!user?.id || loading || cruiseBusy || !ownKnown) return;
    const userId = user.id;
    const stopping = !!ownCruising;
    setCruiseBusy(true);
    setStatusText('');
    setStatusError(false);
    try {
      if (stopping) {
        await liveSkatingService.stop(userId);
        if (useAuthStore.getState().user?.id !== userId) return;
        setOwnCruising(null);
        setStatusText('Your skating status is off.');
      } else {
        const status = await liveSkatingService.start(userId);
        if (useAuthStore.getState().user?.id !== userId) return;
        setOwnCruising(status);
        setStatusText('You are skating now! Your location is not shared.');
      }
      await loadCheckins();
    } catch (error) {
      Logger.error('Could not update location-free skating status', error);
      if (useAuthStore.getState().user?.id === userId) {
        setOwnKnown(false);
        setStatusError(true);
        setStatusText('Could not confirm your skating status. Refresh and try again.');
        await loadCheckins();
      }
    } finally {
      setCruiseBusy(false);
    }
  };

  const findNearbySpots = async () => {
    if (!user) {
      Alert.alert('Sign in required', 'Sign in before checking in.');
      return;
    }
    try {
      setLocating(true);
      const position = await getVerifiedCoordinates();
      const { data, error } = await spotsService.getNearby(position.latitude, position.longitude, 5000);
      if (error) throw error;
      const spots = ((data || []) as NearbySpot[]).filter(
        spot => spot?.id && spot?.name && Number.isFinite(Number(spot.latitude)) && Number.isFinite(Number(spot.longitude))
      );
      setVerifiedPosition(position);
      setNearbySpots(spots);
      setSelectedSpotId(current => (spots.some(spot => spot.id === current) ? current : spots[0]?.id || ''));
      if (!spots.length) {
        setStatusError(false);
        setStatusText('No mapped spots nearby. Use “I’m skating now” above to share your status anywhere.');
      }
    } catch (error: any) {
      Alert.alert('Location unavailable', error?.message || 'Could not verify your location.');
    } finally {
      setLocating(false);
    }
  };

  const checkIn = async () => {
    if (!user) {
      Alert.alert('Sign in required', 'Sign in before checking in.');
      return;
    }
    if (cruiseBusy || loading) return;
    if (!selectedSpotId || !verifiedPosition) {
      Alert.alert('Choose a real nearby spot', 'Use your location first, then choose the spot where you are skating.');
      return;
    }

    try {
      setLoading(true);
      const freshPosition = await getVerifiedCoordinates();
      const { data, error } = await supabase.rpc('verified_live_check_in', {
        p_spot_id: selectedSpotId,
        p_latitude: freshPosition.latitude,
        p_longitude: freshPosition.longitude,
        p_message: message.trim() || null,
      });
      if (error) throw error;
      const result = (data || {}) as { xp_awarded?: number; distance_meters?: number; spot_name?: string };
      setMessage('');
      setVerifiedPosition(freshPosition);
      await loadCheckins();
      Alert.alert(
        'Checked in',
        `${result.spot_name || 'Spot'} verified${Number.isFinite(Number(result.distance_meters)) ? ` · ${Math.round(Number(result.distance_meters))}m away` : ''}${result.xp_awarded ? ` · +${result.xp_awarded} XP` : ''}.`
      );
    } catch (error: any) {
      Alert.alert('Could not check in', error?.message || 'Your location could not be verified at this spot.');
    } finally {
      setLoading(false);
    }
  };

  const timeAgo = (date: string) => {
    const mins = Math.floor((Date.now() - new Date(date).getTime()) / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    return `${Math.floor(mins / 60)}h ago`;
  };

  const activeParks = useMemo(
    () => new Set(checkins.filter(item => item.mode === 'spot' && item.park_name).map(item => item.park_name!.trim().toLowerCase())).size,
    [checkins]
  );

  return (
    <SafeAreaView style={s.container}>
      <FlatList
        data={checkins}
        keyExtractor={item => item.id}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void loadCheckins();
            }}
            tintColor="#D2673D"
          />
        }
        contentContainerStyle={s.list}
        ListHeaderComponent={
          <>
            <View style={s.hero}>
              <View style={s.kickerRow}><Radio size={14} color="#4ADE80" /><Text style={s.kicker}>LIVE SCENE</Text></View>
              <Text style={s.title}>Who's skating now</Text>
              <Text style={s.sub}>See who's out skating, whether they're cruising or checked in at a real spot.</Text>

              <View style={s.statsRow}>
                <View style={s.stat}><Users size={19} color="#D2673D" /><Text style={s.statValue}>{feedError ? '—' : checkins.length}</Text><Text style={s.statLabel}>SKATERS</Text></View>
                <View style={s.stat}><MapPin size={19} color="#D2673D" /><Text style={s.statValue}>{feedError ? '—' : activeParks}</Text><Text style={s.statLabel}>SPOTS</Text></View>
                <View style={[s.stat, { borderRightWidth: 0 }]}><Clock3 size={19} color="#D2673D" /><Text style={s.statValue}>{feedError ? '—' : checkins.filter(item => item.mode === 'cruising').length}</Text><Text style={s.statLabel}>CRUISING</Text></View>
              </View>
            </View>

            <View style={s.checkinCard}>
              <View style={s.formHeader}>
                <View style={s.cardBody}>
                  <Text style={s.formKicker}>SKATE ANYWHERE</Text>
                  <Text style={s.formTitle}>Just out skating?</Text>
                </View>
                <Radio size={22} color="#4ADE80" />
              </View>
              <TouchableOpacity
                accessibilityRole="button"
                style={[s.btn, (loading || cruiseBusy || !user || !ownKnown) && s.btnDis, ownCruising && s.activeCruiseButton]}
                onPress={() => void toggleCruising()}
                disabled={loading || cruiseBusy || !user || !ownKnown}
              >
                {cruiseBusy ? <ActivityIndicator size="small" color="#fff" /> : <Radio size={17} color="#fff" />}
                <Text style={s.btnTxt}>{cruiseBusy ? 'Updating…' : !ownKnown ? (ownError ? 'Skating status unavailable' : 'Checking skating status…') : ownCruising ? 'End skating status' : "I'm skating now"}</Text>
              </TouchableOpacity>
              <Text style={s.verifyNote}>
                {!ownKnown
                  ? 'Confirm your current skating status before changing it.'
                  : ownCruising
                  ? 'Your location-free status is active for up to one hour. End it whenever you stop.'
                  : 'No GPS or saved spot needed. Shares only your skating status for one hour, subject to your profile privacy. No verified-spot XP.'}
              </Text>
              {statusText ? (
                <Text accessibilityLiveRegion="polite" style={[s.statusText, statusError && s.errorText]}>{statusText}</Text>
              ) : null}
            </View>

            <View style={s.checkinCard}>
              <View style={s.formHeader}>
                <View><Text style={s.formKicker}>VERIFIED CHECK IN</Text><Text style={s.formTitle}>Put yourself on the scene</Text></View>
                <ShieldCheck size={21} color="#4ADE80" />
              </View>

              <TouchableOpacity style={s.locationButton} onPress={() => void findNearbySpots()} disabled={locating || loading || cruiseBusy}>
                {locating ? <ActivityIndicator size="small" color="#D2673D" /> : <Crosshair size={18} color="#D2673D" />}
                <Text style={s.locationButtonText}>{locating ? 'Finding real spots…' : 'Use my location'}</Text>
              </TouchableOpacity>

              {nearbySpots.length > 0 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.spotChips}>
                  {nearbySpots.slice(0, 20).map(spot => {
                    const selected = selectedSpotId === spot.id;
                    return (
                      <TouchableOpacity key={spot.id} style={[s.spotChip, selected && s.spotChipActive]} onPress={() => setSelectedSpotId(spot.id)}>
                        <MapPin size={13} color={selected ? '#fff' : '#D2673D'} />
                        <Text style={[s.spotChipText, selected && s.spotChipTextActive]} numberOfLines={1}>{spot.name}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              ) : null}

              <TextInput
                style={[s.input, s.messageInput]}
                placeholder="What's the session like? (optional)"
                placeholderTextColor="#5B6573"
                value={message}
                onChangeText={setMessage}
                maxLength={280}
                multiline
              />
              <TouchableOpacity
                style={[s.btn, (!selectedSpotId || loading || cruiseBusy) && s.btnDis]}
                onPress={() => void checkIn()}
                disabled={!selectedSpotId || loading || cruiseBusy}
              >
                {loading ? <ActivityIndicator size="small" color="#fff" /> : <Send size={17} color="#fff" />}
                <Text style={s.btnTxt}>{loading ? 'Verifying…' : "I'm skating here"}</Text>
              </TouchableOpacity>
              <Text style={s.verifyNote}>Server checks your fresh GPS position and only accepts check-ins within 150m of the selected real spot.</Text>
            </View>

            <View style={s.sectionHeader}><Text style={s.sectionTitle}>Live right now</Text><Text style={s.sectionMeta}>refreshes automatically</Text></View>
            {feedError ? <Text accessibilityLiveRegion="polite" style={s.errorText}>{feedError}</Text> : null}
            {ownError ? <Text accessibilityLiveRegion="polite" style={s.errorText}>Could not confirm your current skating status.</Text> : null}
            {feedError || ownError ? (
              <TouchableOpacity accessibilityRole="button" style={s.locationButton} disabled={refreshing} onPress={() => {
                setRefreshing(true);
                void loadCheckins();
              }}>
                <Text style={s.locationButtonText}>{refreshing ? 'Retrying…' : 'Retry live status'}</Text>
              </TouchableOpacity>
            ) : null}
          </>
        }
        renderItem={({ item, index }) => (
          <View style={[s.card, index === 0 && s.cardFresh]}>
            <View style={s.avatar}><Text style={s.avatarText}>{(item.profiles?.username || 'S').slice(0, 1).toUpperCase()}</Text></View>
            <View style={s.cardBody}>
              <View style={s.cardTop}><Text style={s.username}>@{item.profiles?.username || 'skater'}</Text><View style={s.timeRow}><View style={s.liveDot} /><Text style={s.time}>{timeAgo(item.created_at)}</Text></View></View>
              <View style={s.parkRow}>
                {item.mode === 'cruising' ? <Radio size={14} color="#D2673D" /> : <MapPin size={14} color="#D2673D" />}
                <Text style={s.parkName}>{item.mode === 'cruising' ? 'Out skating · location not shared' : item.park_name || 'Verified spot'}</Text>
              </View>
              {item.message ? <Text style={s.msg}>{item.message}</Text> : null}
            </View>
          </View>
        )}
        ListEmptyComponent={
          <View style={s.empty}>
            <Radio size={42} color="#D2673D" />
            <Text style={s.emptyTitle}>{feedError ? 'Live scene unavailable' : 'The scene is quiet'}</Text>
            <Text style={s.emptyText}>{feedError ? 'Retry to check who is skating.' : 'Nobody is sharing a skating status right now. Be the first to get out there.'}</Text>
          </View>
        }
      />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#07090D' },
  list: { padding: 14, paddingBottom: 40, gap: 10 },
  hero: { backgroundColor: '#0F1623', borderRadius: 24, padding: 19, borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)' },
  kickerRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  kicker: { color: '#4ADE80', fontSize: 9, fontWeight: '900', letterSpacing: 1.8 },
  title: { color: '#F7F4EF', fontSize: 31, fontWeight: '900', letterSpacing: -1, marginTop: 6 },
  sub: { color: '#8E97A4', fontSize: 13, lineHeight: 19, marginTop: 5 },
  statsRow: { flexDirection: 'row', marginTop: 18, backgroundColor: '#0A0E16', borderRadius: 16, paddingVertical: 14 },
  stat: { flex: 1, alignItems: 'center', gap: 3, borderRightWidth: 1, borderRightColor: '#1C2430' },
  statValue: { color: '#F7F4EF', fontWeight: '900', fontSize: 18 },
  statLabel: { color: '#596273', fontWeight: '900', fontSize: 8, letterSpacing: 1 },
  checkinCard: { backgroundColor: '#0F1623', borderRadius: 20, padding: 16, borderWidth: 1, borderColor: 'rgba(210,103,61,0.26)' },
  formHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 13 },
  formKicker: { color: '#D2673D', fontSize: 9, fontWeight: '900', letterSpacing: 1.5 },
  formTitle: { color: '#F7F4EF', fontWeight: '900', fontSize: 18, marginTop: 3 },
  locationButton: { minHeight: 46, borderRadius: 13, backgroundColor: '#0A0E16', borderWidth: 1, borderColor: '#293648', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 10 },
  locationButtonText: { color: '#D8E0EA', fontWeight: '800', fontSize: 13 },
  spotChips: { gap: 8, paddingBottom: 10 },
  spotChip: { maxWidth: 190, flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, borderWidth: 1, borderColor: '#293648', paddingVertical: 8, paddingHorizontal: 11, backgroundColor: '#0A0E16' },
  spotChipActive: { backgroundColor: '#D2673D', borderColor: '#D2673D' },
  spotChipText: { color: '#AEB8C5', fontSize: 11, fontWeight: '800', maxWidth: 145 },
  spotChipTextActive: { color: '#fff' },
  input: { backgroundColor: '#0A0E16', color: '#F3F4F6', paddingHorizontal: 14, paddingVertical: 13, borderRadius: 13, fontSize: 14, borderWidth: 1, borderColor: '#202938', marginBottom: 9 },
  messageInput: { minHeight: 58, textAlignVertical: 'top' },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#D2673D', padding: 14, borderRadius: 13 },
  btnDis: { opacity: 0.45 },
  activeCruiseButton: { backgroundColor: '#285D47' },
  statusText: { marginTop: 10, color: '#4ADE80', fontSize: 12, lineHeight: 17, fontWeight: '700' },
  errorText: { color: '#FCA5A5', fontSize: 12, lineHeight: 17 },
  btnTxt: { color: '#fff', fontWeight: '900', fontSize: 14 },
  verifyNote: { color: '#697382', fontSize: 10, lineHeight: 15, marginTop: 8 },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 7, marginBottom: 1 },
  sectionTitle: { color: '#F7F4EF', fontWeight: '900', fontSize: 18 },
  sectionMeta: { color: '#596273', fontSize: 10, fontWeight: '700' },
  card: { flexDirection: 'row', gap: 12, backgroundColor: '#0F1623', borderRadius: 17, padding: 14, borderWidth: 1, borderColor: '#1C2430' },
  cardFresh: { borderColor: 'rgba(74,222,128,0.25)' },
  avatar: { width: 43, height: 43, borderRadius: 14, backgroundColor: 'rgba(210,103,61,0.14)', borderWidth: 1, borderColor: 'rgba(210,103,61,0.28)', alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#D2673D', fontWeight: '900', fontSize: 17 },
  cardBody: { flex: 1 },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  username: { color: '#F3F4F6', fontWeight: '900', fontSize: 13 },
  timeRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#4ADE80' },
  time: { color: '#697382', fontSize: 10, fontWeight: '700' },
  parkRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 5 },
  parkName: { color: '#D2673D', fontSize: 14, fontWeight: '900', flex: 1 },
  msg: { color: '#9CA3AF', fontSize: 12, lineHeight: 18, marginTop: 6 },
  empty: { alignItems: 'center', backgroundColor: '#0F1623', borderRadius: 20, padding: 32, borderWidth: 1, borderColor: '#1C2430' },
  emptyTitle: { color: '#F7F4EF', fontWeight: '900', fontSize: 18, marginTop: 12 },
  emptyText: { color: '#7B8493', textAlign: 'center', marginTop: 6, lineHeight: 19 },
});