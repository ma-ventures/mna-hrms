import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Menu, X, type LucideIcon } from 'lucide-react';
import { PersonPhoto } from '../ui/PersonPhoto';

const TAB = 'flex w-full flex-col items-center gap-1 py-2 transition-colors cursor-pointer';
const TAB_IDLE = 'text-slate-500 dark:text-slate-400';
// The icon sits above the sliding pill; the pill (not a per-button background) shows the active tab.
const TAB_ICON = 'relative z-10 grid h-8 w-12 place-items-center rounded-full transition-colors';

export interface BottomTab {
  key: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
  disabled?: boolean;
  onOpen: () => void;
}

interface BottomBarProps {
  label: string;
  tabs: BottomTab[];
  menuOpen: boolean;
  onOpenMenu: () => void;
}

/** The bar at the bottom of phones and tablets: a few main pages, then Menu. */
export function BottomBar({ label, tabs, menuOpen, onOpenMenu }: BottomBarProps) {
  // The sliding active pill: one indicator that moves to the selected tab, instead of the
  // highlight blinking on/off per button. Menu is the last slot and is never "active".
  const slotCount = tabs.length + 1;
  const activeIndex = tabs.findIndex((tab) => tab.active);

  return (
    <nav
      aria-label={label}
      className="mobile-nav lg:hidden print:hidden relative z-30 shrink-0 border-t border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0f172a] pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_20px_-8px_rgba(2,12,27,0.12)]"
    >
      <ul className="relative mx-auto flex max-w-lg">
        {activeIndex >= 0 && (
          <span
            aria-hidden
            className="mobile-nav-pill"
            style={{ left: `calc(${activeIndex + 0.5} * 100% / ${slotCount})` }}
          />
        )}
        {tabs.map(({ key, label: name, icon: Icon, active, disabled, onOpen }) => (
          <li key={key} className="min-w-0 flex-1">
            <button
              type="button"
              disabled={disabled}
              onClick={onOpen}
              aria-current={active ? 'page' : undefined}
              className={`${TAB} disabled:cursor-not-allowed disabled:opacity-45 ${active ? 'text-[#072b53] dark:text-amber-300' : TAB_IDLE}`}
            >
              <span className={`${TAB_ICON} ${active ? 'text-amber-400' : ''}`}>
                <Icon className="w-[22px] h-[22px]" aria-hidden />
              </span>
              <span className="max-w-full truncate text-[0.7rem] font-bold">{name}</span>
            </button>
          </li>
        ))}
        <li className="min-w-0 flex-1">
          <button
            type="button"
            data-tour="menu-button"
            onClick={onOpenMenu}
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
  );
}

export interface SheetProfile {
  name: string;
  subtitle: string;
  photos: (string | null | undefined)[];
}

interface MenuSheetProps {
  profile: SheetProfile;
  onClose: () => void;
  /** For long lists: keeps the name and Close in view, and opens at the current page. */
  stickyHeader?: boolean;
  children: ReactNode;
}

/** Slides up from the bottom, with who is signed in at the top. Closes on a tap outside, a drag down or Escape. */
export function MenuSheet({ profile, onClose, stickyHeader = false, children }: MenuSheetProps) {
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

  // A long list opens at the page the person is on, with their name and Close kept in view.
  useEffect(() => {
    if (!stickyHeader) return;
    const sheet = sheetRef.current;
    const current = sheet?.querySelector<HTMLElement>('[aria-current="page"]');
    if (sheet && current) sheet.scrollTop = current.offsetTop - sheet.clientHeight / 2;
  }, [stickyHeader]);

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
        <div className={stickyHeader ? 'sticky -top-2 z-10 -mx-4 -mt-2 bg-white px-4 pt-2 pb-3 dark:bg-[#0f172a]' : ''}>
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
        </div>

        {children}
      </div>
    </div>
  );
}
