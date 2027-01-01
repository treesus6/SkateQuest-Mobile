import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import VirtualSpotHuntsScreen from '../../screens/VirtualSpotHuntsScreen';
import { virtualSpotHuntService, getHuntLocation } from '../../lib/virtualSpotHuntService';
jest.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void | (() => void)) =>
    require('react').useEffect(callback, [callback]),
}));
jest.mock('../../lib/useNavigation', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('../../stores/useAuthStore', () => ({
  useAuthStore: (select: any) => select({ user: { id: 'skater' } }),
}));
jest.mock('react-native-qrcode-svg', () => () => null);
jest.mock('../../lib/logger', () => ({
  __esModule: true,
  default: { error: jest.fn(), warn: jest.fn() },
}));
jest.mock('../../lib/virtualSpotHuntService', () => ({
  virtualSpotHuntService: { list: jest.fn(), requestMarker: jest.fn(), redeem: jest.fn() },
  getHuntLocation: jest.fn(),
  virtualMarkerPayload: (token: string) => token,
}));
const hunt = {
  id: 'hunt-1',
  region: 'North Portland',
  clue: 'Tree-lined park',
  area_latitude: 45.6,
  area_longitude: -122.76,
  park_name: null,
  spot_id: null,
  source_url: null,
  challenge_id: null,
  challenge_title: null,
  challenge_description: null,
  trick: null,
  completed: false,
  discovered_at: null,
};
it('reveals only the server-confirmed personal challenge after the virtual scan', async () => {
  const list = virtualSpotHuntService.list as jest.Mock;
  list
    .mockResolvedValueOnce([hunt])
    .mockResolvedValue([
      {
        ...hunt,
        park_name: 'Pier Park',
        challenge_id: 'c1',
        challenge_description: 'Film a clean ollie',
        trick: 'Ollie',
        discovered_at: '2026-12-31T00:00:00Z',
      },
    ]);
  (getHuntLocation as jest.Mock).mockResolvedValue({
    latitude: 45.6,
    longitude: -122.76,
    accuracy: 10,
  });
  (virtualSpotHuntService.requestMarker as jest.Mock).mockResolvedValue({
    token: 'marker',
    expires_at: '2026-12-31T00:03:00Z',
    already_discovered: false,
  });
  (virtualSpotHuntService.redeem as jest.Mock).mockResolvedValue({
    challenge_id: 'c1',
    already_discovered: false,
  });
  const view = await render(<VirtualSpotHuntsScreen />);
  await waitFor(() => expect(view.getByText('FIND VIRTUAL MARKER')).toBeTruthy());
  expect(view.queryByText('Pier Park')).toBeNull();
  await fireEvent.press(view.getByText('FIND VIRTUAL MARKER'));
  await waitFor(() => expect(view.getByText('SCAN · STARTER CHALLENGE')).toBeTruthy());
  await fireEvent.press(view.getByText('SCAN · STARTER CHALLENGE'));
  await waitFor(() => expect(view.getByText('Pier Park')).toBeTruthy());
  expect(view.getByText('STAMP SAVED · VIDEO PROOF REQUIRED')).toBeTruthy();
  expect(virtualSpotHuntService.redeem).toHaveBeenCalledWith(
    'marker',
    { latitude: 45.6, longitude: -122.76, accuracy: 10 },
    'starter'
  );
});
