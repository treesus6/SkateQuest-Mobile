import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import NotificationsScreen from '../../screens/NotificationsScreen';
import { useNotificationStore } from '../../stores/useNotificationStore';
import { notificationsService } from '../../lib/notificationsService';

jest.mock('../../stores/useAuthStore', () => ({ useAuthStore: () => ({ user: { id: 'owner' } }) }));

const notification = (id: string, read: boolean | null) => ({
  id, read, user_id: 'owner', title: id, type: 'system', created_at: '2026-01-01',
});
beforeEach(() => {
  jest.restoreAllMocks();
  useNotificationStore.setState({ notifications: [], unreadCount: 0, loading: false });
  jest.spyOn(notificationsService, 'getNotifications').mockResolvedValue([notification('already read', true), notification('unread', null)]);
  jest.spyOn(notificationsService, 'getUnreadCount').mockResolvedValue(1);
});
it('shows one Read action for the actual unread row, and removes it on successful mark', async () => {
  jest.spyOn(notificationsService, 'markAsRead').mockResolvedValue(undefined);
  const view = await render(<NotificationsScreen />);
  await waitFor(() => expect(view.getByText('already read')).toBeTruthy());
  expect(view.getAllByText('Read')).toHaveLength(1);
  fireEvent.press(view.getByText('Read'));
  await waitFor(() => expect(view.queryByText('Read')).toBeNull());
  expect(notificationsService.markAsRead).toHaveBeenCalledWith('unread');
}, 20000);
it('shows a real backend failure rather than a deceptive empty inbox', async () => {
  jest.spyOn(notificationsService, 'getNotifications').mockRejectedValue(new Error('offline'));
  const view = await render(<NotificationsScreen />);
  await waitFor(() => expect(view.getByText('Could not load notifications. Try refreshing.')).toBeTruthy());
  expect(view.queryByText('All quiet')).toBeNull();
});
