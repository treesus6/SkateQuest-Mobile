import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import MissionProgressionPanel from '../../components/MissionProgressionPanel';
import { missionProgressionService } from '../../lib/missionProgressionService';
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useFocusEffect: (callback: () => void | (() => void)) =>
    require('react').useEffect(callback, [callback]),
}));
jest.mock('../../stores/useAuthStore', () => ({
  useAuthStore: (select: any) => select({ user: { id: 'skater' } }),
}));
jest.mock('../../lib/missionProgressionService', () => ({
  missionProgressionService: { getBoard: jest.fn(), claim: jest.fn() },
}));
jest.mock('../../lib/logger', () => ({ __esModule: true, default: { error: jest.fn() } }));
const card = {
  id: 'mission-1',
  title: 'First Push',
  description: 'Finish a real session',
  target: 15,
  progress: 15,
  reward: 35,
  claimed: false,
  action: 'sessions',
  expires_at: '2027-01-01T00:00:00Z',
};
const board = {
  day: '2026-12-31',
  week: '2026-12-28',
  streak: 1,
  bonus_unlock_target: 3,
  daily: [card],
  bonus: [],
  weekly: [],
};
it('only shows a cleared mission after the persisted server claim and readback', async () => {
  const get = missionProgressionService.getBoard as jest.Mock;
  get
    .mockResolvedValueOnce(board)
    .mockResolvedValue({
      ...board,
      daily: [{ ...card, claimed: true }],
      bonus: [{ ...card, id: 'bonus-1', title: 'Extra Push', progress: 0 }],
    });
  (missionProgressionService.claim as jest.Mock).mockResolvedValue({
    success: true,
    xp_awarded: 35,
  });
  const view = await render(<MissionProgressionPanel refreshKey={0} />);
  await waitFor(() => expect(view.getByText('CLAIM XP')).toBeTruthy());
  await fireEvent.press(view.getByText('CLAIM XP'));
  await waitFor(() => expect(view.getByText('Mission cleared. +35 XP earned.')).toBeTruthy());
  expect(missionProgressionService.claim).toHaveBeenCalledWith('mission-1');
  await waitFor(() => expect(view.getByText('Extra Push')).toBeTruthy());
});

it('withholds the XP notice when the refreshed mission is still unclaimed', async () => {
  (missionProgressionService.getBoard as jest.Mock).mockResolvedValue(board);
  (missionProgressionService.claim as jest.Mock).mockResolvedValue({
    success: true,
    xp_awarded: 35,
  });
  const view = await render(<MissionProgressionPanel refreshKey={0} />);
  await fireEvent.press(await view.findByText('CLAIM XP'));
  await waitFor(() => expect(view.getByText('CLAIM XP')).toBeTruthy());
  expect(view.queryByText('Mission cleared. +35 XP earned.')).toBeNull();
  expect(view.getByText('Claim sent. Refresh to confirm your XP.')).toBeTruthy();
});
