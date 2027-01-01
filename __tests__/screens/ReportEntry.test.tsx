import React from 'react';
import { Alert, Platform } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import ProfileScreen from '../../screens/ProfileScreen';
import { profilesService } from '../../lib/profilesService';
import { moderationService } from '../../lib/moderationService';

const mockNavigate = jest.fn(), mockGoBack = jest.fn(), mockSignOut = jest.fn(), mockDelete = jest.fn();
let mockTarget: string | undefined = 'other';
let mockRole = 'user';
let mockBottom = 48;
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: mockBottom, left: 0 }),
}));
const mockNavigation = { navigate: mockNavigate, goBack: mockGoBack };
jest.mock('../../lib/useNavigation', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({ params: { userId: mockTarget } }),
}));
jest.mock('../../stores/useAuthStore', () => ({
  useAuthStore: () => ({ user: { id: 'owner', app_metadata: { role: mockRole } }, signOut: mockSignOut, deleteAccount: mockDelete }),
}));
beforeEach(() => {
  jest.restoreAllMocks(); mockNavigate.mockClear(); mockTarget = 'other'; mockRole = 'user'; mockBottom = 48;
  jest.spyOn(profilesService, 'getById').mockImplementation(async id => ({ data: { id, username: 'rider', level: 1, xp: 0 }, error: null }) as any);
  jest.spyOn(profilesService, 'getLevelProgress').mockResolvedValue({ data: null, error: null } as any);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

it('reports the actual other rider from the profile, never the signed-in rider', async () => {
  const submit = jest.spyOn(moderationService, 'reportUser').mockResolvedValue('fixture-report-id');
  const view = await render(<ProfileScreen />);
  await waitFor(() => expect(view.getByText('Report')).toBeTruthy());
  await fireEvent.press(view.getByText('Report'));
  expect(view.getByTestId('report-action-footer')).toHaveStyle({ paddingBottom: 64 });
  await fireEvent.changeText(view.getByPlaceholderText('Describe the issue in detail...'), '  Fixture report  ');
  await fireEvent.press(view.getByText('Submit Report'));
  await waitFor(() => expect(submit).toHaveBeenCalledWith('owner','other','abuse','Fixture report','profile','other'));
  expect(view.queryByText('MODERATION')).toBeNull();
}, 20000);

it('hides report on own profile and exposes moderator entry only for trusted own role', async () => {
  mockTarget = 'owner';
  const view = await render(<ProfileScreen />);
  await waitFor(() => expect(view.getByText('@rider')).toBeTruthy());
  expect(view.queryByText('Report')).toBeNull(); expect(view.queryByText('MODERATION')).toBeNull();
  await view.unmount(); mockRole = 'admin';
  const admin = await render(<ProfileScreen />);
  await waitFor(() => expect(admin.getByText('MODERATION')).toBeTruthy());
  await fireEvent.press(admin.getByText('MODERATION'));
  expect(mockNavigate).toHaveBeenCalledWith('ModerationQueue');
});

// The native QA run measured a 48dp Android navigation bar covering the action row.
it('keeps report actions reachable even when the Android modal receives a zero inset', async () => {
  const original = Object.getOwnPropertyDescriptor(Platform, 'OS');
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
  mockBottom = 0;
  try {
    const view = await render(<ProfileScreen />);
    await fireEvent.press(await view.findByText('Report'));
    expect(view.getByTestId('report-action-footer')).toHaveStyle({ paddingBottom: 64 });
    await view.unmount();
  } finally {
    if (original) Object.defineProperty(Platform, 'OS', original);
  }
});
