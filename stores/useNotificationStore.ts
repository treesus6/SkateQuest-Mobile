import { create } from 'zustand';
import { Logger } from '../lib/logger';
import { notificationsService } from '../lib/notificationsService';

export interface Notification {
  id: string;
  user_id: string;
  type: string;
  title: string;
  body?: string;
  data?: any;
  read: boolean | null;
  created_at: string;
}

interface NotificationStoreState {
  accountId: string | null;
  setAccount: (userId: string | null) => void;
  notifications: Notification[];
  unreadCount: number;
  loading: boolean;
  initialize: (userId: string) => () => void;
  addNotification: (notification: Notification) => void;
  markAsRead: (notificationId: string) => Promise<void>;
  markAllAsRead: (userId: string) => Promise<void>;
  deleteNotification: (notificationId: string, userId: string) => Promise<void>;
  refreshNotifications: (userId: string) => Promise<void>;
  setLoading: (loading: boolean) => void;
}

export const useNotificationStore = create<NotificationStoreState>((set, get) => {
  let generation = 0;
  let refreshSequence = 0;
  let stopSubscription: (() => void) | undefined;
  const isCurrent = (userId: string | null, epoch: number) => userId !== null && get().accountId === userId && generation === epoch;
  return {
    accountId: null,
    setAccount: (userId) => {
      if (get().accountId === userId) return;
      generation++;
      const stop = stopSubscription;
      stopSubscription = undefined;
      set({ accountId: userId, notifications: [], unreadCount: 0, loading: false });
      stop?.();
    },
    notifications: [],
    unreadCount: 0,
    loading: false,

    initialize: (userId: string) => {
      if (get().accountId !== userId) return () => {};
      stopSubscription?.();
      const epoch = generation;
      let disposed = false;
      let channel: { unsubscribe: () => void } | null = null;
      const cleanup = () => {
        if (disposed) return;
        disposed = true;
        channel?.unsubscribe();
        if (stopSubscription === cleanup) stopSubscription = undefined;
      };
      stopSubscription = cleanup;
      void get().refreshNotifications(userId).catch(() => {});
      notificationsService.subscribeToNotifications(userId, (notification: Notification) => {
        if (!disposed && isCurrent(userId, epoch)) get().addNotification(notification);
      }).then(sub => {
        if (disposed || !isCurrent(userId, epoch)) sub.unsubscribe();
        else channel = sub;
      }).catch(error => Logger.error('Failed to subscribe to notifications', error));
      return cleanup;
    },

    addNotification: (notification: Notification) => {
      const { accountId, loading } = get();
      if (!accountId || notification.user_id !== accountId) return;
      const current = get().notifications;
      if (current.some(row => row.id === notification.id)) return;
      set({
        notifications: [notification, ...current],
        unreadCount: get().unreadCount + (notification.read === true ? 0 : 1),
      });
      // The prior snapshot may predate this committed insert. Supersede it
      // with a fresh list/count rather than losing the event or double-counting.
      if (loading) void get().refreshNotifications(accountId).catch(() => {});
    },

    markAsRead: async (notificationId: string) => {
      const { accountId, notifications } = get();
      const epoch = generation;
      if (!accountId || !notifications.some(row => row.id === notificationId && row.user_id === accountId)) return;
      try {
        await notificationsService.markAsRead(notificationId);
        if (!isCurrent(accountId, epoch)) return;
        // Do not let an older list/count response overwrite a confirmed mutation.
        refreshSequence++;
        const current = get().notifications;
        const wasUnread = current.some(n => n.id === notificationId && n.read !== true);
        const updated = current.map(n => n.id === notificationId ? { ...n, read: true } : n);
        set({
          notifications: updated,
          loading: false,
          unreadCount: Math.max(0, get().unreadCount - (wasUnread ? 1 : 0)),
        });
        Logger.info('Notification marked as read', { notificationId });
      } catch (error) {
        Logger.error('Failed to mark notification as read', error);
        throw error;
      }
    },

    markAllAsRead: async (userId: string) => {
      const epoch = generation;
      if (!isCurrent(userId, epoch)) return;
      try {
        await notificationsService.markAllAsRead(userId);
        if (!isCurrent(userId, epoch)) return;
        // The UPDATE's database snapshot cannot include later INSERTs. Re-read
        // the authoritative inbox instead of guessing that every row is read.
        await get().refreshNotifications(userId);
        if (!isCurrent(userId, epoch)) return;
        Logger.info('Notification mark-all refreshed', { userId });
      } catch (error) {
        Logger.error('Failed to mark all notifications as read', error);
        throw error;
      }
    },

    deleteNotification: async (notificationId: string, userId: string) => {
      const epoch = generation;
      if (!isCurrent(userId, epoch)) return;
      try {
        await notificationsService.deleteNotification(notificationId, userId);
        if (!isCurrent(userId, epoch)) return;
        // Do not let an older list/count response overwrite a confirmed mutation.
        refreshSequence++;
        const current = get().notifications;
        const wasUnread = current.some(n => n.id === notificationId && n.user_id === userId && n.read !== true);
        const updated = current.filter(n => n.id !== notificationId || n.user_id !== userId);
        set({
          notifications: updated,
          loading: false,
          unreadCount: Math.max(0, get().unreadCount - (wasUnread ? 1 : 0)),
        });
        Logger.info('Notification deleted', { notificationId });
      } catch (error) {
        Logger.error('Failed to delete notification', error);
        throw error;
      }
    },

    refreshNotifications: async (userId: string) => {
      const epoch = generation;
      if (!isCurrent(userId, epoch)) return;
      const request = ++refreshSequence;
      const current = () => isCurrent(userId, epoch) && request === refreshSequence;
      try {
        set({ loading: true });
        const data = await notificationsService.getNotifications(userId, 50);
        if (!current()) return;
        const count = await notificationsService.getUnreadCount(userId);
        if (!current()) return;
        set({
          notifications: (data || []).filter(row => row.user_id === userId),
          unreadCount: count,
          loading: false,
        });
        Logger.info('Notifications refreshed', { userId });
      } catch (error) {
        if (!current()) return;
        Logger.error('Failed to refresh notifications', error);
        set({ loading: false });
        throw error;
      }
    },

    setLoading: (loading: boolean) => {
      set({ loading });
    },
  };
});
