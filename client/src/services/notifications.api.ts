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

/** The replies the person celebrating can send back to a wish. */
export const THANKS_REPLIES = ['Thanks', 'Thanks a lot', 'Thank you so much'] as const;
export type ThanksReply = (typeof THANKS_REPLIES)[number];

export type CelebrationKind = 'BIRTHDAY' | 'ANNIVERSARY';

/** Someone with a birthday or work anniversary today (no dates are sent). */
export interface CelebrationPerson {
  kind: CelebrationKind;
  userId: string;
  name: string;
  employeeId: string;
  department: string | null;
  photoUrl: string | null;
  /** Work anniversaries: completed years. */
  years: number | null;
  wishedByMe: boolean;
  wishes: number;
  /** HR has announced it today (HR also sees ones that aren't announced yet). */
  announced: boolean;
  /** Only on the viewer's own entries: today's wishes (who and what they wrote). */
  messages?: Array<{ id: string; from: string; message: string; at: string; thanked: ThanksReply | null }>;
}

const kindPath = (kind: CelebrationKind) => (kind === 'BIRTHDAY' ? 'birthday' : 'anniversary');

export const notificationsApi = {
  /** Today's birthdays and work anniversaries among current staff. */
  celebrations: () => httpClient.get<CelebrationPerson[]>('/notifications/celebrations', { noCache: true }),
  /** HR: announce a celebration today so everyone sees it on the dashboard. */
  announceCelebration: (kind: CelebrationKind, userId: string) =>
    httpClient.post<{ announced: boolean }>(`/notifications/celebrations/${kindPath(kind)}/${userId}/announce`, {}),
  /** HR: undo an announcement (hidden again from everyone but HR). */
  unannounceCelebration: (kind: CelebrationKind, userId: string) =>
    httpClient.post<{ announced: boolean }>(`/notifications/celebrations/${kindPath(kind)}/${userId}/unannounce`, {}),
  /** Send a colleague a wish (an in-app notification; once a day). */
  wishCelebration: (kind: CelebrationKind, userId: string, message?: string) =>
    httpClient.post<{ sent: boolean }>(`/notifications/celebrations/${kindPath(kind)}/${userId}/wish`, message ? { message } : {}),
  /** The person celebrating thanks a colleague for their wish (once per wish). */
  thankWish: (wishId: string, reply: ThanksReply) =>
    httpClient.post<{ sent: boolean }>(`/notifications/celebrations/wishes/${wishId}/thank`, { reply }),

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
