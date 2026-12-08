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

  /** Send myself a test notification (in-app + every device with alerts on). */
  sendTest: () =>
    httpClient.post<{ sent: boolean; pushEnabled: boolean; devices: number }>('/notifications/test', {}),

  /** Phone in a browser tab: ask the server for an "install the app" reminder (it decides if one is due). */
  appInstallReminder: () =>
    httpClient.post<{ sent: boolean }>('/notifications/app-install-reminder', {}),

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
