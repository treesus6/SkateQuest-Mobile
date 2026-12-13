import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { View, Text, TouchableOpacity, Alert, ScrollView, Linking, Image } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Mapbox from '@rnmapbox/maps';
import { useFocusEffect } from 'expo-router';
import * as Location from 'expo-location';
import { useNavigation } from '../lib/useNavigation';
import { NativeStackNavigationProp } from '../lib/useNavigation';
import { RootStackParamList, SkateSpot, Shop } from '../types';
import {
  Crosshair,
  Navigation,
  Grid3x3,
  Bookmark,
  BookmarkCheck,
  RotateCcw,
  TriangleAlert,
} from 'lucide-react-native';
import { spotsService, type SpotDiscovery } from '../lib/spotsService';
import { shopsService } from '../lib/shopsService';
import { savedSpotsService } from '../lib/savedSpotsService';
import { Logger } from '../lib/logger';
import { PersistentCache } from '../lib/persistentCache';
import { useNetworkStore } from '../stores/useNetworkStore';
import { useAuthStore } from '../stores/useAuthStore';
import { SkateEvents } from '../lib/analytics';
import MapStyleSelector from '../components/MapStyleSelector';
import MapDirections from '../components/MapDirections';
import MapFilters from '../components/MapFilters';
import { isMapboxConfigured, mapboxConfigurationError } from '../lib/mapboxSetup';
import { isRenderableMapPoint, parseMapCoordinates } from '../lib/geoCoordinates';

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

const INITIAL_COORDINATES: [number, number] = [0, 20];
const SEARCH_RADIUS_KM = 50;
const SAVED_SPOTS_KEY = 'saved_spot_ids';
const LOCATION_TIMEOUT_MS = 6000;
const PORTAL_DIMENSION_COORDINATES: [number, number] = [-124.05915, 44.64155];
const PORTAL_DIMENSION_URL = 'https://portaldimension.com';

const CONDITION_OPTIONS: Array<{ key: string; emoji: string; label: string }> = [
  { key: 'dry', emoji: '🌞', label: 'Dry' },
  { key: 'wet', emoji: '🌧', label: 'Wet' },
  { key: 'crowded', emoji: '👥', label: 'Busy' },
  { key: 'empty', emoji: '🏄', label: 'Empty' },
  { key: 'cops', emoji: '🚨', label: 'Cops' },
  { key: 'under_construction', emoji: '🚧', label: 'WIP' },
];

const CONDITION_LABELS: Record<string, string> = {
  dry: '🌞 Dry',
  wet: '🌧 Wet',
  crowded: '👥 Busy',
  empty: '🏄 Empty',
  cops: '🚨 Cops',
  clear: '✅ Clear',
  under_construction: '🚧 WIP',
};

const RADAR_REFRESH_MS = 30_000;
const RADAR_LIMIT = 12;
const RADAR_CONDITIONS: Record<string, string> = {
  dry: 'Dry',
  wet: 'Wet',
  crowded: 'Busy',
  empty: 'Empty',
  cops: 'Police activity',
  clear: 'Clear',
  under_construction: 'Under construction',
};

type MapCenter = { lat: number; lng: number };

function distanceFromCenterKm(center: MapCenter, spot: SkateSpot) {
  const rad = Math.PI / 180;
  const halfLat = (spot.latitude - center.lat) * rad / 2;
  const halfLng = (spot.longitude - center.lng) * rad / 2;
  const a =
    Math.sin(halfLat) ** 2 +
    Math.cos(center.lat * rad) * Math.cos(spot.latitude * rad) * Math.sin(halfLng) ** 2;
  return 12_742 * Math.asin(Math.sqrt(Math.min(1, a)));
}

export default function MapScreen() {
  const navigation = useNavigation<NavigationProp>();
  const { user } = useAuthStore();
  const isConnected = useNetworkStore(state => state.isConnected);
  const cameraRef = useRef<Mapbox.Camera>(null);
  const mapRef = useRef<Mapbox.MapView>(null);
  const portalMarkerRef = useRef<any>(null);
  const regionDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastCoordsRef = useRef<{ lat: number; lng: number } | null>(null);
  const wasConnectedRef = useRef(isConnected);
  const latestLoadIdRef = useRef(0);
  const [spots, setSpots] = useState<SkateSpot[]>([]);
  const [spotsCenter, setSpotsCenter] = useState<MapCenter | null>(null);
  const [radarSnapshot, setRadarSnapshot] = useState<{
    key: string;
    rows: Map<string, SpotDiscovery> | null;
  } | null>(null);
  const [shops, setShops] = useState<Shop[]>([]);
  const [loading, setLoading] = useState(true);
  const [spotsSource, setSpotsSource] = useState<'live' | 'cached' | null>(null);
  const [spotsLoadError, setSpotsLoadError] = useState<string | null>(null);
  const [locationDenied, setLocationDenied] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [mapInstance, setMapInstance] = useState(0);
  const [userLocation, setUserLocation] = useState<Location.LocationObject | null>(null);
  const [centerCoordinates, setCenterCoordinates] = useState<[number, number]>(INITIAL_COORDINATES);
  const [mapStyle, setMapStyle] = useState<string>(Mapbox.StyleURL.Street);
  const [selectedSpot, setSelectedSpot] = useState<SkateSpot | null>(null);
  const [selectedShop, setSelectedShop] = useState<Shop | null>(null);
  const [showDirections, setShowDirections] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [activeFilters, setActiveFilters] = useState({
    park: true,
    street: true,
    diy: true,
    quest: true,
    shop: true,
  });
  const [savedSpotIds, setSavedSpotIds] = useState<Set<string>>(new Set());
  const [spotCondition, setSpotCondition] = useState<string | null>(null);
  const [reportingCondition, setReportingCondition] = useState(false);

  useEffect(() => {
    if (!isMapboxConfigured) setMapError(mapboxConfigurationError);

    SkateEvents.mapOpened();
    void requestLocationPermission();
  }, []);

  // Bookmarks live in the user_saved_spots server table. AsyncStorage only
  // holds a read fallback; local-only ids reconcile to the server here and
  // again whenever the connection comes back.
  const loadSavedSpots = async () => {
    let localIds: string[] = [];
    try {
      const raw = await AsyncStorage.getItem(SAVED_SPOTS_KEY);
      if (raw) localIds = JSON.parse(raw) as string[];
    } catch {}
    if (!user?.id) {
      setSavedSpotIds(new Set(localIds));
      return;
    }
    try {
      const { data } = await savedSpotsService.reconcileSavedSpots(user.id, localIds);
      setSavedSpotIds(new Set(data));
      await AsyncStorage.setItem(SAVED_SPOTS_KEY, JSON.stringify(data));
    } catch (error) {
      Logger.error('Saved spots reconcile failed', error);
      setSavedSpotIds(new Set(localIds));
    }
  };

  useEffect(() => {
    void loadSavedSpots();
  }, [user?.id]);

  useEffect(() => {
    if (!wasConnectedRef.current && isConnected && user?.id) void loadSavedSpots();
    wasConnectedRef.current = isConnected;
  }, [isConnected, user?.id]);

  useEffect(() => {
    if (!selectedSpot) {
      setSpotCondition(null);
      return;
    }
    let cancelled = false;
    spotsService
      .getById(selectedSpot.id)
      .then(({ data }) => {
        if (cancelled) return;
        const conditions = (data as any)?.spot_conditions;
        if (conditions?.length > 0) {
          const cond = conditions[0];
          const notExpired = !cond.expires_at || new Date(cond.expires_at) > new Date();
          setSpotCondition(notExpired ? cond.condition : null);
        } else {
          setSpotCondition(null);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedSpot?.id]);

  const applyLocation = (location: Location.LocationObject): boolean => {
    const center = parseMapCoordinates(location.coords.latitude, location.coords.longitude);
    if (!center) return false;
    setUserLocation(location);
    setCenterCoordinates(center);
    cameraRef.current?.setCamera({
      centerCoordinate: center,
      zoomLevel: 12,
      animationDuration: 700,
    });
    return true;
  };

  const requestLocationPermission = async () => {
    let usedLastKnown = false;
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        // Do not silently sit at the default [0, 20] coordinates: say why.
        setLocationDenied(true);
        setLoading(false);
        return;
      }
      setLocationDenied(false);

      const lastKnown = await Location.getLastKnownPositionAsync().catch(() => null);
      if (lastKnown && applyLocation(lastKnown)) {
        usedLastKnown = true;
        void loadSpots(lastKnown.coords.latitude, lastKnown.coords.longitude);
      }

      const currentPromise = Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const timeoutPromise = new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('Location request timed out')), LOCATION_TIMEOUT_MS);
      });
      const location = await Promise.race([currentPromise, timeoutPromise]);
      if (!applyLocation(location)) {
        throw new Error('Location provider returned invalid GPS coordinates');
      }
      await loadSpots(location.coords.latitude, location.coords.longitude);
    } catch (error) {
      console.warn('Location unavailable; keeping the map usable:', error);
      if (!usedLastKnown) {
        setLoading(false);
      }
    }
  };

  const loadSpots = useCallback(async (lat: number, lng: number) => {
    const loadId = ++latestLoadIdRef.current;
    const isLatest = () => loadId === latestLoadIdRef.current;
    lastCoordsRef.current = { lat, lng };
    const cacheKey = `spots_nearby_${lat.toFixed(2)}_${lng.toFixed(2)}`;
    const shopCacheKey = `shops_nearby_${lat.toFixed(2)}_${lng.toFixed(2)}`;
    const CACHE_TTL = 60 * 60 * 1000;
    const STALE_WINDOW = 23 * 60 * 60 * 1000;

    try {
      if (!isConnected) {
        const [cachedSpots, cachedShops] = await Promise.all([
          PersistentCache.get<SkateSpot[]>(cacheKey, STALE_WINDOW),
          PersistentCache.get<Shop[]>(shopCacheKey, STALE_WINDOW),
        ]);
        if (!isLatest()) return;
        if (cachedSpots) {
          setSpots(cachedSpots.data);
          setSpotsCenter({ lat, lng });
          setSpotsSource('cached');
          setSpotsLoadError(null);
        } else {
          setSpots([]);
          setSpotsSource(null);
          setSpotsLoadError(
            'You are offline and no saved spots are available for this area.'
          );
        }
        if (cachedShops) setShops(cachedShops.data);
        return;
      }

      const [{ data, error }, shopsResult] = await Promise.all([
        spotsService.getNearby(lat, lng, SEARCH_RADIUS_KM * 1000),
        shopsService.getNearby(lat, lng, SEARCH_RADIUS_KM).catch(() => ({ data: [], error: null })),
      ]);
      if (!isLatest()) return;
      if (error) {
        const cached = await PersistentCache.get<SkateSpot[]>(cacheKey, STALE_WINDOW);
        if (!isLatest()) return;
        if (cached) {
          setSpots(cached.data);
          setSpotsSource('cached');
          setSpotsLoadError(null);
        } else {
          setSpots([]);
          setSpotsSource(null);
          setSpotsLoadError(
            'Could not load nearby spots. Check your connection and try again.'
          );
        }
      } else {
        const spotsData = (data || []) as SkateSpot[];
        setSpots(spotsData);
        setSpotsCenter({ lat, lng });
        setSpotsSource('live');
        setSpotsLoadError(null);
        await PersistentCache.set(cacheKey, spotsData, CACHE_TTL);
      }

      if (!isLatest()) return;
      const shopsData = (shopsResult.data || []) as Shop[];
      setShops(shopsData);
      await PersistentCache.set(shopCacheKey, shopsData, CACHE_TTL);
    } catch (error) {
      if (!isLatest()) return;
      const [cachedSpots, cachedShops] = await Promise.all([
        PersistentCache.get<SkateSpot[]>(cacheKey, STALE_WINDOW),
        PersistentCache.get<Shop[]>(shopCacheKey, STALE_WINDOW),
      ]);
      if (!isLatest()) return;
      if (cachedSpots) {
        setSpots(cachedSpots.data);
        setSpotsCenter({ lat, lng });
        setSpotsSource('cached');
        setSpotsLoadError(null);
        if (cachedShops) setShops(cachedShops.data);
      } else {
        setSpots([]);
        setSpotsSource(null);
        setSpotsLoadError('Could not load nearby spots. Check your connection and try again.');
        Logger.error('Error loading spots:', error);
      }
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [isConnected]);

  useFocusEffect(useCallback(() => {
    // The tab stays mounted under Add Spot. Refresh the last requested area
    // when returning, without moving the camera or requesting GPS again.
    // On first focus, GPS owns the initial request.
    const coords = lastCoordsRef.current;
    if (coords) void loadSpots(coords.lat, coords.lng);
  }, [loadSpots]));

  const retryLoadSpots = () => {
    setSpotsLoadError(null);
    setLoading(true);
    const coords = lastCoordsRef.current;
    if (coords) void loadSpots(coords.lat, coords.lng);
    else void requestLocationPermission();
  };

  const onRegionDidChange = () => {
    if (regionDebounceRef.current) clearTimeout(regionDebounceRef.current);
    regionDebounceRef.current = setTimeout(async () => {
      if (!userLocation && loading) return;
      if (mapRef.current) {
        const center = await mapRef.current.getCenter();
        if (center) {
          const validCenter = parseMapCoordinates(center[1], center[0]);
          if (validCenter) void loadSpots(validCenter[1], validCenter[0]);
        }
      }
    }, 800);
  };

  const goToUserLocation = () => {
    if (userLocation && cameraRef.current) {
      cameraRef.current.setCamera({
        centerCoordinate: [userLocation.coords.longitude, userLocation.coords.latitude],
        zoomLevel: 14,
        animationDuration: 1000,
      });
    }
  };

  const openAddSpot = async () => {
    let mapCenter: [number, number] | null = null;
    try {
      const currentCenter = await mapRef.current?.getCenter();
      if (currentCenter && currentCenter.length >= 2) {
        mapCenter = parseMapCoordinates(currentCenter[1], currentCenter[0]);
      }
    } catch {
      mapCenter = null;
    }
    navigation.navigate(
      'AddSpot',
      mapCenter ? { latitude: mapCenter[1], longitude: mapCenter[0] } : {}
    );
  };
  const toggleSave = async (spot: SkateSpot) => {
    const previous = new Set(savedSpotIds);
    const saving = !previous.has(spot.id);
    const next = new Set(previous);
    if (saving) next.add(spot.id);
    else next.delete(spot.id);
    setSavedSpotIds(next);
    await AsyncStorage.setItem(SAVED_SPOTS_KEY, JSON.stringify(Array.from(next)));

    // Signed out, or offline: the bookmark stays device-only in AsyncStorage
    // and reconciles to the server table on sign-in / reconnect.
    if (!user?.id || !isConnected) return;

    try {
      if (saving) await savedSpotsService.saveSpot(user.id, spot.id);
      else await savedSpotsService.unsaveSpot(user.id, spot.id);
    } catch (error) {
      Logger.error('Bookmark sync failed', error, { spot_id: spot.id });
      // Optimistic UI must roll back: never show a bookmark the server
      // did not confirm.
      setSavedSpotIds(previous);
      await AsyncStorage.setItem(SAVED_SPOTS_KEY, JSON.stringify(Array.from(previous)));
      Alert.alert(
        'Bookmark not saved',
        saving
          ? 'Your bookmark was not saved to your account. Check your connection and try again.'
          : 'Your bookmark could not be removed. Check your connection and try again.'
      );
    }
  };

  const reportCondition = async (condition: string) => {
    if (!user || !selectedSpot || reportingCondition) return;
    setReportingCondition(true);
    try {
      const savedCondition = await spotsService.reportCondition(
        selectedSpot.id,
        user.id,
        condition
      );
      setSpotCondition(savedCondition.condition);
    } catch (error) {
      Alert.alert(
        'Condition not reported',
        error instanceof Error ? error.message : 'Please try again.'
      );
    } finally {
      setReportingCondition(false);
    }
  };

  const openPortalDimension = async () => {
    try {
      await Linking.openURL(PORTAL_DIMENSION_URL);
    } catch {
      Alert.alert('Could not open Portal Dimension', 'The website could not be opened right now.');
    }
  };

  const filteredSpots = useMemo(
    () =>
      spots.filter(spot => {
        // Never hand malformed cached/database coordinates to native Mapbox.
        if (!isRenderableMapPoint(spot.latitude, spot.longitude)) return false;
        const type = (spot.spot_type?.toLowerCase() ?? 'park') as keyof typeof activeFilters;
        return activeFilters[type] ?? false;
      }),
    [spots, activeFilters]
  );

  const radarSpots = useMemo(
    () =>
      spotsCenter
        ? filteredSpots
            .map(spot => ({ spot, km: distanceFromCenterKm(spotsCenter, spot) }))
            .sort((a, b) => a.km - b.km || a.spot.id.localeCompare(b.spot.id))
            .slice(0, RADAR_LIMIT)
        : [],
    [filteredSpots, spotsCenter]
  );
  const radarIds = radarSpots.map(({ spot }) => spot.id).join(',');
  const radarKey = isConnected && spotsSource === 'live' && user?.id && radarIds
    ? `${user.id}:${radarIds}`
    : null;

  useFocusEffect(useCallback(() => {
    if (!radarKey) return;
    let cancelled = false;
    let pending = false;
    const ids = radarIds.split(',');
    const load = async () => {
      if (pending) {
        // A hung request must not keep presenting old information as live.
        setRadarSnapshot({ key: radarKey, rows: null });
        return;
      }
      pending = true;
      try {
        const { data, error } = await spotsService.getDiscovery(ids);
        if (cancelled) return;
        if (error) throw error;
        const rows = new Map<string, SpotDiscovery>();
        for (const row of (data ?? []) as SpotDiscovery[]) {
          rows.set(row.spot_id, row);
        }
        setRadarSnapshot({ key: radarKey, rows });
      } catch (error) {
        if (cancelled) return;
        Logger.warn('Spot Radar live details unavailable', error);
        setRadarSnapshot({ key: radarKey, rows: null });
      } finally {
        pending = false;
      }
    };
    void load();
    const timer = setInterval(() => void load(), RADAR_REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
      setRadarSnapshot(previous => previous?.key === radarKey ? null : previous);
    };
  }, [radarIds, radarKey]));
  const visibleRadarSnapshot = radarSnapshot?.key === radarKey ? radarSnapshot : null;

  const filteredShops = useMemo(
    () =>
      activeFilters.shop
        ? shops.filter(shop => isRenderableMapPoint(shop.latitude, shop.longitude))
        : [],
    [shops, activeFilters.shop]
  );
  const spotsWithoutPhotos = useMemo(
    () => filteredSpots.filter(spot => !spot.image_url?.trim()),
    [filteredSpots]
  );
  const spotsWithPhotos = useMemo(
    () => filteredSpots.filter(spot => !!spot.image_url?.trim()),
    [filteredSpots]
  );
  const savedIdsArray = Array.from(savedSpotIds);

  if (!isMapboxConfigured) {
    return (
      <View className="flex-1 items-center justify-center bg-[#07090D] px-6">
        <TriangleAlert color="#D2673D" size={34} />
        <Text className="mt-4 text-center text-lg font-black text-white">Map unavailable</Text>
        <Text className="mt-2 text-center text-sm text-gray-400">{mapboxConfigurationError}</Text>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-[#07090D]">
      <Mapbox.MapView
        key={mapInstance}
        ref={mapRef}
        style={{ flex: 1 }}
        surfaceView={false}
        styleURL={mapStyle}
        onRegionDidChange={() => onRegionDidChange()}
        // A loaded style is not proof that tiles actually rendered. Only clear
        // a prior map error after Mapbox reports a complete frame.
        onDidFinishRenderingMapFully={() => setMapError(null)}
        onMapLoadingError={() => {
          setMapError('Mapbox reported a style or tile loading error. Check connectivity and token access.');
        }}
        onDidFailLoadingMap={() => {
          setMapError('Mapbox could not load its style or tiles. Check network access and Mapbox token restrictions.');
        }}
      >
        <Mapbox.Camera
          ref={cameraRef}
          zoomLevel={userLocation ? 12 : 2}
          centerCoordinate={centerCoordinates}
          animationMode="flyTo"
          animationDuration={1000}
        />
        {userLocation && <Mapbox.UserLocation visible={true} showsUserHeadingIndicator={true} />}
        <Mapbox.ShapeSource
          id="skate-spots"
          cluster
          clusterRadius={50}
          clusterMaxZoomLevel={14}
          shape={{
            type: 'FeatureCollection',
            features: spotsWithoutPhotos.map(spot => ({
              type: 'Feature',
              id: spot.id,
              geometry: { type: 'Point', coordinates: [spot.longitude, spot.latitude] },
              properties: {
                name: spot.name,
                difficulty: spot.difficulty || 'Unknown',
                spotId: spot.id,
                spotType: spot.spot_type?.toLowerCase() ?? 'park',
              },
            })),
          }}
          onPress={(event: any) => {
            const f = event.features[0];
            if (f?.properties && !f.properties.cluster) {
              const spot = filteredSpots.find(
                (item: SkateSpot) => item.id === f.properties!.spotId
              );
              if (spot) {
                setSelectedShop(null);
                setSelectedSpot(spot);
              }
            }
          }}
        >
          <Mapbox.CircleLayer
            id="clusters"
            filter={['has', 'point_count']}
            style={{
              circleColor: '#d2673d',
              circleRadius: ['step', ['get', 'point_count'], 20, 10, 30, 50, 40],
              circleOpacity: 0.8,
            }}
          />
          <Mapbox.SymbolLayer
            id="cluster-count"
            filter={['has', 'point_count']}
            style={{
              textField: ['get', 'point_count'],
              textSize: 14,
              textColor: '#ffffff',
              textFont: ['DIN Offc Pro Medium', 'Arial Unicode MS Bold'],
            }}
          />
          <Mapbox.CircleLayer
            id="unclustered-point"
            filter={['!', ['has', 'point_count']]}
            style={{
              circleColor: [
                'match',
                ['get', 'spotType'],
                'street',
                '#F59E0B',
                'diy',
                '#A855F7',
                'quest',
                '#22C55E',
                '#D2673D',
              ],
              circleRadius: 8,
              circleStrokeWidth: 2,
              circleStrokeColor: '#ffffff',
            }}
          />
          <Mapbox.CircleLayer
            id="saved-points"
            filter={[
              'in',
              ['get', 'spotId'],
              ['literal', savedIdsArray.length > 0 ? savedIdsArray : ['']] as any,
            ]}
            style={{
              circleColor: '#FFD700',
              circleRadius: 11,
              circleStrokeWidth: 2,
              circleStrokeColor: '#ffffff',
            }}
          />
        </Mapbox.ShapeSource>

        {spotsWithPhotos.map(spot => (
          <PhotoSpotAnnotation
            key={spot.id}
            spot={spot}
            selected={selectedSpot?.id === spot.id}
            saved={savedSpotIds.has(spot.id)}
            onSelect={() => {
              setSelectedShop(null);
              setSelectedSpot(spot);
            }}
          />
        ))}

        {filteredShops.length > 0 && (
          <Mapbox.ShapeSource
            id="skate-shops"
            shape={{
              type: 'FeatureCollection',
              features: filteredShops.map(shop => ({
                type: 'Feature',
                id: shop.id,
                geometry: { type: 'Point', coordinates: [shop.longitude, shop.latitude] },
                properties: { shopId: shop.id, name: shop.name },
              })),
            }}
            onPress={(event: any) => {
              const f = event.features[0];
              const shop = filteredShops.find(item => item.id === f?.properties?.shopId);
              if (shop) {
                setSelectedSpot(null);
                setSelectedShop(shop);
              }
            }}
          >
            <Mapbox.CircleLayer
              id="shop-points"
              style={{
                circleColor: '#795548',
                circleRadius: 9,
                circleStrokeWidth: 2,
                circleStrokeColor: '#ffffff',
              }}
            />
          </Mapbox.ShapeSource>
        )}

        <Mapbox.PointAnnotation
          ref={portalMarkerRef}
          id="portal-dimension-newport"
          coordinate={PORTAL_DIMENSION_COORDINATES}
          anchor={{ x: 0.5, y: 1 }}
          onSelected={() => void openPortalDimension()}
        >
          <View
            style={{
              width: 58,
              height: 58,
              borderRadius: 14,
              borderWidth: 2,
              borderColor: '#D2673D',
              backgroundColor: '#FFFFFF',
              padding: 3,
              shadowColor: '#000000',
              shadowOpacity: 0.35,
              shadowRadius: 7,
              shadowOffset: { width: 0, height: 3 },
              elevation: 7,
              overflow: 'hidden',
            }}
          >
            <Image
              source={require('../assets/supporters/portal-dimension.png')}
              style={{ width: '100%', height: '100%' }}
              resizeMode="contain"
              accessibilityLabel="Portal Dimension"
              onLoad={() => portalMarkerRef.current?.refresh?.()}
            />
          </View>
          <Mapbox.Callout title="Portal Dimension · Newport, Oregon skatepark partner" />
        </Mapbox.PointAnnotation>

        {showDirections && userLocation && (selectedSpot || selectedShop) && (
          <MapDirections
            from={[userLocation.coords.longitude, userLocation.coords.latitude]}
            to={
              selectedSpot
                ? [selectedSpot.longitude, selectedSpot.latitude]
                : [selectedShop!.longitude, selectedShop!.latitude]
            }
            onClose={() => {
              setShowDirections(false);
              setSelectedSpot(null);
              setSelectedShop(null);
            }}
          />
        )}
      </Mapbox.MapView>

      <MapStyleSelector currentStyle={mapStyle} onStyleChange={setMapStyle} />

      {mapError && (
        <View className="absolute bottom-[104px] left-5 right-5 rounded-2xl border border-[#6B3325] bg-[#15100F] p-4 z-20">
          <View className="flex-row items-start gap-3">
            <TriangleAlert color="#D2673D" size={22} />
            <View className="flex-1">
              <Text className="text-base font-black text-white">Map could not load</Text>
              <Text className="mt-1 text-sm text-gray-400">{mapError}</Text>
            </View>
          </View>
          <TouchableOpacity
            className="mt-4 min-h-[46px] flex-row items-center justify-center gap-2 rounded-xl bg-[#D2673D]"
            onPress={() => {
              setMapError(null);
              setMapStyle(Mapbox.StyleURL.Street);
              setMapInstance(value => value + 1);
            }}
            accessibilityRole="button"
            accessibilityLabel="Retry loading the map"
          >
            <RotateCcw color="#FFFFFF" size={18} />
            <Text className="font-black text-white">Retry map</Text>
          </TouchableOpacity>
        </View>
      )}

      <TouchableOpacity
        className="absolute top-[110px] right-5 bg-white dark:bg-gray-800 rounded-full w-[50px] h-[50px] justify-center items-center shadow-lg"
        onPress={() => setShowFilters(true)}
      >
        <Grid3x3 color="#d2673d" size={22} />
      </TouchableOpacity>

      <MapFilters
        visible={showFilters}
        onClose={() => setShowFilters(false)}
        filters={activeFilters}
        onFilterChange={setActiveFilters}
      />

      {userLocation && (
        <TouchableOpacity
          className="absolute top-[50px] right-5 bg-white dark:bg-gray-800 rounded-full w-[50px] h-[50px] justify-center items-center shadow-lg"
          onPress={goToUserLocation}
        >
          <Crosshair color="#d2673d" size={24} />
        </TouchableOpacity>
      )}

      <View className="absolute top-[50px] left-5 right-20 z-10" pointerEvents="box-none">
        <View className="self-start bg-[#D2673D] px-4 py-2 rounded-full shadow-lg">
          <Text className="text-white font-bold text-sm">
            {loading
              ? 'Finding nearby spots…'
              : locationDenied
                ? 'Location off'
                : spotsLoadError && spotsSource !== 'cached'
                  ? 'Spots unavailable'
                  : `${filteredSpots.length} spots${activeFilters.shop ? ` · ${filteredShops.length} shops` : ''} nearby`}
          </Text>
        </View>

        {spotsSource === 'cached' && !loading && (
          <View className="self-start mt-2 bg-[#3B2F0B] border border-[#8A6D1B] px-3 py-1.5 rounded-full shadow">
            <Text className="text-[#FCD34D] font-bold text-xs">
              Showing saved spots — offline data, up to 23h old
            </Text>
          </View>
        )}

        {savedSpotIds.size > 0 && (
          <View className="self-start mt-2 bg-yellow-500 px-3 py-1.5 rounded-full shadow">
            <Text className="text-white font-bold text-xs">⭐ {savedSpotIds.size} saved</Text>
          </View>
        )}

        {locationDenied && (
          <View className="mt-2 rounded-2xl border border-[#6B3325] bg-[#15100F] p-4">
            <Text className="text-base font-black text-white">Location is off</Text>
            <Text className="mt-1 text-sm text-gray-400">
              SkateQuest can&apos;t show spots near you without location access, so the map is
              showing a default view. Turn location on to find spots nearby.
            </Text>
            <View className="flex-row gap-2 mt-3">
              <TouchableOpacity
                className="flex-1 min-h-[44px] flex-row items-center justify-center rounded-xl bg-[#D2673D]"
                onPress={() => Linking.openSettings()}
                accessibilityRole="button"
                accessibilityLabel="Open location settings"
              >
                <Text className="font-black text-white">Open settings</Text>
              </TouchableOpacity>
              <TouchableOpacity
                className="flex-1 min-h-[44px] flex-row items-center justify-center rounded-xl bg-[#1B1110] border border-[#5B2D22]"
                onPress={() => void requestLocationPermission()}
                accessibilityRole="button"
                accessibilityLabel="Try location again"
              >
                <Text className="font-black text-white">Try again</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {spotsLoadError && !loading && (
          <View className="mt-2 rounded-2xl border border-[#6B3325] bg-[#15100F] p-4">
            <Text className="text-base font-black text-white">Spots could not load</Text>
            <Text className="mt-1 text-sm text-gray-400">{spotsLoadError}</Text>
            <TouchableOpacity
              className="mt-3 min-h-[44px] flex-row items-center justify-center gap-2 rounded-xl bg-[#D2673D]"
              onPress={retryLoadSpots}
              accessibilityRole="button"
              accessibilityLabel="Retry loading nearby spots"
            >
              <RotateCcw color="#FFFFFF" size={18} />
              <Text className="font-black text-white">Retry</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>

      {!selectedSpot &&
        !selectedShop &&
        !showDirections &&
        !mapError &&
        radarSpots.length > 0 && (
          <View className="absolute bottom-[92px] left-0 right-0">
            <Text className="px-5 mb-2 text-xs font-black tracking-widest text-white">
              Spot Radar
            </Text>
            {(!isConnected || spotsSource === 'cached' || !user?.id || visibleRadarSnapshot?.rows === null) && (
              <Text className="px-5 mb-2 text-xs text-white">
                {!isConnected
                  ? 'Live info needs an internet connection'
                  : spotsSource === 'cached' || visibleRadarSnapshot?.rows === null
                    ? 'Live conditions and check-ins unavailable'
                    : 'Sign in to see live conditions and check-ins'}
              </Text>
            )}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: 20, gap: 10 }}
            >
              {radarSpots.map(({ spot, km }) => {
                const discovery = visibleRadarSnapshot?.rows?.get(spot.id);
                const label = discovery?.condition && discovery.reported_at
                  ? RADAR_CONDITIONS[discovery.condition]
                  : null;
                const skaters = discovery?.active_skaters ?? 0;
                const active = Number.isSafeInteger(skaters) && skaters > 0 ? skaters : 0;
                const liveLabel = active ? `${active} active ${active === 1 ? 'check-in' : 'check-ins'}` : null;
                return (
                  <TouchableOpacity
                    key={spot.id}
                    className="w-[210px] rounded-2xl border border-[#2A303A] bg-[#10151D] p-4"
                    onPress={() => {
                      setSelectedSpot(spot);
                      cameraRef.current?.setCamera({
                        centerCoordinate: [spot.longitude, spot.latitude],
                        zoomLevel: 15,
                        animationDuration: 700,
                      });
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Open ${spot.name}`}
                    accessibilityHint={[
                      `${km.toFixed(1)} km from map center`,
                      label ? `${label} reported` : discovery ? 'No recent report' : null,
                      liveLabel,
                    ].filter(Boolean).join(', ')}
                  >
                    <Text className="text-base font-black text-white" numberOfLines={1}>
                      {spot.name}
                    </Text>
                    <Text className="mt-1 text-xs font-bold uppercase text-[#D2673D]">
                      {(spot.spot_type ?? 'Park').toLowerCase()} · {spot.difficulty || 'Unrated'}
                    </Text>
                    <Text className="mt-1 text-xs text-gray-300">{km.toFixed(1)} km from map center</Text>
                    {label ? (
                      <Text className="mt-1 text-xs font-bold text-gray-200">{label} · reported</Text>
                    ) : discovery ? (
                      <Text className="mt-1 text-xs text-gray-300">No recent report</Text>
                    ) : null}
                    {liveLabel && (
                      <Text className="mt-1 text-xs font-bold text-green-300">{liveLabel}</Text>
                    )}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        )}

      {selectedSpot && !showDirections && (
        <View className="absolute bottom-[100px] left-5 right-5 bg-white dark:bg-gray-800 rounded-2xl p-4 shadow-lg">
          {selectedSpot.image_url ? (
            <Image
              source={{ uri: selectedSpot.image_url }}
              className="w-full h-28 rounded-xl mb-3"
              resizeMode="cover"
              accessibilityLabel={`Photo of ${selectedSpot.name}`}
            />
          ) : null}
          <View className="flex-row justify-between items-start mb-1">
            <View className="flex-1 mr-2">
              <Text className="text-lg font-bold text-gray-800 dark:text-gray-100 mb-0.5">
                {selectedSpot.name}
              </Text>
              <View className="flex-row items-center gap-2 flex-wrap">
                <Text className="text-sm text-gray-500 dark:text-gray-400">
                  {selectedSpot.difficulty || 'Unknown'}
                </Text>
                {spotCondition && (
                  <View className="bg-gray-100 dark:bg-gray-700 px-2 py-0.5 rounded-full">
                    <Text className="text-xs font-semibold text-gray-600 dark:text-gray-300">
                      {CONDITION_LABELS[spotCondition] ?? spotCondition}
                    </Text>
                  </View>
                )}
              </View>
            </View>
            <View className="flex-row items-center gap-3">
              <TouchableOpacity
                onPress={() => toggleSave(selectedSpot)}
                accessibilityLabel={savedSpotIds.has(selectedSpot.id) ? 'Unsave spot' : 'Save spot'}
                accessibilityRole="button"
              >
                {savedSpotIds.has(selectedSpot.id) ? (
                  <BookmarkCheck color="#d2673d" size={22} />
                ) : (
                  <Bookmark color="#9CA3AF" size={22} />
                )}
              </TouchableOpacity>
              <TouchableOpacity className="p-1" onPress={() => setSelectedSpot(null)}>
                <Text className="text-xl text-gray-500">✕</Text>
              </TouchableOpacity>
            </View>
          </View>

          <View className="mb-3">
            <Text className="text-xs text-gray-400 mb-1.5 font-medium">Report conditions:</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View className="flex-row gap-2">
                {CONDITION_OPTIONS.map(opt => {
                  const isActive = spotCondition === opt.key;
                  return (
                    <TouchableOpacity
                      key={opt.key}
                      onPress={() => reportCondition(opt.key)}
                      disabled={reportingCondition}
                      className={`flex-row items-center gap-1 px-3 py-1.5 rounded-full border ${
                        isActive
                          ? 'bg-[#D2673D] border-brand-terracotta'
                          : 'bg-gray-50 dark:bg-gray-700 border-gray-200 dark:border-gray-600'
                      }`}
                    >
                      <Text className="text-sm">{opt.emoji}</Text>
                      <Text
                        className={`text-xs font-semibold ${isActive ? 'text-white' : 'text-gray-600 dark:text-gray-300'}`}
                      >
                        {opt.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>
          </View>

          <View className="flex-row gap-2.5">
            <TouchableOpacity
              className="flex-1 bg-[#D2673D] p-3 rounded-lg items-center flex-row justify-center gap-1.5"
              onPress={() => setShowDirections(true)}
            >
              <Navigation color="#fff" size={14} />
              <Text className="text-white font-semibold text-sm">Directions</Text>
            </TouchableOpacity>
            <TouchableOpacity
              className="flex-1 bg-brand-beige dark:bg-gray-700 p-3 rounded-lg items-center"
              onPress={() => {
                navigation.navigate('SpotDetail', { spotId: selectedSpot.id });
                setSelectedSpot(null);
              }}
            >
              <Text className="text-gray-800 dark:text-gray-100 font-semibold text-sm">
                View Details
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {selectedShop && !showDirections && (
        <View className="absolute bottom-[100px] left-5 right-5 bg-white dark:bg-gray-800 rounded-2xl p-4 shadow-lg z-10">
          <View className="flex-row justify-between items-start mb-3">
            <View className="flex-1 mr-2">
              <Text className="text-lg font-bold text-gray-800 dark:text-gray-100">
                {selectedShop.name}
              </Text>
              <Text className="text-sm text-gray-500 dark:text-gray-400 mt-1">
                {selectedShop.address}
              </Text>
              {selectedShop.verified && (
                <Text className="text-xs text-green-600 dark:text-green-400 mt-1 font-semibold">
                  Verified skate shop
                </Text>
              )}
            </View>
            <TouchableOpacity onPress={() => setSelectedShop(null)}>
              <Text className="text-xl text-gray-500">✕</Text>
            </TouchableOpacity>
          </View>
          <View className="flex-row gap-2.5">
            <TouchableOpacity
              className="flex-1 bg-[#D2673D] p-3 rounded-lg items-center flex-row justify-center gap-1.5"
              onPress={() => setShowDirections(true)}
            >
              <Navigation color="#fff" size={14} />
              <Text className="text-white font-semibold text-sm">Directions</Text>
            </TouchableOpacity>
            <TouchableOpacity
              className="flex-1 bg-brand-beige dark:bg-gray-700 p-3 rounded-lg items-center"
              disabled={!selectedShop.website}
              onPress={() => selectedShop.website && Linking.openURL(selectedShop.website)}
              style={{ opacity: selectedShop.website ? 1 : 0.5 }}
            >
              <Text className="text-gray-800 dark:text-gray-100 font-semibold text-sm">
                {selectedShop.website ? 'Website' : 'No Website'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      <TouchableOpacity
        className="absolute bottom-6 right-5 bg-[#D2673D] rounded-full w-14 h-14 justify-center items-center shadow-lg"
        onPress={() => void openAddSpot()}
        accessibilityRole="button"
        accessibilityLabel="Add a skate spot"
      >
        <Text className="text-white text-3xl font-light">+</Text>
      </TouchableOpacity>
    </View>
  );
}

function PhotoSpotAnnotation({
  spot,
  selected,
  saved,
  onSelect,
}: {
  spot: SkateSpot;
  selected: boolean;
  saved: boolean;
  onSelect: () => void;
}) {
  const annotationRef = useRef<any>(null);

  return (
    <Mapbox.PointAnnotation
      ref={annotationRef}
      id={`photo-spot-${spot.id}`}
      coordinate={[spot.longitude, spot.latitude]}
      anchor={{ x: 0.5, y: 0.5 }}
      onSelected={onSelect}
    >
      <View
        style={{
          width: selected ? 54 : 46,
          height: selected ? 54 : 46,
          borderRadius: 14,
          borderWidth: selected ? 4 : 3,
          borderColor: selected ? '#D2673D' : saved ? '#FFD700' : '#FFFFFF',
          backgroundColor: '#101722',
          padding: 2,
          overflow: 'hidden',
          elevation: selected ? 9 : 6,
        }}
      >
        <Image
          source={{ uri: spot.image_url! }}
          style={{ width: '100%', height: '100%', borderRadius: 9 }}
          resizeMode="cover"
          accessibilityLabel={`${spot.name} skate spot`}
          onLoad={() => annotationRef.current?.refresh?.()}
        />
      </View>
    </Mapbox.PointAnnotation>
  );
}
