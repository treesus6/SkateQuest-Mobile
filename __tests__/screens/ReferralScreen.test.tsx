import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import ReferralScreen from '../../screens/ReferralScreen';
import { referralService } from '../../lib/referralService';

jest.mock('../../stores/useAuthStore', () => ({
  useAuthStore: () => ({ user: { id: 'test-skater' } }),
}));
jest.mock('../../lib/referralService', () => ({
  referralService: { getUserReferralCodes: jest.fn(), getReferralStats: jest.fn() },
}));
jest.mock('../../lib/logger', () => ({ Logger: { error: jest.fn() } }));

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
