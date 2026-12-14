import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, CalendarClock, CheckCircle2, Clock, UserX } from 'lucide-react';
import { recruitmentApi } from '../../recruitment/recruitment.api';
import type { Interview, InterviewStatus } from '../../recruitment/types';

const REFRESH_MS = 2 * 60_000;
const TZ = 'Asia/Kolkata';

function timeLabel(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-IN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: true });
}

const STATUS_STYLE: Record<InterviewStatus, { label: string; cls: string }> = {
  SCHEDULED: { label: 'Scheduled', cls: 'bg-sky-100 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300' },
  ARRIVED: { label: 'Arrived', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300' },
  NO_SHOW: { label: 'No show', cls: 'bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300' },
  DONE: { label: 'Done', cls: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' },
  CANCELLED: { label: 'Cancelled', cls: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400 line-through' },
};

/**
 * "Interviews today" overview card for HR and team leads: a live count plus
 * the day's scheduled interviews. Clicking through opens the recruitment
 * interview tracker.
 */
export function TodayInterviewsCard() {
  const navigate = useNavigate();
  const [items, setItems] = useState<Interview[] | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await recruitmentApi.getTodayInterviews();
      setItems(res.items ?? []);
    } catch {
      setItems([]);
    }
  }, []);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, REFRESH_MS);
    return () => window.clearInterval(id);
  }, [load]);

  const pending = (items ?? []).filter((i) => i.status === 'SCHEDULED').length;
  const arrived = (items ?? []).filter((i) => i.status === 'ARRIVED').length;

  return (
    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
          <CalendarClock className="w-4 h-4 text-[#072b53] dark:text-amber-400" />
          Interviews Today{items ? ` (${items.length})` : ''}
        </h2>
        <button
          type="button"
          onClick={() => navigate('/recruitment?tab=interviews')}
          className="text-xs font-semibold text-[#072b53] dark:text-amber-400 inline-flex items-center gap-1 hover:underline"
        >
          Tracker <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {items === null ? (
        <p className="text-xs text-slate-500 py-4 text-center">Loading…</p>
      ) : items.length === 0 ? (
        <p className="text-xs text-slate-500 py-4 text-center">No interviews scheduled for today.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="p-3 rounded-xl bg-sky-50/80 border border-sky-200/70 dark:bg-sky-950/30 dark:border-sky-900/50">
              <div className="text-[11px] text-sky-700 dark:text-sky-300 font-semibold inline-flex items-center gap-1">
                <Clock className="w-3 h-3" /> Awaiting
              </div>
              <div className="text-lg font-bold text-sky-900 dark:text-sky-100">{pending}</div>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50/80 border border-emerald-200/70 dark:bg-emerald-950/30 dark:border-emerald-900/50">
              <div className="text-[11px] text-emerald-700 dark:text-emerald-300 font-semibold inline-flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" /> Arrived
              </div>
              <div className="text-lg font-bold text-emerald-900 dark:text-emerald-100">{arrived}</div>
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto -mx-1 px-1">
            {items.map((i) => {
              const s = STATUS_STYLE[i.status];
              return (
                <div key={i.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-semibold text-slate-900 dark:text-white truncate">
                        {i.candidate?.fullName ?? 'Candidate'}
                      </span>
                      {i.status === 'NO_SHOW' && <UserX className="w-3 h-3 text-rose-500 shrink-0" />}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {i.candidate?.appliedRole || i.candidate?.department} · {i.round === 'MR_ROUND' ? 'MR round' : 'HR round'}
                    </div>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <div className="font-mono text-[11px] text-slate-700 dark:text-slate-300">{timeLabel(i.scheduledAt)}</div>
                    <span className={`inline-block px-1.5 py-px rounded text-[10px] font-semibold ${s.cls}`}>{s.label}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
