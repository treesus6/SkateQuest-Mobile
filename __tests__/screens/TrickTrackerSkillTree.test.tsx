import React from 'react';
import { fireEvent, render, within } from '@testing-library/react-native';
import TrickTrackerScreen from '../../screens/TrickTrackerScreenVerified';
import { userTricksService } from '../../lib/userTricksService';

let mockProgress: Array<{ id: string; user_id: string; trick_name: string; status: string; attempts: number }>;
const mockNavigate = jest.fn();
jest.mock('../../lib/useNavigation', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('../../stores/useAuthStore', () => ({ useAuthStore: () => ({ user: { id: 'mine' } }) }));
jest.mock('../../hooks/useSupabaseQuery', () => ({
  useSupabaseQuery: () => ({ data: mockProgress, refetch: jest.fn() }),
}));
jest.mock('../../lib/userTricksService', () => ({
  userTricksService: { create: jest.fn(), updateStatus: jest.fn(), awardLandedXp: jest.fn() },
}));
jest.mock('../../lib/feedService', () => ({ feedService: { create: jest.fn() } }));

function entry(name: string, status: string, user = 'mine') {
  return { id: name + user, user_id: user, trick_name: name, status, attempts: 0 };
}

it('shows the catalog as a practice path using the existing account’s saved progress without awarding XP', async () => {
  mockProgress = [entry('Treflip', 'landed'), entry('Ollie', 'landed', 'other')];
  const view = await render(<TrickTrackerScreen />);
  await fireEvent.press(view.getByRole('button', { name: 'Trick Skill Tree' }));
  expect(view.queryByRole('button', { name: 'Tier 5: Pro' })).toBeNull();
  await fireEvent.press(view.getByRole('button', { name: 'Tier 2: Intermediate' }));
  expect(within(view.getByTestId('skill-node-kickflip')).getByText('Practice first: Ollie')).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: 'Tier 3: Advanced' }));
  expect(within(view.getByTestId('skill-node-tre flip')).getByText('Landed')).toBeTruthy();
  await fireEvent.press(view.getByRole('button', { name: 'Tre Flip (360 Flip) tutorial' }));
  expect(mockNavigate).toHaveBeenCalledWith('TrickTutorials', { initialSearch: 'tre flip' });
  expect(userTricksService.create).not.toHaveBeenCalled();
  expect(userTricksService.updateStatus).not.toHaveBeenCalled();
  expect(userTricksService.awardLandedXp).not.toHaveBeenCalled();
});

it('unlocks a suggested trick only after the exact prerequisite is logged landed or consistent', async () => {
  mockProgress = [entry('Fakie Ollie', 'landed'), entry('Ollie', 'trying')];
  const view = await render(<TrickTrackerScreen />);
  await fireEvent.press(view.getByRole('button', { name: 'Trick Skill Tree' }));
  await fireEvent.press(view.getByRole('button', { name: 'Tier 2: Intermediate' }));
  expect(within(view.getByTestId('skill-node-kickflip')).getByText('Practice first: Ollie')).toBeTruthy();
  mockProgress = [entry('ollie', 'consistent')];
  await view.rerender(<TrickTrackerScreen />);
  expect(within(view.getByTestId('skill-node-kickflip')).getByText('Ready to practice')).toBeTruthy();
});
