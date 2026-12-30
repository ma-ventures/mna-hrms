import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { attendanceApi, NEW_PUNCHES_EVENT, type FeedPunch } from '../../modules/attendance/attendance.api';
import { notifyContent } from '../../services/toast';
import { PersonPhoto } from '../ui/PersonPhoto';

const POLL_MS = 20_000;
/** People listed in one pop-up; the rest are counted ("+3 more"). */
const MAX_ROWS = 4;
/** A list takes longer to read than one line. */
const GROUP_CLOSE_MS = 7_000;

const TIME = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });
const timeOf = (iso: string) => TIME.format(new Date(iso)).replace(/\s?(AM|PM)$/i, (m) => ` ${m.trim().toLowerCase()}`);

function groupTitle(punches: FeedPunch[]) {
  const people = new Set(punches.map((p) => p.userId)).size;
  const who = `${people} ${people === 1 ? 'person' : 'people'}`;
  if (punches.every((p) => p.kind === 'in')) return `${who} punched in`;
  if (punches.every((p) => p.kind === 'out')) return `${who} punched out`;
  return `${punches.length} new punches`;
}

function Face({ punch, small }: { punch: FeedPunch; small?: boolean }) {
  return (
    <PersonPhoto
      name={punch.name}
      sources={[punch.photoUrl]}
      className={`${small ? 'w-9 h-9 text-[11px]' : 'w-11 h-11 text-xs'} rounded-full ring-2 ring-white/70 shrink-0 object-cover`}
    />
  );
}

/** What one pop-up shows: a single person, or a short list when several punched together. */
export function PunchToastContent({ punches, userId }: { punches: FeedPunch[]; userId: string }) {
  if (punches.length === 1) {
    const p = punches[0];
    const verb = p.kind === 'in' ? 'punched in' : 'punched out';
    const mine = p.userId === userId;
    return (
      <div className="toast-content w-full min-w-0 flex items-center gap-3">
        <Face punch={p} />
        <div className="min-w-0">
          <span className="toast-title">{mine ? `You ${verb}` : `${p.name} ${verb}`}</span>
          <span className="toast-message">
            {mine ? '' : `${p.employeeId} · `}
            {timeOf(p.at)} · {p.source.replace('biometric device', 'biometric')}
          </span>
        </div>
      </div>
    );
  }
  const newestFirst = [...punches].reverse();
  const extra = newestFirst.length - MAX_ROWS;
  return (
    <div className="toast-content w-full min-w-0">
      <span className="toast-title">{groupTitle(punches)}</span>
      <ul className="mt-2 space-y-2">
        {newestFirst.slice(0, MAX_ROWS).map((p) => (
          <li key={p.seq} className="flex items-center gap-2.5 min-w-0">
            <Face punch={p} small />
            <div className="min-w-0 flex-1 leading-tight">
              <span className="block truncate font-semibold">{p.userId === userId ? 'You' : p.name}</span>
              <span className="block truncate text-xs opacity-80">{p.employeeId}</span>
            </div>
            <span className="shrink-0 text-xs font-semibold tabular-nums">
              {p.kind === 'in' ? 'In' : 'Out'} {timeOf(p.at)}
            </span>
          </li>
        ))}
      </ul>
      <span className="mt-2 flex items-center justify-between gap-3 text-xs">
        <span className="opacity-80">{extra > 0 ? `+${extra} more` : ''}</span>
        <span className="font-bold underline underline-offset-2">Click to see all</span>
      </span>
    </div>
  );
}

/**
 * Live punch pop-ups with the person's photo. Punches are not saved as notifications (they
 * would fill the bell); the server keeps the last few hours and this polls for new ones. All
 * the punches of one poll share a single pop-up, so a busy morning is one short list instead
 * of a burst. Clicking opens Live attendance. Super Admin and HR see everyone, a team lead
 * their team, everyone else their own (the server decides). Only while the tab is visible:
 * coming back to a hidden tab starts fresh instead of replaying the backlog.
 */
export function PunchToasts({ userId }: { userId: string }) {
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    let alive = true;
    let after: number | undefined;

    const poll = async () => {
      if (document.visibilityState !== 'visible') {
        after = undefined; // start from "now" when the tab is visible again
        return;
      }
      try {
        const { seq, punches } = await attendanceApi.getPunchFeed(after);
        if (!alive) return;
        after = seq;
        if (!punches.length) return;
        window.dispatchEvent(new Event(NEW_PUNCHES_EVENT));
        notifyContent(<PunchToastContent punches={punches} userId={userId} />, {
          onClick: () => navigateRef.current('/live-attendance'),
          toastId: `punch-${punches[punches.length - 1].seq}`,
          ...(punches.length > 1 ? { autoClose: GROUP_CLOSE_MS } : {}),
        });
      } catch {
        // Offline or the server is restarting: try again on the next round.
      }
    };

    void poll();
    const pollId = window.setInterval(() => void poll(), POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(pollId);
    };
  }, [userId]);

  return null;
}
