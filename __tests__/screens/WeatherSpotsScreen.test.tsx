import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';
import WeatherSpotsScreen from '../../screens/WeatherSpotsScreen';
import { supabase } from '../../lib/supabase';

jest.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
  getCurrentPositionAsync: jest.fn().mockResolvedValue({ coords: { latitude: 45.6, longitude: -122.6 } }),
  Accuracy: { Balanced: 3 },
}));

const rpc = supabase.rpc as jest.Mock;
const originalFetch = global.fetch;
const rain = { weathercode: 61, temperature_2m: 48, precipitation: 2 };
const row = { id: 'park-1', name: 'Nearby park', latitude: 45.61, longitude: -122.61, rating: 4.5, distance_meters: 1000 };

beforeEach(() => {
  jest.clearAllMocks();
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ current: rain }) });
});
afterEach(() => {
  global.fetch = originalFetch;
  jest.restoreAllMocks();
});

describe('Weather Spots screen', () => {
  it('uses the exact geographic RPC parameters and does not label rain results dry', async () => {
    rpc.mockResolvedValue({ data: [row], error: null });
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const view = await render(<WeatherSpotsScreen />);
    await waitFor(() => expect(view.getByText('Nearby park')).toBeTruthy());
    expect(rpc).toHaveBeenCalledWith('get_nearby_spots', { lat: 45.6, lng: -122.6, radius_meters: 50000 });
    expect(view.getByText('Rainy')).toBeTruthy();
    expect(view.getByText('No verified shelter data. Check conditions before skating.')).toBeTruthy();
    expect(view.getByText('Shelter unknown')).toBeTruthy();
    expect(view.queryByText('Covered')).toBeNull();
    expect(view.getByText('4.5')).toBeTruthy();
    await fireEvent.press(view.getByText('Get Directions'));
    expect(openURL).toHaveBeenCalledWith('https://www.google.com/maps/dir/?api=1&destination=45.61,-122.61');
  });

  it('shows an honest empty rain state', async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    const view = await render(<WeatherSpotsScreen />);
    await waitFor(() => expect(view.getByText('No spots found nearby')).toBeTruthy());
    expect(view.getByText('No nearby spots found. Covered skating areas are not verified.')).toBeTruthy();
  });

  it('shows backend errors and retries the nearby query', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: '42P01' } }).mockResolvedValueOnce({ data: [row], error: null });
    const view = await render(<WeatherSpotsScreen />);
    await waitFor(() => expect(view.getByText('Nearby spots could not be loaded.')).toBeTruthy());
    await fireEvent.press(view.getByText('Try Again'));
    await waitFor(() => expect(view.getByText('Nearby park')).toBeTruthy());
    expect(rpc).toHaveBeenCalledTimes(2);
  });
});
