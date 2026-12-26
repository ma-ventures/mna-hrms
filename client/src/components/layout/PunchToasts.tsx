import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { attendanceApi, type FeedPunch } from '../../modules/attendance/attendance.api';
import { notifyInfo } from '../../services/toast';

const POLL_MS = 20_000;
/** One pop-up every this often, so a machine batch of punches plays out instead of bursting. */
const GAP_MS = 3_000;
/** More than this waiting: the extra ones are folded into one "and N more" pop-up. */
const MAX_WAITING = 20;

const TIME = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });
const timeOf = (iso: string) => TIME.format(new Date(iso)).replace(/\s?(AM|PM)$/i, (m) => ` ${m.trim().toLowerCase()}`);

/**
 * "Ravi K punched in at 9:05 am" pop-ups, live. Punches are not saved as notifications
 * (they would fill the bell); the server keeps the last few hours and this polls for new
 * ones and shows them one at a time from a queue. Super Admin and HR see everyone, a team
 * lead their team, everyone else their own (the server decides). Only while the tab is
 * visible: coming back to a hidden tab starts fresh instead of replaying the backlog.
 */
export function PunchToasts({ userId }: { userId: string }) {
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    let alive = true;
    let after: number | undefined;
    let queue: FeedPunch[] = [];
    let folded = 0;

    const poll = async () => {
      if (document.visibilityState !== 'visible') {
        after = undefined; // start from "now" when the tab is visible again
        return;
      }
      try {
        const res = await attendanceApi.getPunchFeed(after);
        if (!alive) return;
        after = res.seq;
        queue.push(...res.punches);
        if (queue.length > MAX_WAITING) {
          folded += queue.length - MAX_WAITING;
          queue = queue.slice(-MAX_WAITING);
        }
      } catch {
        // Offline or the server is restarting: try again on the next round.
      }
    };

    const showNext = () => {
      if (document.visibilityState !== 'visible') return;
      const open = () => navigateRef.current('/live-attendance');
      if (folded) {
        notifyInfo(`${folded} more punches came in. Open Live attendance to see everyone.`, 'More punches', {
          onClick: open,
          toastId: `punch-more-${Date.now()}`,
        });
        folded = 0;
        return;
      }
      const p = queue.shift();
      if (!p) return;
      const verb = p.kind === 'in' ? 'punched in' : 'punched out';
      const mine = p.userId === userId;
      notifyInfo(
        mine ? `You ${verb} at ${timeOf(p.at)} (${p.source}).` : `${p.name} (${p.employeeId}) ${verb} at ${timeOf(p.at)} (${p.source}).`,
        mine ? `You ${verb}` : `${p.name} ${verb}`,
        { onClick: open, toastId: `punch-${p.seq}` },
      );
    };

    void poll();
    const pollId = window.setInterval(() => void poll(), POLL_MS);
    const showId = window.setInterval(showNext, GAP_MS);
    return () => {
      alive = false;
      window.clearInterval(pollId);
      window.clearInterval(showId);
    };
  }, [userId]);

  return null;
}
