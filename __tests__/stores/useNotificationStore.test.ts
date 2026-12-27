import { useNotificationStore } from '../../stores/useNotificationStore';
import { notificationsService } from '../../lib/notificationsService';
import { Logger } from '../../lib/logger';

const make = (id: string, read: boolean | null) => ({ id, read, type: 'system', user_id: 'owner', title: 'Notification', created_at: '2026-01-01' });
beforeEach(() => {
  jest.restoreAllMocks();
  jest.spyOn(Logger, 'error').mockImplementation(() => undefined);
  useNotificationStore.setState({ notifications: [make('unread', null), make('read', true)], unreadCount: 1 });
});
it('uses stored boolean after a successful mark, without double decrement', async () => {
  jest.spyOn(notificationsService, 'markAsRead').mockResolvedValue(undefined);
  await useNotificationStore.getState().markAsRead('read');
  expect(useNotificationStore.getState().unreadCount).toBe(1);
  await useNotificationStore.getState().markAsRead('unread');
  expect(useNotificationStore.getState().notifications[0]).toMatchObject({ read: true });
  expect(useNotificationStore.getState().unreadCount).toBe(0);
});
it('leaves state intact on server failure', async () => {
  jest.spyOn(notificationsService, 'markAsRead').mockRejectedValue(new Error('failed'));
  await expect(useNotificationStore.getState().markAsRead('unread')).rejects.toThrow();
  expect(useNotificationStore.getState().notifications[0]).toMatchObject({ read: null });
  expect(useNotificationStore.getState().unreadCount).toBe(1);
});
it('marks all loaded notifications read after backend success', async () => {
  jest.spyOn(notificationsService, 'markAllAsRead').mockResolvedValue(undefined);
  await useNotificationStore.getState().markAllAsRead('owner');
  expect(useNotificationStore.getState().notifications.every(n => n.read === true)).toBe(true);
  expect(useNotificationStore.getState().unreadCount).toBe(0);
});
it('decrements count only for a successfully deleted unread or null row', async () => {
  const deletion = jest.spyOn(notificationsService,'deleteNotification').mockResolvedValue(undefined);
  useNotificationStore.setState({notifications:[make('unread-null',null), make('unread-false',false),make('already-read',true)],unreadCount:2});
  await useNotificationStore.getState().deleteNotification('already-read','owner');
  expect(useNotificationStore.getState().unreadCount).toBe(2);
  await useNotificationStore.getState().deleteNotification('unread-null','owner');
  expect(useNotificationStore.getState().unreadCount).toBe(1);
  await useNotificationStore.getState().deleteNotification('unread-false','owner');
  expect(useNotificationStore.getState().unreadCount).toBe(0);
  expect(deletion).toHaveBeenLastCalledWith('unread-false','owner');
  expect(useNotificationStore.getState().notifications).toEqual([]);
});
it('preserves unread row and badge if deletion fails', async () => {
  jest.spyOn(notificationsService,'deleteNotification').mockRejectedValue(new Error('denied'));
  await expect(useNotificationStore.getState().deleteNotification('unread','owner')).rejects.toThrow();
  expect(useNotificationStore.getState().notifications[0]).toMatchObject({id:'unread',read:null});
  expect(useNotificationStore.getState().unreadCount).toBe(1);
});
