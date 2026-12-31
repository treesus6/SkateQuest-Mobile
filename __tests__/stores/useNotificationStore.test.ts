import { useNotificationStore } from '../../stores/useNotificationStore';
import { notificationsService } from '../../lib/notificationsService';
import { Logger } from '../../lib/logger';

const make = (id: string, read: boolean | null) => ({ id, read, type: 'system', user_id: 'owner', title: 'Notification', created_at: '2026-01-01' });
beforeEach(() => {
  jest.restoreAllMocks();
  jest.spyOn(Logger, 'error').mockImplementation(() => undefined);
  useNotificationStore.getState().setAccount('owner');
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
  jest.spyOn(notificationsService, 'getNotifications').mockResolvedValue([make('unread', true), make('read', true)]);
  jest.spyOn(notificationsService, 'getUnreadCount').mockResolvedValue(0);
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
it('does not restore a previous account inbox when its refresh completes after the new account', async () => {
  let resolveOld!: (rows: ReturnType<typeof make>[]) => void;
  jest.spyOn(notificationsService, 'getNotifications').mockImplementation(userId =>
    userId === 'owner' ? new Promise(resolve => { resolveOld = resolve; }) : Promise.resolve([{...make('new', false), user_id: 'second'}]));
  jest.spyOn(notificationsService, 'getUnreadCount').mockResolvedValue(1);
  const old = useNotificationStore.getState().refreshNotifications('owner');
  useNotificationStore.getState().setAccount('second');
  expect(useNotificationStore.getState().notifications).toEqual([]);
  expect(useNotificationStore.getState().unreadCount).toBe(0);
  await useNotificationStore.getState().refreshNotifications('second');
  resolveOld([make('private old', false)]);
  await old;
  expect(useNotificationStore.getState().notifications.map(n => n.id)).toEqual(['new']);
});

it('clears notifications on logout and rejects a previous account subscription or refresh', async () => {
  let resolveOld!: (rows: ReturnType<typeof make>[]) => void;
  jest.spyOn(notificationsService, 'getNotifications').mockImplementation(() => new Promise(resolve => { resolveOld = resolve; }));
  const count = jest.spyOn(notificationsService, 'getUnreadCount').mockResolvedValue(7);
  const old = useNotificationStore.getState().refreshNotifications('owner');
  useNotificationStore.getState().setAccount(null);
  useNotificationStore.getState().addNotification(make('late event', false));
  resolveOld([make('private', false)]);
  await old;
  expect(count).not.toHaveBeenCalled();
  expect(useNotificationStore.getState()).toMatchObject({accountId:null, notifications:[], unreadCount:0, loading:false});
});
it('does not mark a second account inbox read after an old mark-all completes', async () => {
  let resolveOld!: () => void;
  jest.spyOn(notificationsService, 'markAllAsRead').mockImplementation(() => new Promise(resolve => { resolveOld = resolve; }));
  const old = useNotificationStore.getState().markAllAsRead('owner');
  useNotificationStore.getState().setAccount('second');
  useNotificationStore.getState().addNotification({...make('second row', false),user_id:'second'});
  resolveOld();
  await old;
  expect(useNotificationStore.getState().unreadCount).toBe(1);
  expect(useNotificationStore.getState().notifications[0].read).toBe(false);
});
it('ignores a previous subscription callback and unsubscribes a late channel', async () => {
  let callback!: (row: ReturnType<typeof make>) => void;
  let resolveSubscription!: (value: any) => void;
  jest.spyOn(notificationsService,'getNotifications').mockResolvedValue([]);
  jest.spyOn(notificationsService,'getUnreadCount').mockResolvedValue(0);
  jest.spyOn(notificationsService,'subscribeToNotifications').mockImplementation((_id,cb) => {
    callback = cb;
    return new Promise(resolve => { resolveSubscription = resolve; });
  });
  const cleanup = useNotificationStore.getState().initialize('owner');
  useNotificationStore.getState().setAccount('second');
  const unsubscribe = jest.fn();
  resolveSubscription({unsubscribe});
  callback(make('old event',false));
  await Promise.resolve();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  expect(useNotificationStore.getState().notifications).toEqual([]);
  cleanup();
});
it('rejects the previous session count even when the same account signs in again', async () => {
  let resolveCount!: (value: number) => void;
  jest.spyOn(notificationsService,'getNotifications').mockResolvedValue([make('old',false)]);
  const count = jest.spyOn(notificationsService,'getUnreadCount').mockImplementation(() => new Promise(resolve => {resolveCount = resolve;}));
  const old = useNotificationStore.getState().refreshNotifications('owner');
  await Promise.resolve();
  expect(count).toHaveBeenCalledTimes(1);
  useNotificationStore.getState().setAccount(null);
  useNotificationStore.getState().setAccount('owner');
  useNotificationStore.getState().addNotification(make('fresh',true));
  resolveCount(12);
  await old;
  expect(useNotificationStore.getState().notifications.map(row => row.id)).toEqual(['fresh']);
  expect(useNotificationStore.getState().unreadCount).toBe(0);
});

it('preserves an unread notification delivered after the mark-all database update but before its response', async () => {
  let finish!: () => void;
  jest.spyOn(notificationsService, 'markAllAsRead').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const operation = useNotificationStore.getState().markAllAsRead('owner');
  jest.spyOn(notificationsService, 'getNotifications').mockResolvedValue([make('new-arrival', false), make('unread', true), make('read', true)]);
  jest.spyOn(notificationsService, 'getUnreadCount').mockResolvedValue(1);
  // Represents INSERT committed after the earlier UPDATE's database snapshot.
  useNotificationStore.getState().addNotification(make('new-arrival', false));
  finish();
  await operation;
  expect(useNotificationStore.getState().notifications.find(row => row.id === 'new-arrival')?.read).toBe(false);
  expect(useNotificationStore.getState().unreadCount).toBe(1);
});

it('does not reinstate stale unread state from a same-account refresh after successful read mutation', async () => {
  let finish!: (value: number) => void;
  jest.spyOn(notificationsService, 'getNotifications').mockResolvedValue([make('unread', null), make('read', true)]);
  jest.spyOn(notificationsService, 'getUnreadCount').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  jest.spyOn(notificationsService, 'markAsRead').mockResolvedValue(undefined);
  const refresh = useNotificationStore.getState().refreshNotifications('owner');
  await Promise.resolve();
  await useNotificationStore.getState().markAsRead('unread');
  finish(1);
  await refresh;
  expect(useNotificationStore.getState().notifications.find(row => row.id === 'unread')?.read).toBe(true);
  expect(useNotificationStore.getState().unreadCount).toBe(0);
});

it('does not restore a successfully deleted notification from an older list response', async () => {
  let finish!: (value: number) => void;
  jest.spyOn(notificationsService, 'getNotifications').mockResolvedValue([make('unread', null), make('read', true)]);
  jest.spyOn(notificationsService, 'getUnreadCount').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  jest.spyOn(notificationsService, 'deleteNotification').mockResolvedValue(undefined);
  const refresh = useNotificationStore.getState().refreshNotifications('owner');
  await Promise.resolve();
  await useNotificationStore.getState().deleteNotification('unread', 'owner');
  finish(1);
  await refresh;
  expect(useNotificationStore.getState().notifications.map(row => row.id)).toEqual(['read']);
  expect(useNotificationStore.getState().unreadCount).toBe(0);
  expect(useNotificationStore.getState().loading).toBe(false);
});

it('reconciles an arriving notification while a previous snapshot is in flight', async () => {
  let finish!: (value: number) => void;
  jest.spyOn(notificationsService, 'getNotifications')
    .mockResolvedValueOnce([make('unread', null), make('read', true)])
    .mockResolvedValue([make('arrival', false), make('unread', null), make('read', true)]);
  jest.spyOn(notificationsService, 'getUnreadCount')
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValue(2);
  const refresh = useNotificationStore.getState().refreshNotifications('owner');
  await Promise.resolve();
  useNotificationStore.getState().addNotification(make('arrival', false));
  finish(1);
  await refresh;
  // A newer refresh is scheduled by the event; let its list/count settle.
  await Promise.resolve();
  await Promise.resolve();
  expect(useNotificationStore.getState().notifications.map(row => row.id)).toEqual(['arrival', 'unread', 'read']);
  expect(useNotificationStore.getState().unreadCount).toBe(2);
  expect(useNotificationStore.getState().loading).toBe(false);
});
