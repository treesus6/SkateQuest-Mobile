import React from 'react';
import { fireEvent, render, waitFor, within } from '@testing-library/react-native';
import ReferralScreen from '../../screens/ReferralScreen';
import { referralService } from '../../lib/referralService';

jest.mock('../../stores/useAuthStore', () => ({
  useAuthStore: () => ({ user: { id: 'test-skater' } }),
}));
jest.mock('../../lib/referralService', () => ({
  referralService: { getUserReferralCodes: jest.fn(), getReferralStats: jest.fn() },
}));
jest.mock('../../lib/logger', () => ({ Logger: { error: jest.fn() } }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 48, left: 0 }),
}));

it('shows a retry instead of an empty list when referral loading fails', async () => {
  jest.mocked(referralService.getUserReferralCodes)
    .mockRejectedValueOnce(new Error('Referral lookup unavailable'))
    .mockResolvedValueOnce([]);
  jest.mocked(referralService.getReferralStats).mockResolvedValue({
    total_referrals: 0, total_xp_earned: 0, active_codes: 0,
  });

  const screen = await render(<ReferralScreen />);
  expect(await screen.findByText('Could not load referrals')).toBeTruthy();
  expect(screen.queryByText('No referral codes yet')).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.getByText('No referral codes yet')).toBeTruthy());
  expect(screen.queryByText('Could not load referrals')).toBeNull();
  expect(referralService.getUserReferralCodes).toHaveBeenCalledTimes(2);
});

it('keeps the create-code controls above the system navigation inset', async () => {
  jest.mocked(referralService.getUserReferralCodes).mockResolvedValue([]);
  jest.mocked(referralService.getReferralStats).mockResolvedValue({
    total_referrals: 0, total_xp_earned: 0, active_codes: 0,
  });
  const screen = await render(<ReferralScreen />);
  await fireEvent.press(await screen.findByText('Create first code'));
  const sheet = await screen.findByTestId('referral-create-sheet');
  expect(sheet).toHaveStyle({ paddingBottom: 68 });
  expect(within(sheet).getByRole('button', { name: 'Create Code' })).toBeDisabled();
});
