import { useEffect, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { notifySuccess } from '../../../services/toast';
import { attendanceApi } from '../attendance.api';
import { isListedStaff } from '../staffFilter';
import type { ShortDayPerson } from '../types';
import { LimitedTextarea } from '../../../components/ui/LimitedTextarea';

function clock(iso?: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' });
}

/**
 * HR counts one date as a full day for everyone who punched in but is short of a full
 * day, e.g. when the office closed early. Everyone is ticked; HR can untick people.
 */
export function FullDayForAllModal({
  date,
  onClose,
  onSaved,
}: {
  /** yyyy-MM-dd */
  date: string;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const [people, setPeople] = useState<ShortDayPerson[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    attendanceApi
      .getShortDays(date)
      .then((res) => {
        if (!alive) return;
        const listed = res.filter((p) => isListedStaff(p.user.employeeId));
        setPeople(listed);
        setPicked(new Set(listed.map((p) => p.userId)));
      })
      .catch((err) => {
        if (!alive) return;
        setPeople([]);
        setError(err?.message || 'Could not load the list');
      });
    return () => {
      alive = false;
    };
  }, [date]);

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 3) {
      setError('Write a reason.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const { marked } = await attendanceApi.markFullDay({ attendanceDate: date, userIds: [...picked], reason: reason.trim() });
      notifySuccess(`Marked as full day for ${marked} ${marked === 1 ? 'person' : 'people'}. They have been notified.`);
      await onSaved();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Could not mark the day');
    } finally {
      setBusy(false);
    }
  };

  const dayLabel = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const all = !!people?.length && picked.size === people.length;
  const box = 'h-4 w-4 shrink-0 accent-emerald-600 cursor-pointer';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Mark full day for everyone"
        className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 shadow-xl w-full max-w-lg max-h-full overflow-hidden flex flex-col"
      >
        <div className="shrink-0 px-6 py-4 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Mark full day for everyone</h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">{dayLabel}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {people === null ? (
          <p className="p-8 text-center text-xs text-slate-500">Loading…</p>
        ) : people.length === 0 ? (
          <p className={`p-8 text-center text-xs ${error ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}`}>
            {error ?? 'Everyone who came in on this day already has a full day.'}
          </p>
        ) : (
          <form onSubmit={(e) => void submit(e)} className="min-h-0 flex flex-col gap-3 p-5 sm:px-6 text-xs">
            {error && (
              <div className="shrink-0 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 dark:bg-rose-950/40 dark:border-rose-900 dark:text-rose-300">
                {error}
              </div>
            )}
            <div className="min-h-0 flex flex-col rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden">
              <label className="shrink-0 flex items-center gap-2.5 px-3 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700 font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={all}
                  ref={(el) => {
                    if (el) el.indeterminate = picked.size > 0 && !all;
                  }}
                  onChange={() => setPicked(all ? new Set() : new Set(people.map((p) => p.userId)))}
                  className={box}
                />
                Short of a full day
                <span className="ml-auto font-normal text-slate-500 dark:text-slate-400">
                  {picked.size} of {people.length} selected
                </span>
              </label>
              <div className="min-h-24 max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                {people.map((p) => (
                  <label key={p.userId} className="flex items-center gap-2.5 px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer">
                    <input type="checkbox" checked={picked.has(p.userId)} onChange={() => toggle(p.userId)} className={box} />
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-slate-900 dark:text-white">{p.user.name}</span>
                      <span className="block font-mono text-[10px] text-slate-500 dark:text-slate-400">{p.user.employeeId}</span>
                    </span>
                    <span className="ml-auto shrink-0 text-right tabular-nums text-slate-600 dark:text-slate-300">
                      {clock(p.firstPunchIn)} – {p.lastPunchOut ? clock(p.lastPunchOut) : 'no out punch'}
                      {p.totalWorkHours > 0 && <span className="block text-[10px] text-slate-500 dark:text-slate-400">{p.totalWorkHours}h</span>}
                    </span>
                  </label>
                ))}
              </div>
            </div>
            <div className="shrink-0">
              <label htmlFor="full-day-reason" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Reason</label>
              <LimitedTextarea
                id="full-day-reason"
                rows={2}
                required
                minLength={3}
                maxLength={170}
                placeholder="Office closed early..."
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 dark:bg-slate-900 px-3 py-2"
              />
            </div>
            <p className="shrink-0 text-[11px] text-slate-500 dark:text-slate-400">
              Counts as Present with 8.5 hours. Punch times stay the same, late marks are cleared and each person is told the reason.
              People on leave, working from home or absent are not included.
            </p>
            <div className="shrink-0 flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy || picked.size === 0}
                className="px-4 py-2 rounded-lg bg-[#072b53] hover:bg-[#051e3b] text-white shadow-xs font-semibold disabled:opacity-60 cursor-pointer disabled:cursor-not-allowed"
              >
                {busy ? 'Saving…' : `Mark ${picked.size} as full day`}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
