import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, Clock3, MinusCircle, X, XCircle } from 'lucide-react';
import { PersonPhoto } from '../../components/ui/PersonPhoto';
import type { ApprovalDecision, LeaveRequest } from './types';

export interface LeaveRequestActions {
  showTeamLeadActions: boolean;
  showHrActions: boolean;
  showCancel: boolean;
}

interface Props {
  req: LeaveRequest;
  typeLabel: string;
  typeClasses: string;
  statusClasses: string;
  photos: (string | undefined)[];
  actions: LeaveRequestActions;
  busy: boolean;
  onDecision: (stage: 'TEAM_LEAD' | 'HR', decision: 'APPROVED' | 'REJECTED') => void;
  onCancel: () => void;
  onClose: () => void;
}

const dateFmt = (iso: string) =>
  new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });

const dateTimeFmt = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

const titleCase = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();

/** One leave request in full, opened from its row on the Leave page. */
export function LeaveRequestDetailPanel({
  req,
  typeLabel,
  typeClasses,
  statusClasses,
  photos,
  actions,
  busy,
  onDecision,
  onCancel,
  onClose,
}: Props) {
  const closeRef = useRef<HTMLButtonElement>(null);
  // Closing plays the slide-out first; then the parent unmounts the panel and runs `after`.
  const [closing, setClosing] = useState(false);
  const afterClose = useRef<(() => void) | null>(null);
  const finished = useRef(false);

  const finish = useCallback(() => {
    if (finished.current) return;
    finished.current = true;
    onClose();
    afterClose.current?.();
  }, [onClose]);

  const requestClose = useCallback(
    (after?: () => void) => {
      if (closing) return;
      afterClose.current = after ?? null;
      setClosing(true);
    },
    [closing],
  );

  // Unmount once the slide-out (0.22s, see .animate-drawer-out) has played.
  useEffect(() => {
    if (!closing) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t = window.setTimeout(finish, reduced ? 0 : 220);
    return () => window.clearTimeout(t);
  }, [closing, finish]);

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    closeRef.current?.focus({ preventScroll: true });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') requestClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      previouslyFocused?.focus({ preventScroll: true });
    };
  }, [requestClose]);

  const sameDay = req.startDate.slice(0, 10) === req.endDate.slice(0, 10);
  const cancelledEarly = req.status === 'CANCELLED' && req.teamLeadStatus === 'PENDING' && req.hrStatus === 'PENDING';
  const stage = actions.showHrActions ? 'HR' : 'TEAM_LEAD';
  const canDecide = actions.showTeamLeadActions || actions.showHrActions;

  // On document.body so nothing on the page (transforms, stacking, toasts) can affect it.
  return createPortal(
    <div className="fixed inset-0 z-[10000] flex justify-end overflow-hidden">
      <div
        className={`absolute inset-0 bg-slate-900/50 ${closing ? 'animate-drawer-overlay-out' : 'animate-overlay-in'}`}
        aria-hidden
        onClick={() => requestClose()}
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="leave-detail-title"
        className={`relative flex h-full h-dvh w-full sm:max-w-md flex-col bg-white shadow-2xl dark:bg-[#0f172a] ${closing ? 'animate-drawer-out' : 'animate-drawer-in'}`}
      >
        <header className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 sm:px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <PersonPhoto
              name={req.user.name}
              sources={photos}
              className="shrink-0 w-12 h-12 rounded-full object-cover ring-1 ring-slate-200 dark:ring-slate-700 text-sm"
              initialsClassName="bg-[#072b53] text-white font-bold"
            />
            <div className="min-w-0">
              <h2 id="leave-detail-title" className="text-base font-bold text-slate-900 dark:text-white break-words">
                {req.user.name}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                <span className="font-mono">{req.user.employeeId}</span>
                {req.user.team?.name ? ` · ${req.user.team.name}` : ''}
              </p>
            </div>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={() => requestClose()}
            aria-label="Close details"
            className="shrink-0 rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-5 space-y-6 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`inline-flex text-xs font-semibold px-2.5 py-1 rounded-md border ${typeClasses}`}>{typeLabel}</span>
            <span className={`inline-flex text-xs font-bold px-2.5 py-1 rounded-full border ${statusClasses}`}>
              {titleCase(req.status)}
            </span>
          </div>

          <Section title="Leave">
            <Row label={sameDay ? 'Date' : 'Dates'}>
              {sameDay ? dateFmt(req.startDate) : `${dateFmt(req.startDate)} – ${dateFmt(req.endDate)}`}
            </Row>
            <Row label="Days">
              {req.totalDays} {req.totalDays === 1 ? 'day' : 'days'}
            </Row>
            <Row label="Applied">{dateTimeFmt(req.createdAt)}</Row>
          </Section>

          <Section title="Reason">
            <p className="whitespace-pre-wrap break-words leading-relaxed text-slate-800 dark:text-slate-200">
              {req.reason?.trim() || <span className="text-slate-400">No reason given.</span>}
            </p>
          </Section>

          <Section title="Approvals">
            {cancelledEarly ? (
              <p className="text-slate-500 dark:text-slate-400">Cancelled by the employee before any approval.</p>
            ) : (
              <ol className="space-y-3">
                <Step
                  label="Team Lead"
                  decision={req.status === 'CANCELLED' && req.teamLeadStatus === 'PENDING' ? 'CANCELLED' : req.teamLeadStatus}
                  by={req.teamLeadApprovedBy?.name}
                  at={req.teamLeadApprovedAt}
                  remarks={req.teamLeadRemarks}
                />
                <Step
                  label="HR"
                  decision={req.status === 'CANCELLED' && req.hrStatus === 'PENDING' ? 'CANCELLED' : req.hrStatus}
                  by={req.hrApprovedBy?.name}
                  at={req.hrApprovedAt}
                  remarks={req.hrRemarks}
                />
              </ol>
            )}
          </Section>
        </div>

        {(canDecide || actions.showCancel) && (
          <footer className="flex items-center gap-2 border-t border-slate-200 dark:border-slate-800 px-4 sm:px-5 py-3">
            {canDecide && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => requestClose(() => onDecision(stage, 'REJECTED'))}
                  className="flex-1 inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 text-sm font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50 cursor-pointer"
                >
                  <XCircle className="w-4 h-4" />
                  {stage === 'HR' ? 'HR Reject' : 'TL Reject'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => requestClose(() => onDecision(stage, 'APPROVED'))}
                  className="flex-1 inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold disabled:opacity-50 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {stage === 'HR' ? 'HR Approve' : 'TL Approve'}
                </button>
              </>
            )}
            {actions.showCancel && (
              <button
                type="button"
                disabled={busy}
                onClick={() => requestClose(onCancel)}
                className="flex-1 inline-flex h-10 items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                Cancel leave
              </button>
            )}
          </footer>
        )}
      </aside>
    </div>,
    document.body,
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2.5">
      <h3 className="text-[10.5px] font-bold uppercase tracking-[0.12em] text-slate-400 dark:text-slate-500">{title}</h3>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr] gap-3">
      <span className="text-slate-500 dark:text-slate-400">{label}</span>
      <span className="font-medium text-slate-900 dark:text-slate-100">{children}</span>
    </div>
  );
}

function Step({
  label,
  decision,
  by,
  at,
  remarks,
}: {
  label: string;
  decision: ApprovalDecision | 'CANCELLED';
  by?: string;
  at?: string | null;
  remarks?: string | null;
}) {
  const tone =
    decision === 'APPROVED'
      ? 'text-emerald-700 dark:text-emerald-400'
      : decision === 'REJECTED'
        ? 'text-rose-700 dark:text-rose-400'
        : decision === 'CANCELLED'
          ? 'text-slate-400'
          : 'text-amber-700 dark:text-amber-400';
  const Icon = decision === 'APPROVED' ? CheckCircle2 : decision === 'REJECTED' ? XCircle : decision === 'CANCELLED' ? MinusCircle : Clock3;
  const word = decision === 'CANCELLED' ? 'Not needed' : titleCase(decision);
  return (
    <li className="flex gap-2.5">
      <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${tone}`} />
      <div className="min-w-0 space-y-0.5">
        <div>
          <span className="text-slate-500 dark:text-slate-400">{label}</span>{' '}
          <span className={`font-semibold ${tone}`}>{word}</span>
        </div>
        {(by || at) && (
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {by}
            {by && at ? ' · ' : ''}
            {at ? dateTimeFmt(at) : ''}
          </div>
        )}
        {remarks?.trim() && (
          <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-words border-l-2 border-slate-200 dark:border-slate-700 pl-2">
            {remarks}
          </p>
        )}
      </div>
    </li>
  );
}
