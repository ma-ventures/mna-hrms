import { useState } from 'react';
import { ArrowLeftRight, LogOut } from 'lucide-react';
import { InstallAppButton } from '../pwa/InstallApp';
import type { NavItem, NavSection } from './AppLayout';
import { BottomBar, MenuSheet, type SheetProfile } from './MobileMenu';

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

interface MobileNavProps {
  /** Only the sections and pages this person can open. */
  sections: NavSection[];
  isActive: (path: string) => boolean;
  onOpen: (path: string) => void;
  profile: SheetProfile;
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
  const onClose = () => setMenuOpen(false);
  const items = sections.flatMap((s) => s.items);
  const tabs = TAB_PRIORITY.map((path) => items.find((i) => i.path === path))
    .filter((i): i is NavItem => !!i)
    .slice(0, TAB_COUNT);

  return (
    <>
      <BottomBar
        label="Main pages"
        tabs={tabs.map((item) => ({
          key: item.path,
          label: TAB_LABEL[item.path] ?? item.name,
          icon: item.icon,
          active: isActive(item.path),
          onOpen: () => onOpen(item.path),
        }))}
        menuOpen={menuOpen}
        onOpenMenu={() => setMenuOpen(true)}
      />

      {menuOpen && (
        <MenuSheet profile={profile} onClose={onClose}>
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
        </MenuSheet>
      )}
    </>
  );
}
