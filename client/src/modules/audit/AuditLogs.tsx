import { useCallback, useEffect, useRef, useState } from 'react';
import { useRefresh } from '../../components/ui/useRefresh';
import { Eye, RefreshCw, ScrollText, Search } from 'lucide-react';
import { Pagination } from '../../components/ui/Pagination';
import { SelectDropdown, type SelectOption } from '../../components/ui/SelectDropdown';
import { DataTable, FROM_MEDIUM } from '../../components/ui/DataTable';
import { FILL_CARD, PAGE_FILL } from '../../components/ui/tableLayout';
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
    <div className={`${PAGE_FILL} max-w-7xl mx-auto`}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4 sm:pb-2 sm:border-b border-slate-200 dark:border-slate-800">
        <div className="hidden sm:block">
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

      <div className={FILL_CARD}>
        {/* Sections */}
        <div
          role="tablist"
          aria-label="Log sections"
          className="shrink-0 hidden sm:flex gap-1.5 overflow-x-auto px-3 py-2 border-b border-slate-200/80 dark:border-slate-800"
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

        <div className="shrink-0 grid grid-cols-2 sm:flex sm:flex-wrap items-end gap-2 sm:gap-3 p-2 sm:p-3 border-b border-slate-200/80 dark:border-slate-800">
          <label className="col-span-2 sm:flex-1 min-w-0 sm:min-w-[14rem] space-y-1">
            <span className="max-sm:sr-only block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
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
            <span className="sr-only">
              Section
            </span>
            <SelectDropdown
              options={sectionOptions}
              value={filters.module}
              onChange={(value) => openSection(value as Filters['module'])}
            />
          </div>

          <div className="min-w-0 sm:w-52 space-y-1">
            <span className="max-sm:sr-only block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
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

        <DataTable
          label="Audit log entries"
          rows={error ? [] : items}
          rowKey={(log) => log.id}
          loading={loading && items.length === 0}
          skeletonRows={12}
          resetKey={data?.page}
          onRowClick={setSelected}
          empty={
            error ? (
              <>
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
              </>
            ) : (
              <div className="space-y-2">
                <ScrollText className="w-8 h-8 text-slate-300 mx-auto" aria-hidden />
                <div className="text-sm font-bold text-slate-800 dark:text-white">No entries found</div>
                <p>
                  {filtersActive
                    ? 'Nothing matches these filters. Try a wider date range or clear the filters.'
                    : 'Nothing has been recorded yet.'}
                </p>
              </div>
            )
          }
          columns={[
            {
              key: 'when',
              header: <>Date &amp; Time</>,
              className: `${FROM_MEDIUM} pl-4 pr-2 w-28 @5xl:w-48 text-slate-600 dark:text-slate-400`,
              cell: (log) => formatDateTime(log.createdAt),
            },
            {
              key: 'actor',
              header: 'Done By',
              className: `${FROM_MEDIUM} px-3`,
              cell: (log) => <ActorName log={log} />,
            },
            {
              key: 'action',
              header: 'Action',
              className: 'pl-3 pr-2 @min-[44rem]:px-3',
              cell: (log) => (
                <div className="min-w-0 break-words">
                  <span className="font-semibold text-slate-900 dark:text-white">{actionLabel(log.actionType)}</span>
                  {/* Narrow table: who, for whom and when, under the action */}
                  <div className="@min-[44rem]:hidden mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <div className="truncate">
                      By <span className="font-semibold text-slate-700 dark:text-slate-200">{actorLabel(log).name}</span>
                    </div>
                    {log.target && (
                      <div className="truncate">
                        For <span className="font-medium text-slate-700 dark:text-slate-200">{log.target.name}</span>{' '}
                        <span className="font-mono">{log.target.employeeId}</span>
                      </div>
                    )}
                    <div className="truncate">{formatDateTime(log.createdAt)}</div>
                  </div>
                </div>
              ),
            },
            {
              // Holds the View button too while the table is narrow.
              key: 'module',
              header: 'Module',
              className: 'pl-1 pr-3 w-28 @min-[44rem]:px-2 @5xl:w-36',
              cell: (log) => (
                <div className="flex flex-col items-start gap-1.5">
                  <span
                    className={`inline-block max-w-full truncate rounded-md border px-2 py-0.5 text-[10.5px] font-bold ${MODULE_BADGE_CLASSES[log.module]}`}
                  >
                    {MODULE_LABELS[log.module]}
                  </span>
                  <div className="@min-[44rem]:hidden">
                    <ViewButton log={log} onOpen={setSelected} />
                  </div>
                </div>
              ),
            },
            {
              key: 'target',
              header: 'Affected Person',
              className: `${FROM_MEDIUM} px-3`,
              cell: (log) =>
                log.target ? (
                  <>
                    <div className="font-medium text-slate-800 dark:text-slate-200 truncate" title={log.target.name}>
                      {log.target.name}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 truncate">{log.target.employeeId}</div>
                  </>
                ) : (
                  <span className="text-slate-400">—</span>
                ),
            },
            {
              key: 'details',
              header: 'Details',
              className: `${FROM_MEDIUM} pl-1 pr-4 w-24 text-right`,
              cell: (log) => <ViewButton log={log} onOpen={setSelected} />,
            },
          ]}
        />

        <Pagination
          total={data?.total ?? 0}
          page={data?.page ?? 1}
          pageSize={data?.pageSize ?? PAGE_SIZE}
          onPageChange={setPage}
          compact
          loading={loading}
        />
      </div>

      {selected && <AuditLogDetailPanel log={selected} onClose={closeDetail} />}
    </div>
  );
}

function ActorName({ log }: { log: AuditLogItem }) {
  const actor = actorLabel(log);
  return (
    <>
      <div
        className={`font-semibold truncate ${
          log.actorKind === 'USER' ? 'text-slate-900 dark:text-white' : 'text-slate-500 dark:text-slate-400 italic'
        }`}
        title={actor.name}
      >
        {actor.name}
      </div>
      {actor.detail && <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{actor.detail}</div>}
    </>
  );
}

function ViewButton({ log, onOpen }: { log: AuditLogItem; onOpen: (log: AuditLogItem) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(log)}
      aria-label={`View details: ${actionLabel(log.actionType)}`}
      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
    >
      <Eye className="w-3.5 h-3.5" aria-hidden />
      View
    </button>
  );
}
