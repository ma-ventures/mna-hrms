import { useEffect, useMemo, useState } from 'react';
import { recruitmentApi } from '../recruitment.api';
import type { Interview } from '../types';

/** 30-minute interview slots inside office hours: 9:00 am … 6:30 pm. */
const SLOTS: string[] = Array.from({ length: 20 }, (_, i) => {
  const mins = 9 * 60 + i * 30;
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
});
const SLOT_MIN = 30;

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

export function slotLabel(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'pm' : 'am';
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${suffix}`;
}

/** Sunday is a holiday: no interviews are booked or moved onto it. */
export const SUNDAY_MESSAGE = 'Sunday is a holiday. Pick another day for the interview.';
export const isSunday = (d: Date) => d.getDay() === 0;

/** Interviews that hold their slot (cancelled and no-show ones free it up). */
const holdsSlot = (i: Interview) => i.status === 'SCHEDULED' || i.status === 'ARRIVED' || i.status === 'DONE';

/**
 * Pick an interview time for one day. Shows the day's slots as blocks; taken
 * ones are disabled and show who has them. "Custom time" allows any minute
 * inside office hours. A taken or past value passed in is cleared.
 */
export function SlotPicker({
  day,
  value,
  onChange,
  excludeCandidateId,
}: {
  day: Date | null;
  value: string;
  onChange: (hhmm: string) => void;
  /** The candidate being (re)scheduled — their own interviews don't block. */
  excludeCandidateId?: string;
}) {
  const [busy, setBusy] = useState<Interview[] | null>(null);
  const [custom, setCustom] = useState(() => !!value && !SLOTS.includes(value));
  const dayKey = day ? day.toDateString() : '';

  useEffect(() => {
    if (!day) return;
    let active = true;
    setBusy(null);
    const from = new Date(day.getFullYear(), day.getMonth(), day.getDate());
    const to = new Date(from.getTime() + 24 * 60 * 60 * 1000 - 1);
    recruitmentApi
      .getInterviews({ from: from.toISOString(), to: to.toISOString() })
      .then((list) => {
        if (active) setBusy(list.filter((i) => holdsSlot(i) && i.candidateId !== excludeCandidateId));
      })
      .catch(() => active && setBusy([]));
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dayKey, excludeCandidateId]);

  const now = new Date();
  const isToday = !!day && day.toDateString() === now.toDateString();
  const nowMins = now.getHours() * 60 + now.getMinutes();

  /** Who already has a slot overlapping `hhmm`, if anyone. */
  const takenBy = useMemo(() => {
    return (hhmm: string) => {
      const mins = toMinutes(hhmm);
      return busy?.find((i) => {
        const t = new Date(i.scheduledAt);
        return Math.abs(t.getHours() * 60 + t.getMinutes() - mins) < SLOT_MIN;
      });
    };
  }, [busy]);
  const isPast = (hhmm: string) => isToday && toMinutes(hhmm) <= nowMins;

  // Drop a pre-filled value that turns out to be taken or already past.
  useEffect(() => {
    if (busy && value && (takenBy(value) || isPast(value))) onChange('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy]);

  const customClash = custom && value ? takenBy(value) : undefined;
  const customOut = custom && value && (toMinutes(value) < 9 * 60 || toMinutes(value) >= 19 * 60);

  if (!day) return null;

  if (isSunday(day)) {
    return (
      <p className="rounded-lg border border-sky-100 bg-sky-50 px-3 py-2 text-[11px] font-semibold text-sky-700 dark:border-sky-900/40 dark:bg-sky-950/30 dark:text-sky-300">
        {SUNDAY_MESSAGE}
      </p>
    );
  }

  return (
    <div>
      <div className="grid grid-cols-4 sm:grid-cols-5 gap-1.5">
        {SLOTS.map((slot) => {
          const owner = takenBy(slot);
          const past = isPast(slot);
          const disabled = busy === null || !!owner || past;
          const selected = !custom && value === slot;
          return (
            <button
              key={slot}
              type="button"
              disabled={disabled}
              onClick={() => {
                setCustom(false);
                onChange(slot);
              }}
              title={owner ? `Taken by ${owner.candidate?.fullName ?? 'another candidate'}` : past ? 'Already passed' : undefined}
              className={`h-8 rounded-lg border text-[11px] font-semibold transition-colors ${
                selected
                  ? 'bg-[#072b53] border-[#072b53] text-white dark:bg-amber-400 dark:border-amber-400 dark:text-slate-900'
                  : owner
                    ? 'bg-rose-50 border-rose-100 text-rose-300 line-through cursor-not-allowed dark:bg-rose-950/20 dark:border-rose-900/40 dark:text-rose-800'
                    : past || busy === null
                      ? 'bg-slate-50 border-slate-100 text-slate-300 cursor-not-allowed dark:bg-slate-900 dark:border-slate-800 dark:text-slate-600'
                      : 'bg-white border-slate-200 text-slate-700 hover:border-[#072b53]/50 hover:bg-[#072b53]/5 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-200 dark:hover:border-amber-400/50'
              }`}
            >
              {slotLabel(slot)}
            </button>
          );
        })}
      </div>

      <div className="mt-2 flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setCustom((c) => !c);
            if (custom) onChange('');
          }}
          className={`h-8 px-2.5 rounded-lg border text-[11px] font-semibold ${
            custom
              ? 'border-[#072b53] text-[#072b53] bg-[#072b53]/5 dark:border-amber-400 dark:text-amber-300'
              : 'border-slate-200 text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800'
          }`}
        >
          Custom time
        </button>
        {custom && (
          <input
            type="time"
            min="09:00"
            max="18:59"
            autoFocus
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="h-8 flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-700 dark:text-slate-200"
          />
        )}
      </div>
      {customClash && (
        <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
          Clashes with {customClash.candidate?.fullName ?? 'another candidate'} at{' '}
          {slotLabel(`${String(new Date(customClash.scheduledAt).getHours()).padStart(2, '0')}:${String(new Date(customClash.scheduledAt).getMinutes()).padStart(2, '0')}`)}.
        </p>
      )}
      {customOut && (
        <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">Pick a time between 9:00 am and 7:00 pm.</p>
      )}
    </div>
  );
}

/** True when `hhmm` is a usable choice (set, inside office hours). Clashes are checked by the picker and the server. */
export function isUsableTime(hhmm: string) {
  if (!hhmm) return false;
  const m = toMinutes(hhmm);
  return m >= 9 * 60 && m < 19 * 60;
}
