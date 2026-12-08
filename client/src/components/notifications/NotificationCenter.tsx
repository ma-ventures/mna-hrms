import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bell,
  BellOff,
  BellRing,
  Check,
  CheckCheck,
  ChevronRight,
  ExternalLink,
  Mail,
  MoreHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { notificationsApi, type PortalNotification } from '../../services/notifications.api';
import { disablePush, enablePush, getPushState, syncPushSubscription, type PushState } from '../../services/push';
import {
  TONE_STYLES,
  firstNameOf,
  greetingFor,
  iconFor,
  initialsOf,
  timeAgo,
  toneFor,
  type Tone,
} from './notificationTone';

interface NotificationCenterProps {
  user: { id: string; name: string; photoUrl?: string | null };
}

/** A card that floats in under the header: greeting, "you have N new", or a new notification. */
type Popup =
  | { kind: 'greeting'; key: number }
  | { kind: 'summary'; key: number; count: number }
  | { kind: 'notification'; key: number; item: PortalNotification };

/**
 * The bell asks the server every 30 s while HRMS is open (and right away when
 * you come back to the tab). If push is enabled, the server skips the push for
 * anyone whose app asked recently (the poll shows it), and pushes only when
 * the app is closed or asleep: one route per notification.
 */
const POLL_MS = 30000;
const GREETING_MS = 3200;
const SUMMARY_MS = 5500;
const NOTIFICATION_MS = 5000;

/**
 * Desktop alert (Windows/macOS notification) for a new notification while the
 * HRMS tab is in the background. Works without Web Push; needs permission.
 */
async function showDesktopAlert(n: PortalNotification, onOpen: (n: PortalNotification) => void) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const options: NotificationOptions = {
    body: n.message,
    icon: '/pwa/icon-192.png',
    badge: '/pwa/icon-192.png',
    tag: `hrms-${n.id}`, // same tag as a push for it, so the two never stack
    data: { url: n.link || '/' },
  };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) {
      await reg.showNotification(n.title, options); // click handled in push-sw.js
      return;
    }
  } catch {
    // fall through to the page-level Notification
  }
  const alert = new Notification(n.title, options);
  alert.onclick = () => {
    window.focus();
    onOpen(n);
    alert.close();
  };
}

/**
 * Per page load (not per tab session): the greeting + "you have N new" card show
 * every time HRMS is opened or reloaded and after every sign-in, but not when the
 * layout remounts on page changes or when the browser tab regains focus.
 */
let greetedUserThisLoad: string | null = null;
const seenByUser = new Map<string, Set<string>>();

/**
 * Action confirmations ("Company holiday marked on calendar.") are toasts. The
 * notification that same action creates arrives a few seconds later; showing
 * its popup too would stack two cards about one event, so while a toast is on
 * screen (or was in the last few seconds) a new notification only rings the bell.
 */
const activeToasts = new Set<string | number>();
let lastToastAt = 0;
const TOAST_QUIET_MS = 8000;
toast.onChange((t) => {
  if (t.status === 'added') {
    activeToasts.add(t.id);
    lastToastAt = Date.now();
  } else if (t.status === 'removed') {
    activeToasts.delete(t.id);
  }
});
const toastRecentlyShown = () => activeToasts.size > 0 || Date.now() - lastToastAt < TOAST_QUIET_MS;

/** The "turn on notifications" card is offered at most once per page load. */
let pushAskedThisLoad = false;
const PUSH_ASK_SNOOZE_DAYS = 7;
const pushAskKey = (userId: string) => `hrms-push-ask-snoozed:${userId}`;

/** Called on sign-in / sign-out so the next session greets again. */
export function resetNotificationGreeting() {
  greetedUserThisLoad = null;
  seenByUser.clear();
}

/** The welcome tour covers the screen; floating cards wait until it's closed. */
const tourIsOpen = () => Boolean(document.querySelector('[aria-label="Portal tour"]'));

export function Avatar({ name, photoUrl, size = 40 }: { name: string; photoUrl?: string | null; size?: number }) {
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size };
  if (photoUrl && !broken) {
    return (
      <img
        src={photoUrl}
        alt={name}
        style={style}
        onError={() => setBroken(true)}
        className="rounded-full object-cover ring-2 ring-white dark:ring-slate-900 shadow-sm shrink-0"
      />
    );
  }
  return (
    <div
      style={{ ...style, fontSize: size * 0.38 }}
      className="rounded-full bg-gradient-to-br from-[#072b53] to-[#0d4a8a] text-amber-300 font-bold flex items-center justify-center ring-2 ring-white dark:ring-slate-900 shadow-sm shrink-0"
      aria-hidden
    >
      {initialsOf(name)}
    </div>
  );
}

function FeaturedIcon({ tone, type, size = 'md' }: { tone: Tone; type?: string; size?: 'sm' | 'md' }) {
  const Icon = iconFor(type);
  const s = TONE_STYLES[tone];
  const box = size === 'sm' ? 'w-8 h-8 ring-4' : 'w-10 h-10 ring-[6px]';
  return (
    <div className={`${box} ${s.icon} ${s.ring} rounded-full flex items-center justify-center shrink-0`}>
      <Icon className={size === 'sm' ? 'w-4 h-4' : 'w-[18px] h-[18px]'} />
    </div>
  );
}

export function NotificationCenter({ user }: NotificationCenterProps) {
  const navigate = useNavigate();
  const [items, setItems] = useState<PortalNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [activeRow, setActiveRow] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<PortalNotification | null>(null);
  const [ringKey, setRingKey] = useState(0);
  const [popup, setPopup] = useState<Popup | null>(null);
  const [pushState, setPushState] = useState<PushState>('unsupported');
  const [pushBusy, setPushBusy] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const [desktopPerm, setDesktopPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported',
  );
  const pushStateRef = useRef<PushState>('unsupported');
  pushStateRef.current = pushState;
  const openItemRef = useRef<(n: PortalNotification) => void>(() => {});

  const rootRef = useRef<HTMLDivElement>(null);
  const popupTimerRef = useRef<number | undefined>(undefined);
  const firstName = firstNameOf(user.name);

  const ring = () => setRingKey((k) => k + 1);

  const showPopup = useCallback((p: Popup, ms: number, then?: () => void) => {
    window.clearTimeout(popupTimerRef.current);
    if (tourIsOpen()) {
      popupTimerRef.current = window.setTimeout(() => showPopup(p, ms, then), 600);
      return;
    }
    setPopup(p);
    popupTimerRef.current = window.setTimeout(() => {
      setPopup(null);
      then?.();
    }, ms);
  }, []);

  // ── Polling + greeting / summary sequence ─────────────────────────────
  useEffect(() => {
    let active = true;

    const fetchNotifications = async () => {
      try {
        const res = await notificationsApi.list();
        if (!active) return;
        const list = res.items || [];
        const unread = res.unreadCount || 0;

        const seen = seenByUser.get(user.id);
        if (!seen) {
          // First load since HRMS was opened / reloaded / signed in.
          seenByUser.set(user.id, new Set(list.map((n) => n.id)));
          const showSummary = () => {
            if (unread > 0) {
              ring();
              showPopup({ kind: 'summary', key: Date.now(), count: unread }, SUMMARY_MS);
            }
          };
          if (greetedUserThisLoad !== user.id) {
            greetedUserThisLoad = user.id;
            // Short wait so a first-login tour (which opens a moment later) is detected.
            popupTimerRef.current = window.setTimeout(
              () => showPopup({ kind: 'greeting', key: Date.now() }, GREETING_MS, showSummary),
              1200,
            );
          }
        } else {
          // Page change remount or tab refocus: only genuinely new ones pop up.
          const fresh = list.filter((n) => !n.isRead && !seen.has(n.id));
          list.forEach((n) => seen.add(n.id));
          if (fresh.length > 0) {
            ring();
            // Tab in the background: pop the system alert ourselves. The server
            // skipped the push because this tab is still checking in.
            if (document.visibilityState === 'hidden') {
              fresh.slice(0, 3).forEach((n) => void showDesktopAlert(n, (x) => openItemRef.current(x)));
            }
            if (toastRecentlyShown()) {
              // Just confirmed by a toast (usually the user's own action): bell + list only.
            } else if (fresh.length === 1) {
              showPopup({ kind: 'notification', key: Date.now(), item: fresh[0] }, NOTIFICATION_MS);
            } else {
              showPopup({ kind: 'summary', key: Date.now(), count: fresh.length }, SUMMARY_MS);
            }
            window.dispatchEvent(new CustomEvent('hrms:new-notification'));
          }
        }

        setItems(list);
        setUnreadCount(unread);
      } catch {
        // non-blocking
      }
    };

    void fetchNotifications();
    let lastFetchAt = Date.now();
    const timer = window.setInterval(() => {
      lastFetchAt = Date.now();
      void fetchNotifications();
    }, POLL_MS);
    const fetchNow = () => {
      // Focus + visibilitychange often fire together; one request is enough.
      if (Date.now() - lastFetchAt < 1000) return;
      lastFetchAt = Date.now();
      void fetchNotifications();
    };
    const onVisibility = () => document.visibilityState === 'visible' && fetchNow();
    // A push arrived (push-sw.js tells open tabs): fetch now instead of waiting.
    const onSwMessage = (e: MessageEvent) => {
      if (e.data?.type === 'hrms:push') {
        lastFetchAt = 0;
        fetchNow();
      }
    };
    window.addEventListener('focus', fetchNow);
    document.addEventListener('visibilitychange', onVisibility);
    navigator.serviceWorker?.addEventListener('message', onSwMessage);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', fetchNow);
      document.removeEventListener('visibilitychange', onVisibility);
      navigator.serviceWorker?.removeEventListener('message', onSwMessage);
      window.clearTimeout(popupTimerRef.current);
    };
  }, [user.id, showPopup]);

  // ── Hide floating cards while the welcome tour is on screen ─────────
  useEffect(() => {
    const check = () => setTourOpen(tourIsOpen());
    check();
    const obs = new MutationObserver(check);
    obs.observe(document.body, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, []);

  // ── Push state for this device ────────────────────────────────────────
  useEffect(() => {
    void getPushState().then((s) => {
      setPushState(s);
      if (s === 'on') void syncPushSubscription();
    }).catch(() => setPushState('unsupported'));
  }, [user.id]);

  // ── Close panel on outside click / Escape ─────────────────────────────
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!open) setActiveRow(null);
  }, [open]);

  // ── Actions (optimistic; resync on failure) ───────────────────────────
  const resync = async () => {
    const res = await notificationsApi.list().catch(() => null);
    if (res) {
      setItems(res.items || []);
      setUnreadCount(res.unreadCount || 0);
    }
  };

  const setRead = async (n: PortalNotification, read: boolean) => {
    if (n.isRead === read) return;
    setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, isRead: read } : x)));
    setUnreadCount((c) => Math.max(0, c + (read ? -1 : 1)));
    try {
      await (read ? notificationsApi.markRead(n.id) : notificationsApi.markUnread(n.id));
    } catch {
      void resync();
    }
  };

  const remove = async (n: PortalNotification) => {
    setActiveRow(null);
    setRemoving((s) => new Set(s).add(n.id));
    window.setTimeout(() => {
      setItems((prev) => prev.filter((x) => x.id !== n.id));
      if (!n.isRead) setUnreadCount((c) => Math.max(0, c - 1));
      setRemoving((s) => {
        const next = new Set(s);
        next.delete(n.id);
        return next;
      });
    }, 220);
    try {
      await notificationsApi.remove(n.id);
    } catch {
      void resync();
    }
  };

  const markAllRead = async () => {
    setItems((prev) => prev.map((x) => ({ ...x, isRead: true })));
    setUnreadCount(0);
    try {
      await notificationsApi.markAllRead();
    } catch {
      void resync();
    }
  };

  const clearRead = async () => {
    setItems((prev) => prev.filter((x) => !x.isRead));
    try {
      await notificationsApi.clearRead();
    } catch {
      void resync();
    }
  };

  const openItem = (n: PortalNotification) => {
    void setRead(n, true);
    setOpen(false);
    // With a link, open the page (and the item) straight away; otherwise show the message.
    if (n.link) navigate(n.link);
    else setSelected({ ...n, isRead: true });
  };
  openItemRef.current = openItem;

  const enableDesktopAlerts = async () => {
    if (!('Notification' in window)) return;
    setDesktopPerm(await Notification.requestPermission());
  };

  const togglePush = async () => {
    setPushBusy(true);
    try {
      setPushState(pushState === 'on' ? await disablePush() : await enablePush());
    } catch (err) {
      console.warn('Push notifications could not be changed:', err);
      setPushState(await getPushState().catch(() => 'unsupported' as PushState));
    } finally {
      setPushBusy(false);
    }
  };

  // ── "Turn on notifications?" card ────────────────────────────────────
  // Browsers only show the permission popup after a tap, so we ask with our own
  // card first. Offered when this device can get alerts but hasn't been asked
  // yet, after the greeting cards, once per page load; "Not now" waits 7 days.
  const [pushAsk, setPushAsk] = useState<'hidden' | 'ask' | 'working' | 'done' | 'blocked'>('hidden');
  const mountedAtRef = useRef(Date.now());

  useEffect(() => {
    if (pushState !== 'off' || pushAskedThisLoad || tourOpen || popup || open) return;
    if (typeof Notification === 'undefined') return;
    if (Notification.permission === 'granted') {
      // Allowed before but this device isn't registered (e.g. after signing out): no popup needed.
      pushAskedThisLoad = true;
      void enablePush().then(setPushState).catch(() => {});
      return;
    }
    if (Notification.permission !== 'default') return; // blocked: the panel footer explains
    const snoozedAt = Number(localStorage.getItem(pushAskKey(user.id)) || 0);
    if (snoozedAt && Date.now() - snoozedAt < PUSH_ASK_SNOOZE_DAYS * 86_400_000) return;
    // Let the greeting / "N new" cards go first.
    const wait = Math.max(1500, mountedAtRef.current + 6000 - Date.now());
    const t = window.setTimeout(() => {
      if (pushAskedThisLoad || tourIsOpen()) return;
      pushAskedThisLoad = true;
      setPushAsk('ask');
    }, wait);
    return () => window.clearTimeout(t);
  }, [pushState, tourOpen, popup, open, user.id]);

  const acceptPushAsk = async () => {
    setPushAsk('working');
    try {
      const next = await enablePush();
      setPushState(next);
      setPushAsk(next === 'on' ? 'done' : next === 'denied' ? 'blocked' : 'hidden');
      if (next === 'on') window.setTimeout(() => setPushAsk('hidden'), 3500);
      if (next === 'off') localStorage.setItem(pushAskKey(user.id), String(Date.now())); // closed the popup
    } catch {
      setPushAsk('hidden');
    }
  };
  const snoozePushAsk = () => {
    localStorage.setItem(pushAskKey(user.id), String(Date.now()));
    setPushAsk('hidden');
  };

  const [testState, setTestState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  const sendTest = async () => {
    setTestState('sending');
    try {
      await notificationsApi.sendTest();
      setTestState('sent');
    } catch {
      setTestState('failed');
    }
    window.setTimeout(() => setTestState('idle'), 4000);
  };

  const visible = filter === 'unread' ? items.filter((n) => !n.isRead) : items;
  const hasRead = items.some((n) => n.isRead);
  const greeting = greetingFor();

  return (
    <div ref={rootRef} className="relative">
      {/* ── Bell ─────────────────────────────────────────────────────── */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition relative cursor-pointer"
        title="Notifications"
        aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
        aria-expanded={open}
        data-tour="bell"
      >
        <span key={ringKey} className={ringKey > 0 ? 'bell-ring inline-flex' : 'inline-flex'}>
          <Bell className="w-4 h-4" />
        </span>
        {unreadCount > 0 && (
          <span
            key={`b${ringKey}`}
            className="bell-badge absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center ring-2 ring-white dark:ring-slate-900"
          >
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {/* ── Panel ────────────────────────────────────────────────────── */}
      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="notif-panel fixed sm:absolute left-3 right-3 sm:left-auto sm:right-0 top-16 sm:top-auto sm:mt-2 sm:w-[400px] bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-[0_24px_60px_-15px_rgba(2,12,27,0.35)] z-50 overflow-hidden"
        >
          <div className="px-4 pt-4 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">Notifications</h4>
                {unreadCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-[10px] font-bold">
                    {unreadCount} new
                  </span>
                )}
              </div>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={markAllRead}
                  className="flex items-center gap-1 text-[11px] font-semibold text-[#072b53] dark:text-amber-400 hover:underline cursor-pointer"
                >
                  <CheckCheck className="w-3.5 h-3.5" /> Mark all read
                </button>
              )}
            </div>
            <div className="mt-3 inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800/70 text-[11px] font-semibold">
              {(['all', 'unread'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilter(f)}
                  className={`px-3 py-1 rounded-md transition cursor-pointer ${
                    filter === f
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-700'
                  }`}
                >
                  {f === 'all' ? 'All' : `Unread${unreadCount ? ` (${unreadCount})` : ''}`}
                </button>
              ))}
            </div>
          </div>

          <ul className="max-h-[min(26rem,calc(100dvh-14rem))] overflow-y-auto overscroll-contain">
            {visible.length === 0 ? (
              <li className="px-6 py-10 text-center">
                <div className="mx-auto w-12 h-12 rounded-full bg-slate-100 dark:bg-slate-800 ring-8 ring-slate-50 dark:ring-slate-800/40 flex items-center justify-center text-slate-400">
                  <Bell className="w-5 h-5" />
                </div>
                <p className="mt-4 text-sm font-semibold text-slate-700 dark:text-slate-200">
                  {filter === 'unread' ? "You're all caught up" : 'No notifications yet'}
                </p>
                <p className="mt-1 text-xs text-slate-400">New updates about leave, payroll and more show up here.</p>
              </li>
            ) : (
              visible.map((n) => {
                const tone = toneFor(n.type);
                const s = TONE_STYLES[tone];
                const isActive = activeRow === n.id;
                return (
                  <li
                    key={n.id}
                    className={`notif-row group relative overflow-hidden border-b border-slate-100 dark:border-slate-800/80 last:border-b-0 ${
                      removing.has(n.id) ? 'notif-row-removing' : ''
                    } ${!n.isRead ? s.tint : ''}`}
                  >
                    {!n.isRead && <span className={`absolute left-0 top-3 bottom-3 w-[3px] rounded-r-full ${s.bar}`} />}

                    {/* Content (slides left when the action tray is open) */}
                    <div
                      className="notif-row-content flex items-start gap-3 pl-4 pr-11 py-3.5"
                      style={{ transform: isActive ? 'translateX(-124px)' : undefined }}
                    >
                      <button
                        type="button"
                        onClick={() => openItem(n)}
                        className="flex items-start gap-3 flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <FeaturedIcon tone={tone} type={n.type} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <span
                              className={`text-[13px] truncate ${
                                n.isRead ? 'font-semibold text-slate-600 dark:text-slate-300' : 'font-bold text-slate-900 dark:text-white'
                              }`}
                            >
                              {n.title}
                            </span>
                            <span className="text-[10px] text-slate-400 shrink-0">{timeAgo(n.createdAt)}</span>
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed line-clamp-2">
                            {n.message}
                          </p>
                        </div>
                      </button>
                    </div>

                    {/* Action tray */}
                    <div
                      className="notif-tray absolute inset-y-0 right-0 flex items-center gap-1 pr-2 pl-1"
                      style={{ transform: isActive ? 'translateX(0)' : 'translateX(124px)' }}
                      aria-hidden={!isActive}
                    >
                      <button
                        type="button"
                        tabIndex={isActive ? 0 : -1}
                        onClick={() => {
                          void setRead(n, !n.isRead);
                          setActiveRow(null);
                        }}
                        title={n.isRead ? 'Mark as unread' : 'Mark as read'}
                        aria-label={n.isRead ? 'Mark as unread' : 'Mark as read'}
                        className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 cursor-pointer"
                      >
                        {n.isRead ? <Mail className="w-4 h-4" /> : <Check className="w-4 h-4" />}
                      </button>
                      <button
                        type="button"
                        tabIndex={isActive ? 0 : -1}
                        onClick={() => void remove(n)}
                        title="Dismiss"
                        aria-label="Dismiss notification"
                        className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        tabIndex={isActive ? 0 : -1}
                        onClick={() => setActiveRow(null)}
                        title="Close"
                        aria-label="Close actions"
                        className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Tray toggle */}
                    {!isActive && (
                      <button
                        type="button"
                        onClick={() => setActiveRow(n.id)}
                        title="Actions"
                        aria-label="Notification actions"
                        className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-white/80 dark:hover:bg-slate-800 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
                      >
                        <MoreHorizontal className="w-4 h-4" />
                      </button>
                    )}
                  </li>
                );
              })
            )}
          </ul>

          {/* Footer: push toggle + clear read */}
          <div className="px-4 py-2.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 flex items-center justify-between gap-2">
            {pushState === 'on' || pushState === 'off' ? (
              <span className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={togglePush}
                  disabled={pushBusy}
                  className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:text-[#072b53] dark:hover:text-amber-400 disabled:opacity-50 cursor-pointer"
                >
                  {pushState === 'on' ? <BellRing className="w-3.5 h-3.5 text-emerald-500" /> : <BellOff className="w-3.5 h-3.5" />}
                  {pushState === 'on' ? 'Device alerts on' : 'Get alerts on this device'}
                </button>
                {pushState === 'on' && (
                  <button
                    type="button"
                    onClick={sendTest}
                    disabled={testState === 'sending'}
                    className="text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    {testState === 'sending' ? 'Sending…' : testState === 'sent' ? 'Sent ✓' : testState === 'failed' ? 'Failed, retry' : 'Send a test'}
                  </button>
                )}
              </span>
            ) : pushState === 'unsupported' && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? (
              <span className="text-[11px] text-amber-600 dark:text-amber-400 leading-snug">
                {window.isSecureContext
                  ? 'Device alerts need a trusted https link (or the installed app)'
                  : 'Device alerts need the secure https link'}
              </span>
            ) : pushState === 'denied' || desktopPerm === 'denied' ? (
              <span className="text-[11px] text-slate-400">Alerts blocked in browser settings</span>
            ) : desktopPerm === 'default' ? (
              <button
                type="button"
                onClick={enableDesktopAlerts}
                className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:text-[#072b53] dark:hover:text-amber-400 cursor-pointer"
              >
                <BellOff className="w-3.5 h-3.5" /> Turn on desktop alerts
              </button>
            ) : desktopPerm === 'granted' ? (
              <span className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400" title="Shown while HRMS is open in a tab">
                <BellRing className="w-3.5 h-3.5 text-emerald-500" /> Desktop alerts on
              </span>
            ) : (
              <span />
            )}
            {hasRead && (
              <button
                type="button"
                onClick={clearRead}
                className="text-[11px] font-semibold text-slate-500 hover:text-rose-600 cursor-pointer"
              >
                Clear read
              </button>
            )}
          </div>
        </div>
      )}

      {/* ── "Turn on notifications?" card ─────────────────────────────── */}
      {pushAsk !== 'hidden' && !popup && !tourOpen && (
        <div
          role="dialog"
          aria-label="Turn on notifications"
          className="notif-popup push-ask fixed z-[120] top-[4.5rem] left-3 right-3 sm:left-auto sm:right-6 sm:w-[380px]"
        >
          <div className="relative overflow-hidden rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 shadow-[0_24px_60px_-15px_rgba(2,12,27,0.4)] p-4">
            {pushAsk === 'done' ? (
              <div className="flex items-center gap-3">
                <span className="w-10 h-10 rounded-full bg-emerald-50 dark:bg-emerald-500/10 ring-[6px] ring-emerald-50/60 dark:ring-emerald-500/5 text-emerald-600 flex items-center justify-center shrink-0">
                  <Check className="w-[18px] h-[18px]" />
                </span>
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">Notifications are on</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">You&apos;ll get HR updates on this device, even when HRMS is closed.</p>
                </div>
              </div>
            ) : pushAsk === 'blocked' ? (
              <div className="flex items-start gap-3 pr-5">
                <span className="w-10 h-10 rounded-full bg-amber-50 dark:bg-amber-500/10 ring-[6px] ring-amber-50/60 dark:ring-amber-500/5 text-amber-600 flex items-center justify-center shrink-0">
                  <BellOff className="w-[18px] h-[18px]" />
                </span>
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">Notifications are blocked</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                    To turn them on later, tap the icon left of the address bar → Site settings → Notifications → Allow.
                  </p>
                </div>
                <button type="button" onClick={() => setPushAsk('hidden')} aria-label="Close" className="absolute top-2 right-2 p-1 rounded-md text-slate-300 hover:text-slate-600 cursor-pointer">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <>
                <div className="flex items-start gap-3">
                  <span className="w-10 h-10 rounded-full bg-sky-50 dark:bg-sky-500/10 ring-[6px] ring-sky-50/60 dark:ring-sky-500/5 text-sky-600 flex items-center justify-center shrink-0">
                    <BellRing className="w-[18px] h-[18px]" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900 dark:text-white">Turn on notifications, {firstName}?</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                      Get leave approvals, attendance alerts and HR announcements on this device, even when HRMS is closed.
                    </p>
                  </div>
                </div>
                <div className="flex gap-2 mt-3.5">
                  <button
                    type="button"
                    onClick={snoozePushAsk}
                    className="flex-1 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    Not now
                  </button>
                  <button
                    type="button"
                    onClick={acceptPushAsk}
                    disabled={pushAsk === 'working'}
                    className="flex-1 py-2 rounded-xl bg-[#072b53] hover:bg-[#0a3a6e] text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-70"
                  >
                    <BellRing className="w-3.5 h-3.5" /> {pushAsk === 'working' ? 'Turning on…' : 'Turn on'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ── Floating card: greeting → "N new for you" → live notifications ─ */}
      {popup && !tourOpen && (
        <div
          key={popup.key}
          role="status"
          aria-live="polite"
          className="notif-popup fixed z-[120] top-[4.5rem] left-3 right-3 sm:left-auto sm:right-6 sm:w-[380px]"
        >
          <div className="relative overflow-hidden rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 shadow-[0_24px_60px_-15px_rgba(2,12,27,0.4)]">
            {popup.kind === 'greeting' && (
              <div className="flex items-center gap-3.5 p-4">
                <Avatar name={user.name} photoUrl={user.photoUrl} size={48} />
                <div className="min-w-0">
                  <p className="text-[15px] font-bold text-slate-900 dark:text-white truncate">
                    {greeting.text}, {firstName} <span aria-hidden>{greeting.emoji}</span>
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })} · Welcome
                    to MA HRMS
                  </p>
                </div>
              </div>
            )}

            {popup.kind === 'summary' && (
              <button
                type="button"
                onClick={() => {
                  setPopup(null);
                  setFilter('unread');
                  setOpen(true);
                }}
                className="w-full flex items-center gap-3.5 p-4 text-left cursor-pointer"
              >
                <div className="relative">
                  <Avatar name={user.name} photoUrl={user.photoUrl} size={44} />
                  <span className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-rose-500 text-white flex items-center justify-center ring-2 ring-white dark:ring-[#0f172a]">
                    <Bell className="w-3 h-3" />
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    {firstName}, you have {popup.count} new notification{popup.count === 1 ? '' : 's'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Tap to see what&apos;s waiting for you.</p>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>
            )}

            {popup.kind === 'notification' && (
              <button
                type="button"
                onClick={() => {
                  setPopup(null);
                  openItem(popup.item);
                }}
                className="w-full flex items-start gap-3 p-4 text-left cursor-pointer"
              >
                <FeaturedIcon tone={toneFor(popup.item.type)} type={popup.item.type} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-slate-900 dark:text-white">{popup.item.title}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">{popup.item.message}</p>
                </div>
              </button>
            )}

            <button
              type="button"
              onClick={() => setPopup(null)}
              aria-label="Close"
              className="absolute top-2 right-2 p-1 rounded-md text-slate-300 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
            <span
              className="notif-popup-timer absolute left-0 bottom-0 h-[3px] bg-[#072b53]/80 dark:bg-amber-400/80"
              style={{
                animationDuration: `${
                  popup.kind === 'greeting' ? GREETING_MS : popup.kind === 'summary' ? SUMMARY_MS : NOTIFICATION_MS
                }ms`,
              }}
            />
          </div>
        </div>
      )}

      {/* ── Detail modal ─────────────────────────────────────────────── */}
      {selected && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
          onClick={(e) => e.target === e.currentTarget && setSelected(null)}
        >
          <div className="notif-modal w-full max-w-md bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="p-5 flex items-start gap-3.5">
              <FeaturedIcon tone={toneFor(selected.type)} type={selected.type} />
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">{selected.title}</h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {new Date(selected.createdAt).toLocaleString('en-IN', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Close"
                className="p-1.5 -m-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="px-5 pb-5 text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">
              {selected.message}
            </p>
            <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  const n = selected;
                  setSelected(null);
                  void remove(n);
                }}
                className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-rose-600 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> Dismiss
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
                >
                  Close
                </button>
                {selected.link && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = selected.link!;
                      setSelected(null);
                      navigate(target);
                    }}
                    className="px-4 py-2 rounded-xl bg-[#072b53] hover:bg-[#0a3869] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    Open <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
