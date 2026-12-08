import { httpClient } from './httpClient';

export interface PortalNotification {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: string;
  link?: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface NotificationsResponse {
  items: PortalNotification[];
  unreadCount: number;
}

export const notificationsApi = {
  // Polled every few seconds; a saved copy would delay new notifications by up to 15 seconds.
  list: () => httpClient.get<NotificationsResponse>('/notifications', { noCache: true }),
  markRead: (id: string) =>
    httpClient.patch<{ success: boolean }>(`/notifications/${id}/read`),
  markAllRead: () =>
    httpClient.patch<{ success: boolean }>('/notifications/read-all'),
  markUnread: (id: string) =>
    httpClient.patch<{ success: boolean }>(`/notifications/${id}/unread`),
  /** Dismiss (delete) one notification. */
  remove: (id: string) => httpClient.delete<{ success: boolean }>(`/notifications/${id}`),
  /** Delete all read notifications. */
  clearRead: () => httpClient.delete<{ success: boolean; deleted: number }>('/notifications/read'),

  // Web Push
  pushPublicKey: () =>
    httpClient.get<{ enabled: boolean; publicKey: string | null }>('/notifications/push/public-key', {
      noCache: true,
    }),
  pushSubscribe: (sub: { endpoint: string; keys: { p256dh: string; auth: string } }) =>
    httpClient.post<{ success: boolean }>('/notifications/push/subscribe', sub),
  pushUnsubscribe: (endpoint: string) =>
    httpClient.post<{ success: boolean }>('/notifications/push/unsubscribe', { endpoint }),
};
