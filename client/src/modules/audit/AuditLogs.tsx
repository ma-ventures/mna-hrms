import { useCallback, useEffect, useRef, useState } from 'react';
import { useRefresh } from '../../components/ui/useRefresh';
import { Eye, RefreshCw, ScrollText, Search } from 'lucide-react';
import { Pagination } from '../../components/ui/Pagination';
import { SelectDropdown, type SelectOption } from '../../components/ui/SelectDropdown';
import { TableSkeleton } from '../../components/ui/TableSkeleton';
import { auditApi } from './audit.api';
import {
  MODULE_BADGE_CLASSES,
  MODULE_LABELS,
  actionLabel,
  actorLabel,
  dayBoundaryIso,
  formatDateTime,
} from './audit.format';
import { AuditLogDetailPanel } from './AuditLogDetailPanel';
import type { AuditLogItem, AuditLogPage, AuditModule } from './types';

const PAGE_SIZE = 25;
const SEARCH_DEBOUNCE_MS = 350;
const ALL_MODULES = 'ALL';
const COLUMN_COUNT = 6;

/** Section tabs, most-used first. */
const TABS: (AuditModule | typeof ALL_MODULES)[] = [
  ALL_MODULES,
  'PUNCHES',
  'ATTENDANCE',
  'LEAVE',
  'PAYROLL',
  'EMPLOYEES',
  'AUTH',
  'ACCESS',
  'RECRUITMENT',
  'LETTERS',
  'OFFBOARDING',
  'ASSETS',
  'SETTINGS',
  'SYSTEM',
  'OTHER',
];
const ALL_ACTIONS = '';

interface Filters {
  module: AuditModule | typeof ALL_MODULES;
  action: string;
  search: string;
  fromDay: string;
  toDay: string;
  includeRoutine: boolean;
}

const DEFAULT_FILTERS: Filters = {
  module: ALL_MODULES,
  action: ALL_ACTIONS,
  search: '',
  fromDay: '',
  toDay: '',
  includeRoutine: false,
};

const INPUT_CLASSES =
  'rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 shadow-2xs focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';

export function AuditLogs() {
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [searchInput, setSearchInput] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AuditLogPage | null>(null);
  const [loading, setLoading] = useState(true);
  const { refreshing, refresh } = useRefresh(() => load());
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<AuditLogItem | null>(null);
  // Only the newest request may update the table; slower, older ones are ignored.
  const latestRequest = useRef(0);
  // Actions recorded in the current section, for the Action filter.
  const [actions, setActions] = useState<string[]>([]);

  useEffect(() => {
    let live = true;
    setActions([]);
    auditApi
      .listActions(filters.module === ALL_MODULES ? undefined : filters.module)
      .then((list) => live && setActions(list))
      .catch(() => live && setActions([]));
    return () => {
      live = false;
    };
  }, [filters.module]);

  const actionOptions: SelectOption[] = [
    { value: ALL_ACTIONS, label: 'All actions' },
    ...actions
      .map((a) => ({ value: a, label: actionLabel(a) }))
      .sort((x, y) => x.label.localeCompare(y.label)),
  ];

  const sectionOptions: SelectOption[] = TABS.map((tab) => ({
    value: tab,
    label: tab === ALL_MODULES ? 'All sections' : MODULE_LABELS[tab],
  }));

  const updateFilters = (patch: Partial<Filters>) => {
    setFilters((current) => ({ ...current, ...patch }));
    setPage(1);
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilters((current) =>
        current.search === searchInput.trim() ? current : { ...current, search: searchInput.trim() },
      );
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const load = useCallback(async () => {
    const requestId = ++latestRequest.current;
    setLoading(true);
    setError(null);
    try {
      const result = await auditApi.listLogs({
        page,
        pageSize: PAGE_SIZE,
        module: filters.module === ALL_MODULES ? undefined : filters.module,
        action: filters.action || undefined,
        search: filters.search || undefined,
        from: dayBoundaryIso(filters.fromDay, 'start'),
        to: dayBoundaryIso(filters.toDay, 'end'),
        includeRoutine: filters.includeRoutine,
      });
      if (requestId === latestRequest.current) setData(result);
    } catch (err) {
      if (requestId === latestRequest.current) {
        const message = err instanceof Error ? err.message : '';
        // A server from before the Punches section rejects it: say so plainly.
        setError(
          filters.module === 'PUNCHES' && /module must be one of/i.test(message)
            ? 'Punch logs need the latest server update, which hasn’t been deployed yet.'
            : message || 'Could not load audit logs.',
        );
      }
    } finally {
      if (requestId === latestRequest.current) setLoading(false);
    }
  }, [page, filters]);

  useEffect(() => {
    void load();
  }, [load]);

  const closeDetail = useCallback(() => setSelected(null), []);

  const filtersActive =
    searchInput !== '' ||
    filters.action !== ALL_ACTIONS ||
    filters.fromDay !== '' ||
    filters.toDay !== '' ||
    filters.includeRoutine;

  // Clears the filters but stays in the current section.
  const clearFilters = () => {
    setSearchInput('');
    setFilters((current) => ({ ...DEFAULT_FILTERS, module: current.module }));
    setPage(1);
  };

  const openSection = (module: Filters['module']) => {
    if (module === filters.module) return;
    updateFilters({ module, action: ALL_ACTIONS });
  };

  const items = data?.items ?? [];

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-lg bg-[#072b53] text-amber-400 shadow-sm">
              <ScrollText className="w-5 h-5" />
            </span>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white">
              Audit Logs
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            A read-only record of who did what, when and from where. Entries cannot be edited or deleted.
          </p>
        </div>

        <button
          type="button"
          disabled={refreshing || loading}
          onClick={() => void refresh()}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-60 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing || loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 shadow-xs">
        {/* Sections */}
        <div
          role="tablist"
          aria-label="Log sections"
          className="hidden sm:flex gap-1.5 overflow-x-auto px-4 pt-3 pb-2.5 border-b border-slate-200/80 dark:border-slate-800"
        >
          {TABS.map((tab) => {
            const active = filters.module === tab;
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => openSection(tab)}
                className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#072b53] text-white shadow-sm dark:bg-sky-500/90'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {tab === ALL_MODULES ? 'All' : MODULE_LABELS[tab]}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-end gap-3 p-3 sm:p-4 border-b border-slate-200/80 dark:border-slate-800">
          <label className="col-span-2 sm:flex-1 min-w-0 sm:min-w-[14rem] space-y-1">
            <span className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
              Person
            </span>
            <span className="relative block">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" aria-hidden />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                maxLength={100}
                placeholder="Name, email or employee ID"
                className={`${INPUT_CLASSES} w-full pl-9`}
              />
            </span>
          </label>

          {/* Phones: the sections tab row doesn't fit, so it becomes a dropdown. */}
          <div className="sm:hidden min-w-0 space-y-1">
            <span className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
              Section
            </span>
            <SelectDropdown
              options={sectionOptions}
              value={filters.module}
              onChange={(value) => openSection(value as Filters['module'])}
            />
          </div>

          <div className="min-w-0 sm:w-52 space-y-1">
            <span className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
              Action
            </span>
            <SelectDropdown
              options={actionOptions}
              value={filters.action}
              onChange={(value) => updateFilters({ action: value })}
            />
          </div>

          <label className="min-w-0 space-y-1">
            <span className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
              From
            </span>
            <input
              type="date"
              value={filters.fromDay}
              max={filters.toDay || undefined}
              onChange={(e) => updateFilters({ fromDay: e.target.value })}
              className={`${INPUT_CLASSES} w-full sm:w-auto`}
            />
          </label>

          <label className="min-w-0 space-y-1">
            <span className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
              To
            </span>
            <input
              type="date"
              value={filters.toDay}
              min={filters.fromDay || undefined}
              onChange={(e) => updateFilters({ toDay: e.target.value })}
              className={`${INPUT_CLASSES} w-full sm:w-auto`}
            />
          </label>

          {/* A section shows everything in it; only "All" leaves out the high-volume events. */}
          {filters.module === ALL_MODULES && !filters.action && (
            <label className="col-span-2 sm:col-span-1 inline-flex items-center gap-2 py-1 sm:py-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={filters.includeRoutine}
                onChange={(e) => updateFilters({ includeRoutine: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300 accent-[#072b53]"
              />
              Include punches, sign-ins and automatic events
            </label>
          )}

          {filtersActive && (
            <button
              type="button"
              onClick={clearFilters}
              className="col-span-2 sm:col-span-1 justify-self-start py-1 sm:py-2 text-xs font-semibold text-slate-600 underline underline-offset-2 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
            >
              Clear filters
            </button>
          )}
        </div>

        {/* Phone cards */}
        <div className="md:hidden p-2 space-y-2.5 bg-slate-50/70 dark:bg-slate-950/40" aria-busy={loading}>
          {loading && items.length === 0 ? (
            [1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] shadow-xs overflow-hidden p-3 space-y-2">
                <div className="h-3.5 w-40 rounded skeleton-shimmer" />
                <div className="h-3 w-56 rounded skeleton-shimmer" />
                <div className="h-3 w-32 rounded skeleton-shimmer" />
              </div>
            ))
          ) : error ? (
            <div className="p-8 text-center">
              <p role="alert" className="text-sm font-semibold text-rose-700 dark:text-rose-400">
                {error}
              </p>
              <button
                type="button"
                onClick={() => void load()}
                className="mt-3 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Try again
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <ScrollText className="w-8 h-8 text-slate-300 mx-auto" aria-hidden />
              <div className="text-sm font-bold text-slate-800 dark:text-white">No entries found</div>
              <p className="text-xs text-slate-500">
                {filtersActive
                  ? 'Nothing matches these filters. Try a wider date range or clear the filters.'
                  : 'Nothing has been recorded yet.'}
              </p>
            </div>
          ) : (
            items.map((log) => <AuditCard key={log.id} log={log} onOpen={setSelected} />)
          )}
        </div>

        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/80 dark:bg-slate-900/50 border-b border-slate-200/80 dark:border-slate-800 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
              <tr>
                <th scope="col" className="py-3 px-4">Date &amp; Time</th>
                <th scope="col" className="py-3 px-4">Done By</th>
                <th scope="col" className="py-3 px-4">Action</th>
                <th scope="col" className="py-3 px-4">Module</th>
                <th scope="col" className="py-3 px-4">Affected Person</th>
                <th scope="col" className="py-3 px-4 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800" aria-busy={loading}>
              {loading && items.length === 0 ? (
                <TableSkeleton rows={8} cols={COLUMN_COUNT} />
              ) : error ? (
                <tr>
                  <td colSpan={COLUMN_COUNT} className="p-10 text-center">
                    <p role="alert" className="text-sm font-semibold text-rose-700 dark:text-rose-400">
                      {error}
                    </p>
                    <button
                      type="button"
                      onClick={() => void load()}
                      className="mt-3 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Try again
                    </button>
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={COLUMN_COUNT} className="p-12 text-center space-y-2">
                    <ScrollText className="w-8 h-8 text-slate-300 mx-auto" aria-hidden />
                    <div className="text-sm font-bold text-slate-800 dark:text-white">
                      No entries found
                    </div>
                    <p className="text-xs text-slate-500">
                      {filtersActive
                        ? 'Nothing matches these filters. Try a wider date range or clear the filters.'
                        : 'Nothing has been recorded yet.'}
                    </p>
                  </td>
                </tr>
              ) : (
                items.map((log) => <AuditRow key={log.id} log={log} onOpen={setSelected} />)
              )}
            </tbody>
          </table>
        </div>

        {data && (
          <Pagination
            total={data.total}
            page={data.page}
            pageSize={data.pageSize}
            onPageChange={setPage}
          />
        )}
      </div>

      {selected && <AuditLogDetailPanel log={selected} onClose={closeDetail} />}
    </div>
  );
}

function AuditCard({ log, onOpen }: { log: AuditLogItem; onOpen: (log: AuditLogItem) => void }) {
  const actor = actorLabel(log);
  const label = actionLabel(log.actionType);

  return (
    <button
      type="button"
      onClick={() => onOpen(log)}
      aria-label={`View details: ${label}`}
      className="block w-full text-left text-xs rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] shadow-xs overflow-hidden active:bg-slate-50 dark:active:bg-slate-800/40 transition-colors cursor-pointer"
    >
      <div className="p-3 flex items-start justify-between gap-2">
        <span className="font-semibold text-slate-900 dark:text-white min-w-0 break-words">{label}</span>
        <span
          className={`shrink-0 inline-flex rounded-md border px-2 py-0.5 text-[10px] font-bold whitespace-nowrap ${MODULE_BADGE_CLASSES[log.module]}`}
        >
          {MODULE_LABELS[log.module]}
        </span>
      </div>
      <div className="px-3 py-2.5 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
      <div className="text-slate-600 dark:text-slate-300 min-w-0">
        <span className="text-slate-400">By </span>
        <span
          className={
            log.actorKind === 'USER'
              ? 'font-semibold text-slate-800 dark:text-slate-100'
              : 'italic text-slate-500 dark:text-slate-400'
          }
        >
          {actor.name}
        </span>
        {actor.detail && <span className="text-slate-500"> ({actor.detail})</span>}
      </div>
      {log.target && (
        <div className="text-slate-600 dark:text-slate-300 min-w-0">
          <span className="text-slate-400">For </span>
          <span className="font-medium">{log.target.name}</span>{' '}
          <span className="font-mono text-[11px] text-slate-500">{log.target.employeeId}</span>
        </div>
      )}
      </div>
      <div className="px-3 py-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 flex items-center justify-between gap-2">
        <span className="text-[11px] text-slate-500">{formatDateTime(log.createdAt)}</span>
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#072b53] dark:text-sky-300">
          <Eye className="w-3.5 h-3.5" aria-hidden />
          View
        </span>
      </div>
    </button>
  );
}

function AuditRow({ log, onOpen }: { log: AuditLogItem; onOpen: (log: AuditLogItem) => void }) {
  const actor = actorLabel(log);
  const label = actionLabel(log.actionType);

  return (
    <tr className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
      <td className="py-3.5 px-4 text-slate-600 dark:text-slate-400 whitespace-nowrap">
        {formatDateTime(log.createdAt)}
      </td>
      <td className="py-3.5 px-4">
        <div
          className={`font-semibold ${
            log.actorKind === 'USER'
              ? 'text-slate-900 dark:text-white'
              : 'text-slate-500 dark:text-slate-400 italic'
          }`}
        >
          {actor.name}
        </div>
        {actor.detail && (
          <div className="text-[11px] text-slate-500 dark:text-slate-400">{actor.detail}</div>
        )}
      </td>
      <td className="py-3.5 px-4">
        <span className="font-semibold text-slate-900 dark:text-white">{label}</span>
      </td>
      <td className="py-3.5 px-4">
        <span
          className={`inline-flex rounded-md border px-2 py-0.5 text-[10.5px] font-bold whitespace-nowrap ${MODULE_BADGE_CLASSES[log.module]}`}
        >
          {MODULE_LABELS[log.module]}
        </span>
      </td>
      <td className="py-3.5 px-4">
        {log.target ? (
          <>
            <div className="font-medium text-slate-800 dark:text-slate-200">{log.target.name}</div>
            <div className="font-mono text-[11px] text-slate-500">{log.target.employeeId}</div>
          </>
        ) : (
          <span className="text-slate-400">—</span>
        )}
      </td>
      <td className="py-3.5 px-4 text-right">
        <button
          type="button"
          onClick={() => onOpen(log)}
          aria-label={`View details: ${label}`}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Eye className="w-3.5 h-3.5" aria-hidden />
          View
        </button>
      </td>
    </tr>
  );
}
