import React from 'react';
import { act, render, waitFor } from '@testing-library/react-native';
import HomeSceneScreen from '../../screens/HomeSceneScreen';
import { liveSkatingService, type LiveSkater } from '../../lib/liveSkatingService';
import { profilesService } from '../../lib/profilesService';

jest.mock('../../stores/useAuthStore', () => {
  const state = { user: { id: 'viewer' } };
  return { useAuthStore: Object.assign(() => state, { getState: () => state }) };
});
jest.mock('../../lib/useNavigation', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('../../lib/profilesService', () => ({ profilesService: { getById: jest.fn().mockResolvedValue({ data: { username: 'viewer' } }) } }));
jest.mock('../../lib/liveSkatingService', () => ({ liveSkatingService: { getActive: jest.fn() } }));
jest.mock('../../lib/logger', () => ({ Logger: { error: jest.fn() } }));
jest.mock('../../lib/supabase', () => ({
  supabase: { from: jest.fn(() => {
    const query = {
      select: jest.fn(() => query), eq: jest.fn(() => query),
      order: jest.fn(() => query), limit: jest.fn().mockResolvedValue({ data: [] }),
    };
    return query;
  }) },
}));
jest.mock('expo-image', () => ({ Image: 'Image' }));

const peer: LiveSkater = {
  id: 'peer-checkin', user_id: 'peer', mode: 'spot', park_name: 'Synthetic private spot',
  message: 'Synthetic peer message', created_at: '2026-12-30T12:00:00Z',
  expires_at: '2030-01-01T00:00:00Z', profiles: { username: 'peer', avatar_url: null },
};

afterEach(() => { jest.useRealTimers(); jest.clearAllMocks(); });

it('never resurrects peer location from an older poll after a newer authorization failure', async () => {
  jest.useFakeTimers();
  let completeOlder!: (value: LiveSkater[]) => void;
  const older = new Promise<LiveSkater[]>(resolve => { completeOlder = resolve; });
  const getActive = jest.mocked(liveSkatingService.getActive);
  getActive.mockResolvedValueOnce([peer]).mockReturnValueOnce(older)
    .mockRejectedValueOnce(new Error('offline')).mockResolvedValue([]);
  const view = await render(<HomeSceneScreen />);
  await waitFor(() => expect(view.getByText('Synthetic private spot')).toBeTruthy());
  await act(async () => { jest.advanceTimersByTime(30000); });
  expect(getActive).toHaveBeenCalledTimes(2);
  await act(async () => { jest.advanceTimersByTime(30000); });
  await waitFor(() => expect(view.getByText('Live scene unavailable')).toBeTruthy());
  expect(view.queryByText('Synthetic private spot')).toBeNull();
  await act(async () => { completeOlder([peer]); await older; });
  expect(view.queryByText('Synthetic private spot')).toBeNull();
  expect(view.queryByText('@peer')).toBeNull();
  expect(view.getByText('Live scene unavailable')).toBeTruthy();
  await act(async () => { jest.advanceTimersByTime(30000); });
  await waitFor(() => expect(view.getByText('Nobody checked in yet.')).toBeTruthy());
}, 20000);

it('clears the peer immediately on feed failure even while an unrelated Home query is pending', async () => {
  jest.useFakeTimers();
  const getActive = jest.mocked(liveSkatingService.getActive);
  getActive.mockResolvedValueOnce([peer]).mockRejectedValueOnce(new Error('offline'));
  const view = await render(<HomeSceneScreen />);
  await waitFor(() => expect(view.getByText('Synthetic private spot')).toBeTruthy());
  // Hold the next profile result while the presence request independently fails.
  let finishProfile!: () => void;
  const pendingProfile = new Promise<void>(resolve => { finishProfile = resolve; });
  jest.mocked(profilesService.getById).mockImplementationOnce(async () => {
    await pendingProfile;
    return { data: null, error: null, count: null, status: 200, statusText: 'OK' } as Awaited<ReturnType<typeof profilesService.getById>>;
  });
  await act(async () => { jest.advanceTimersByTime(30000); });
  await waitFor(() => expect(view.getByText('Live scene unavailable')).toBeTruthy());
  expect(view.queryByText('Synthetic private spot')).toBeNull();
  await act(async () => { finishProfile(); await pendingProfile; });
  expect(view.getByText('Live scene unavailable')).toBeTruthy();
}, 20000);
