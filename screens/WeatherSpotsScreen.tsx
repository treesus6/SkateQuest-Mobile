import React, { useEffect, useState, useCallback } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Linking,
  Platform,
  RefreshControl,
} from 'react-native';
import * as Location from 'expo-location';
import { CloudSun, CloudRain, Cloud, MapPin, Star, Navigation } from 'lucide-react-native';
import { spotsService } from '../lib/spotsService';
import { loadNearbyWeatherSpots, withWeatherDeadline, type WeatherSpot } from '../lib/weatherSpots';

// ─── Types ────────────────────────────────────────────────────────────────────

type WeatherCondition = 'sunny' | 'cloudy' | 'rainy';

interface WeatherData {
  condition: WeatherCondition;
  temperature: number;
  precipitation: number;
  weathercode: number;
}


// ─── Helpers ──────────────────────────────────────────────────────────────────

function resolveCondition(weathercode: number): WeatherCondition {
  if (weathercode < 3) return 'sunny';
  if (weathercode < 50) return 'cloudy';
  return 'rainy';
}

function conditionLabel(condition: WeatherCondition): string {
  if (condition === 'sunny') return 'Sunny';
  if (condition === 'cloudy') return 'Cloudy';
  return 'Rainy';
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function WeatherIcon({ condition, size = 36 }: { condition: WeatherCondition; size?: number }) {
  if (condition === 'sunny') return <CloudSun size={size} color="#FFC107" />;
  if (condition === 'rainy') return <CloudRain size={size} color="#2196F3" />;
  return <Cloud size={size} color="#90CAF9" />;
}

function StarRating({ rating }: { rating: number | null }) {
  const display = rating ?? 0;
  return (
    <View className="flex-row items-center gap-1">
      <Star size={14} color="#FF6B35" fill="#FF6B35" />
      <Text className="text-sm font-semibold" style={{ color: '#FF6B35' }}>
        {display > 0 ? display.toFixed(1) : 'No rating'}
      </Text>
    </View>
  );
}

function TypeBadge() {
  return (
    <View className="rounded-full px-2 py-0.5" style={{ backgroundColor: '#4B5563' }}>
      <Text className="text-xs font-bold text-white">Shelter unknown</Text>
    </View>
  );
}

function SpotCard({
  spot,
}: {
  spot: WeatherSpot;
}) {
  const handleDirections = () => {
    const url = `https://www.google.com/maps/dir/?api=1&destination=${spot.latitude},${spot.longitude}`;
    Linking.openURL(url);
  };

  return (
    <View
      className="rounded-2xl mb-3 p-4"
      style={{ backgroundColor: '#1a1a1a' }}
    >
      <View className="flex-row items-start justify-between mb-2">
        <View className="flex-1 mr-2">
          <Text className="text-white font-bold text-base" numberOfLines={1}>
            {spot.name}
          </Text>
          <View className="flex-row items-center mt-1 gap-2">
            <TypeBadge />
            <View className="flex-row items-center gap-1">
              <MapPin size={12} color="#666" />
              <Text className="text-xs" style={{ color: '#666' }}>
                {spot.distanceMiles.toFixed(1)} mi away
              </Text>
            </View>
          </View>
        </View>
        <StarRating rating={spot.rating} />
      </View>

      <TouchableOpacity
        onPress={handleDirections}
        className="flex-row items-center justify-center rounded-xl py-2 mt-2"
        style={{ backgroundColor: '#FF6B35' }}
        activeOpacity={0.8}
      >
        <Navigation size={14} color="#fff" />
        <Text className="text-white font-bold text-sm ml-2">Get Directions</Text>
      </TouchableOpacity>
    </View>
  );
}

// ─── Main Screen ──────────────────────────────────────────────────────────────

export default function WeatherSpotsScreen() {
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [weatherError, setWeatherError] = useState<string | null>(null);
  const [spots, setSpots] = useState<WeatherSpot[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMessage, setLoadingMessage] = useState('Checking your location...');
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locationAction, setLocationAction] = useState<'app' | 'device' | null>(null);

  const fetchAll = useCallback(async () => {
    setError(null);
    setWeather(null);
    setWeatherError(null);
    setLocationAction(null);
    setLoadingMessage('Checking your location...');
    try {
      // 1. Location
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setError('Location permission denied. Please enable it in settings.');
        setLocationAction('app');
        setLoading(false);
        setRefreshing(false);
        return;
      }

      if (!(await Location.hasServicesEnabledAsync())) {
        setError('Location services are off. Turn them on in device settings, then try again.');
        setLocationAction('device');
        return;
      }

      let loc: Location.LocationObject;
      try {
        try {
          loc = await withWeatherDeadline(
            Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
            15_000, 'Location request timed out.',
          );
        } catch (err) {
          // A GPS-only Android device can reject the network-assisted settings
          // request even with location services on. Respect its current
          // settings, and ask the real provider for a fresh GPS-capable fix.
          if (Platform.OS !== 'android') throw err;
          const provider = await withWeatherDeadline(Location.getProviderStatusAsync(), 5_000, 'Location provider status timed out.');
          if (!provider.locationServicesEnabled || !provider.gpsAvailable) throw err;
          loc = await withWeatherDeadline(
            Location.getCurrentPositionAsync({
              accuracy: Location.Accuracy.High,
              mayShowUserSettingsDialog: false,
            }),
            25_000, 'GPS location request timed out.',
          );
        }
      } catch {
        setError('Unable to get your location. Check device location settings, then try again.');
        setLocationAction('device');
        return;
      }
      const { latitude: lat, longitude: lon } = loc.coords;

      // 2. Weather
      setLoadingMessage('Checking the weather...');
      const weatherUrl =
        `https://api.open-meteo.com/v1/forecast` +
        `?latitude=${lat}&longitude=${lon}` +
        `&current=temperature_2m,precipitation,weathercode` +
        `&temperature_unit=fahrenheit`;

      try {
        const weatherRes = await withWeatherDeadline(fetch(weatherUrl), 15_000, 'Weather request timed out. Try again.');
        if (!weatherRes.ok) throw new Error('Weather API error');
        const weatherJson = await withWeatherDeadline(weatherRes.json(), 10_000, 'Weather response timed out. Try again.');
        const current = weatherJson.current;
        if (!current || !Number.isFinite(current.weathercode) ||
            !Number.isFinite(current.temperature_2m) || !Number.isFinite(current.precipitation)) {
          throw new Error('Weather response was incomplete. Try again.');
        }
        const condition = resolveCondition(current.weathercode);

        const weatherData: WeatherData = {
          condition,
          temperature: Math.round(current.temperature_2m),
          precipitation: current.precipitation,
          weathercode: current.weathercode,
        };
        setWeather(weatherData);
      } catch (err: unknown) {
        // Weather is an optional external read. A forecast outage must not
        // hide authenticated, geographically valid nearby skate spots.
        setWeatherError(err instanceof Error ? err.message : 'Weather could not be loaded.');
      }

      // 3. Nearest spots, bounded geographically by the existing server RPC.
      setLoadingMessage('Loading nearby skate spots...');
      setSpots(await withWeatherDeadline(loadNearbyWeatherSpots(lat, lon, spotsService.getNearby), 15_000, 'Nearby spots request timed out. Try again.'));
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Something went wrong';
      setError(msg);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchAll();
  };

  const openLocationSettings = async () => {
    try {
      if (locationAction === 'device' && Platform.OS === 'android') {
        await Linking.sendIntent('android.settings.LOCATION_SOURCE_SETTINGS');
      } else {
        await Linking.openSettings();
      }
    } catch {
      setError('Open location settings manually, then return and try again.');
    }
  };

  // ── Render: loading ──
  if (loading) {
    return (
      <View className="flex-1 items-center justify-center" style={{ backgroundColor: '#0a0a0a' }}>
        <ActivityIndicator size="large" color="#FF6B35" />
        <Text className="mt-4 text-base" style={{ color: '#666' }}>
          {loadingMessage}
        </Text>
      </View>
    );
  }

  // ── Render: error ──
  if (error) {
    return (
      <View className="flex-1 items-center justify-center px-6" style={{ backgroundColor: '#0a0a0a' }}>
        <CloudRain size={48} color="#666" />
        <Text className="text-white text-lg font-bold mt-4 text-center">Couldn't load data</Text>
        <Text className="mt-2 text-center text-sm" style={{ color: '#666' }}>
          {error}
        </Text>
        {locationAction && Platform.OS !== 'web' && (
          <TouchableOpacity
            onPress={openLocationSettings}
            accessibilityRole="button"
            className="mt-4 rounded-xl px-6 py-3"
            style={{ backgroundColor: '#374151' }}
          >
            <Text className="text-white font-bold">
              {locationAction === 'device' ? 'Open Location Settings' : 'Open App Settings'}
            </Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity
          onPress={() => { setLoading(true); fetchAll(); }}
          className="mt-6 rounded-xl px-6 py-3"
          style={{ backgroundColor: '#FF6B35' }}
          activeOpacity={0.8}
        >
          <Text className="text-white font-bold">Try Again</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const condition = weather?.condition;
  const weatherBg =
    condition === 'sunny'
      ? '#1A237E'
      : condition === 'rainy'
      ? '#0D47A1'
      : '#1565C0';

  return (
    <ScrollView
      className="flex-1"
      style={{ backgroundColor: '#0a0a0a' }}
      contentContainerStyle={{ paddingBottom: 32 }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          tintColor="#FF6B35"
          colors={['#FF6B35']}
        />
      }
    >
      {/* Header */}
      <View className="px-4 pt-12 pb-4">
        <Text className="text-white text-2xl font-extrabold">Weather Spots</Text>
        <Text className="text-sm mt-1" style={{ color: '#666' }}>
          Local weather and nearby skate spots
        </Text>
      </View>

      {/* Weather Card */}
      {weather && (
        <View className="mx-4 rounded-3xl p-5 mb-6" style={{ backgroundColor: weatherBg }}>
          <View className="flex-row items-center justify-between">
            <View>
              <Text className="text-white text-4xl font-extrabold">
                {weather.temperature}°F
              </Text>
              <Text className="text-white text-lg font-semibold mt-1">
                {conditionLabel(weather.condition)}
              </Text>
              {condition === 'rainy' && (
                <Text className="text-blue-200 text-sm mt-1">
                  No verified shelter data. Check conditions before skating.
                </Text>
              )}
              {condition === 'sunny' && (
                <Text className="text-yellow-200 text-sm mt-1">
                  Showing nearby spots; shelter not verified
                </Text>
              )}
              {condition === 'cloudy' && (
                <Text className="text-blue-100 text-sm mt-1">
                  Showing all nearby spots
                </Text>
              )}
            </View>
            <WeatherIcon condition={weather.condition} size={64} />
          </View>
        </View>
      )}

      {weatherError && (
        <View className="mx-4 rounded-2xl p-4 mb-6" style={{ backgroundColor: '#1a1a1a' }}>
          <Text className="text-white font-bold text-base">Weather unavailable</Text>
          <Text className="text-sm mt-2" style={{ color: '#B0B0B0' }}>{weatherError}</Text>
          <Text className="text-sm mt-2" style={{ color: '#B0B0B0' }}>
            Nearby spots are still shown. Check conditions before skating.
          </Text>
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => { setLoading(true); fetchAll(); }}
            className="mt-3 rounded-xl py-2 items-center"
            style={{ backgroundColor: '#374151' }}
          >
            <Text className="text-white font-bold">Retry weather</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Spots List */}
      <View className="px-4">
        <Text className="text-white text-lg font-bold mb-3">Nearby Skate Spots</Text>

        {spots.length === 0 ? (
          <View
            className="rounded-2xl p-8 items-center"
            style={{ backgroundColor: '#1a1a1a' }}
          >
            <CloudRain size={36} color="#666" />
            <Text className="text-white font-semibold mt-3 text-center">
              No spots found nearby
            </Text>
            <Text className="text-sm mt-1 text-center" style={{ color: '#666' }}>
              {condition === 'rainy'
                ? 'No nearby spots found. Covered skating areas are not verified.'
                : 'No spots found near you yet.'}
            </Text>
          </View>
        ) : (
          spots.map((spot) => (
            <SpotCard
              key={spot.id}
              spot={spot}
            />
          ))
        )}
      </View>
    </ScrollView>
  );
}
