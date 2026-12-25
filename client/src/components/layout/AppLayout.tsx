import { toast } from 'react-toastify';
import { NotifySoundToggle } from './NotifySoundToggle';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  httpClient,
  getFailedRequestCount,
  invalidateHttpCache,
  whenRequestsIdle,
} from '../../services/httpClient';
import { PersonPhoto } from '../ui/PersonPhoto';
import { useMyPhotos } from '../../modules/attendance/components/BiometricAvatar';
import {
  LayoutDashboard,
  Users,
  Clock,
  CalendarDays,
  Receipt,
  Briefcase,
  FileCheck,
  Laptop,
  Settings,
  ScrollText,
  ChevronLeft,
  Menu,
  X,
  Bell,
  Sun,
  Moon,
  LogOut,
  UserX,
  ArrowLeftRight,
  CreditCard,
  Compass,
  Radio,
  House,
} from 'lucide-react';
import { usePullToRefresh, type RefreshOutcome } from '../../hooks/usePullToRefresh';
import { useSidebarSwipe } from '../../hooks/useSidebarSwipe';
import { useTabBadges } from './useTabBadges';
import { PullToRefreshIndicator } from './PullToRefreshIndicator';
import { checkForAppUpdate } from '../pwa/appUpdate';
import { RefreshGlow } from './RefreshGlow';
import { useAuth, ROLES, type UserRole } from '../../modules/auth';
import { useTheme } from '../../services/theme';
import { notificationsApi, type PortalNotification } from '../../services/notifications.api';
import { notifyInfo } from '../../services/toast';
import { notificationLink, notificationView } from '../../services/notificationView';
import { BrandLogo } from '../ui/BrandLogo';
import { WelcomeTour } from './WelcomeTour';
import { LogoutConfirmDialog } from '../ui/LogoutConfirmDialog';
import { InstallAppButton, useInstallReminder } from '../pwa/InstallApp';

/** Phones: how long a tapped sidebar item shows as selected before the drawer closes. */
const SIDEBAR_SELECT_MS = 180;

/** Length of the notification panel's close animation (.notif-panel-out in index.css). */
const NOTIF_PANEL_CLOSE_MS = 160;

interface NavItem {
  name: string;
  path: string;
  icon: typeof LayoutDashboard;
  permissions?: string[];
  /** Shown only to these roles, whatever permissions the user holds. */
  roles?: UserRole[];
  hideWhenPermission?: string;
  /** Not shown in a Team Lead's or HR's Employee View. */
  hideInEmployeeView?: boolean;
  /** Small label on the right; 'CURRENT_MONTH' shows this month, e.g. "Dec 26". */
  badge?: string;
}

/** This month in India time as "Dec 26" (month + two-digit year). */
function currentMonthBadge(): string {
  const parts = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    month: 'short',
    year: '2-digit',
  }).formatToParts(new Date());
  const month = parts.find((p) => p.type === 'month')?.value ?? '';
  const year = parts.find((p) => p.type === 'year')?.value ?? '';
  return `${month} ${year}`;
}

interface NavSection {
  title: string;
  items: NavItem[];
}

const NAVIGATION_SECTIONS: NavSection[] = [
  {
    title: 'Overview',
    items: [
      {
        name: 'Dashboard',
        path: '/dashboard',
        icon: LayoutDashboard,
      },
    ],
  },
  {
    title: 'People',
    items: [
      {
        name: 'Employees',
        path: '/employees',
        icon: Users,
        permissions: ['employees:manage_all', 'documents:vault_all'],
      },
      {
        name: 'Attendance',
        path: '/attendance',
        icon: Clock,
      },
      {
        name: 'Live Attendance',
        path: '/live-attendance',
        icon: Radio,
        roles: ['SUPER_ADMIN', 'HR_ADMIN', 'HR_COORDINATOR', 'TEAM_LEADER'],
        hideInEmployeeView: true,
      },
      {
        name: 'Leave',
        path: '/leave',
        icon: CalendarDays,
      },
      {
        name: 'Offboarding & NOC',
        path: '/offboarding',
        icon: UserX,
      },
      {
        name: 'Assets',
        path: '/assets',
        icon: Laptop,
        hideWhenPermission: 'assets:manage_all',
      },
      {
        name: 'My ID Card',
        path: '/my-id-card',
        icon: CreditCard,
      },
    ],
  },
  {
    title: 'Finance',
    items: [
      {
        name: 'Payroll',
        path: '/payroll',
        icon: Receipt,
        permissions: ['payroll:run', 'payroll:salary_manage'],
        badge: 'CURRENT_MONTH',
      },
      {
        name: 'Official Letters',
        path: '/official-letters',
        icon: FileCheck,
      },
    ],
  },
  {
    title: 'Operations',
    items: [
      {
        name: 'Recruitment',
        path: '/recruitment',
        icon: Briefcase,
        permissions: ['recruitment:manage_all', 'recruitment:question_bank_manage'],
      },
      {
        name: 'Release Letters',
        path: '/letters',
        icon: FileCheck,
        permissions: ['letters:release'],
      },
      {
        name: 'Assets',
        path: '/assets',
        icon: Laptop,
        permissions: ['assets:manage_all'],
      },
    ],
  },
  {
    title: 'Admin',
    items: [
      {
        name: 'Settings & Roles',
        path: '/settings',
        icon: Settings,
        permissions: ['roles:manage'],
      },
      {
        name: 'Audit Logs',
        path: '/audit-logs',
        icon: ScrollText,
        roles: ['SUPER_ADMIN'],
      },
    ],
  },
];

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/**
 * Reload the open page's data: clear the short GET cache, remount the page
 * (done by the caller), then wait for its requests and report how they went.
 */
async function waitForPageData(): Promise<RefreshOutcome> {
  const failedBefore = getFailedRequestCount();
  const settled = (async () => {
    // Pages often chain a second request after the first, so wait for two quiet moments.
    for (let i = 0; i < 2; i += 1) {
      await wait(120);
      await whenRequestsIdle();
    }
    return true;
  })();
  const inTime = await Promise.race([settled, wait(15_000).then(() => false)]);
  if (!inTime || !navigator.onLine) return 'error';
  return getFailedRequestCount() === failedBefore ? 'ok' : 'error';
}

/**
 * Home sits in the middle with two pages either side: Employees, Attendance | Home | Payroll,
 * Recruitment. Someone who can't open one of those gets the next page they can see instead;
 * if fewer than four fit, More (the full menu) takes the last spot. The header's menu button
 * always opens the full menu.
 */
const TAB_PRIORITY = ['/dashboard', '/employees', '/attendance', '/payroll', '/recruitment', '/live-attendance', '/leave', '/my-id-card', '/official-letters'];
const TAB_LABEL: Record<string, string> = {
  '/dashboard': 'Home',
  '/live-attendance': 'Live',
  '/attendance': 'Attendance',
  '/leave': 'Leave',
  '/employees': 'Employees',
  '/recruitment': 'Recruitment',
  '/my-id-card': 'ID card',
  '/payroll': 'Payroll',
  '/official-letters': 'Letters',
};

/** Home plus the three pages the bottom bar shows for this person. */
function barTabs(items: NavItem[]): { home?: NavItem; others: NavItem[] } {
  const seen = new Set<string>();
  const unique = items.filter((i) => (seen.has(i.path) ? false : (seen.add(i.path), true)));
  // Two tabs either side of Home.
  const others = TAB_PRIORITY.filter((p) => p !== '/dashboard')
    .map((p) => unique.find((i) => i.path === p))
    .filter((i): i is NavItem => !!i)
    .slice(0, 4);
  return { home: unique.find((i) => i.path === '/dashboard'), others };
}

/** Fields that bring up the on-screen keyboard. */
const TYPE_FIELD = 'textarea, [contenteditable="true"], input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="reset"], [type="range"], [type="file"], [type="color"], [type="date"], [type="month"], [type="time"])';

/** True while a text field has focus, so the bottom bar can step out of the keyboard's way. */
function useTyping(): boolean {
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const check = () => setTyping(!!(document.activeElement as Element | null)?.matches?.(TYPE_FIELD));
    // Focus moving from one field to the next fires focusout then focusin; wait a frame
    // so the bar doesn't flicker between them.
    let frame = 0;
    const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(check); };
    document.addEventListener('focusin', later);
    document.addEventListener('focusout', later);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('focusin', later);
      document.removeEventListener('focusout', later);
    };
  }, []);
  return typing;
}

/**
 * Phones and tablets: the most used pages one tap away at the bottom of the screen,
 * plus More, which opens the full menu. Hidden on desktop, where the sidebar is always there.
 */
function MobileTabBar({
  items,
  here,
  menuOpen,
  onOpen,
  onMore,
  badges,
}: {
  items: NavItem[];
  here: string;
  menuOpen: boolean;
  onOpen: (path: string) => void;
  onMore: () => void;
  /** Small counts on a tab, by path (pending approvals, things to look at). */
  badges: Record<string, number>;
}) {
  const typing = useTyping();
  const { home, others } = barTabs(items);
  if (!home || others.length < 1) return null;
  const isHere = (path: string) => here === path || here.startsWith(`${path}/`);
  const moreActive = menuOpen || ![home, ...others].some((t) => isHere(t.path));
  const cell = 'relative flex-1 min-w-0 flex flex-col items-center justify-center gap-1 pt-2.5 pb-2 text-[11.5px] font-semibold transition-colors cursor-pointer active:scale-95';
  const tab = (t: NavItem) => {
    const Icon = t.icon;
    const active = isHere(t.path) && !menuOpen;
    return (
      <button
        key={t.path}
        type="button"
        onClick={() => onOpen(t.path)}
        aria-current={active ? 'page' : undefined}
        aria-label={badges[t.path] ? `${TAB_LABEL[t.path] ?? t.name}, ${badges[t.path]} to look at` : undefined}
        className={`${cell} ${active ? 'text-[#072b53] dark:text-amber-300' : 'text-slate-500 dark:text-slate-400'}`}
      >
        {active && <span aria-hidden className="tab-pip absolute top-0 h-1 w-10 rounded-b-full bg-amber-400" />}
        <span className={`relative grid place-items-center h-9 w-14 rounded-full transition-colors ${active ? 'bg-[#072b53]/10 dark:bg-amber-400/15' : ''}`}>
          <Icon className="w-[23px] h-[23px]" />
          {!!badges[t.path] && (
            <span className="absolute -top-1 right-1.5 min-w-[20px] h-5 px-1 grid place-items-center rounded-full bg-rose-500 text-white text-[10.5px] font-bold leading-none ring-2 ring-white dark:ring-[#0f172a] tabular-nums">
              {badges[t.path] > 99 ? '99+' : badges[t.path]}
            </span>
          )}
        </span>
        <span className="max-w-full truncate tracking-[-0.01em]">{TAB_LABEL[t.path] ?? t.name}</span>
      </button>
    );
  };
  const homeActive = isHere(home.path) && !menuOpen;
  return (
    <nav
      aria-label="Main pages"
      inert={typing}
      className={`lg:hidden fixed inset-x-0 bottom-0 z-30 transition-transform duration-200 ease-out ${typing ? 'translate-y-full' : ''} border-t border-slate-200/80 dark:border-slate-800 bg-white/95 dark:bg-[#0f172a]/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_-8px_rgb(15_23_42/0.18)]`}
    >
      <div className="mx-auto flex max-w-lg items-end">
        {others.slice(0, 2).map(tab)}
        {/* Home in the middle: a raised round button that sits a little above the bar. */}
        <button
          type="button"
          onClick={() => onOpen(home.path)}
          aria-current={homeActive ? 'page' : undefined}
          aria-label="Home"
          className="relative flex-1 min-w-0 flex flex-col items-center justify-end gap-1 pb-2 text-[11.5px] font-semibold cursor-pointer active:scale-95 transition-transform"
        >
          <span
            className={`-mt-6 grid place-items-center h-[60px] w-[60px] rounded-full ring-4 ring-white dark:ring-[#0f172a] shadow-[0_6px_16px_-4px_rgb(7_43_83/0.55)] transition-colors ${
              homeActive ? 'bg-gradient-to-br from-[#0d4a8a] to-[#072b53] text-amber-300' : 'bg-[#072b53] text-white dark:bg-slate-700'
            }`}
          >
            <House className="w-7 h-7" />
          </span>
          <span className={homeActive ? 'text-[#072b53] dark:text-amber-300' : 'text-slate-500 dark:text-slate-400'}>Home</span>
        </button>
        {others.slice(2).map(tab)}
        {others.length < 4 && <button
          type="button"
          onClick={onMore}
          aria-label="More pages"
          className={`${cell} ${moreActive ? 'text-[#072b53] dark:text-amber-300' : 'text-slate-500 dark:text-slate-400'}`}
        >
          {moreActive && !menuOpen && <span aria-hidden className="tab-pip absolute top-0 h-1 w-10 rounded-b-full bg-amber-400" />}
          <span className={`grid place-items-center h-9 w-14 rounded-full ${moreActive ? 'bg-[#072b53]/10 dark:bg-amber-400/15' : ''}`}>
            <Menu className="w-[23px] h-[23px]" />
          </span>
          <span>More</span>
        </button>}
      </div>
    </nav>
  );
}

export function AppLayout({ children }: { children: ReactNode }) {
  const {
    user,
    hasPermission,
    employeeMode,
    canSwitchToEmployeeMode,
    toggleEmployeeMode,
  } = useAuth();
  const { isDark, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  // Phones/tablets: the tapped sidebar item lights up first, then the drawer
  // slides shut and the page opens (instead of the page snapping in underneath).
  const [pendingPath, setPendingPath] = useState<string | null>(null);
  const navTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(navTimer.current), []);
  useEffect(() => setPendingPath(null), [location.pathname]);
  // Sidebar highlight: the old item's highlight retracts (right to left), then the new one wipes in.
  const activeNavPath =
    NAVIGATION_SECTIONS.flatMap((sec) => sec.items).find((item) => {
      const here = pendingPath ?? location.pathname;
      return here === item.path || here.startsWith(`${item.path}/`);
    })?.path ?? null;
  const lastActive = useRef(activeNavPath);
  const [leavingPath, setLeavingPath] = useState<string | null>(null);
  useEffect(() => {
    if (lastActive.current === activeNavPath) return;
    setLeavingPath(lastActive.current);
    lastActive.current = activeNavPath;
    const t = window.setTimeout(() => setLeavingPath(null), 260);
    return () => window.clearTimeout(t);
  }, [activeNavPath]);
  /** Whether a menu page shows for this person (the sidebar and the phone bottom bar both use it). */
  const navItemVisible = (item: NavItem): boolean => {
    if (!user) return false;
    if (user.isOffboardedGraceAccess) {
      return item.path === '/official-letters';
    }
    if (item.roles && !item.roles.includes(user.role)) {
      return false;
    }
    if (item.hideInEmployeeView && employeeMode) {
      return false;
    }
    if (
      (user.role === 'SUPER_ADMIN' ||
        user.role === 'HR_ADMIN' ||
        user.role === 'HR_COORDINATOR' ||
        user.role === 'TEAM_LEADER') &&
      !employeeMode
    ) {
      if (item.path === '/official-letters' || item.path === '/my-id-card') {
        return false;
      }
      if (user.role === 'TEAM_LEADER' && item.path === '/recruitment') {
        return true;
      }
    }
    if (item.hideWhenPermission && hasPermission(item.hideWhenPermission)) {
      return false;
    }
    return (
      !item.permissions ||
      item.permissions.length === 0 ||
      item.permissions.some((perm) => hasPermission(perm))
    );
  };

  const openFromSidebar = (path: string) => {
    window.clearTimeout(navTimer.current);
    if (!mobileOpen || window.matchMedia('(min-width: 1024px)').matches) {
      navigate(path);
      setMobileOpen(false);
      return;
    }
    setPendingPath(path);
    navTimer.current = window.setTimeout(() => {
      setMobileOpen(false);
      navigate(path);
    }, SIDEBAR_SELECT_MS);
  };
  useSidebarSwipe(mobileOpen, setMobileOpen);
  const tabItems = NAVIGATION_SECTIONS.flatMap((sec) => sec.items).filter(navItemVisible);
  const tabBadges = useTabBadges(user?.role, barTabs(tabItems).others.map((t) => t.path));
  const [collapsed, setCollapsed] = useState(false);
  const [logoutModalOpen, setLogoutModalOpen] = useState(false);
  useInstallReminder(user?.id);
  const [notifOpen, setNotifOpen] = useState(false);
  // Tapping a notification pop-up opens the bell's panel.
  const openNotifPanel = useCallback(() => setNotifOpen(true), []);
  // Keep the panel mounted while its close animation plays.
  const [notifMounted, setNotifMounted] = useState(false);
  useEffect(() => {
    if (notifOpen) {
      setNotifMounted(true);
      // The panel lists them anyway; pop-ups now sit just under the header and would cover it.
      toast.dismiss();
      return;
    }
    const t = window.setTimeout(() => setNotifMounted(false), NOTIF_PANEL_CLOSE_MS);
    return () => window.clearTimeout(t);
  }, [notifOpen]);
  const [tourSignal, setTourSignal] = useState(0);
  const [selectedNotif, setSelectedNotif] = useState<PortalNotification | null>(null);
  const [notifications, setNotifications] = useState<PortalNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);

  /**
   * Opens a notification's page in the view it belongs to: someone who can switch
   * views sees their own leave / payslip / etc. in Employee View, and work to approve
   * or handle in their own (Team Lead / HR) view.
   */
  const openNotification = (n: PortalNotification) => {
    if (!n.link) return;
    const view = notificationView(n.type);
    if (canSwitchToEmployeeMode && view) {
      const wantsEmployeeView = view === 'EMPLOYEE';
      if (wantsEmployeeView !== employeeMode) toggleEmployeeMode();
    }
    // The state makes every click a new navigation, even to the page and address already
    // open, so the page applies the link's tab again (pages read it on each navigation).
    navigate(notificationLink(n.type, n.link), { state: { fromNotification: Date.now() } });
  };
  const notifRef = useRef<HTMLDivElement>(null);
  const seenNotifIdsRef = useRef<Set<string> | null>(null);
  // Pull-to-refresh: bumping the key remounts the page, so it loads its data again.
  const mainRef = useRef<HTMLElement>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const refreshCurrentPage = () => {
    invalidateHttpCache();
    checkForAppUpdate();
    setRefreshKey((k) => k + 1);
    return waitForPageData();
  };
  const { phase: pullPhase, armed: pullArmed } = usePullToRefresh(
    mainRef,
    refreshCurrentPage,
    Boolean(user),
  );


  useEffect(() => {
    if (!user) return;
    let active = true;
    const fetchNotifications = async () => {
      try {
        const res = await notificationsApi.list();
        if (!active) return;
        const items = res.items || [];
        if (seenNotifIdsRef.current === null) {
          seenNotifIdsRef.current = new Set(items.map((n) => n.id));
          const initialUnread = items.filter((n) => !n.isRead);
          if (initialUnread.length === 1) {
            notifyInfo(initialUnread[0].message, initialUnread[0].title, {
              onClick: openNotifPanel,
              toastId: `notif-${initialUnread[0].id}`,
            });
          } else if (initialUnread.length > 1) {
            notifyInfo(`Latest: ${initialUnread[0].title}`, `${initialUnread.length} unread notifications`, {
              onClick: openNotifPanel,
              toastId: 'notif-unread-summary',
            });
          }
        } else {
          const freshUnread = items.filter(
            (n) => !n.isRead && !seenNotifIdsRef.current?.has(n.id),
          );
          if (freshUnread.length > 0) {
            freshUnread.forEach((n) => seenNotifIdsRef.current?.add(n.id));
            notifyInfo(freshUnread[0].message, freshUnread[0].title, {
              onClick: openNotifPanel,
              toastId: `notif-${freshUnread[0].id}`,
            });
            window.dispatchEvent(new CustomEvent('hrms:new-notification'));
          }
        }
        setNotifications(items);
        setUnreadCount(res.unreadCount || 0);
      } catch {
        // non-blocking
      }
    };
    void fetchNotifications();
    const timer = setInterval(fetchNotifications, 30000);
    window.addEventListener('focus', fetchNotifications);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('focus', fetchNotifications);
    };
  }, [user]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  if (!user) return null;
  const roleConfig = ROLES[user.role] || { title: user.role, scope: 'Global' };

  const currentNavItem = NAVIGATION_SECTIONS.flatMap((s) => s.items).find(
    (item) => item.path === location.pathname || location.pathname.startsWith(`${item.path}/`),
  );
  const currentPageTitle = currentNavItem?.name ?? `${roleConfig.title} Portal`;

  // Show the person's real job title under their name (same as the induction
  // sidebar), falling back to the role label when no job title is set.
  const [jobTitle, setJobTitle] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    httpClient
      .get<{ jobTitle?: string; employee?: { jobTitle?: string } }>('/employees/me')
      .then((data) => {
        if (active) setJobTitle(data?.jobTitle || data?.employee?.jobTitle || null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user.id]);

  const myPhotos = useMyPhotos();

  return (
    <div className="h-dvh w-full overflow-hidden bg-[#f4f6fa] dark:bg-[#091020] text-slate-800 dark:text-slate-100 flex font-sans antialiased">
      {/* Mobile Backdrop */}
      {mobileOpen && (
        <div
          onClick={() => setMobileOpen(false)}
          className="fixed inset-0 z-30 bg-slate-950/50 backdrop-blur-[1px] lg:hidden"
        />
      )}

      {/* ====================================================
          SIDEBAR - Fixed height, never scrolls (sizes fit the screen)
          ==================================================== */}
      <aside
        className={`app-sidebar fixed inset-y-0 left-0 lg:static h-dvh bg-white dark:bg-[#0f172a] border-r border-slate-200/80 dark:border-slate-800/80 flex flex-col transition-all duration-300 z-40 shrink-0 overflow-hidden shadow-lg lg:shadow-none ${mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
          } ${collapsed ? 'w-[68px]' : 'w-[280px] lg:w-[244px]'}`}
      >
        {/* Brand Header (Non-scrolling - Click to expand when collapsed) */}
        <div
          onClick={collapsed ? () => setCollapsed(false) : undefined}
          className={`app-topbar-h px-3.5 border-b border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2 shrink-0 ${collapsed ? 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors' : ''
            }`}
          title={collapsed ? 'Click to expand sidebar' : undefined}
        >
          {/* Badge style: the tall HRMS lockup does not fit beside the collapse arrow. */}
          <BrandLogo size={collapsed ? 'md' : 'sm'} collapsed={collapsed} showSubtitle={true} badge />
          {!collapsed && (
            <button
              onClick={() => setCollapsed(true)}
              className="hidden lg:inline-flex shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
              title="Collapse Sidebar"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          )}
          {/* Phones and tablets: the same collapse arrow as on computers; it slides the menu away. */}
          <button
            onClick={() => setMobileOpen(false)}
            className="lg:hidden shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-90 transition cursor-pointer"
            aria-label="Collapse menu"
            title="Collapse menu"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        </div>

        {/* Categorized Navigation: no scrolling, every item always visible */}
        <nav data-tour="menu" className={`sidebar-nav flex-1 overflow-x-hidden ${collapsed ? 'px-2.5' : 'px-3'}`}>
          {NAVIGATION_SECTIONS.map((section) => {
            const visibleItems = section.items.filter(navItemVisible);
            if (visibleItems.length === 0) return null;

            return (
              <div key={section.title} className="sidebar-section">
                <div className="sidebar-section-gap" aria-hidden="true" />
                {!collapsed && (
                  <div className="sidebar-section-title px-3 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                    {section.title}
                  </div>
                )}
                {visibleItems.map((item) => {
                  const Icon = item.icon;
                  const here = pendingPath ?? location.pathname;
                  const active = here === item.path || here.startsWith(`${item.path}/`);
                  const badge =
                    item.badge === 'CURRENT_MONTH' ? currentMonthBadge() : item.badge;

                  return (
                    <button
                      key={item.path}
                      data-tour={item.path}
                      onClick={() => openFromSidebar(item.path)}
                      title={collapsed ? item.name : undefined}
                      aria-current={active ? 'page' : undefined}
                      className={`sidebar-item relative w-full flex items-center ${collapsed ? 'justify-center px-0' : 'justify-between px-3'} rounded-lg text-[13px] transition-colors duration-150 cursor-pointer ${active
                          ? 'text-white font-bold'
                          : 'font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                        }`}
                    >
                      {/* The navy highlight is its own layer: it wipes in on the new item and retracts on the old one. */}
                      {(active || leavingPath === item.path) && (
                        <span
                          aria-hidden
                          className={`${active ? 'sidebar-wipe-in' : 'sidebar-wipe-out'} absolute inset-0 rounded-lg bg-gradient-to-r from-[#072b53] to-[#0f3d75] dark:from-[#1e3a8a] dark:to-[#1d4ed8] shadow-sm border-l-4 border-amber-400`}
                        />
                      )}
                      <div className="relative flex items-center gap-2.5 truncate">
                        <Icon
                          className={`w-4 h-4 shrink-0 ${active ? 'text-amber-300' : 'text-slate-400 dark:text-slate-500'
                            }`}
                        />
                        {!collapsed && <span className="truncate">{item.name}</span>}
                      </div>

                      {!collapsed && badge && (
                        <span
                          className={`relative text-[10.5px] font-semibold px-1.5 py-0.5 rounded-md ${active
                              ? 'bg-white/20 text-white'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                            }`}
                        >
                          {badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        {/* Sidebar Footer with User Profile & Logout (Pinned to Bottom) */}
        <div className="sidebar-footer shrink-0 flex flex-col border-t border-slate-100 dark:border-slate-800 bg-white dark:bg-[#0f172a]">
          <InstallAppButton variant="sidebar" collapsed={collapsed} onOpen={() => setMobileOpen(false)} />
          {canSwitchToEmployeeMode && (
            <button
              type="button"
              data-tour="employee-mode"
              onClick={() => {
                toggleEmployeeMode();
                // Pages like /official-letters look different (or don't exist) in
                // each view, so always land on the matching dashboard.
                navigate('/dashboard');
                setMobileOpen(false);
              }}
              title={
                employeeMode
                  ? `Switch back to ${roleConfig.title}`
                  : `Switch to Employee (${user.employeeId ?? 'Self'})`
              }
              className={`w-full flex items-center ${
                collapsed ? 'justify-center px-2' : 'justify-between px-3'
              } py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                employeeMode
                  ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                  : 'bg-[#072b53]/5 text-[#072b53] border-[#072b53]/15 hover:bg-[#072b53]/10 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700'
              }`}
            >
              <span className="inline-flex items-center gap-2 truncate">
                <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                {!collapsed && (
                  <span className="truncate">
                    {employeeMode
                      ? `Back to ${roleConfig.title}`
                      : `Employee View (${user.employeeId ?? 'Self'})`}
                  </span>
                )}
              </span>
            </button>
          )}

          <div
            className={`sidebar-profile rounded-lg flex items-center hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors ${collapsed ? 'justify-center' : 'gap-2.5'
              }`}
          >
            <div title={user.name} className="shrink-0">
              <PersonPhoto
                name={user.name || 'MA'}
                sources={[myPhotos.idPhotoUrl, myPhotos.biometricPhotoUrl]}
                className="w-8 h-8 rounded-full text-[11px] font-semibold ring-1 ring-slate-200 dark:ring-slate-700"
                initialsClassName="bg-gradient-to-tr from-[#072b53] to-[#1e40af] text-white"
              />
            </div>

            {!collapsed && (
              <>
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-semibold text-slate-900 dark:text-white truncate leading-tight">
                    {user.name}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium truncate mt-0.5">
                    {employeeMode ? jobTitle || 'Employee' : jobTitle || roleConfig.title}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setLogoutModalOpen(true)}
                  title="Logout"
                  aria-label="Logout"
                  data-tour="logout"
                  className="p-2 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer shrink-0"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </>
            )}
          </div>

          {collapsed && (
            <button
              type="button"
              onClick={() => setLogoutModalOpen(true)}
              title="Logout"
              aria-label="Logout"
              data-tour="logout"
              className="w-full flex items-center justify-center py-2 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg transition-all cursor-pointer"
            >
              <LogOut className="w-[17px] h-[17px] text-rose-500 shrink-0" />
            </button>
          )}
        </div>
      </aside>

      {/* ====================================================
          MAIN WORKSPACE (Fixed height with Independent Scroll)
          ==================================================== */}
      <div className="flex-1 h-dvh flex flex-col min-w-0 overflow-hidden">

        {/* While the notification panel is open: dim and slightly blur the page
            behind it. Both sit above anything a page layers itself (table headings, calendar
            cells: up to z-30) and below the sidebar (z-40); the header stays sharp on top. A tap here closes the
            panel through the outside-click handler. */}
        {notifMounted && (
          <div
            aria-hidden
            className={`notif-backdrop ${notifOpen ? 'notif-backdrop--in' : 'notif-backdrop--out'} fixed inset-0 z-[35]`}
          />
        )}

        {/* Top Navbar Header (Non-scrolling) */}
        {/* Phones/tablets: a tap on the header's empty space or the page title opens the
            sidebar too (its buttons keep their own actions). */}
        <header
          onClick={(e) => {
            if (window.matchMedia('(min-width: 1024px)').matches) return;
            if ((e.target as HTMLElement).closest('button, a, input, [data-notif-root]')) return;
            setMobileOpen(true);
          }}
          className={`app-topbar-h app-topbar ${notifOpen ? 'topbar--notif-open' : ''} bg-white/95 dark:bg-[#0f172a]/95 backdrop-blur-xs border-b border-slate-200/80 dark:border-slate-800/80 px-4 sm:px-6 lg:px-8 flex items-center justify-between shrink-0 ${notifMounted ? 'z-[36]' : 'z-10'} shadow-2xs transition-colors duration-200`}>
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              data-tour="menu-button"
              className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Open Navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <span className="hidden sm:inline text-[11px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500">
              HRMS
            </span>
            <span className="hidden sm:inline text-slate-300 dark:text-slate-600">/</span>
            <span data-tour="page-title" className="app-topbar-title text-sm sm:text-[15px] font-bold text-slate-900 dark:text-slate-100 truncate">
              <span key={currentPageTitle} className="title-swap max-w-full truncate align-bottom">{currentPageTitle}</span>
            </span>
            <span className="hidden md:inline-block ml-2 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 dark:bg-blue-950/60 text-[#072b53] dark:text-blue-300 border border-blue-200/70 dark:border-blue-800/60">
              {/* In Employee View, show the employee role and scope the pages are using. */}
              {employeeMode ? ROLES.EMPLOYEE.title : roleConfig.title} &bull;{' '}
              {employeeMode ? ROLES.EMPLOYEE.scope : roleConfig.scope} Scope
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="hidden xl:inline-flex items-center px-3 py-1 rounded-full text-[11px] font-semibold bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700">
              {new Date().toLocaleDateString('en-IN', {
                weekday: 'short',
                day: '2-digit',
                month: 'short',
                year: 'numeric',
              })}
            </span>

            {/* Starts the portal tour for the signed-in role */}
            <button
              type="button"
              data-tour="tour-button"
              onClick={() => setTourSignal((n) => n + 1)}
              className={`${user?.role === 'SUPER_ADMIN' ? 'hidden' : 'flex'} items-center gap-1.5 p-2 lg:px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer shadow-2xs`}
              title="Take a tour of the portal"
              aria-label="Take a tour of the portal"
            >
              <Compass className="w-4 h-4" />
              <span className="hidden lg:inline text-xs font-semibold">Tour</span>
            </button>

            {/* Light / Dark Mode Toggle */}
            <button
              onClick={toggleTheme}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer shadow-2xs"
              title={isDark ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
              aria-label="Toggle Theme"
            >
              {isDark ? (
                <Sun className="w-4 h-4 text-amber-400" />
              ) : (
                <Moon className="w-4 h-4 text-slate-600" />
              )}
            </button>

            {/* Notification Bell */}
            <div ref={notifRef} data-notif-root className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((prev) => !prev)}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition relative cursor-pointer"
                title="Notifications"
                data-tour="bell"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center ring-2 ring-white dark:ring-slate-900">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              {notifMounted && (
                <div
                  className={`${notifOpen ? 'notif-panel-in' : 'notif-panel-out pointer-events-none'} absolute right-0 mt-2 w-[calc(100vw-2rem)] max-w-sm sm:w-96 bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 rounded-lg shadow-2xl z-50 overflow-hidden`}
                >
                  <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                        Notifications
                      </h4>
                      <p className="text-[10px] text-slate-400">
                        {unreadCount} unread
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                    <NotifySoundToggle />
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={async () => {
                          await notificationsApi.markAllRead();
                          setUnreadCount(0);
                          setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
                        }}
                        className="text-[11px] font-semibold text-[#072b53] dark:text-amber-400 hover:underline cursor-pointer"
                      >
                        Mark all read
                      </button>
                    )}
                    </div>
                  </div>

                  <div className="notif-list max-h-[62dvh] sm:max-h-80 overflow-y-auto overscroll-contain divide-y divide-slate-100 dark:divide-slate-800">
                    {notifications.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-400">
                        No notifications yet.
                      </div>
                    ) : (
                      notifications.map((n, i) => (
                        <button
                          key={n.id}
                          type="button"
                          style={{ '--i': Math.min(i, 7) } as CSSProperties}
                          onClick={async () => {
                            if (!n.isRead) {
                              await notificationsApi.markRead(n.id);
                              setUnreadCount((c) => Math.max(0, c - 1));
                              setNotifications((prev) =>
                                prev.map((item) =>
                                  item.id === n.id ? { ...item, isRead: true } : item,
                                ),
                              );
                            }
                            setNotifOpen(false);
                            // With a link, open the page (and the item) straight away; otherwise show the message.
                            if (n.link) openNotification(n);
                            else setSelectedNotif({ ...n, isRead: true });
                          }}
                          className={`notif-item w-full text-left px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition cursor-pointer ${
                            !n.isRead ? 'bg-amber-50/40 dark:bg-amber-500/5' : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-xs font-bold text-slate-900 dark:text-white">
                              {n.title}
                            </span>
                            {!n.isRead && (
                              <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0 mt-1" />
                            )}
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">
                            {n.message}
                          </p>
                          <p className="text-[10px] text-slate-400 mt-1">
                            {new Date(n.createdAt).toLocaleString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Page Content View (Independent Scroll & Zero Horizontal Scroll) */}
        <main
          ref={mainRef}
          className="relative flex-1 overflow-y-auto overflow-x-hidden p-2 sm:p-3 lg:p-4 max-lg:pb-[calc(5.75rem+env(safe-area-inset-bottom))] min-w-0 max-w-full"
        >
          <PullToRefreshIndicator phase={pullPhase} armed={pullArmed} />
          <RefreshGlow active={pullPhase === 'refreshing'} />
          {/* Moves the whole page down with the finger (the hook writes --ptr-pull
              each frame, so React does not re-render while it moves) and blurs it
              while the refresh runs. Nothing is applied at rest, so position: fixed
              popups inside pages keep using the screen. */}
          {/* min-h-full, not h-full: a long page makes these grow, so the main area's
              bottom padding comes after the last card instead of under it. */}
          <div
            className="min-h-full transition-[filter,opacity] duration-300 ease-out"
            style={
              pullPhase !== 'idle'
                ? {
                    transform: 'translate3d(0, var(--ptr-pull, 0px), 0)',
                    filter: pullPhase === 'refreshing' ? 'blur(3px)' : 'blur(0px)',
                    opacity: pullPhase === 'refreshing' ? 0.6 : 1,
                    willChange: 'transform, filter',
                  }
                : undefined
            }
          >
            {/* The enter animation runs on page changes only; a refresh remounts
                the inner div without replaying it. */}
            <div key={location.pathname} className="animate-page-enter min-h-full">
              <div key={refreshKey} className="min-h-full">
                {children}
              </div>
            </div>
          </div>
        </main>
        {user && <MobileTabBar
          items={tabItems}
          here={pendingPath ?? location.pathname}
          menuOpen={mobileOpen}
          onOpen={(path) => navigate(path)}
          onMore={() => setMobileOpen(true)}
          badges={tabBadges}
        />}
      </div>

      {/* Notification Message Modal */}
      {selectedNotif && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50/70 dark:bg-slate-900/50">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-[#072b53] text-amber-400 flex items-center justify-center shrink-0">
                  <Bell className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    {selectedNotif.title}
                  </h3>
                  <p className="text-[10px] text-slate-400">
                    {new Date(selectedNotif.createdAt).toLocaleString('en-IN', {
                      day: '2-digit',
                      month: 'short',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNotif(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                {selectedNotif.message}
              </p>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setSelectedNotif(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Close
                </button>
                {selectedNotif.link && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedNotif;
                      setSelectedNotif(null);
                      openNotification(target);
                    }}
                    className="px-4 py-2 rounded-lg bg-[#072b53] hover:bg-[#0a3869] text-white text-xs font-bold cursor-pointer"
                  >
                    Open Module
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Logout Confirmation Modal */}
      {user && (
        <WelcomeTour
          userId={user.id}
          firstName={user.name.split(' ')[0]}
          role={employeeMode ? 'EMPLOYEE' : user.role}
          roleTitle={employeeMode ? ROLES.EMPLOYEE.title : ROLES[user.role].title}
          startSignal={tourSignal}
        />
      )}

      <LogoutConfirmDialog open={logoutModalOpen} onClose={() => setLogoutModalOpen(false)} />
    </div>
  );
}
