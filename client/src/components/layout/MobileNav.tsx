import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { ArrowLeftRight, LogOut, Menu, X } from 'lucide-react';
import { PersonPhoto } from '../ui/PersonPhoto';
import { InstallAppButton } from '../pwa/InstallApp';
import type { NavItem, NavSection } from './AppLayout';

/** Pages that get a place in the bottom bar: the first four this person can open. The rest are in Menu. */
const TAB_PRIORITY = [
  '/dashboard',
  '/employees',
  '/attendance',
  '/leave',
  '/live-attendance',
  '/my-id-card',
  '/official-letters',
];
const TAB_COUNT = 4;
/** Shorter names where the menu's name does not fit under an icon. */
const TAB_LABEL: Record<string, string> = {
  '/dashboard': 'Home',
  '/live-attendance': 'Live',
  '/my-id-card': 'ID Card',
  '/official-letters': 'Letters',
};

const TAB = 'flex w-full flex-col items-center gap-1 py-2 transition-colors cursor-pointer';
const TAB_IDLE = 'text-slate-500 dark:text-slate-400';
// The icon sits above the sliding pill; the pill (not a per-button background) shows the active tab.
const TAB_ICON = 'relative z-10 grid h-8 w-12 place-items-center rounded-full transition-colors';

interface MobileNavProps {
  /** Only the sections and pages this person can open. */
  sections: NavSection[];
  isActive: (path: string) => boolean;
  onOpen: (path: string) => void;
  profile: { name: string; subtitle: string; photos: (string | null | undefined)[] };
  /** Switches between the person's own view and Employee View; null when they have only one view. */
  viewSwitch: { label: string; employeeMode: boolean; onSwitch: () => void } | null;
  onLogout: () => void;
}

/**
 * Phones and tablets: main pages in a bar at the bottom, plus Menu, a sheet with every page.
 * It takes the sidebar's place below 1024px. The bar is part of the layout (not floating), so
 * the page above it ends where the bar starts and nothing is hidden behind it.
 */
export function MobileNav({ sections, isActive, onOpen, profile, viewSwitch, onLogout }: MobileNavProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const items = sections.flatMap((s) => s.items);
  const tabs = TAB_PRIORITY.map((path) => items.find((i) => i.path === path))
    .filter((i): i is NavItem => !!i)
    .slice(0, TAB_COUNT);
  // The sliding active pill: one indicator that moves to the selected tab, instead of the
  // highlight blinking on/off per button. Menu is the last slot and is never "active".
  const slotCount = tabs.length + 1;
  const activeIndex = tabs.findIndex((i) => isActive(i.path));

  return (
    <>
      <nav
        aria-label="Main pages"
        className="mobile-nav lg:hidden relative z-30 shrink-0 border-t border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0f172a] pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_20px_-8px_rgba(2,12,27,0.12)]"
      >
        <ul className="relative mx-auto flex max-w-lg">
          {activeIndex >= 0 && (
            <span
              aria-hidden
              className="mobile-nav-pill"
              style={{ left: `calc(${activeIndex + 0.5} * 100% / ${slotCount})` }}
            />
          )}
          {tabs.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.path);
            return (
              <li key={item.path} className="min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => onOpen(item.path)}
                  aria-current={active ? 'page' : undefined}
                  className={`${TAB} ${active ? 'text-[#072b53] dark:text-amber-300' : TAB_IDLE}`}
                >
                  <span className={`${TAB_ICON} ${active ? 'text-amber-400' : ''}`}>
                    <Icon className="w-[22px] h-[22px]" aria-hidden />
                  </span>
                  <span className="max-w-full truncate text-[0.7rem] font-bold">
                    {TAB_LABEL[item.path] ?? item.name}
                  </span>
                </button>
              </li>
            );
          })}
          <li className="min-w-0 flex-1">
            <button
              type="button"
              data-tour="menu-button"
              onClick={() => setMenuOpen(true)}
              aria-expanded={menuOpen}
              aria-haspopup="dialog"
              className={`${TAB} ${TAB_IDLE}`}
            >
              <span className={TAB_ICON}>
                <Menu className="w-[22px] h-[22px]" aria-hidden />
              </span>
              <span className="text-[0.7rem] font-bold">Menu</span>
            </button>
          </li>
        </ul>
      </nav>

      {menuOpen && (
        <MenuSheet
          sections={sections}
          isActive={isActive}
          onOpen={onOpen}
          profile={profile}
          viewSwitch={viewSwitch}
          onLogout={onLogout}
          onClose={() => setMenuOpen(false)}
        />
      )}
    </>
  );
}

/** Slides up from the bottom: who is signed in, every page by section, and sign out. */
function MenuSheet({
  sections,
  isActive,
  onOpen,
  profile,
  viewSwitch,
  onLogout,
  onClose,
}: MobileNavProps & { onClose: () => void }) {
  // Close with a slide-down: keep the sheet mounted through the exit animation, then unmount.
  const [closing, setClosing] = useState(false);
  // How far the sheet is dragged down by a finger (px), and whether a drag is in progress.
  const [dragY, setDragY] = useState(0);
  const sheetRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ startY: number; active: boolean }>({ startY: 0, active: false });

  const requestClose = useCallback(() => setClosing(true), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && requestClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [requestClose]);

  // Once the slide-down finishes, actually unmount. A timeout backs up transitionend.
  useEffect(() => {
    if (!closing) return;
    const t = window.setTimeout(onClose, 300);
    return () => window.clearTimeout(t);
  }, [closing, onClose]);

  const onTouchStart = (e: React.TouchEvent) => {
    // Only start a dismiss drag from the top of the sheet, so scrolling the list still works.
    if ((sheetRef.current?.scrollTop ?? 0) > 0) return;
    dragRef.current = { startY: e.touches[0].clientY, active: true };
  };
  const onTouchMove = (e: React.TouchEvent) => {
    if (!dragRef.current.active) return;
    const dy = e.touches[0].clientY - dragRef.current.startY;
    // Downward only; a little resistance so it doesn't feel loose.
    setDragY(dy > 0 ? dy : 0);
  };
  const onTouchEnd = () => {
    if (!dragRef.current.active) return;
    dragRef.current.active = false;
    if (dragY > 90) requestClose();
    else setDragY(0); // snap back up
  };

  const dragging = dragRef.current.active;
  // Closing is driven by the menuSheetDown keyframe (starts from where a drag left it); a live
  // drag uses the inline transform; otherwise no inline transform so the open animation plays.
  const sheetStyle: CSSProperties = closing
    ? ({ ['--sheet-from' as string]: `${dragY}px` } as CSSProperties)
    : dragY > 0
      ? { transform: `translateY(${dragY}px)`, transition: dragging ? 'none' : 'transform 0.25s ease-out' }
      : {};
  const sheetStateClass = closing ? 'menu-sheet--closing' : dragY > 0 ? 'menu-sheet--interacting' : '';

  return (
    <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
      <div
        aria-hidden
        onClick={requestClose}
        className={`menu-sheet-backdrop absolute inset-0 bg-slate-950/50 backdrop-blur-[1px] ${closing ? 'menu-sheet-backdrop--closing' : ''}`}
      />
      <div
        ref={sheetRef}
        style={sheetStyle}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        className={`menu-sheet absolute inset-x-0 bottom-0 mx-auto max-h-[85dvh] max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl bg-white dark:bg-[#0f172a] px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl ${sheetStateClass}`}
      >
        <div aria-hidden className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-200 dark:bg-slate-700" />

        <div className="flex items-center gap-3 rounded-2xl bg-gradient-to-br from-[#0d4a8a] via-[#072b53] to-[#041c38] p-4 text-white">
          <PersonPhoto
            name={profile.name || 'MA'}
            sources={profile.photos}
            className="w-11 h-11 shrink-0 rounded-xl text-sm font-black ring-1 ring-amber-400/40"
            initialsClassName="bg-white/10 text-amber-300"
          />
          <div className="min-w-0 flex-1">
            <p className="truncate font-bold">{profile.name}</p>
            <p className="truncate text-xs text-slate-300">{profile.subtitle}</p>
          </div>
          <button
            type="button"
            autoFocus
            onClick={requestClose}
            aria-label="Close menu"
            className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden />
          </button>
        </div>

        {sections.map((section) => (
          <div key={section.title} className="mt-5">
            <p className="mb-2 px-1 text-[10.5px] font-bold uppercase tracking-[0.12em] text-slate-400 dark:text-slate-500">
              {section.title}
            </p>
            <ul className="grid grid-cols-3 gap-2">
              {section.items.map((item) => {
                const Icon = item.icon;
                const active = isActive(item.path);
                return (
                  <li key={item.path}>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpen(item.path);
                      }}
                      aria-current={active ? 'page' : undefined}
                      className={`flex h-full w-full flex-col items-center gap-1.5 rounded-2xl border px-2 py-3 text-center transition cursor-pointer ${
                        active
                          ? 'border-[#072b53] bg-[#072b53] text-white shadow-md shadow-[#072b53]/25 dark:border-[#1e3a8a] dark:bg-[#1e3a8a]'
                          : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200'
                      }`}
                    >
                      <Icon
                        className={`w-[22px] h-[22px] ${active ? 'text-amber-300' : 'text-[#072b53] dark:text-slate-300'}`}
                        aria-hidden
                      />
                      <span className="text-xs font-bold leading-tight">{item.name}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}

        {viewSwitch && (
          <button
            type="button"
            onClick={() => {
              onClose();
              viewSwitch.onSwitch();
            }}
            className={`mt-5 flex w-full items-center justify-center gap-2 rounded-xl border py-3 text-sm font-bold transition-colors cursor-pointer ${
              viewSwitch.employeeMode
                ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                : 'border-[#072b53]/15 bg-[#072b53]/5 text-[#072b53] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
            }`}
          >
            <ArrowLeftRight className="w-[18px] h-[18px] shrink-0" aria-hidden />
            <span className="truncate">{viewSwitch.label}</span>
          </button>
        )}

        <InstallAppButton variant="menu" />

        <button
          type="button"
          onClick={() => {
            onClose();
            onLogout();
          }}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-red-100 bg-red-50 py-3 text-sm font-bold text-red-600 transition-colors hover:bg-red-100 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-400 cursor-pointer"
        >
          <LogOut className="w-[18px] h-[18px]" aria-hidden />
          Log out
        </button>
      </div>
    </div>
  );
}
