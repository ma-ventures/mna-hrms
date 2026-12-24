import { Pagination } from '../../components/ui/Pagination';
import { DataTable, FROM_MEDIUM, FROM_WIDE } from '../../components/ui/DataTable';
import { StatStrip } from '../../components/ui/StatStrip';
import { FILL_CARD, PAGE_FILL } from '../../components/ui/tableLayout';
import { SelectDropdown } from '../../components/ui/SelectDropdown';
import { useState, useEffect, useRef } from 'react';
import { useRefresh } from '../../components/ui/useRefresh';
import { useSearchParams } from 'react-router-dom';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import {
  Users,
  Calendar,
  Plus,
  Search,
  LayoutGrid,
  List,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Eye,
  Award,
  QrCode,
  Copy,
  ExternalLink,
  Printer,
  X,
} from 'lucide-react';
import { useAuth } from '../auth';
import { notifyError, notifySuccess } from '../../services/toast';
import { recruitmentApi } from './recruitment.api';
import { istToday } from '../attendance/components/DailyPresenceBoard';
import type {
  Candidate,
  CandidateStatus,
  RecruitmentStats,
  CreateCandidatePayload,
  EvaluateRoundPayload,
  RecruitmentDepartment,
} from './types';
import { STATUS_CONFIG } from './types';
import { CandidateCard } from './components/CandidateCard';
import { CandidateDrawer } from './components/CandidateDrawer';
import { AddCandidateModal } from './components/AddCandidateModal';
import { EvaluateRoundModal } from './components/EvaluateRoundModal';
import { InterviewTracker } from './components/InterviewTracker';

const PIPELINE_COLUMNS: CandidateStatus[] = [
  'REGISTERED',
  'HR_ROUND',
  'MR_ROUND',
  'SELECTED',
  'REJECTED_HR',
  'REJECTED_MR',
];

/** Cards a Kanban column fetches at a time; "Load more" asks the server for the next batch. */
const KANBAN_COLUMN_SIZE = 20;
/** The most the server returns in one request. */
const SERVER_MAX_LIMIT = 100;

const STAGE_DOT: Record<CandidateStatus, string> = {
  REGISTERED: 'bg-[#072b53] dark:bg-amber-400',
  HR_ROUND: 'bg-sky-500',
  MR_ROUND: 'bg-indigo-500',
  SELECTED: 'bg-emerald-500',
  REJECTED_HR: 'bg-rose-500',
  REJECTED_MR: 'bg-rose-500',
};

export function RecruitmentPipeline() {
  const { user } = useAuth();
  const isTeamLeader = user?.role === 'TEAM_LEADER';
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const canEvaluateMr = isSuperAdmin || isTeamLeader;
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const walkInUrl = `${window.location.origin}/walk-in`;
  const todayStr = istToday();
  // Links such as the dashboard to-do open the page pre-filtered:
  // ?status=REGISTERED&date=ALL
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedStatus = searchParams.get('status');
  const linkedDate = searchParams.get('date');
  // Interview Tracker is the default landing tab so HR can scan the day's
  // interviews first, then switch to Candidates. Deep links that target a
  // candidate stage (?status=... / ?date=...) still open the Candidates tab,
  // and ?tab=candidates forces it explicitly.
  // Team Leads see only the Candidates section (no Interview Tracker).
  const tabParam = searchParams.get('tab');
  const mainTab: 'PIPELINE' | 'INTERVIEWS' =
    isTeamLeader || tabParam === 'candidates' || tabParam === 'pipeline'
      ? 'PIPELINE'
      : tabParam === 'interviews'
        ? 'INTERVIEWS'
        : linkedStatus || linkedDate
          ? 'PIPELINE'
          : 'INTERVIEWS';
  const setMainTab = (tab: 'PIPELINE' | 'INTERVIEWS') => {
    const next = new URLSearchParams(searchParams);
    if (tab === 'PIPELINE') next.set('tab', 'candidates');
    else next.delete('tab');
    setSearchParams(next, { replace: true });
  };

  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [stats, setStats] = useState<RecruitmentStats | null>(null);

  // Filters. The page opens on today's walk-ins; All Time or another date only
  // when the user picks it (or a link asks for it, e.g. ?date=ALL from the
  // to-do). All stages always show: a link naming a stage (?status=HR_ROUND)
  // only scrolls to and highlights that column, it does not hide the others.
  const linkedStage =
    linkedStatus && (PIPELINE_COLUMNS as string[]).includes(linkedStatus) ? (linkedStatus as CandidateStatus) : null;
  const [selectedDate, setSelectedDate] = useState<string>(
    linkedDate === 'ALL' || (linkedDate && /^\d{4}-\d{2}-\d{2}$/.test(linkedDate)) ? linkedDate : todayStr,
  );
  const [selectedDept, setSelectedDept] = useState<'ALL' | RecruitmentDepartment>('ALL');
  const [selectedStatus, setSelectedStatus] = useState<string>('ALL');
  // What to bring into view: a column from a link, or a card just evaluated.
  const [focusStage, setFocusStage] = useState<CandidateStatus | null>(linkedStage);
  const [movedId, setMovedId] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const searchQuery = useDebouncedValue(searchInput);
  const [viewMode, setViewMode] = useState<'KANBAN' | 'LIST'>('KANBAN');
  // Mobile-only: show one stage's candidates at a time (no long scroll).
  const [mobileStage, setMobileStage] = useState<CandidateStatus>(linkedStage ?? 'REGISTERED');

  // Modals
  const [drawerCandidate, setDrawerCandidate] = useState<Candidate | null>(null);
  const [evaluateCandidate, setEvaluateCandidate] = useState<Candidate | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const { refreshing, refresh } = useRefresh(() => loadData());
  const [candidatePage, setCandidatePage] = useState(1);
  const [candidateTotal, setCandidateTotal] = useState(0);
  const CANDIDATE_PAGE_SIZE = 10;
  // Kanban: how many candidates each column holds on the server, and which column is loading more.
  const [columnTotals, setColumnTotals] = useState<Partial<Record<CandidateStatus, number>>>({});
  const [loadingMoreStage, setLoadingMoreStage] = useState<CandidateStatus | null>(null);
  const candidatesRef = useRef<Candidate[]>([]);
  useEffect(() => {
    candidatesRef.current = candidates;
  }, [candidates]);

  useEffect(() => {
    void loadData();
    // Every 30 s, and only while the tab is visible. New walk-ins still appear at
    // once through the focus and hrms:new-notification refreshes below.
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') void loadData(true);
    }, 30000);
    const handleFocus = () => void loadData(true);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('hrms:new-notification', handleFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('hrms:new-notification', handleFocus);
    };
  }, [selectedDate, isTeamLeader, user?.id, candidatePage, selectedDept, selectedStatus, searchQuery, viewMode]);

  useEffect(() => {
    setCandidatePage(1);
  }, [selectedDate, selectedDept, selectedStatus, searchQuery]);

  // Returning from the Interview Tracker sub-tab: an arrival/schedule there may
  // have moved a candidate's stage, so reload the pipeline so it shows at once.
  useEffect(() => {
    if (mainTab === 'PIPELINE') void loadData(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mainTab]);

  /** The filters every candidate request sends; the server filters, sorts and pages. */
  const candidateFilterParams = () => ({
    visitDate: selectedDate === 'ALL' ? undefined : selectedDate,
    ...(isTeamLeader && user ? { teamLeaderId: user.id, teamLeaderName: user.name } : {}),
    department: selectedDept === 'ALL' ? undefined : selectedDept,
    search: searchQuery.trim() || undefined,
    hideCancelled: true,
  });

  /** Kanban: fetch the next batch of one column from the server and add it to the board. */
  const loadMoreInColumn = async (status: CandidateStatus) => {
    const loaded = candidatesRef.current.filter((c) => c.status === status).length;
    setLoadingMoreStage(status);
    try {
      const res = await recruitmentApi.getCandidatesPage({
        ...candidateFilterParams(),
        status,
        page: Math.floor(loaded / KANBAN_COLUMN_SIZE) + 1,
        limit: KANBAN_COLUMN_SIZE,
      });
      setCandidates((prev) => {
        const have = new Set(prev.map((c) => c.id));
        return [...prev, ...(res.data || []).filter((c) => !have.has(c.id))];
      });
      setColumnTotals((prev) => ({ ...prev, [status]: res.total ?? prev[status] ?? 0 }));
    } catch (err: any) {
      notifyError(err, 'Could not load more candidates.');
    } finally {
      setLoadingMoreStage(null);
    }
  };

  const loadData = async (silent = false) => {
    try {
      const dateParam = selectedDate === 'ALL' ? undefined : selectedDate;
      const tlParams = isTeamLeader && user
        ? { teamLeaderId: user.id, teamLeaderName: user.name }
        : undefined;

      if (!silent) setLoading(true);
      setLoadError(null);
      const statsPromise = recruitmentApi.getStats({ visitDate: dateParam, ...tlParams });

      if (viewMode === 'KANBAN') {
        // Each column asks the server for its own first batch, so every stage shows
        // cards and an exact count; "Load more" fetches the next batch of a column.
        const columns =
          selectedStatus === 'ALL'
            ? PIPELINE_COLUMNS
            : PIPELINE_COLUMNS.filter((col) => col === selectedStatus);
        // A background refresh keeps as many cards per column as are showing.
        const shown: Partial<Record<CandidateStatus, number>> = {};
        if (silent) {
          for (const c of candidatesRef.current) shown[c.status] = (shown[c.status] ?? 0) + 1;
        }
        const [pages, statsData] = await Promise.all([
          Promise.all(
            columns.map((status) =>
              recruitmentApi.getCandidatesPage({
                ...candidateFilterParams(),
                status,
                page: 1,
                limit: Math.min(SERVER_MAX_LIMIT, Math.max(KANBAN_COLUMN_SIZE, shown[status] ?? 0)),
              }),
            ),
          ),
          statsPromise,
        ]);
        setCandidates(pages.flatMap((res) => res.data || []));
        setColumnTotals(Object.fromEntries(columns.map((status, i) => [status, pages[i].total ?? 0])));
        setCandidateTotal(pages.reduce((sum, res) => sum + (res.total ?? 0), 0));
        setStats(statsData);
      } else {
        const [candsRes, statsData] = await Promise.all([
          recruitmentApi.getCandidatesPage({
            ...candidateFilterParams(),
            status: selectedStatus === 'ALL' ? undefined : selectedStatus,
            page: candidatePage,
            limit: CANDIDATE_PAGE_SIZE,
          }),
          statsPromise,
        ]);
        setCandidates(candsRes.data || []);
        setCandidateTotal(candsRes.total ?? 0);
        setStats(statsData);
      }
    } catch (err: any) {
      if (!silent) {
        console.error('Failed to load recruitment data from database:', err);
        setLoadError(err?.message || 'Failed to connect to Neon PostgreSQL database.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  // The server already applied every filter (department, stage, search, team leader).
  const filteredCandidates = candidates;

  // The server counts every candidate in scope (a Team Leader's own), not just the cards loaded.
  const displayStats = stats;

  // Handle Register Candidate - Synchronously pushes to DB and reloads live data
  const handleCreateCandidate = async (payload: CreateCandidatePayload) => {
    try {
      await recruitmentApi.createCandidate(payload);
      notifySuccess('Candidate registered successfully.');
      await loadData();
      // A walk-in registration also creates a same-day calendar slot — nudge the
      // Interview Tracker to reload so it shows up without a manual refresh.
      window.dispatchEvent(new Event('hrms:new-notification'));
    } catch (err: any) {
      notifyError(err, 'Could not create candidate.');
    }
  };

  // Handle Round Evaluation (HR or MR) - Evaluates and syncs with DB immediately
  const handleEvaluateRound = async (candidateId: string, payload: EvaluateRoundPayload) => {
    try {
      const res = await recruitmentApi.evaluateRound(candidateId, payload);
      notifySuccess('Round evaluation saved.');
      // Clear filters that would hide the candidate in their new stage and bring
      // their card into view. Changing a filter reloads the board by itself;
      // otherwise reload here — never both, so the board is fetched once.
      const filtersChange = selectedStatus !== 'ALL' || searchInput !== '' || viewMode !== 'KANBAN';
      if (filtersChange) {
        setSelectedStatus('ALL');
        setSearchInput('');
        setViewMode('KANBAN');
      } else {
        await loadData(true);
      }
      scrolledFor.current = null;
      setMovedId(candidateId);
      if (res?.candidate?.status) setMobileStage(res.candidate.status);
      if (drawerCandidate && drawerCandidate.id === candidateId && res?.candidate) {
        setDrawerCandidate(res.candidate);
      }
    } catch (err: any) {
      notifyError(err, 'Could not save round evaluation.');
    }
  };

  // Scroll a linked column or a just-moved card into view once it is on the
  // board (the reload may land a moment later)…
  const scrolledFor = useRef<string | null>(null);
  useEffect(() => {
    const key = movedId ?? focusStage;
    if (mainTab !== 'PIPELINE' || !key || scrolledFor.current === key) return;
    // The board and the mobile list both render the card; use the visible one.
    const target = Array.from(
      document.querySelectorAll<HTMLElement>(
        movedId ? `[data-candidate-id="${movedId}"]` : `[data-stage="${focusStage}"]`,
      ),
    ).find((el) => el.offsetParent !== null);
    if (!target) return;
    scrolledFor.current = key;
    target.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  }, [movedId, focusStage, candidates, mainTab]);

  // …and let the highlight fade after a few seconds, even if the card is not
  // in the current date view.
  useEffect(() => {
    if (!movedId && !focusStage) return;
    const t = window.setTimeout(() => {
      setMovedId(null);
      setFocusStage(null);
      scrolledFor.current = null;
    }, 5000);
    return () => window.clearTimeout(t);
  }, [movedId, focusStage]);

  const renderDepartment = (c: Candidate) => (
    <span
      className={`inline-block text-[10px] font-bold uppercase px-1.5 py-0.5 rounded-md border ${
        c.department === 'DIGITAL'
          ? 'bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800'
          : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
      }`}
    >
      {c.department}
    </span>
  );

  const renderCandidateStatus = (c: Candidate) => {
    const info = STATUS_CONFIG[c.status];
    return (
      <>
        <span className={`inline-block text-[10px] font-bold uppercase px-2 py-0.5 rounded-md border ${info.bg} ${info.color} ${info.border}`}>
          {info.title}
        </span>
        {c.rejectionReason && (
          <div className="mt-0.5 text-[10px] text-rose-600 dark:text-rose-400 line-clamp-2" title={c.rejectionReason}>
            Reason: {c.rejectionReason}
          </div>
        )}
      </>
    );
  };

  // Action button of the candidate list.
  const renderListAction = (c: Candidate) =>
    isTeamLeader ||
      c.status === 'SELECTED' ||
      c.status === 'REJECTED_HR' ||
      c.status === 'REJECTED_MR' ||
      c.status === 'REGISTERED' ||
      (c.status === 'HR_ROUND' && isTeamLeader) ||
      (c.status === 'MR_ROUND' && !canEvaluateMr) ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setDrawerCandidate(c);
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
        >
          <Eye className="w-3.5 h-3.5 text-slate-500" />
          {c.status === 'REGISTERED'
            ? isTeamLeader
              ? 'View Details'
              : 'Verify & Forward'
            : c.status === 'MR_ROUND' && !canEvaluateMr
              ? 'Awaiting MR'
              : 'View Details'}
        </button>
      ) : (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setEvaluateCandidate(c);
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold text-white bg-[#072b53] hover:bg-[#0a3869] transition-colors cursor-pointer shadow-2xs"
        >
          <Award className="w-3.5 h-3.5 text-amber-400" />
          Evaluate {c.status === 'MR_ROUND' ? 'MR Round' : 'HR Round'}
        </button>
    );

  return (
    // The Interview Tracker (desktop) and the candidate list fit the screen and scroll
    // inside. The Kanban board scrolls as a normal page, so every column shows its
    // cards (up to 75% of the screen tall).
    <div
      className={
        mainTab === 'INTERVIEWS'
          ? 'space-y-4 sm:space-y-6 lg:space-y-0 page-fit-lg lg:flex lg:flex-col lg:gap-5 lg:overflow-hidden'
          : viewMode === 'LIST'
            ? PAGE_FILL
            : 'space-y-2.5 sm:space-y-4'
      }
    >
      {/* ====================================================
          TOP EXECUTIVE HEADER & ACTIONS
          ==================================================== */}
      <div className="border-b border-slate-200 dark:border-slate-800 pb-2.5 sm:pb-3 lg:shrink-0">
        {/* Title on the left; section switch and page actions on the right */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="hidden sm:flex items-start gap-3 min-w-0">
            <span className="shrink-0 p-2.5 rounded-xl bg-[#072b53] text-amber-400 shadow-sm">
              <Users className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white leading-tight">
                Office Walk-In Recruitment Tracker
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                <strong className="font-semibold text-slate-700 dark:text-slate-300">Digital</strong> &amp;{' '}
                <strong className="font-semibold text-slate-700 dark:text-slate-300">Sales</strong> walk-ins
                <span className="mx-1.5 text-slate-300 dark:text-slate-600">•</span>
                2 rounds: <strong className="font-semibold text-slate-700 dark:text-slate-300">HR</strong> →{' '}
                <strong className="font-semibold text-slate-700 dark:text-slate-300">MR</strong>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full xl:w-auto shrink-0">
            {/* Section switch, inline with the page actions. Team Leads have only Candidates. */}
            {!isTeamLeader && (
              <nav
                className="grid grid-cols-2 sm:inline-flex w-full sm:w-auto h-9 items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 p-1 text-xs font-bold"
                aria-label="Recruitment sections"
              >
                {(
                  [
                    { key: 'INTERVIEWS', label: 'Interview Tracker', Icon: Calendar },
                    { key: 'PIPELINE', label: 'Candidates', Icon: Users },
                  ] as const
                ).map(({ key, label, Icon }) => {
                  const active = mainTab === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setMainTab(key)}
                      aria-current={active ? 'page' : undefined}
                      className={`inline-flex h-full items-center justify-center gap-1.5 rounded-md px-2 sm:px-3 whitespace-nowrap transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#072b53] text-white shadow-sm dark:bg-amber-400 dark:text-slate-900'
                          : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" /> {label}
                    </button>
                  );
                })}
              </nav>
            )}
            {!isTeamLeader && (
              <>
                <button
                  type="button"
                  onClick={() => setQrModalOpen(true)}
                  className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 h-9 px-3.5 max-[379px]:px-2 max-[379px]:[&>svg]:hidden whitespace-nowrap rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <QrCode className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  Walk-In QR
                </button>
                <button
                  type="button"
                  onClick={() => setAddModalOpen(true)}
                  className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 h-9 px-4 max-[379px]:px-2 max-[379px]:[&>svg]:hidden whitespace-nowrap rounded-lg text-xs font-bold text-white bg-[#072b53] hover:bg-[#0a3869] transition-colors shadow-sm cursor-pointer"
                >
                  <Plus className="w-4 h-4 text-amber-400" />
                  Register Walk-In
                </button>
              </>
            )}
            {/* The tracker has its own refresh, so only show this one on the Candidates tab */}
            {mainTab !== 'INTERVIEWS' && (
            <button
              type="button"
              disabled={refreshing || loading}
              onClick={() => void refresh()}
              className="h-10 w-10 shrink-0 grid place-items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-60"

              title="Refresh recruitment data"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing || loading ? 'animate-spin' : ''}`} />
            </button>
            )}
          </div>
        </div>
      </div>

      {mainTab === 'INTERVIEWS' ? (
        <div className="lg:flex-1 lg:min-h-0">
          <InterviewTracker canManage={!isTeamLeader} />
        </div>
      ) : (
      <>

      {loadError && (
        <div className="lg:shrink-0 p-4 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span><strong>Database Connection Notice:</strong> {loadError}</span>
          </div>
          <button
            onClick={() => loadData()}
            className="px-2.5 py-1 rounded bg-rose-600 text-white font-semibold text-[11px] hover:bg-rose-700 cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      )}

      <StatStrip
        loading={loading}
        items={[
          {
            label: 'Walk-Ins',
            value: displayStats?.totalWalkIns ?? filteredCandidates.length,
            icon: Users,
            note: `Digital ${displayStats?.departments.digital ?? 0} · Sales ${displayStats?.departments.sales ?? 0}`,
          },
          {
            label: 'In HR Round',
            short: 'HR',
            value: displayStats?.stages.inHrRound ?? 0,
            icon: Award,
            color: 'text-sky-600',
            valueClass: 'text-sky-900 dark:text-sky-100',
          },
          {
            label: 'In MR Round',
            short: 'MR',
            value: displayStats?.stages.inMrRound ?? 0,
            icon: Award,
            color: 'text-indigo-600',
            valueClass: 'text-indigo-900 dark:text-indigo-100',
          },
          {
            label: 'Selected',
            value: displayStats?.stages.selected ?? 0,
            icon: CheckCircle2,
            color: 'text-emerald-600',
            valueClass: 'text-emerald-900 dark:text-emerald-100',
            note: `${displayStats?.selectionRate ?? 0}% rate`,
          },
          {
            label: 'Rejected',
            value: displayStats?.rejections.totalRejected ?? 0,
            icon: XCircle,
            color: 'text-rose-600',
            valueClass: 'text-rose-700',
            note: `HR ${displayStats?.rejections.rejectedAtHr ?? 0} · MR ${displayStats?.rejections.rejectedAtMr ?? 0}`,
          },
        ]}
      />

      {/* ====================================================
          FILTERS: DEPARTMENT (DIGITAL / SALES), SEARCH & VIEW
          ==================================================== */}
      <div className="flex flex-wrap items-center gap-2 bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-2 sm:p-3 shadow-xs">
          {/* Search Box */}
          <div className="relative basis-full lg:basis-0 lg:flex-1 lg:min-w-[12rem]">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search candidate name, phone, role..."
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#072b53]"
            />
          </div>

          {/* Department Filter (Only Digital or Sales) */}
          <div className="flex-1 sm:flex-none min-w-0">
            <SelectDropdown
              value={selectedDept}
              onChange={(val) => setSelectedDept(val as any)}
              className="w-full sm:w-44"
              options={[
                { value: 'ALL', label: 'All Departments (Digital + Sales)' },
                { value: 'DIGITAL', label: 'Digital Department' },
                { value: 'SALES', label: 'Sales Department' },
              ]}
            />
          </div>

          {/* Status Filter */}
          <div className="flex-1 sm:flex-none min-w-0">
            <SelectDropdown
              value={selectedStatus}
              onChange={(val) => setSelectedStatus(val)}
              className="w-full sm:w-40"
              options={[
                { value: 'ALL', label: 'All Stages' },
                { value: 'REGISTERED', label: 'Walk-In Registered' },
                { value: 'HR_ROUND', label: '1. In HR Round' },
                { value: 'MR_ROUND', label: '2. In MR Round' },
                { value: 'SELECTED', label: 'Selected / Hired' },
                { value: 'REJECTED_HR', label: 'Rejected at HR Round' },
                { value: 'REJECTED_MR', label: 'Rejected at MR Round' },
              ]}
            />
          </div>

        {/* Visit date */}
        <div className="max-sm:order-1 flex items-center gap-1.5 basis-full sm:basis-auto min-w-0">
          {([
            { value: todayStr, label: 'Today' },
            { value: 'ALL', label: 'All Time' },
          ]).map((d) => (
            <button
              key={d.label}
              type="button"
              onClick={() => setSelectedDate(d.value)}
              className={`h-8 px-2.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                selectedDate === d.value
                  ? 'bg-[#072b53] text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {d.label}
            </button>
          ))}
          <input
            type="date"
            aria-label="Walk-in date"
            value={selectedDate === 'ALL' ? '' : selectedDate}
            onChange={(e) => setSelectedDate(e.target.value || 'ALL')}
            className="h-8 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-white flex-1 min-w-0 sm:flex-none"
          />
        </div>

        {/* View Mode Toggle */}
        <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 shrink-0">
          <button
            title="Kanban"
            aria-pressed={viewMode === 'KANBAN'}
            onClick={() => setViewMode('KANBAN')}
            className={`p-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${viewMode === 'KANBAN'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
              }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span className="sr-only 2xl:not-sr-only">Kanban</span>
          </button>
          <button
            title="List View"
            aria-pressed={viewMode === 'LIST'}
            onClick={() => setViewMode('LIST')}
            className={`p-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${viewMode === 'LIST'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
              }`}
          >
            <List className="w-3.5 h-3.5" />
            <span className="sr-only 2xl:not-sr-only">List View</span>
          </button>
        </div>
      </div>

      {/* ====================================================
          PIPELINE VIEW: KANBAN OR TABLE
          ==================================================== */}
      {viewMode === 'KANBAN' ? (
        <>
        {/* Desktop / tablet: horizontal board */}
        <div className="animate-fade-in hidden md:flex gap-4 overflow-x-auto pb-4 pt-1 snap-x select-none">
          {PIPELINE_COLUMNS.map((colStatus) => {
            const colCands = filteredCandidates.filter((c) => c.status === colStatus);
            const statusConfig = STATUS_CONFIG[colStatus];

            return (
              <div
                key={colStatus}
                data-stage={colStatus}
                className={`w-80 shrink-0 rounded-lg bg-slate-100/70 dark:bg-slate-900/40 border shadow-xs p-3 flex flex-col max-h-[75vh] transition-shadow duration-500 ${
                  focusStage === colStatus
                    ? 'border-amber-400 ring-2 ring-amber-400/60'
                    : 'border-slate-300 dark:border-slate-600'
                }`}
              >
                {/* Column Header */}
                <div className="flex items-center justify-between px-2 py-2 mb-2">
                  <div className="flex items-center gap-2">
                    <span className={`w-2.5 h-2.5 rounded-full ${STAGE_DOT[colStatus]}`} />
                    <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      {statusConfig.title}
                    </h3>
                  </div>

                  <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 shadow-2xs">
                    {columnTotals[colStatus] ?? colCands.length}
                  </span>
                </div>

                {/* Candidate Cards Column */}
                <div className="flex-1 overflow-y-auto space-y-3 p-1">
                  {colCands.length === 0 ? (
                    <div className="p-6 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                      <p className="text-[11px] text-slate-400">No candidates in this stage</p>
                    </div>
                  ) : (
                    colCands.map((candidate) => (
                      <div
                        key={candidate.id}
                        data-candidate-id={candidate.id}
                        className={`rounded-lg transition-shadow duration-500 ${
                          movedId === candidate.id ? 'ring-2 ring-amber-400 ring-offset-2 ring-offset-slate-100 dark:ring-offset-slate-900' : ''
                        }`}
                      >
                        <CandidateCard
                          candidate={candidate}
                          canEvaluate={!isTeamLeader}
                          canEvaluateMr={canEvaluateMr}
                          showTeamLeader={!isTeamLeader}
                          onOpenDetails={setDrawerCandidate}
                          onEvaluateRound={setEvaluateCandidate}
                        />
                      </div>
                    ))
                  )}
                  {colCands.length < (columnTotals[colStatus] ?? 0) && (
                    <LoadMoreButton
                      shown={colCands.length}
                      total={columnTotals[colStatus] ?? 0}
                      loading={loadingMoreStage === colStatus}
                      onClick={() => void loadMoreInColumn(colStatus)}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Mobile: pick one stage, see only its candidates — stays compact */}
        <div className="animate-fade-in md:hidden">
          <div className="flex gap-1.5 overflow-x-auto pb-2 -mx-1 px-1 snap-x">
            {PIPELINE_COLUMNS.map((colStatus) => {
              const count = columnTotals[colStatus] ?? filteredCandidates.filter((c) => c.status === colStatus).length;
              const active = mobileStage === colStatus;
              return (
                <button
                  key={colStatus}
                  type="button"
                  onClick={() => setMobileStage(colStatus)}
                  className={`shrink-0 snap-start inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${
                    active
                      ? 'bg-[#072b53] text-white border-[#072b53] dark:bg-amber-400 dark:text-slate-900 dark:border-amber-400'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full ${active ? 'bg-white/80 dark:bg-slate-900/70' : STAGE_DOT[colStatus]}`} />
                  {STATUS_CONFIG[colStatus].title}
                  <span className={`text-[10px] font-black px-1.5 rounded-full ${active ? 'bg-white/20' : 'bg-slate-100 dark:bg-slate-800'}`}>{count}</span>
                </button>
              );
            })}
          </div>
          <div className="mt-2 space-y-3">
            {(() => {
              const stageCands = filteredCandidates.filter((c) => c.status === mobileStage);
              if (stageCands.length === 0) {
                return (
                  <div className="p-8 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                    <p className="text-xs text-slate-400">No candidates in {STATUS_CONFIG[mobileStage].title}</p>
                  </div>
                );
              }
              const stageTotal = columnTotals[mobileStage] ?? 0;
              return [...stageCands.map((candidate) => (
                <div
                  key={candidate.id}
                  data-candidate-id={candidate.id}
                  className={`rounded-lg transition-shadow duration-500 ${movedId === candidate.id ? 'ring-2 ring-amber-400 ring-offset-2' : ''}`}
                >
                  <CandidateCard
                    candidate={candidate}
                    canEvaluate={!isTeamLeader}
                    canEvaluateMr={canEvaluateMr}
                    showTeamLeader={!isTeamLeader}
                    onOpenDetails={setDrawerCandidate}
                    onEvaluateRound={setEvaluateCandidate}
                  />
                </div>
              )),
              stageCands.length < stageTotal && (
                <LoadMoreButton
                  key="load-more"
                  shown={stageCands.length}
                  total={stageTotal}
                  loading={loadingMoreStage === mobileStage}
                  onClick={() => void loadMoreInColumn(mobileStage)}
                />
              )];
            })()}
          </div>
        </div>
        </>
      ) : (
        /* Tabular List View */
        <div className={`animate-fade-in ${FILL_CARD}`}>
          <DataTable
            label="Candidates"
            rows={filteredCandidates}
            rowKey={(c) => c.id}
            loading={loading && filteredCandidates.length === 0}
            skeletonRows={CANDIDATE_PAGE_SIZE}
            resetKey={candidatePage}
            onRowClick={setDrawerCandidate}
            empty="No candidates found."
            columns={[
              {
                key: 'candidate',
                header: 'Candidate',
                className: 'pl-3 pr-2 @min-[44rem]:px-4',
                cell: (c) => (
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => setDrawerCandidate(c)}
                      title={c.fullName}
                      className="block max-w-full truncate text-left font-bold text-slate-900 dark:text-white hover:underline cursor-pointer"
                    >
                      {c.fullName}
                    </button>
                    <div className="text-[11px] text-slate-500 truncate" title={c.email ?? undefined}>
                      {c.phone}
                      {c.email ? <> &bull; {c.email}</> : null}
                    </div>
                    <div className="@min-[44rem]:hidden mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                      <div className="truncate">
                        {c.appliedRole} · {c.experienceYears} yrs
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        {renderDepartment(c)}
                        {c.visitDate?.split('T')[0] || c.visitDate}
                      </div>
                    </div>
                  </div>
                ),
              },
              {
                key: 'department',
                header: 'Dept',
                className: `${FROM_WIDE} px-3 w-28`,
                cell: renderDepartment,
              },
              {
                key: 'role',
                header: 'Role Applied',
                className: `${FROM_MEDIUM} px-3 w-[22%]`,
                cell: (c) => (
                  <>
                    <div className="font-semibold text-slate-800 dark:text-slate-200 line-clamp-2">{c.appliedRole}</div>
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                      <span className="@5xl:hidden">{renderDepartment(c)}</span>
                      {c.experienceYears} yrs exp
                    </div>
                  </>
                ),
              },
              {
                key: 'visit',
                header: 'Visit Date',
                className: `${FROM_MEDIUM} px-2 w-24 font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap`,
                cell: (c) => c.visitDate?.split('T')[0] || c.visitDate,
              },
              {
                key: 'status',
                header: <>Status &amp; Decision</>,
                className: `${FROM_MEDIUM} px-2 w-36 @5xl:w-[17%]`,
                cell: renderCandidateStatus,
              },
              {
                // Holds the status too while the table is narrow.
                key: 'actions',
                header: (
                  <>
                    <span className="@min-[44rem]:hidden">Status</span>
                    <span className="hidden @min-[44rem]:inline">Actions</span>
                  </>
                ),
                className: 'pl-1.5 pr-2.5 w-[10.25rem] @min-[44rem]:text-right @min-[44rem]:pr-4 @min-[44rem]:w-44',
                cell: (c) => (
                  <>
                    <div className="@min-[44rem]:hidden mb-1.5">{renderCandidateStatus(c)}</div>
                    {renderListAction(c)}
                  </>
                ),
              },
            ]}
          />
          <Pagination
            total={candidateTotal}
            page={candidatePage}
            pageSize={CANDIDATE_PAGE_SIZE}
            onPageChange={setCandidatePage}
            compact
            loading={loading}
          />
        </div>
      )}

      </>
      )}

      {/* ====================================================
          MODALS & SLIDE-OVER INSPECTOR
          ==================================================== */}
      <CandidateDrawer
        candidate={drawerCandidate}
        isOpen={Boolean(drawerCandidate)}
        canEvaluate={!isTeamLeader}
        canEvaluateMr={canEvaluateMr}
        showTeamLeader={!isTeamLeader}
        onClose={() => setDrawerCandidate(null)}
        onVerified={(updated) => {
          setDrawerCandidate(updated);
          void loadData();
        }}
        onEvaluateRound={(c) => {
          setDrawerCandidate(null);
          setEvaluateCandidate(c);
        }}
      />

      {qrModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-md max-h-[92dvh] overflow-y-auto">
            <div className="px-4 sm:px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <QrCode className="w-5 h-5 text-[#072b53] dark:text-amber-400" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Walk-In Candidate QR Registration
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setQrModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 sm:p-6 text-center space-y-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Candidates can scan this QR code at reception to fill the walk-in form. Submissions
                automatically appear in <strong>Walk-In Registered</strong> for HR verification.
              </p>
              <div className="inline-block p-4 bg-white rounded-lg border border-slate-200 shadow-xs">
                <img
                  src={`https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(walkInUrl)}`}
                  alt="Walk-In Registration QR Code"
                  className="w-48 h-48 mx-auto"
                />
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-600 dark:text-slate-300 break-all">
                {walkInUrl}
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(walkInUrl);
                    notifySuccess('Walk-in registration link copied!');
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copy Link
                </button>
                <a
                  href={walkInUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open Form
                </a>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#072b53] text-white text-xs font-bold hover:bg-[#0a3869] cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5 text-amber-400" />
                  Print QR
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {evaluateCandidate && (
        <EvaluateRoundModal
          candidate={evaluateCandidate}
          isOpen={Boolean(evaluateCandidate)}
          onClose={() => setEvaluateCandidate(null)}
          onSubmit={handleEvaluateRound}
        />
      )}

      <AddCandidateModal
        isOpen={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        onSubmit={handleCreateCandidate}
      />
    </div>
  );
}

function LoadMoreButton({
  shown,
  total,
  loading,
  onClick,
}: {
  shown: number;
  total: number;
  loading: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={loading}
      onClick={onClick}
      className="w-full py-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
    >
      {loading ? 'Loading…' : `Load more (${shown} of ${total})`}
    </button>
  );
}
