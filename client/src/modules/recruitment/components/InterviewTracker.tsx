import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Plus,
  RefreshCw,
  CheckCircle2,
  UserX,
  X,
  Clock,
} from 'lucide-react';
import { SelectDropdown } from '../../../components/ui/SelectDropdown';
import { notifyError, notifySuccess } from '../../../services/toast';
import { recruitmentApi } from '../recruitment.api';
import type {
  Candidate,
  Interview,
  InterviewStatus,
  RecruitmentDepartment,
  ScheduleInterviewPayload,
} from '../types';

const TZ = 'Asia/Kolkata';

/** yyyy-MM-dd for a Date, in IST. */
function istDateKey(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);
}
function istTodayKey(): string {
  return istDateKey(new Date());
}
function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-IN', {
    timeZone: TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}
const STATUS_STYLE: Record<InterviewStatus, { label: string; cls: string; dot: string }> = {
  SCHEDULED: { label: 'Scheduled', cls: 'bg-sky-100 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300', dot: 'bg-sky-500' },
  ARRIVED: { label: 'Arrived', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300', dot: 'bg-emerald-500' },
  NO_SHOW: { label: 'No show', cls: 'bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300', dot: 'bg-rose-500' },
  DONE: { label: 'Done', cls: 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300', dot: 'bg-slate-400' },
  CANCELLED: { label: 'Cancelled', cls: 'bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500', dot: 'bg-slate-300' },
};

const MODE_OPTIONS = [
  { value: 'WALK_IN', label: 'Walk-in' },
  { value: 'ONLINE_PORTAL', label: 'Online portal' },
  { value: 'PHONE', label: 'Phone call' },
  { value: 'OTHER', label: 'Other' },
];

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function InterviewTracker({ canManage }: { canManage: boolean }) {
  const [monthCursor, setMonthCursor] = useState(() => {
    const n = new Date();
    return { year: n.getFullYear(), month: n.getMonth() }; // month 0-11 (local)
  });
  const [interviews, setInterviews] = useState<Interview[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedDay, setSelectedDay] = useState<string>(istTodayKey());
  const [scheduleOpen, setScheduleOpen] = useState(false);

  const range = useMemo(() => {
    const from = new Date(monthCursor.year, monthCursor.month, 1, 0, 0, 0);
    const to = new Date(monthCursor.year, monthCursor.month + 1, 0, 23, 59, 59);
    return { from: from.toISOString(), to: to.toISOString() };
  }, [monthCursor]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await recruitmentApi.getInterviews({ from: range.from, to: range.to });
      setInterviews(data);
    } catch (err: any) {
      notifyError(err?.message || 'Failed to load interviews.');
      setInterviews([]);
    } finally {
      setLoading(false);
    }
  }, [range.from, range.to]);

  useEffect(() => {
    void load();
  }, [load]);

  // Group interviews by IST day key.
  const byDay = useMemo(() => {
    const map = new Map<string, Interview[]>();
    for (const i of interviews) {
      const key = istDateKey(new Date(i.scheduledAt));
      const arr = map.get(key) ?? [];
      arr.push(i);
      map.set(key, arr);
    }
    return map;
  }, [interviews]);

  // Calendar grid cells for the displayed month.
  const cells = useMemo(() => {
    const first = new Date(monthCursor.year, monthCursor.month, 1);
    const startWeekday = first.getDay();
    const daysInMonth = new Date(monthCursor.year, monthCursor.month + 1, 0).getDate();
    const out: Array<{ key: string; day: number } | null> = [];
    for (let i = 0; i < startWeekday; i++) out.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      const key = istDateKey(new Date(monthCursor.year, monthCursor.month, d, 12));
      out.push({ key, day: d });
    }
    return out;
  }, [monthCursor]);

  const dayInterviews = useMemo(
    () => (byDay.get(selectedDay) ?? []).slice().sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt)),
    [byDay, selectedDay],
  );

  const monthTitle = new Date(monthCursor.year, monthCursor.month, 1).toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
  });

  async function act(fn: () => Promise<unknown>, okMsg: string) {
    try {
      await fn();
      notifySuccess(okMsg);
      await load();
    } catch (err: any) {
      notifyError(err?.message || 'Action failed.');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="p-2 rounded-xl bg-[#072b53] text-amber-400 shadow-sm">
            <CalendarClock className="w-5 h-5" />
          </span>
          <div>
            <h2 className="text-lg font-black tracking-tight text-slate-900 dark:text-white">Interview Tracker</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Schedule, track arrivals and manage upcoming interviews.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {canManage && (
            <button
              type="button"
              onClick={() => setScheduleOpen(true)}
              className="px-4 py-2 rounded-lg text-xs font-bold text-white bg-[#072b53] hover:bg-[#0a3869] shadow-sm flex items-center gap-2"
            >
              <Plus className="w-4 h-4 text-amber-400" />
              Schedule Interview
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
        {/* Calendar */}
        <div className="lg:col-span-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 shadow-xs">
          <div className="flex items-center justify-between mb-3">
            <button
              type="button"
              onClick={() => setMonthCursor((c) => {
                const m = c.month - 1;
                return m < 0 ? { year: c.year - 1, month: 11 } : { year: c.year, month: m };
              })}
              className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-sm font-bold text-slate-900 dark:text-white">{monthTitle}</span>
            <button
              type="button"
              onClick={() => setMonthCursor((c) => {
                const m = c.month + 1;
                return m > 11 ? { year: c.year + 1, month: 0 } : { year: c.year, month: m };
              })}
              className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center">
            {WEEKDAYS.map((w) => (
              <div key={w} className="text-[10px] font-bold text-slate-400 py-1">{w}</div>
            ))}
            {cells.map((cell, idx) => {
              if (!cell) return <div key={`e${idx}`} />;
              const items = byDay.get(cell.key) ?? [];
              const isToday = cell.key === istTodayKey();
              const isSelected = cell.key === selectedDay;
              return (
                <button
                  key={cell.key}
                  type="button"
                  onClick={() => setSelectedDay(cell.key)}
                  className={`aspect-square rounded-lg flex flex-col items-center justify-center text-xs transition-colors border ${
                    isSelected
                      ? 'bg-[#072b53] text-white border-[#072b53]'
                      : isToday
                        ? 'border-amber-400 text-slate-900 dark:text-white'
                        : 'border-transparent hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <span className="font-semibold">{cell.day}</span>
                  {items.length > 0 && (
                    <span className={`mt-0.5 inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 rounded-full text-[9px] font-bold ${
                      isSelected ? 'bg-white/20 text-white' : 'bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
                    }`}>
                      {items.length}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Selected-day list */}
        <div className="lg:col-span-2 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 shadow-xs">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">
            {selectedDay === istTodayKey() ? 'Today' : new Date(`${selectedDay}T12:00`).toLocaleDateString('en-IN', { weekday: 'long', day: '2-digit', month: 'short' })}
            {' '}
            <span className="text-slate-400 font-normal">({dayInterviews.length})</span>
          </h3>
          {dayInterviews.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">No interviews on this day.</p>
          ) : (
            <div className="space-y-2.5 max-h-[460px] overflow-y-auto -mx-1 px-1">
              {dayInterviews.map((i) => {
                const s = STATUS_STYLE[i.status];
                const active = i.status === 'SCHEDULED';
                return (
                  <div key={i.id} className="p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                          {i.candidate?.fullName ?? 'Candidate'}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {i.candidate?.appliedRole || i.candidate?.department} · {i.round === 'MR_ROUND' ? 'MR round' : 'HR round'}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" /> {timeLabel(i.scheduledAt)}
                          {i.candidate?.phone && <span className="ml-1">· {i.candidate.phone}</span>}
                        </div>
                      </div>
                      <span className={`shrink-0 px-1.5 py-px rounded text-[10px] font-semibold ${s.cls}`}>{s.label}</span>
                    </div>
                    {canManage && active && (
                      <div className="flex flex-wrap gap-1.5 mt-2.5">
                        <button
                          type="button"
                          onClick={() => void act(() => recruitmentApi.markInterviewArrived(i.id), 'Marked arrived — HR round started.')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold hover:bg-emerald-700"
                        >
                          <CheckCircle2 className="w-3 h-3" /> Arrived
                        </button>
                        <button
                          type="button"
                          onClick={() => void act(() => recruitmentApi.updateInterview(i.id, { status: 'NO_SHOW' }), 'Marked as no-show.')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[11px] font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
                          <UserX className="w-3 h-3" /> No show
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const next = window.prompt('Reschedule to (YYYY-MM-DD HH:mm, 24h):');
                            if (!next) return;
                            const parsed = new Date(next.replace(' ', 'T'));
                            if (Number.isNaN(parsed.getTime())) {
                              notifyError('Could not read that date/time.');
                              return;
                            }
                            void act(() => recruitmentApi.updateInterview(i.id, { scheduledAt: parsed.toISOString() }), 'Interview rescheduled.');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          Reschedule
                        </button>
                        <button
                          type="button"
                          onClick={() => void act(() => recruitmentApi.updateInterview(i.id, { status: 'CANCELLED' }), 'Interview cancelled.')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                    {canManage && i.status === 'ARRIVED' && (
                      <div className="mt-2.5">
                        <button
                          type="button"
                          onClick={() => void act(() => recruitmentApi.updateInterview(i.id, { status: 'DONE' }), 'Interview marked done.')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          Mark done
                        </button>
                      </div>
                    )}
                    {i.notes && <p className="text-[11px] text-slate-500 mt-2 italic">“{i.notes}”</p>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {scheduleOpen && (
        <ScheduleModal
          onClose={() => setScheduleOpen(false)}
          defaultDay={selectedDay}
          onScheduled={() => {
            setScheduleOpen(false);
            void load();
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Schedule modal
// ---------------------------------------------------------------------------

function ScheduleModal({
  onClose,
  onScheduled,
  defaultDay,
}: {
  onClose: () => void;
  onScheduled: () => void;
  defaultDay: string;
}) {
  const [mode, setMode] = useState<'NEW' | 'EXISTING'>('NEW');
  const [submitting, setSubmitting] = useState(false);

  // New-candidate fields
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [department, setDepartment] = useState<RecruitmentDepartment>('SALES');
  const [appliedRole, setAppliedRole] = useState('');

  // Existing-candidate picker
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [candidateId, setCandidateId] = useState('');

  // Interview fields
  const [date, setDate] = useState(defaultDay);
  const [time, setTime] = useState('10:00');
  const [round, setRound] = useState<'HR_ROUND' | 'MR_ROUND'>('HR_ROUND');
  const [arrangedMode, setArrangedMode] = useState('PHONE');
  const [interviewer, setInterviewer] = useState('');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (mode !== 'EXISTING' || candidates.length) return;
    recruitmentApi
      .getCandidates()
      .then(setCandidates)
      .catch(() => setCandidates([]));
  }, [mode, candidates.length]);

  async function submit() {
    if (!date || !time) {
      notifyError('Pick a date and time.');
      return;
    }
    const scheduledAt = new Date(`${date}T${time}`);
    if (Number.isNaN(scheduledAt.getTime())) {
      notifyError('Invalid date/time.');
      return;
    }
    const payload: ScheduleInterviewPayload = {
      scheduledAt: scheduledAt.toISOString(),
      round,
      mode: arrangedMode,
      interviewer: interviewer.trim() || undefined,
      notes: notes.trim() || undefined,
    };
    if (mode === 'EXISTING') {
      if (!candidateId) {
        notifyError('Select a candidate.');
        return;
      }
      payload.candidateId = candidateId;
    } else {
      if (!fullName.trim() || !phone.trim()) {
        notifyError('Name and phone are required.');
        return;
      }
      payload.fullName = fullName.trim();
      payload.phone = phone.trim();
      payload.email = email.trim() || undefined;
      payload.department = department;
      payload.appliedRole = appliedRole.trim() || undefined;
    }

    setSubmitting(true);
    try {
      await recruitmentApi.scheduleInterview(payload);
      notifySuccess('Interview scheduled.');
      onScheduled();
    } catch (err: any) {
      notifyError(err?.message || 'Could not schedule the interview.');
    } finally {
      setSubmitting(false);
    }
  }

  const field = 'w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#072b53]/30';
  const label = 'block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
      <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-lg overflow-hidden max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white inline-flex items-center gap-2">
            <CalendarClock className="w-5 h-5 text-[#072b53] dark:text-amber-400" /> Schedule Interview
          </h3>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setMode('NEW')}
              className={`px-3 py-1.5 rounded-lg ${mode === 'NEW' ? 'bg-white dark:bg-slate-950 text-[#072b53] dark:text-amber-300 shadow-sm' : 'text-slate-500'}`}
            >
              New candidate
            </button>
            <button
              type="button"
              onClick={() => setMode('EXISTING')}
              className={`px-3 py-1.5 rounded-lg ${mode === 'EXISTING' ? 'bg-white dark:bg-slate-950 text-[#072b53] dark:text-amber-300 shadow-sm' : 'text-slate-500'}`}
            >
              Existing candidate
            </button>
          </div>

          {mode === 'NEW' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className={label}>Full name *</label>
                <input className={field} value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="e.g. Rohan Deshmukh" />
              </div>
              <div>
                <label className={label}>Phone *</label>
                <input className={field} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 …" />
              </div>
              <div>
                <label className={label}>Email</label>
                <input className={field} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="optional" />
              </div>
              <div>
                <label className={label}>Department</label>
                <SelectDropdown
                  value={department}
                  onChange={(v) => setDepartment(v as RecruitmentDepartment)}
                  options={[{ value: 'SALES', label: 'Sales' }, { value: 'DIGITAL', label: 'Digital' }]}
                />
              </div>
              <div>
                <label className={label}>Applied role</label>
                <input className={field} value={appliedRole} onChange={(e) => setAppliedRole(e.target.value)} placeholder="optional" />
              </div>
            </div>
          ) : (
            <div>
              <label className={label}>Candidate *</label>
              <SelectDropdown
                value={candidateId}
                onChange={setCandidateId}
                placeholder={candidates.length ? 'Select a candidate' : 'Loading candidates…'}
                options={candidates.map((c) => ({ value: c.id, label: `${c.fullName} · ${c.phone}` }))}
              />
            </div>
          )}

          <div className="h-px bg-slate-100 dark:bg-slate-800" />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={label}>Date *</label>
              <input type="date" className={field} value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div>
              <label className={label}>Time *</label>
              <input type="time" className={field} value={time} onChange={(e) => setTime(e.target.value)} />
            </div>
            <div>
              <label className={label}>Round</label>
              <SelectDropdown
                value={round}
                onChange={(v) => setRound(v as 'HR_ROUND' | 'MR_ROUND')}
                options={[{ value: 'HR_ROUND', label: 'HR round' }, { value: 'MR_ROUND', label: 'MR round' }]}
              />
            </div>
            <div>
              <label className={label}>Arranged via</label>
              <SelectDropdown value={arrangedMode} onChange={setArrangedMode} options={MODE_OPTIONS} />
            </div>
            <div className="sm:col-span-2">
              <label className={label}>Interviewer</label>
              <input className={field} value={interviewer} onChange={(e) => setInterviewer(e.target.value)} placeholder="optional" />
            </div>
            <div className="sm:col-span-2">
              <label className={label}>Notes</label>
              <textarea className={`${field} min-h-[64px]`} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Called in, coming tomorrow morning." />
            </div>
          </div>
        </div>

        <div className="px-5 py-4 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-2.5">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800">
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submit()}
            className="px-4 py-2 rounded-lg text-xs font-bold text-white bg-[#072b53] hover:bg-[#0a3869] disabled:opacity-60 inline-flex items-center gap-2"
          >
            {submitting && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
            Schedule
          </button>
        </div>
      </div>
    </div>
  );
}
