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
  // Polled regularly; a saved copy would delay new notifications.
  list: () => httpClient.get<NotificationsResponse>('/notifications', { noCache: true }),
  markRead: (id: string) =>
    httpClient.patch<{ success: boolean }>(`/notifications/${id}/read`),
  markAllRead: () =>
    httpClient.patch<{ success: boolean }>('/notifications/read-all'),

  /** Phone in a browser tab: ask the server for an "install the app" reminder (it decides if one is due). */
  appInstallReminder: () =>
    httpClient.post<{ sent: boolean }>('/notifications/app-install-reminder', {}),
};
