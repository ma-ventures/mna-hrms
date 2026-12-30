import { useState, type ReactNode, type Ref } from 'react';
import { Building2, MapPin, MapPinOff, Search, X } from 'lucide-react';
import { PersonPhoto } from '../../../components/ui/PersonPhoto';
import type { PunchMethod } from '../types';
import { liveTime } from './LiveAttendanceBoard';
import { PunchMethodBadge } from './PunchMethodBadge';
import { SlidingSwitch } from './SlidingSwitch';

export interface PunchPerson {
  id: string;
  name: string;
  code: string;
  /** Photo URLs in order of preference; initials when none loads. */
  sources: (string | null | undefined)[];
  /** Status colour, as on the map. */
  color: string;
  /** Place in the order people arrived at this site, from 1; null without a punch-in time. */
  order: number | null;
  inAt: string | null;
  inMethod?: PunchMethod | null;
  last: { label: string; at: string; method?: PunchMethod | null } | null;
  /** After the employee ID: status, when last seen. */
  detail?: string;
  /** Why this person isn't on the map. */
  problem?: string;
  at: { lat: number; lng: number } | null;
  /** The position is old. */
  faded?: boolean;
}

export interface PunchSite {
  id: string;
  label: string;
  /** Second line under the site name. */
  sub?: string;
  office: boolean;
  people: PunchPerson[];
}

/** One person's punches on two lines: who they are on the left, the times on the right. */
export function PunchPersonRow({ person: p }: { person: PunchPerson }) {
  return (
    <span className="flex items-center gap-2">
      <span className="w-5 shrink-0 text-center text-[11px] font-semibold tabular-nums text-slate-500 dark:text-slate-400">{p.order ?? '–'}</span>
      <span className="relative shrink-0">
        <PersonPhoto
          name={p.name}
          sources={p.sources}
          className="h-9 w-9 rounded-full object-cover text-[11px]"
          initialsClassName="bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-100"
        />
        <span aria-hidden className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-[#0f172a]" style={{ background: p.color }} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-semibold text-slate-900 dark:text-white">{p.name}</span>
        <span className="block truncate text-[11px] text-slate-500 dark:text-slate-400">
          {p.code}
          {p.detail && ` · ${p.detail}`}
        </span>
        {p.problem && (
          <span className="flex items-start gap-1 text-[11px] leading-snug text-amber-700 dark:text-amber-400">
            <MapPinOff className="mt-0.5 h-3 w-3 shrink-0" /> {p.problem}
          </span>
        )}
      </span>
      {(p.inAt || p.last) && (
        <span className="grid shrink-0 grid-cols-[auto_auto_0.875rem] items-center gap-x-1.5 text-[11px] text-slate-500 dark:text-slate-400">
          {p.inAt && <Punch label="In" at={p.inAt} method={p.inMethod} />}
          {p.last && <Punch {...p.last} />}
        </span>
      )}
    </span>
  );
}

function Punch({ label, at, method }: { label: string; at: string; method?: PunchMethod | null }) {
  return (
    <>
      <span>{label}</span>
      <span className="text-right font-semibold tabular-nums text-slate-800 dark:text-slate-100">{liveTime(at)}</span>
      <span className="flex">{method && <PunchMethodBadge method={method} />}</span>
    </>
  );
}

/**
 * One button per place people are at. Picking one shows only its people in the list and makes them
 * stand out on the map; picking it again, or All, goes back. Hidden while everyone is at one place.
 */
export function SiteButtons({
  sites,
  siteId,
  onSite,
  className = '',
}: {
  sites: PunchSite[];
  siteId: string | null;
  onSite: (id: string | null) => void;
  className?: string;
}) {
  if (sites.length < 2) return null;
  const total = sites.reduce((n, s) => n + s.people.length, 0);
  return (
    <div role="group" aria-label="Places" data-tour="map-sites" className={`flex gap-1.5 ${className}`}>
      {[{ id: null, label: 'All places', n: total, office: null }, ...sites.map((s) => ({ id: s.id, label: s.label, n: s.people.length, office: s.office }))].map((s) => {
        const on = siteId === s.id;
        const Icon = s.office === null ? null : s.office ? Building2 : MapPin;
        return (
          <button
            key={s.id ?? 'all'}
            type="button"
            aria-pressed={on}
            onClick={() => onSite(on ? null : s.id)}
            className={`inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs font-semibold transition-colors duration-200 ${
              on
                ? 'bg-[#072b53] text-white dark:bg-amber-400 dark:text-slate-900'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
            {s.label} <span className="tabular-nums opacity-70">{s.n}</span>
          </button>
        );
      })}
    </div>
  );
}

/** A site heading and rows in the same places and sizes as the real ones, so nothing jumps when they arrive. */
function ListSkeleton() {
  return (
    <div role="status" aria-label="Loading punches">
      <div className="flex h-11 items-center gap-2 border-b border-slate-200/80 bg-slate-50 px-3 dark:border-slate-800 dark:bg-slate-900">
        <span className="skeleton-shimmer h-3.5 w-3.5 rounded" />
        <span className="skeleton-shimmer h-3 w-28 rounded" />
        <span className="skeleton-shimmer ml-auto h-4 w-8 rounded-full" />
      </div>
      {Array.from({ length: 9 }, (_, i) => (
        <div key={i} className="flex items-center gap-2 border-b border-slate-100 px-3 py-1.5 dark:border-slate-800">
          <span className="grid w-5 shrink-0 place-items-center">
            <span className="skeleton-shimmer h-3 w-3 rounded" />
          </span>
          <span className="skeleton-shimmer h-9 w-9 shrink-0 rounded-full" />
          <span className="flex-1 space-y-1.5">
            <span className={`skeleton-shimmer block h-3 rounded ${['w-32', 'w-24', 'w-28'][i % 3]}`} />
            <span className="skeleton-shimmer block h-2.5 w-16 rounded" />
          </span>
          <span className="skeleton-shimmer h-3 w-20 rounded" />
        </div>
      ))}
    </div>
  );
}

/**
 * Everyone's punches beside the live map: grouped by site, and in the order people came in.
 * On phones and tablets it is a sheet under the map with its own filter and search; from lg up
 * those are in the page's toolbar and this is the list on the right.
 */
export function MapPunchList<T extends string>({
  sites,
  siteId,
  onSite,
  onSiteOpen,
  onPick,
  selectedId,
  rowClass,
  dimmed,
  listRef,
  tabs,
  tab,
  onTab,
  query,
  onQuery,
  loading,
  info,
}: {
  sites: PunchSite[];
  /** Only this site; null for all of them. */
  siteId: string | null;
  onSite: (id: string | null) => void;
  /** A site's heading was pressed: show it on the map. */
  onSiteOpen: (site: PunchSite) => void;
  onPick: (person: PunchPerson) => void;
  selectedId: string | null;
  rowClass: (id: string) => string;
  /** One row is in the spotlight, so the headings step back too. */
  dimmed: boolean;
  listRef: Ref<HTMLDivElement>;
  tabs: Array<{ value: T; label: string }>;
  tab: T;
  onTab: (value: T) => void;
  query: string;
  onQuery: (value: string) => void;
  loading: boolean;
  /** One line above the list on phones. */
  info?: ReactNode;
}) {
  const [searching, setSearching] = useState(false);
  const shown = siteId ? sites.filter((s) => s.id === siteId) : sites;

  return (
    <div
      data-tour="map-list"
      className="flex flex-col overflow-hidden border-slate-200/80 bg-white dark:border-slate-800 dark:bg-[#0f172a] max-lg:relative max-lg:z-10 max-lg:-mt-5 max-lg:min-h-0 max-lg:flex-[3] max-lg:rounded-t-3xl max-lg:pt-3 max-lg:shadow-[0_-8px_24px_-12px_rgb(2_12_27/0.35)] lg:max-h-[520px] lg:rounded-lg lg:border"
    >
      <div className="flex h-12 shrink-0 items-center gap-2 px-4 pb-1 lg:hidden">
        {searching ? (
          <input
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder="Search name or ID"
            aria-label="Search name or ID"
            autoFocus
            // 16px, or iPhones zoom the page in when the box is tapped.
            className="h-9 min-w-0 flex-1 rounded-lg bg-slate-100 px-3 text-base text-slate-800 outline-none dark:bg-slate-800 dark:text-slate-100"
          />
        ) : (
          <SlidingSwitch label="Show" options={tabs} value={tab} onChange={onTab} className="flex-1" />
        )}
        <button
          type="button"
          aria-label={searching ? 'Close search' : 'Search'}
          onClick={() => {
            if (searching) onQuery('');
            setSearching(!searching);
          }}
          className="-mr-2 grid h-10 w-10 shrink-0 cursor-pointer place-items-center text-slate-600 dark:text-slate-300"
        >
          {searching ? <X className="h-4 w-4" /> : <Search className="h-4 w-4" />}
        </button>
      </div>
      {info && <div className="shrink-0 px-4 pb-2 lg:hidden">{info}</div>}

      <SiteButtons sites={sites} siteId={siteId} onSite={onSite} className="shrink-0 overflow-x-auto overscroll-x-contain px-4 pb-2 [scrollbar-width:none] lg:hidden [&::-webkit-scrollbar]:hidden" />

      <div ref={listRef} className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain border-t border-slate-200/80 dark:border-slate-800">
        {shown.length === 0 &&
          (loading ? <ListSkeleton /> : <p className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">Nobody to show.</p>)}
        {shown.map((s) => (
          <section key={s.id} aria-label={s.label}>
            <button
              type="button"
              onClick={() => onSiteOpen(s)}
              className={`sticky top-0 z-[5] flex w-full cursor-pointer items-center gap-2 border-b border-slate-200/80 bg-slate-50 px-3 py-1.5 text-left text-slate-700 transition-[filter,opacity] duration-200 motion-reduce:transition-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 ${dimmed ? 'opacity-50 blur-[2px]' : ''}`}
            >
              {s.office ? <Building2 className="h-3.5 w-3.5 shrink-0" /> : <MapPin className="h-3.5 w-3.5 shrink-0" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[11px] font-bold">{s.label}</span>
                {s.sub && <span className="block truncate text-[10px] text-slate-500 dark:text-slate-400">{s.sub}</span>}
              </span>
              <span className="shrink-0 rounded-full bg-[#072b53]/10 px-2 py-0.5 text-[10px] font-bold text-[#072b53] dark:bg-slate-700 dark:text-slate-100">
                {s.people.length}
              </span>
            </button>
            {s.people.map((p) => (
              <button
                key={p.id}
                type="button"
                data-person={p.id}
                aria-current={selectedId === p.id || undefined}
                onClick={() => onPick(p)}
                className={`block cursor-pointer border-b border-slate-100 px-3 py-1.5 text-left dark:border-slate-800 ${rowClass(p.id)}`}
              >
                <PunchPersonRow person={p} />
              </button>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
