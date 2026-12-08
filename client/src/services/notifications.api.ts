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
};
