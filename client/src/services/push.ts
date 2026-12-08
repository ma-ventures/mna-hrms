import { notificationsApi } from './notifications.api';

/**
 * Web Push on this device (browser or installed PWA).
 * Needs HTTPS (or localhost), a registered service worker (production build),
 * and on iPhone/iPad an installed app (iOS 16.4+).
 */

export type PushState = 'unsupported' | 'server-off' | 'denied' | 'off' | 'on';

export const pushSupported = () =>
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window;

const urlBase64ToUint8Array = (base64: string) => {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

/** The active service worker registration, or null (e.g. in `npm run dev`). */
async function getRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return null;
  return navigator.serviceWorker.ready;
}

const toJson = (sub: PushSubscription) => {
  const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  return { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } };
};

export async function getPushState(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  const reg = await getRegistration();
  if (!reg) return 'unsupported';
  const key = await notificationsApi.pushPublicKey().catch(() => null);
  if (!key?.enabled) return 'server-off';
  if (Notification.permission === 'denied') return 'denied';
  const sub = await reg.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

/** Ask permission (must be called from a click) and register this device. */
export async function enablePush(): Promise<PushState> {
  const reg = await getRegistration();
  if (!reg) return 'unsupported';
  const key = await notificationsApi.pushPublicKey();
  if (!key.enabled || !key.publicKey) return 'server-off';

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';

  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(key.publicKey),
    });
  }
  try {
    await notificationsApi.pushSubscribe(toJson(sub));
  } catch (err) {
    // The server couldn't save it, so this device would never get alerts:
    // undo the browser subscription instead of showing "on".
    await sub.unsubscribe().catch(() => {});
    throw err;
  }
  return 'on';
}

export async function disablePush(): Promise<PushState> {
  const reg = await getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await notificationsApi.pushUnsubscribe(sub.endpoint).catch(() => {});
    await sub.unsubscribe().catch(() => {});
  }
  return 'off';
}

/**
 * Re-send this device's subscription for the signed-in user (keeps the server
 * record fresh and moves a shared device to whoever is signed in now).
 */
export async function syncPushSubscription(): Promise<void> {
  if (!pushSupported() || Notification.permission !== 'granted') return;
  const reg = await getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) await notificationsApi.pushSubscribe(toJson(sub)).catch(() => {});
}

/** On logout: stop sending this user's notifications to this device. */
export async function detachPushOnLogout(): Promise<void> {
  try {
    const reg = await getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) await notificationsApi.pushUnsubscribe(sub.endpoint);
  } catch {
    // best effort; never block logout
  }
}
