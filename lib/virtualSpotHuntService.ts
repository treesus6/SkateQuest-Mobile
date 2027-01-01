import { Platform } from 'react-native';
import { supabase } from './supabase';
import { getVerifiedCoordinates } from './verifiedLocation';
import { getFreshBrowserLocation } from './browserLocation';
import { ServiceError } from './serviceError';
import type { CurrentLocation } from './currentLocation';
export type HuntDifficulty = 'starter' | 'advanced';
export type VirtualHunt = {
  id: string;
  region: string;
  clue: string;
  area_latitude: number;
  area_longitude: number;
  park_name: string | null;
  spot_id: string | null;
  source_url: string | null;
  challenge_id: string | null;
  challenge_title: string | null;
  challenge_description: string | null;
  trick: string | null;
  completed: boolean;
  discovered_at: string | null;
};
export type VirtualMarker = {
  token?: string;
  expires_at?: string;
  challenge_id?: string;
  already_discovered: boolean;
};
const prefix = 'SKATEQUEST-HUNT:';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const virtualMarkerPayload = (token: string) => `${prefix}${token}`;
export function parseVirtualHuntMarker(value: string): string | null {
  const token = value.startsWith(prefix) ? value.slice(prefix.length) : '';
  return uuid.test(token) ? token : null;
}
export const getHuntLocation = () =>
  Platform.OS === 'web' ? getFreshBrowserLocation() : getVerifiedCoordinates();
function coordinates(location: CurrentLocation) {
  const { latitude, longitude, accuracy } = location;
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180 ||
    typeof accuracy !== 'number' ||
    !Number.isFinite(accuracy) ||
    accuracy < 0 ||
    accuracy > 100
  )
    throw new Error(
      'A fresh accurate location is required. Allow precise location and try again outdoors.'
    );
  return { p_latitude: latitude, p_longitude: longitude, p_accuracy: accuracy };
}
const rec = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const nullableString = (value: unknown) => value === null || typeof value === 'string';
function validHunt(v: unknown): v is VirtualHunt {
  return (
    rec(v) &&
    typeof v.id === 'string' &&
    typeof v.region === 'string' &&
    typeof v.clue === 'string' &&
    typeof v.area_latitude === 'number' &&
    Math.abs(v.area_latitude) <= 90 &&
    typeof v.area_longitude === 'number' &&
    Math.abs(v.area_longitude) <= 180 &&
    typeof v.completed === 'boolean' &&
    [
      'park_name',
      'spot_id',
      'source_url',
      'challenge_id',
      'challenge_title',
      'challenge_description',
      'trick',
      'discovered_at',
    ].every(k => nullableString(v[k]))
  );
}
export const virtualSpotHuntService = {
  async list(): Promise<VirtualHunt[]> {
    const { data, error } = await supabase.rpc('list_virtual_spot_hunts');
    if (error) throw new ServiceError(error.message, 'VIRTUAL_HUNT_LIST', error);
    if (!Array.isArray(data) || !data.every(validHunt))
      throw new ServiceError('Invalid hunt list', 'VIRTUAL_HUNT_INVALID');
    return data;
  },
  async requestMarker(id: string, location: CurrentLocation): Promise<VirtualMarker> {
    const { data, error } = await supabase.rpc('request_virtual_hunt_marker', {
      p_hunt_id: id,
      ...coordinates(location),
    });
    if (error) throw new ServiceError(error.message, 'VIRTUAL_HUNT_MARKER', error);
    if (
      !rec(data) ||
      typeof data.already_discovered !== 'boolean' ||
      (data.already_discovered
        ? typeof data.challenge_id !== 'string'
        : typeof data.token !== 'string' ||
          !uuid.test(data.token) ||
          typeof data.expires_at !== 'string' ||
          !Number.isFinite(Date.parse(data.expires_at)))
    )
      throw new ServiceError('Invalid marker response', 'VIRTUAL_HUNT_INVALID');
    return data as VirtualMarker;
  },
  async redeem(
    token: string,
    location: CurrentLocation,
    difficulty: HuntDifficulty
  ): Promise<{ challenge_id: string; already_discovered: boolean }> {
    if (!uuid.test(token)) throw new Error('Invalid virtual marker');
    const { data, error } = await supabase.rpc('redeem_virtual_hunt_marker', {
      p_token: token,
      ...coordinates(location),
      p_difficulty: difficulty,
    });
    if (error) throw new ServiceError(error.message, 'VIRTUAL_HUNT_REDEEM', error);
    if (
      !rec(data) ||
      typeof data.challenge_id !== 'string' ||
      typeof data.already_discovered !== 'boolean'
    )
      throw new ServiceError('Invalid hunt response', 'VIRTUAL_HUNT_INVALID');
    return { challenge_id: data.challenge_id, already_discovered: data.already_discovered };
  },
};
