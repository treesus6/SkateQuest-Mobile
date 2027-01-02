import React from 'react';
import { render, fireEvent, waitFor, act } from '@testing-library/react-native';
import { Linking, Platform } from 'react-native';
import * as Location from 'expo-location';
import WeatherSpotsScreen from '../../screens/WeatherSpotsScreen';
import { supabase } from '../../lib/supabase';

jest.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
  hasServicesEnabledAsync: jest.fn().mockResolvedValue(true),
  getCurrentPositionAsync: jest.fn().mockResolvedValue({ coords: { latitude: 45.6, longitude: -122.6 } }),
  getProviderStatusAsync: jest.fn().mockResolvedValue({ locationServicesEnabled: true, gpsAvailable: false }),
  Accuracy: { Balanced: 3, High: 4 },
}));

const rpc = supabase.rpc as jest.Mock;
const originalFetch = global.fetch;
const rain = { weathercode: 61, temperature_2m: 48, precipitation: 2 };
const row = { id: 'park-1', name: 'Nearby park', latitude: 45.61, longitude: -122.61, rating: 4.5, distance_meters: 1000 };

beforeEach(() => {
  jest.clearAllMocks();
  (Location.hasServicesEnabledAsync as jest.Mock).mockResolvedValue(true);
  (Location.getProviderStatusAsync as jest.Mock).mockResolvedValue({ locationServicesEnabled: true, gpsAvailable: false });
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ current: rain }) });
});
afterEach(() => {
  global.fetch = originalFetch;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('Weather Spots screen', () => {
  it('does not fetch weather or spots while device location is off, then retries with real coordinates', async () => {
    (Location.hasServicesEnabledAsync as jest.Mock).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    rpc.mockResolvedValue({ data: [row], error: null });
    const view = await render(<WeatherSpotsScreen />);
    await waitFor(() => expect(view.getByText('Location services are off. Turn them on in device settings, then try again.')).toBeTruthy());
    expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    await fireEvent.press(view.getByText('Try Again'));
    await waitFor(() => expect(view.getByText('Nearby park')).toBeTruthy());
    expect(rpc).toHaveBeenCalledWith('get_nearby_spots', { lat: 45.6, lng: -122.6, radius_meters: 50000 });
  });

  it('offers actionable recovery after actual position acquisition rejects, without guessing coordinates', async () => {
    (Location.getCurrentPositionAsync as jest.Mock).mockRejectedValueOnce(new Error('Location request failed due to unsatisfied device settings'));
    const view = await render(<WeatherSpotsScreen />);
    await waitFor(() => expect(view.getByText('Unable to get your location. Check device location settings, then try again.')).toBeTruthy());
    expect(global.fetch).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('recovers on GPS-capable Android with a fresh provider fix after Balanced fails', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    (Location.getProviderStatusAsync as jest.Mock).mockResolvedValueOnce({ locationServicesEnabled: true, gpsAvailable: true });
    (Location.getCurrentPositionAsync as jest.Mock)
      .mockRejectedValueOnce(new Error('Location request failed due to unsatisfied device settings'))
      .mockResolvedValueOnce({ coords: { latitude: 45.63, longitude: -122.67 } });
    rpc.mockResolvedValue({ data: [row], error: null });
    const view = await render(<WeatherSpotsScreen />);
    await waitFor(() => expect(view.getByText('Nearby park')).toBeTruthy());
    expect(Location.getCurrentPositionAsync).toHaveBeenNthCalledWith(1, { accuracy: Location.Accuracy.Balanced });
    expect(Location.getCurrentPositionAsync).toHaveBeenNthCalledWith(2, { accuracy: Location.Accuracy.High, mayShowUserSettingsDialog: false });
    expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('latitude=45.63&longitude=-122.67'));
    expect(rpc).toHaveBeenCalledWith('get_nearby_spots', { lat: 45.63, lng: -122.67, radius_meters: 50000 });
  });

  it('recovers from a stalled Balanced request on Android without using a late location', async () => {
    jest.useFakeTimers();
    jest.replaceProperty(Platform, 'OS', 'android');
    (Location.getProviderStatusAsync as jest.Mock).mockResolvedValueOnce({ locationServicesEnabled: true, gpsAvailable: true });
    let completeBalanced!: (value: unknown) => void;
    (Location.getCurrentPositionAsync as jest.Mock)
      .mockReturnValueOnce(new Promise(resolve => { completeBalanced = resolve; }))
      .mockResolvedValueOnce({ coords: { latitude: 45.63, longitude: -122.67 } });
    rpc.mockResolvedValue({ data: [row], error: null });
    const view = await render(<WeatherSpotsScreen />);
    await waitFor(() => expect(Location.getCurrentPositionAsync).toHaveBeenCalledTimes(1));
    await act(async () => { await jest.advanceTimersByTimeAsync(15_000); });
    await waitFor(() => expect(view.getByText('Nearby park')).toBeTruthy());
    expect(Location.getCurrentPositionAsync).toHaveBeenCalledTimes(2);
    await act(async () => { completeBalanced({ coords: { latitude: 0, longitude: 0 } }); });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('get_nearby_spots', { lat: 45.63, lng: -122.67, radius_meters: 50000 });
  });

  it('keeps real nearby spots visible and retries weather after the forecast endpoint stalls', async () => {
    jest.useFakeTimers();
    (global.fetch as jest.Mock).mockReturnValueOnce(new Promise(() => {}));
    rpc.mockResolvedValue({ data: [row], error: null });
    const view = await render(<WeatherSpotsScreen />);
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
    await act(async () => { await jest.advanceTimersByTimeAsync(15_000); });
    await waitFor(() => expect(view.getByText('Weather request timed out. Try again.')).toBeTruthy());
    expect(view.getByText('Weather unavailable')).toBeTruthy();
    expect(view.getByText('Nearby park')).toBeTruthy();
    expect(view.queryByText('Sunny')).toBeNull();
    expect(view.queryByText('Rainy')).toBeNull();
    expect(rpc).toHaveBeenCalledWith('get_nearby_spots', { lat: 45.6, lng: -122.6, radius_meters: 50000 });
    await fireEvent.press(view.getByText('Retry weather'));
    await waitFor(() => expect(view.getByText('Rainy')).toBeTruthy());
    expect(view.queryByText('Weather unavailable')).toBeNull();
    expect(view.getByText('Nearby park')).toBeTruthy();
  });

  it('does not label incomplete weather data as a real forecast', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => ({ current: {} }) });
    rpc.mockResolvedValue({ data: [row], error: null });
    const view = await render(<WeatherSpotsScreen />);
    await waitFor(() => expect(view.getByText('Weather response was incomplete. Try again.')).toBeTruthy());
    expect(view.getByText('Nearby park')).toBeTruthy();
    expect(view.queryByText('Rainy')).toBeNull();
    expect(view.queryByText('Sunny')).toBeNull();
  });

  it('does not report an empty list when weather and the nearby backend both fail', async () => {
    (global.fetch as jest.Mock).mockRejectedValueOnce(new Error('Network unavailable'));
    rpc.mockResolvedValueOnce({ data: null, error: { code: '42P01' } });
    const view = await render(<WeatherSpotsScreen />);
    await waitFor(() => expect(view.getByText('Nearby spots could not be loaded.')).toBeTruthy());
    expect(view.queryByText('No spots found nearby')).toBeNull();
  });

  it('does not invent coordinates when Android GPS fallback also rejects', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    (Location.getProviderStatusAsync as jest.Mock).mockResolvedValueOnce({ locationServicesEnabled: true, gpsAvailable: true });
    (Location.getCurrentPositionAsync as jest.Mock)
      .mockRejectedValueOnce(new Error('Balanced failed'))
      .mockRejectedValueOnce(new Error('GPS failed'));
    const view = await render(<WeatherSpotsScreen />);
    await waitFor(() => expect(view.getByText('Unable to get your location. Check device location settings, then try again.')).toBeTruthy());
    expect(Location.getCurrentPositionAsync).toHaveBeenCalledTimes(2);
    expect(global.fetch).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('does not retry with GPS if device location was disabled while requesting', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    (Location.getProviderStatusAsync as jest.Mock).mockResolvedValueOnce({ locationServicesEnabled: false, gpsAvailable: false });
    (Location.getCurrentPositionAsync as jest.Mock).mockRejectedValueOnce(new Error('Services disabled'));
    const view = await render(<WeatherSpotsScreen />);
    await waitFor(() => expect(view.getByText('Unable to get your location. Check device location settings, then try again.')).toBeTruthy());
    expect(Location.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
    expect(global.fetch).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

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
