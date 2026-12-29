export const WEATHER_SPOT_RADIUS_METERS = 50000;
const METERS_PER_MILE = 1609.344;
const MAX_SPOTS = 20;

// Bound UI waits without treating a delayed result as a successful fix.
// The underlying native one-shot request may finish later; its result is ignored.
export async function withWeatherDeadline<T>(
  request: PromiseLike<T>,
  durationMs: number,
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), durationMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export interface WeatherSpot {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  rating: number | null;
  distanceMiles: number;
  // The canonical spot schema does not record shelter verification.
  shelter: 'unknown';
}

type NearbyLookup = (
  latitude: number,
  longitude: number,
  radiusMeters: number,
) => PromiseLike<{ data: unknown; error: unknown }>;

export async function loadNearbyWeatherSpots(
  latitude: number,
  longitude: number,
  getNearby: NearbyLookup,
): Promise<WeatherSpot[]> {
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180) {
    throw new Error('Location is not available.');
  }

  // Existing RPC filters geography and sorts before its server-side cap.
  const { data, error } = await getNearby(latitude, longitude, WEATHER_SPOT_RADIUS_METERS);
  if (error || !Array.isArray(data)) {
    throw new Error('Nearby spots could not be loaded.');
  }

  return data.flatMap((value): WeatherSpot[] => {
    if (!value || typeof value !== 'object') return [];
    const spot = value as Record<string, unknown>;
    const { id, name, latitude: lat, longitude: lon, rating, distance_meters: distance } = spot;
    if (typeof id !== 'string' || typeof name !== 'string' ||
        typeof lat !== 'number' || !Number.isFinite(lat) || Math.abs(lat) > 90 ||
        typeof lon !== 'number' || !Number.isFinite(lon) || Math.abs(lon) > 180 ||
        typeof distance !== 'number' || !Number.isFinite(distance) ||
        distance < 0 || distance > WEATHER_SPOT_RADIUS_METERS) return [];
    return [{
      id, name, latitude: lat, longitude: lon,
      rating: typeof rating === 'number' && Number.isFinite(rating) ? rating : null,
      distanceMiles: distance / METERS_PER_MILE,
      shelter: 'unknown',
    }];
  }).sort((a, b) => a.distanceMiles - b.distanceMiles).slice(0, MAX_SPOTS);
}
