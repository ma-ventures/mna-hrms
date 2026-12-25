import { useEffect, useState } from 'react';
import { leaveApi } from '../../modules/leave/leave.api';
import { liveApi } from '../../modules/attendance/live.api';
import { hasIssue, hasPunched } from '../../modules/attendance/liveIssues';
import { isListedStaff } from '../../modules/attendance/staffFilter';
import { istToday } from '../../modules/attendance/components/DailyPresenceBoard';

/** The bottom bar only shows on phones and tablets. */
const BAR_QUERY = '(max-width: 1023px)';
const REFRESH_MS = 60_000;

const LEAVE_APPROVERS = ['SUPER_ADMIN', 'HR_ADMIN', 'HR_COORDINATOR', 'TEAM_LEADER'];

/**
 * Small counts for the phone bottom bar: leave requests waiting for this person to
 * approve, and today's "Needs a look" on the Live board. Only fetched while the bar
 * is on screen and the tab is visible, and only for the tabs the bar actually shows.
 */
export function useTabBadges(role: string | undefined, paths: string[]): Record<string, number> {
  const [badges, setBadges] = useState<Record<string, number>>({});
  const wantLeave = !!role && LEAVE_APPROVERS.includes(role) && paths.includes('/leave');
  const wantLive = !!role && paths.includes('/live-attendance');

  useEffect(() => {
    if (!wantLeave && !wantLive) {
      setBadges({});
      return;
    }
    const media = window.matchMedia(BAR_QUERY);
    let alive = true;
    let timer: number | undefined;

    const load = async () => {
      window.clearTimeout(timer);
      if (media.matches && document.visibilityState === 'visible') {
        const next: Record<string, number> = {};
        await Promise.all([
          wantLeave &&
            leaveApi
              .getRequestsPage({ status: 'PENDING', page: 1, limit: 1, ...(role === 'TEAM_LEADER' ? { view: 'others' as const } : {}) })
              .then((res) => { next['/leave'] = res.summary.pending; })
              .catch(() => undefined),
          wantLive &&
            liveApi
              .getLive({ startDate: istToday(), ...(role === 'TEAM_LEADER' ? { team: true } : {}) })
              .then((board) => {
                next['/live-attendance'] = board.rows.filter((r) => isListedStaff(r.user.employeeId) && hasPunched(r) && hasIssue(r)).length;
              })
              .catch(() => undefined),
        ]);
        if (alive) setBadges((prev) => ({ ...prev, ...next }));
      }
      if (alive) timer = window.setTimeout(load, REFRESH_MS);
    };

    void load();
    const wake = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', wake);
    media.addEventListener('change', wake);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
      media.removeEventListener('change', wake);
    };
  }, [role, wantLeave, wantLive]);

  return badges;
}
