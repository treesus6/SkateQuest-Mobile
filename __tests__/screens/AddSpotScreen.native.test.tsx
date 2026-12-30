import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import * as Location from 'expo-location';
import AddSpotScreen from '../../screens/AddSpotScreen.native';
import { spotsService } from '../../lib/spotsService';

const mockSetCamera = jest.fn();

jest.mock('@rnmapbox/maps', () => {
  const React = require('react');
  const { View } = require('react-native');
  const Camera = React.forwardRef((_props: unknown, ref: React.ForwardedRef<unknown>) => {
    React.useImperativeHandle(ref, () => ({ setCamera: mockSetCamera }));
    return null;
  });
  return {
    __esModule: true,
    default: {
      Camera,
      MapView: (props: object) => <View {...props} testID="spot-map" />,
      PointAnnotation: 'PointAnnotation',
      UserLocation: 'UserLocation',
      StyleURL: { Street: 'mapbox://styles/mapbox/streets-v11' },
    },
  };
});
jest.mock('../../lib/mapboxSetup', () => ({ isMapboxConfigured: true, mapboxConfigurationError: null }));
jest.mock('../../lib/useNavigation', () => ({
  useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
  useRoute: () => ({ params: {} }),
}));
jest.mock('../../stores/useAuthStore', () => ({
  useAuthStore: (select: (state: { user: { id: string } }) => unknown) =>
    select({ user: { id: 'skater-a' } }),
}));
jest.mock('../../lib/spotsService', () => ({
  spotsService: { findDuplicate: jest.fn(), createWithDetails: jest.fn(), getById: jest.fn() },
}));
jest.mock('../../lib/mediaUpload', () => ({
  deleteFromStorage: jest.fn(), pickImage: jest.fn(), uploadImage: jest.fn(),
}));
jest.mock('../../lib/logger', () => ({ Logger: { error: jest.fn(), warn: jest.fn() } }));

const permission = Location.requestForegroundPermissionsAsync as jest.Mock;
const getPosition = Location.getCurrentPositionAsync as jest.Mock;
const findDuplicate = spotsService.findDuplicate as jest.Mock;
const createSpot = spotsService.createWithDetails as jest.Mock;
const readSpot = spotsService.getById as jest.Mock;
const manualPin = [-122.67, 45.63];
const gpsPin = { coords: { latitude: 34.05, longitude: -118.24 } };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  jest.resetAllMocks();
  permission.mockResolvedValue({ status: 'granted' });
  getPosition.mockResolvedValue(gpsPin);
  findDuplicate.mockResolvedValue({ data: null, error: null });
  createSpot.mockResolvedValue({ data: { id: 'spot-a' }, error: null });
  readSpot.mockResolvedValue({
    data: {
      id: 'spot-a', name: 'Manual ledge', added_by: 'skater-a',
      latitude: manualPin[1], longitude: manualPin[0],
      potential_rating: 3, difficulty_rating: 3, rating: 3, rating_count: 1,
    },
    error: null,
  });
});

it('keeps and saves the manual tap when the initial GPS request resolves late', async () => {
  const pending = deferred<typeof gpsPin>();
  getPosition.mockReturnValueOnce(pending.promise);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  try {
    const view = await render(<AddSpotScreen />);
    await waitFor(() => expect(getPosition).toHaveBeenCalledTimes(1));
    await fireEvent(view.getByTestId('spot-map'), 'press', { geometry: { coordinates: manualPin } });
    await act(async () => pending.resolve(gpsPin));

    expect(view.getByText('45.63000, -122.67000')).toBeTruthy();
    expect(mockSetCamera).not.toHaveBeenCalled();
    await fireEvent.changeText(view.getByPlaceholderText('Downtown ledges'), 'Manual ledge');
    await fireEvent.press(view.getByText('PUT IT ON THE MAP'));
    await waitFor(() => expect(alert).toHaveBeenCalledWith(
      'Spot added', expect.any(String), expect.any(Array)
    ));
    expect(findDuplicate).toHaveBeenCalledWith(manualPin[1], manualPin[0], 'park');
    expect(createSpot).toHaveBeenCalledWith(expect.objectContaining({
      latitude: manualPin[1], longitude: manualPin[0],
    }));
    expect(readSpot).toHaveBeenCalledWith('spot-a');
  } finally {
    alert.mockRestore();
  }
});

it('does not show an error from a canceled GPS request after a manual tap', async () => {
  const pending = deferred<typeof gpsPin>();
  getPosition.mockReturnValueOnce(pending.promise);
  const view = await render(<AddSpotScreen />);
  await waitFor(() => expect(getPosition).toHaveBeenCalledTimes(1));
  await fireEvent(view.getByTestId('spot-map'), 'press', { geometry: { coordinates: manualPin } });
  await act(async () => pending.reject(new Error('GPS timed out')));
  expect(view.queryByText('GPS timed out')).toBeNull();
});

it('does not start a GPS fetch when a late permission response arrives after unmount', async () => {
  const pending = deferred<{ status: string }>();
  permission.mockReturnValueOnce(pending.promise);
  const view = await render(<AddSpotScreen />);
  expect(permission).toHaveBeenCalledTimes(1);
  await view.unmount();
  await act(async () => pending.resolve({ status: 'granted' }));
  expect(getPosition).not.toHaveBeenCalled();
});

it('uses a newer explicit GPS request after a manual tap, not the superseded request', async () => {
  const earlier = deferred<typeof gpsPin>();
  const latest = deferred<typeof gpsPin>();
  const latestPin = { coords: { latitude: 45.7, longitude: -122.5 } };
  getPosition.mockReturnValueOnce(earlier.promise).mockReturnValueOnce(latest.promise);
  const view = await render(<AddSpotScreen />);
  await waitFor(() => expect(getPosition).toHaveBeenCalledTimes(1));
  await fireEvent(view.getByTestId('spot-map'), 'press', { geometry: { coordinates: manualPin } });
  await fireEvent.press(view.getByRole('button', { name: 'Use current location' }));
  await waitFor(() => expect(getPosition).toHaveBeenCalledTimes(2));

  await act(async () => earlier.resolve(gpsPin));
  expect(view.getByText('45.63000, -122.67000')).toBeTruthy();
  expect(view.getByRole('button', { name: 'Use current location' })).toBeDisabled();

  await act(async () => latest.resolve(latestPin));
  expect(view.getByText('45.70000, -122.50000')).toBeTruthy();
  expect(mockSetCamera).toHaveBeenCalledTimes(1);
  expect(mockSetCamera).toHaveBeenCalledWith(expect.objectContaining({
    centerCoordinate: [-122.5, 45.7],
  }));
});
