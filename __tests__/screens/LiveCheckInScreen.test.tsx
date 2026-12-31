import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import LiveCheckInScreen from '../../screens/LiveCheckInScreen';
import { liveSkatingService, type LiveSkater, type CruisingPresence } from '../../lib/liveSkatingService';

jest.mock('../../stores/useAuthStore', () => {
  const state = { user: { id: 'viewer' } };
  return { useAuthStore: Object.assign(() => state, { getState: () => state }) };
});
jest.mock('../../lib/spotsService', () => ({ spotsService: { getNearby: jest.fn() } }));
jest.mock('../../lib/verifiedLocation', () => ({ getVerifiedCoordinates: jest.fn() }));
jest.mock('../../lib/logger', () => ({ Logger: { error: jest.fn() } }));

const peer: LiveSkater = {
  id: 'peer-checkin', user_id: 'peer', mode: 'spot', park_name: 'Synthetic private spot',
  message: 'Synthetic peer message', created_at: '2026-12-30T12:00:00Z',
  expires_at: '2030-01-01T00:00:00Z', profiles: { username: 'peer', avatar_url: null },
};
const own: CruisingPresence = {
  user_id: 'viewer', started_at: '2026-12-30T12:00:00Z', expires_at: '2030-01-01T00:00:00Z',
};

beforeEach(() => { jest.restoreAllMocks(); });
afterEach(() => { jest.useRealTimers(); });

it('hides formerly visible peer locations when a refresh cannot authorize the feed and recovers on retry', async () => {
  jest.useFakeTimers();
  jest.spyOn(liveSkatingService, 'getActive')
    .mockResolvedValueOnce([peer]).mockRejectedValueOnce(new Error('offline')).mockResolvedValue([]);
  jest.spyOn(liveSkatingService, 'getOwn').mockResolvedValue(null);
  const view = await render(<LiveCheckInScreen />);
  await waitFor(() => expect(view.getByText('Synthetic private spot')).toBeTruthy());
  // Exercise the actual screen's 30-second poll, not a renderer-internal query.
  await act(async () => { jest.advanceTimersByTime(30000); });
  await waitFor(() => expect(view.getByText('Live scene unavailable')).toBeTruthy());
  expect(view.queryByText('Synthetic private spot')).toBeNull();
  expect(view.queryByText('Synthetic peer message')).toBeNull();
  expect(view.queryByText('@peer')).toBeNull();
  expect(view.queryByText('The scene is quiet')).toBeNull();
  await fireEvent.press(view.getByText('Retry live status'));
  await waitFor(() => expect(view.getByText('The scene is quiet')).toBeTruthy());
  expect(view.queryByText('Live scene unavailable')).toBeNull();
  expect(view.queryByText('@peer')).toBeNull();
}, 20000);

it('can end a confirmed own status even if the shared feed is unavailable', async () => {
  jest.spyOn(liveSkatingService, 'getActive').mockRejectedValue(new Error('offline'));
  jest.spyOn(liveSkatingService, 'getOwn').mockResolvedValueOnce(own).mockResolvedValue(null);
  const stop = jest.spyOn(liveSkatingService, 'stop').mockResolvedValue(undefined);
  const start = jest.spyOn(liveSkatingService, 'start').mockResolvedValue(own);
  const view = await render(<LiveCheckInScreen />);
  await waitFor(() => expect(view.getByText('End skating status')).toBeTruthy());
  await fireEvent.press(view.getByText('End skating status'));
  await waitFor(() => expect(view.getByText('Your skating status is off.')).toBeTruthy());
  expect(stop).toHaveBeenCalledWith('viewer');
  expect(start).not.toHaveBeenCalled();
  expect(view.getByText("I'm skating now")).toBeTruthy();
});

it('does not blindly start or end when own status read fails; peer feed remains independently available', async () => {
  jest.spyOn(liveSkatingService, 'getActive').mockResolvedValue([peer]);
  jest.spyOn(liveSkatingService, 'getOwn').mockRejectedValueOnce(new Error('offline')).mockResolvedValue(own);
  const start = jest.spyOn(liveSkatingService, 'start').mockResolvedValue(own);
  const stop = jest.spyOn(liveSkatingService, 'stop').mockResolvedValue(undefined);
  const view = await render(<LiveCheckInScreen />);
  await waitFor(() => expect(view.getByText('Skating status unavailable')).toBeTruthy());
  expect(view.getByRole('button', { name: 'Skating status unavailable' })).toBeDisabled();
  expect(view.getByText('Synthetic private spot')).toBeTruthy();
  expect(view.queryByText("I'm skating now")).toBeNull();
  expect(start).not.toHaveBeenCalled();
  expect(stop).not.toHaveBeenCalled();
  await fireEvent.press(view.getByText('Retry live status'));
  await waitFor(() => expect(view.getByText('End skating status')).toBeTruthy());
});

it('starts a location-free status only after confirmed empty own status and preserves explicit no-location UX', async () => {
  jest.spyOn(liveSkatingService, 'getActive').mockResolvedValue([]);
  jest.spyOn(liveSkatingService, 'getOwn').mockResolvedValueOnce(null).mockResolvedValue(own);
  const start = jest.spyOn(liveSkatingService, 'start').mockResolvedValue(own);
  const view = await render(<LiveCheckInScreen />);
  await waitFor(() => expect(view.getByText("I'm skating now")).toBeTruthy());
  await fireEvent.press(view.getByText("I'm skating now"));
  await waitFor(() => expect(view.getByText('You are skating now! Your location is not shared.')).toBeTruthy());
  expect(start).toHaveBeenCalledWith('viewer');
  expect(view.getByText('End skating status')).toBeTruthy();
});
