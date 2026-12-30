import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import LiveCheckInScreen from '../../screens/LiveCheckInScreen';

const mockRpc = jest.fn();
const mockNearby = jest.fn();
const mockCoordinates = jest.fn();
const mockLimit = jest.fn();
const mockOther = { id: 'other', name: 'Other Park', latitude: 42, longitude: -122 };
const mockTarget = { ...mockOther, id: 'target', name: 'Chosen Park' };
let mockUserId: string | undefined = 'me';
let mockRouteId: string | string[] | undefined = 'target';

jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({ spotId: mockRouteId }) }));
jest.mock('../../stores/useAuthStore', () => ({
  useAuthStore: Object.assign(() => ({ user: mockUserId ? { id: mockUserId } : null }), { getState: () => ({ user: mockUserId ? { id: mockUserId } : null }) }),
}));
jest.mock('../../lib/spotsService', () => ({ spotsService: { getNearby: (...args: unknown[]) => mockNearby(...args) } }));
jest.mock('../../lib/verifiedLocation', () => ({ getVerifiedCoordinates: () => mockCoordinates() }));
jest.mock('../../lib/supabase', () => ({
  supabase: {
    rpc: (...args: unknown[]) => mockRpc(...args),
    from: () => ({ select: () => ({
      gt: () => ({ order: () => ({ limit: mockLimit }) }),
      eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
    }) }),
  },
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockRouteId = 'target';
  mockUserId = 'me';
  mockCoordinates.mockReset();
  mockCoordinates.mockResolvedValueOnce({ latitude: 42, longitude: -122 }).mockResolvedValueOnce({ latitude: 42.0001, longitude: -122 });
  mockLimit.mockResolvedValue({ data: [], error: null });
  mockRpc.mockResolvedValue({ data: { spot_name: 'Chosen Park', distance_meters: 5 }, error: null });
});

it('does not check in until explicitly confirmed and submits fresh GPS for the selected map spot, not the first nearby spot', async () => {
  mockNearby.mockResolvedValue({ data: [mockOther, mockTarget], error: null });
  const view = await render(<LiveCheckInScreen />);
  expect(mockCoordinates).not.toHaveBeenCalled();
  await fireEvent.press(view.getByText('Use my location'));
  await waitFor(() => expect(view.getByText('Chosen Park')).toBeTruthy());
  expect(view.queryByText('Other Park')).toBeNull();
  expect(mockRpc).not.toHaveBeenCalled();
  await fireEvent.press(view.getByText("I'm skating here"));
  await waitFor(() => expect(mockRpc).toHaveBeenCalledWith('verified_live_check_in', {
    p_spot_id: 'target', p_latitude: 42.0001, p_longitude: -122, p_message: null,
  }));
});

it('does not substitute a different nearby spot when the requested map spot is unavailable', async () => {
  mockNearby.mockResolvedValue({ data: [mockOther], error: null });
  const view = await render(<LiveCheckInScreen />);
  await fireEvent.press(view.getByText('Use my location'));
  await waitFor(() => expect(view.getByText('That map spot is not nearby. Move closer and try again.')).toBeTruthy());
  expect(view.queryByText('Other Park')).toBeNull();
  await fireEvent.press(view.getByText("I'm skating here"));
  expect(mockRpc).not.toHaveBeenCalled();
});

it('keeps the general live screen able to choose other nearby spots', async () => {
  mockRouteId = undefined;
  mockNearby.mockResolvedValue({ data: [mockOther, mockTarget], error: null });
  const view = await render(<LiveCheckInScreen />);
  await fireEvent.press(view.getByText('Use my location'));
  await waitFor(() => expect(view.getByText('Other Park')).toBeTruthy());
  await fireEvent.press(view.getByText('Chosen Park'));
  await fireEvent.press(view.getByText("I'm skating here"));
  await waitFor(() => expect(mockRpc).toHaveBeenCalledWith('verified_live_check_in', expect.objectContaining({ p_spot_id: 'target' })));
});

it('requires a fresh matching lookup when a new map spot replaces the current route', async () => {
  mockNearby.mockResolvedValue({ data: [mockOther, mockTarget], error: null });
  const view = await render(<LiveCheckInScreen />);
  await fireEvent.press(view.getByText('Use my location'));
  await waitFor(() => expect(view.getByText('Chosen Park')).toBeTruthy());
  mockRouteId = 'other';
  await view.rerender(<LiveCheckInScreen />);
  expect(view.queryByText('Chosen Park')).toBeNull();
  await fireEvent.press(view.getByText("I'm skating here"));
  expect(mockRpc).not.toHaveBeenCalled();
  mockCoordinates.mockReset();
  mockCoordinates.mockResolvedValue({ latitude: 42, longitude: -122 });
  await fireEvent.press(view.getByText('Use my location'));
  await waitFor(() => expect(view.getByText('Other Park')).toBeTruthy());
  await fireEvent.press(view.getByText("I'm skating here"));
  await waitFor(() => expect(mockRpc).toHaveBeenCalledWith('verified_live_check_in', expect.objectContaining({ p_spot_id: 'other' })));
});

it('fails closed for ambiguous route parameters rather than auto-selecting a spot', async () => {
  mockRouteId = ['target', 'other'];
  mockNearby.mockResolvedValue({ data: [mockOther, mockTarget], error: null });
  const view = await render(<LiveCheckInScreen />);
  await fireEvent.press(view.getByText('Use my location'));
  await waitFor(() => expect(view.getByText('That map spot is not nearby. Move closer and try again.')).toBeTruthy());
  expect(view.queryByText('Chosen Park')).toBeNull();
  await fireEvent.press(view.getByText("I'm skating here"));
  expect(mockRpc).not.toHaveBeenCalled();
});

it('does not submit a previous selected spot while refreshing location', async () => {
  mockRouteId = undefined;
  mockNearby.mockResolvedValue({ data: [mockOther, mockTarget], error: null });
  const view = await render(<LiveCheckInScreen />);
  await fireEvent.press(view.getByText('Use my location'));
  await waitFor(() => expect(view.getByText('Other Park')).toBeTruthy());
  let finishLookup!: (value: { latitude: number; longitude: number }) => void;
  mockCoordinates.mockReset();
  mockCoordinates.mockImplementationOnce(() => new Promise(resolve => { finishLookup = resolve; }));
  await fireEvent.press(view.getByText('Use my location'));
  await waitFor(() => expect(view.getByText('Finding real spots…')).toBeTruthy());
  await fireEvent.press(view.getByText("I'm skating here"));
  expect(mockRpc).not.toHaveBeenCalled();
  await act(async () => finishLookup({ latitude: 42, longitude: -122 }));
  await waitFor(() => expect(view.getByText('Use my location')).toBeTruthy());
});

it.each(['route', 'account'] as const)('does not submit a confirmed check-in after %s changes while fresh GPS is pending', async changed => {
  mockNearby.mockResolvedValue({ data: [mockOther, mockTarget], error: null });
  const view = await render(<LiveCheckInScreen />);
  await fireEvent.press(view.getByText('Use my location'));
  await waitFor(() => expect(view.getByText('Chosen Park')).toBeTruthy());
  let finishPosition!: (value: { latitude: number; longitude: number }) => void;
  mockCoordinates.mockReset();
  mockCoordinates.mockImplementationOnce(() => new Promise(resolve => { finishPosition = resolve; }));
  await fireEvent.press(view.getByText("I'm skating here"));
  await waitFor(() => expect(mockCoordinates).toHaveBeenCalledTimes(1));
  if (changed === 'route') {
    mockRouteId = 'other';
    await view.rerender(<LiveCheckInScreen />);
  } else {
    // Auth store can change before React commits a new render.
    mockUserId = 'other-account';
  }
  await act(async () => finishPosition({ latitude: 42.0001, longitude: -122 }));
  expect(mockRpc).not.toHaveBeenCalled();
});
