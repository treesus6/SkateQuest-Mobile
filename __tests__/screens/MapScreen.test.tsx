import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Alert, Linking } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import MapScreen from '../../screens/MapScreen.native';
import { spotsService } from '../../lib/spotsService';
import { shopsService } from '../../lib/shopsService';
import { savedSpotsService } from '../../lib/savedSpotsService';
import { PersistentCache } from '../../lib/persistentCache';

let mockUser = 'skater-a';
let mockIsConnected = true;
let mockMapFocused = true;

jest.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void | (() => void)) => {
    const { useEffect } = require('react');
    useEffect(() => (mockMapFocused ? callback() : undefined), [callback, mockMapFocused]);
  },
}));

jest.mock('@rnmapbox/maps', () => {
  const React = require('react');
  const Camera = React.forwardRef((_props: Record<string, unknown>, ref: unknown) => {
    React.useImperativeHandle(ref, () => ({ setCamera: jest.fn() }));
    return null;
  });
  return {
    __esModule: true,
    default: {
      setAccessToken: jest.fn(),
      MapView: 'MapView',
      Camera,
      PointAnnotation: 'PointAnnotation',
      ShapeSource: 'ShapeSource',
      CircleLayer: 'CircleLayer',
      SymbolLayer: 'SymbolLayer',
      UserLocation: 'UserLocation',
      Callout: 'Callout',
      StyleURL: { Street: 'mapbox://styles/mapbox/streets-v11' },
    },
  };
});
jest.mock('../../lib/mapboxSetup', () => ({
  isMapboxConfigured: true,
  mapboxConfigurationError: null,
}));
jest.mock('../../lib/analytics', () => ({ SkateEvents: { mapOpened: jest.fn() } }));
jest.mock('../../lib/useNavigation', () => ({
  useNavigation: () => ({ navigate: jest.fn() }),
}));
jest.mock('../../stores/useAuthStore', () => ({
  useAuthStore: () => ({ user: { id: mockUser } }),
}));
jest.mock('../../stores/useNetworkStore', () => ({
  useNetworkStore: (selector: (state: { isConnected: boolean }) => unknown) =>
    selector({ isConnected: mockIsConnected }),
}));
jest.mock('../../lib/spotsService', () => ({
  spotsService: { getNearby: jest.fn(), getById: jest.fn(), getDiscovery: jest.fn() },
}));
jest.mock('../../lib/shopsService', () => ({
  shopsService: { getNearby: jest.fn() },
}));
jest.mock('../../lib/savedSpotsService', () => ({
  savedSpotsService: {
    reconcileSavedSpots: jest.fn(),
    saveSpot: jest.fn(),
    unsaveSpot: jest.fn(),
  },
}));
jest.mock('../../components/MapStyleSelector', () => () => null);
jest.mock('../../components/MapFilters', () => () => null);
jest.mock('../../components/MapDirections', () => () => null);

const getNearby = spotsService.getNearby as jest.Mock;
const getById = spotsService.getById as jest.Mock;
const getDiscovery = (spotsService as unknown as { getDiscovery: jest.Mock }).getDiscovery;
const shopsGetNearby = shopsService.getNearby as jest.Mock;
const reconcileSavedSpots = savedSpotsService.reconcileSavedSpots as jest.Mock;
const saveSpot = savedSpotsService.saveSpot as jest.Mock;
const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
const openSettingsSpy = jest
  .spyOn(Linking, 'openSettings')
  .mockResolvedValue(undefined as never);

const spot = {
  id: 'spot-1',
  name: 'Library Ledges',
  latitude: 34.0522,
  longitude: -118.2437,
  spot_type: 'street',
  difficulty: 'Intermediate',
};

beforeEach(async () => {
  jest.clearAllMocks();
  mockUser = 'skater-a';
  mockIsConnected = true;
  mockMapFocused = true;
  await AsyncStorage.clear();
  (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValue({
    status: 'granted',
  });
  (Location as unknown as { getLastKnownPositionAsync: jest.Mock }).getLastKnownPositionAsync =
    jest.fn().mockResolvedValue(null);
  (Location.getCurrentPositionAsync as jest.Mock).mockResolvedValue({
    coords: { latitude: 34.0522, longitude: -118.2437 },
    timestamp: Date.now(),
  });
  getNearby.mockResolvedValue({ data: [], error: null });
  getDiscovery.mockResolvedValue({ data: [], error: null });
  getById.mockResolvedValue({ data: null, error: null });
  shopsGetNearby.mockResolvedValue({ data: [], error: null });
  reconcileSavedSpots.mockResolvedValue({ data: [], pendingLocalIds: [], error: null });
});

it('explains a denied location instead of silently sitting at the default view', async () => {
  (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValue({
    status: 'denied',
  });

  const view = await render(<MapScreen />);
  await waitFor(() => expect(view.getByText('Location is off')).toBeTruthy());
  expect(view.getByText(/without location access/)).toBeTruthy();
  expect(view.getByText('Location off')).toBeTruthy();
  expect(getNearby).not.toHaveBeenCalled();

  await fireEvent.press(view.getByLabelText('Open location settings'));
  expect(openSettingsSpy).toHaveBeenCalled();
});

it('shows an honest error with retry when the load fails with no cache', async () => {
  getNearby.mockResolvedValue({ data: null, error: { message: 'boom' } });

  const view = await render(<MapScreen />);
  await waitFor(() => expect(view.getByText('Spots could not load')).toBeTruthy());
  expect(view.getByText('Spots unavailable')).toBeTruthy();
  expect(view.queryByText(/0 spots nearby/)).toBeNull();
  expect(view.queryByText(/Showing saved spots/)).toBeNull();

  await fireEvent.press(view.getByLabelText('Retry loading nearby spots'));
  await waitFor(() => expect(getNearby).toHaveBeenCalledTimes(2));
});

it('labels cached data as saved offline data when offline', async () => {
  mockIsConnected = false;
  await PersistentCache.set('spots_nearby_34.05_-118.24', [spot], 60 * 60 * 1000);

  const view = await render(<MapScreen />);
  await waitFor(() =>
    expect(view.getByText('Showing saved spots — offline data, up to 23h old')).toBeTruthy()
  );
  expect(view.getByText('1 spots · 0 shops nearby')).toBeTruthy();
  expect(getNearby).not.toHaveBeenCalled();
  expect(view.queryByText('Spots could not load')).toBeNull();
});

it('saves a bookmark to the server and rolls back when the server rejects it', async () => {
  getNearby.mockResolvedValue({ data: [spot], error: null });
  saveSpot.mockRejectedValueOnce(new Error('offline'));

  const view = await render(<MapScreen />);
  await waitFor(() => expect(view.getByLabelText('Open Library Ledges')).toBeTruthy());
  await fireEvent.press(view.getByLabelText('Open Library Ledges'));
  await waitFor(() => expect(view.getByLabelText('Save spot')).toBeTruthy());

  await fireEvent.press(view.getByLabelText('Save spot'));

  await waitFor(() => expect(saveSpot).toHaveBeenCalledWith('skater-a', 'spot-1'));
  await waitFor(() =>
    expect(alertSpy).toHaveBeenCalledWith('Bookmark not saved', expect.any(String))
  );
  expect(view.getByLabelText('Save spot')).toBeTruthy();
});


it('refreshes nearby pins when the mounted map regains focus without a pan', async () => {
  const view = await render(<MapScreen />);
  await waitFor(() => expect(getNearby).toHaveBeenCalledTimes(1));
  expect(view.queryByLabelText('Open Library Ledges')).toBeNull();

  mockMapFocused = false;
  await view.rerender(<MapScreen />);
  getNearby.mockResolvedValue({ data: [spot], error: null });
  expect(getNearby).toHaveBeenCalledTimes(1);

  mockMapFocused = true;
  await view.rerender(<MapScreen />);
  await waitFor(() => expect(view.getByLabelText('Open Library Ledges')).toBeTruthy());
  expect(getNearby).toHaveBeenCalledTimes(2);
  expect(getNearby).toHaveBeenLastCalledWith(34.0522, -118.2437, 50_000);
  expect(Location.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
});

it('does not replace focused results if an earlier request completes last', async () => {
  let finishInitialRequest!: (value: { data: (typeof spot)[]; error: null }) => void;
  getNearby.mockReturnValueOnce(new Promise(resolve => { finishInitialRequest = resolve; }));

  const view = await render(<MapScreen />);
  await waitFor(() => expect(getNearby).toHaveBeenCalledTimes(1));

  mockMapFocused = false;
  await view.rerender(<MapScreen />);
  getNearby.mockResolvedValue({ data: [spot], error: null });
  mockMapFocused = true;
  await view.rerender(<MapScreen />);
  await waitFor(() => expect(view.getByLabelText('Open Library Ledges')).toBeTruthy());

  await act(async () => finishInitialRequest({ data: [], error: null }));
  expect(view.getByLabelText('Open Library Ledges')).toBeTruthy();
});


it('ranks Radar cards by the loaded map center and shows server-reported spot conditions and active counts', async () => {
  const fartherSpot = { ...spot, id: 'spot-2', name: 'River Park', latitude: 34.0722 };
  getNearby.mockResolvedValue({ data: [fartherSpot, spot], error: null });
  getDiscovery.mockResolvedValue({
    data: [
      { spot_id: 'spot-1', active_skaters: 2, condition: 'wet', reported_at: new Date().toISOString() },
      { spot_id: 'spot-2', active_skaters: 0, condition: null, reported_at: null },
      { spot_id: 'other-spot', active_skaters: 8, condition: 'dry', reported_at: new Date().toISOString() },
    ],
    error: null,
  });
  const view = await render(<MapScreen />);
  await waitFor(() => expect(view.getByText('Spot Radar')).toBeTruthy());
  await waitFor(() => expect(view.getByText('2 active check-ins')).toBeTruthy());
  expect(getDiscovery).toHaveBeenCalledWith(['spot-1', 'spot-2']);
  expect(view.getAllByRole('button', { name: /^Open (Library Ledges|River Park)$/ }).map(x => x.props.accessibilityLabel))
    .toEqual(['Open Library Ledges', 'Open River Park']);
  expect(view.getByText('2.2 km from map center')).toBeTruthy();
  expect(view.getByText('Wet · reported')).toBeTruthy();
  expect(view.queryByText('8 active check-ins')).toBeNull();
});

it('keeps the Radar spots usable when live information cannot load', async () => {
  getNearby.mockResolvedValue({ data: [spot], error: null });
  getDiscovery.mockResolvedValue({ data: null, error: { message: 'unavailable' } });
  const view = await render(<MapScreen />);
  await waitFor(() => expect(view.getByText('Live conditions and check-ins unavailable')).toBeTruthy());
  expect(view.getByRole('button', { name: 'Open Library Ledges' })).toBeTruthy();
  expect(view.queryByText('No recent report')).toBeNull();
  expect(view.queryByText(/active check-ins/)).toBeNull();
});

it('does not look up live Radar data for saved offline spots', async () => {
  mockIsConnected = false;
  await PersistentCache.set('spots_nearby_34.05_-118.24', [spot], 60 * 60 * 1000);
  const view = await render(<MapScreen />);
  await waitFor(() => expect(view.getByText('Spot Radar')).toBeTruthy());
  expect(view.getByText('Live info needs an internet connection')).toBeTruthy();
  expect(getDiscovery).not.toHaveBeenCalled();
});

it('never uploads another account’s cached bookmarks on account switch', async () => {
  reconcileSavedSpots.mockResolvedValueOnce({ data: ['spot-1'], pendingLocalIds: [], error: null });
  const view = await render(<MapScreen />);
  await waitFor(() => expect(view.getByText(/1 saved/)).toBeTruthy());
  mockUser = 'skater-b';
  await view.rerender(<MapScreen />);
  await waitFor(() => expect(reconcileSavedSpots).toHaveBeenCalledWith('skater-b', []));
  expect(view.queryByText(/1 saved/)).toBeNull();
});

it('replays an offline deletion after restart and reconnect', async () => {
  getNearby.mockResolvedValue({ data: [spot], error: null });
  reconcileSavedSpots.mockResolvedValueOnce({ data: ['spot-1'], pendingLocalIds: [], error: null });
  const view = await render(<MapScreen />);
  await waitFor(() => expect(view.getByText(/1 saved/)).toBeTruthy());
  mockIsConnected = false;
  await view.rerender(<MapScreen />);
  await fireEvent.press(view.getByLabelText('Open Library Ledges'));
  await fireEvent.press(view.getByLabelText('Unsave spot'));
  expect(savedSpotsService.unsaveSpot).not.toHaveBeenCalled();
  await view.unmount();
  mockIsConnected = true;
  await render(<MapScreen />);
  await waitFor(() => expect(savedSpotsService.unsaveSpot).toHaveBeenCalledWith('skater-a', 'spot-1'));
});

it('releases the GPS timeout immediately when the position resolves', async () => {
  const start = jest.spyOn(global, 'setTimeout');
  const cancel = jest.spyOn(global, 'clearTimeout');
  try {
    const view = await render(<MapScreen />);
    await waitFor(() => expect(getNearby).toHaveBeenCalled());
    const deadlines = start.mock.calls.flatMap((call, i) =>
      call[1] === 6000 ? [start.mock.results[i].value] : []
    );
    expect(deadlines.length).toBeGreaterThan(0);
    const pending = deadlines.filter(timer => !cancel.mock.calls.some(([id]) => id === timer));
    expect(pending.length).toBe(0);
    await view.unmount();
  } finally {
    start.mockRestore();
    cancel.mockRestore();
  }
});
