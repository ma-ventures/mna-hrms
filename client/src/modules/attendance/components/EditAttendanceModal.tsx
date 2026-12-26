import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { notifyError, notifySuccess } from '../../../services/toast';
import { attendanceApi } from '../attendance.api';
import type { AttendanceMasterRecord } from '../types';
import { LimitedTextarea } from '../../../components/ui/LimitedTextarea';

const TZ = 'Asia/Kolkata';

/** HH:mm of an ISO time on the office clock, or '' if there is none. */
function officeHm(iso?: string | null): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(
    new Date(iso),
  );
}

/** yyyy-MM-dd + HH:mm (IST) as an ISO timestamp. */
function toIso(date: string, hm: string): string {
  return new Date(`${date}T${hm}:00+05:30`).toISOString();
}

/**
 * HR corrects one person's in and/or out time for a day, or counts it as a full day
 * whatever the hours (e.g. the office closed early). Saved as an approved
 * regularization, so it shows in the Corrections tab, the employee is told,
 * and the biometric sync keeps these times. Only the times HR changes are sent.
 */
export function EditAttendanceModal({
  record,
  onClose,
  onSaved,
}: {
  record: AttendanceMasterRecord;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const date = record.attendanceDate.slice(0, 10);
  const recordedIn = officeHm(record.firstPunchIn);
  const recordedOut = officeHm(record.lastPunchOut);
  const [inTime, setInTime] = useState(recordedIn);
  const [outTime, setOutTime] = useState(recordedOut);
  const [fullDay, setFullDay] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const inChanged = !!inTime && inTime !== recordedIn;
  const outChanged = !!outTime && outTime !== recordedOut;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (reason.trim().length < 3) {
      setError('Write a reason.');
      return;
    }
    if (!fullDay && !inChanged && !outChanged) {
      setError('Change the in time or the out time, or mark it as a full day.');
      return;
    }
    if (!fullDay && inTime && outTime && outTime <= inTime) {
      setError('Out time must be after the in time.');
      return;
    }
    setBusy(true);
    try {
      await attendanceApi.hrEditAttendance({
        userId: record.userId,
        attendanceDate: date,
        ...(fullDay
          ? { fullDay: true }
          : {
              ...(inChanged ? { inTime: toIso(date, inTime) } : {}),
              ...(outChanged ? { outTime: toIso(date, outTime) } : {}),
            }),
        reason: reason.trim(),
      });
      notifySuccess(`Attendance updated. ${record.user.name} has been notified.`);
      await onSaved();
      onClose();
    } catch (err: any) {
      const msg = err?.message || 'Failed to update attendance';
      setError(msg);
      notifyError(msg);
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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 shadow-xl w-full max-w-md overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Edit attendance</h2>
            <p className="text-[11px] text-slate-500">
              {record.user.name} ({record.user.employeeId}) · {dayLabel}
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded-lg text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={(e) => void submit(e)} className="p-6 space-y-3 text-xs">
          {error && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700">{error}</div>}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">In time</label>
              <input
                type="time"
                value={inTime}
                disabled={fullDay}
                onChange={(e) => setInTime(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 dark:bg-slate-900 px-3 py-2 disabled:opacity-50"
              />
              <p className="mt-1 text-[10px] text-slate-500">Recorded: {recordedIn || 'none'}</p>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Out time</label>
              <input
                type="time"
                value={outTime}
                disabled={fullDay}
                onChange={(e) => setOutTime(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 dark:bg-slate-900 px-3 py-2 disabled:opacity-50"
              />
              <p className="mt-1 text-[10px] text-slate-500">Recorded: {recordedOut || 'none'}</p>
            </div>
          </div>
          <label
            className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 cursor-pointer transition-colors ${
              fullDay
                ? 'border-emerald-300 bg-emerald-50 dark:border-emerald-500/40 dark:bg-emerald-500/10'
                : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/50'
            }`}
          >
            <input
              type="checkbox"
              checked={fullDay}
              onChange={(e) => {
                setFullDay(e.target.checked);
                setError(null);
                // The recorded times stay as they are on a full day.
                setInTime(recordedIn);
                setOutTime(recordedOut);
              }}
              className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-600 cursor-pointer"
            />
            <span>
              <span className="block font-semibold text-slate-800 dark:text-slate-100">Mark as full day</span>
              <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                Not counted as a half day, for example when the office closes early.
              </span>
            </span>
          </label>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Reason</label>
            <LimitedTextarea
              rows={2}
              required
              minLength={3}
              maxLength={170}
              placeholder={fullDay ? 'Office closed early...' : 'Forgot to punch in, confirmed by team lead...'}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 dark:bg-slate-900 px-3 py-2"
            />
          </div>
          <p className="text-[11px] text-slate-500">
            {fullDay
              ? 'Counts as Present with 8.5 hours. The punch times stay the same and any late mark is cleared.'
              : 'Hours and status are recalculated. Setting the in time clears the late mark.'}{' '}
            The biometric sync keeps this change, and it is listed in Corrections.
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold text-slate-600 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-[#072b53] hover:bg-[#051e3b] text-white shadow-xs font-semibold disabled:opacity-60"
            >
              {busy ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
