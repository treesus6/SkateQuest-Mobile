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
  useNotificationStore.getState().setAccount('owner');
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
it('keeps a failed delete visible, lets the user retry, and removes it only after success', async () => {
  const deletion=jest.spyOn(notificationsService,'deleteNotification').mockRejectedValueOnce(new Error('denied')).mockResolvedValueOnce(undefined);
  const view=await render(<NotificationsScreen />);
  await waitFor(()=>expect(view.getByText('already read')).toBeTruthy());
  fireEvent.press(view.getAllByText('Delete')[0]);
  await waitFor(()=>expect(view.getByText('Could not delete notification. Try again.')).toBeTruthy());
  expect(view.getByText('already read')).toBeTruthy();
  fireEvent.press(view.getAllByText('Delete')[0]);
  await waitFor(()=>expect(view.queryByText('already read')).toBeNull());
  expect(view.queryByText('Could not delete notification. Try again.')).toBeNull();
  expect(deletion).toHaveBeenLastCalledWith('already read','owner');
},20000);
it('never renders another account cache even before an auth transition has cleared it', async () => {
  useNotificationStore.getState().setAccount('second');
  useNotificationStore.getState().addNotification({...notification('private second',false),user_id:'second'});
  const view = await render(<NotificationsScreen />);
  expect(view.queryByText('private second')).toBeNull();
  expect(view.queryByText('1 new')).toBeNull();
});
