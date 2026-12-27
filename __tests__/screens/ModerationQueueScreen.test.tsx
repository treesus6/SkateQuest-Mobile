import React from 'react';
import { Alert } from 'react-native';
import { fireEvent, render, waitFor, act } from '@testing-library/react-native';
import ModerationQueueScreen from '../../screens/ModerationQueueScreen';
import { moderationService } from '../../lib/moderationService';
let mockRole = 'user';
const mockBack = jest.fn(), mockReplace = jest.fn();
jest.mock('../../lib/useNavigation', () => ({ useNavigation: () => ({ canGoBack: () => false, goBack: mockBack, replace: mockReplace }) }));
jest.mock('../../stores/useAuthStore', () => ({
  useAuthStore: () => ({ user: { id: 'moderator', app_metadata: { role: mockRole }, user_metadata: { role: 'admin' } }, loading: false }),
}));
const row = { id: 'fixture-report', reporter_id: 'reporter', reported_user_id: 'reported', report_type: 'spam' as const, reason: 'Fixture report', status: 'pending' as const, created_at: '2026-12-28T00:00:00Z' };
beforeEach(() => { jest.restoreAllMocks(); mockReplace.mockClear(); mockRole='user'; });
it('denies ordinary users despite user_metadata and offers a working home fallback', async () => {
  const fetch = jest.spyOn(moderationService,'getPendingReports');
  const view = await render(<ModerationQueueScreen />);
  expect(view.getByText('Access Denied')).toBeTruthy();
  await fireEvent.press(view.getByText('Back'));
  expect(mockReplace).toHaveBeenCalledWith('Home');
  expect(fetch).not.toHaveBeenCalled();
});
it('retries a failed queue and confirms a real review status without content actions', async () => {
  mockRole='admin';
  const fetch = jest.spyOn(moderationService,'getPendingReports').mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([row]).mockResolvedValueOnce([]);
  const review = jest.spyOn(moderationService,'reviewReport').mockResolvedValue({ ...row, status: 'reviewed', moderator_id: 'moderator', reviewed_at: 'fixture' });
  const alert = jest.spyOn(Alert,'alert').mockImplementation(() => {});
  const view = await render(<ModerationQueueScreen />);
  await waitFor(() => expect(view.getByText('Retry')).toBeTruthy());
  expect(view.queryByText('No pending user reports.')).toBeNull();
  await fireEvent.press(view.getByText('Retry'));
  await waitFor(() => expect(view.getByText(row.reason)).toBeTruthy());
  await fireEvent.press(view.getByText('Mark reviewed'));
  expect(review).not.toHaveBeenCalled();
  const buttons = alert.mock.calls[0][2];
  await act(async () => { buttons?.find(button => button.text === 'Confirm')?.onPress?.(); });
  await waitFor(() => expect(review).toHaveBeenCalledWith(row.id,'moderator','reviewed'));
  await waitFor(() => expect(view.getByText('No pending user reports.')).toBeTruthy());
  expect(fetch).toHaveBeenCalledTimes(3);
}, 20000);
