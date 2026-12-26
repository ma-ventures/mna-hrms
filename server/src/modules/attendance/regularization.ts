/**
 * How HR-approved attendance corrections (regularizations) combine with the
 * times already recorded for a day. Pure functions, unit-tested.
 *
 * Rule: a time HR approved always wins. A time HR didn't touch comes from what
 * was recorded (the device or an earlier correction). This is used both when a
 * regularization is approved / HR edits a day, and by the biometric sync, so a
 * later punch can't undo HR's correction.
 */

export const REGULARIZED_REMARK_PREFIX = 'Regularized:';

/** Hours credited when a day is regularized with no times at all ("present all day"). */
export const FULL_DAY_CREDIT_HOURS = 8.5;

export interface ApprovedTimes {
  requestedIn: Date | null;
  requestedOut: Date | null;
  reason: string;
  /** The latest approval was for the whole day; any times are from earlier ones. */
  fullDay?: boolean;
}

export interface RecordedTimes {
  firstPunchIn: Date | null;
  lastPunchOut: Date | null;
  isLate: boolean;
}

export interface MergedTimes {
  firstPunchIn: Date | null;
  lastPunchOut: Date | null;
  /** Hours between in and out, 0 if either is missing, FULL_DAY_CREDIT_HOURS for a full-day credit. */
  totalWorkHours: number;
  isLate: boolean;
  /** Approved for the whole day (no times), so it counts as a full day whatever was punched. */
  fullDayCredit: boolean;
}

/**
 * Several approved corrections for the same day are applied oldest first:
 * each one overrides only the times it sets. The latest reason is kept, and if the
 * latest is for the whole day, the day stays a full day whatever the earlier times say.
 */
export function combineApproved(regs: ApprovedTimes[]): ApprovedTimes | null {
  if (!regs.length) return null;
  return regs.reduce((acc, r) => ({
    requestedIn: r.requestedIn ?? acc.requestedIn,
    requestedOut: r.requestedOut ?? acc.requestedOut,
    reason: r.reason,
    fullDay: !r.requestedIn && !r.requestedOut,
  }));
}

export function mergeTimes(approved: ApprovedTimes, recorded: RecordedTimes): MergedTimes {
  // Approved with no times at all = "present all day": credit a full day, keep whatever times exist for display.
  if (approved.fullDay || (!approved.requestedIn && !approved.requestedOut)) {
    return {
      firstPunchIn: approved.requestedIn ?? recorded.firstPunchIn,
      lastPunchOut: approved.requestedOut ?? recorded.lastPunchOut,
      totalWorkHours: FULL_DAY_CREDIT_HOURS,
      isLate: false,
      fullDayCredit: true,
    };
  }
  const firstPunchIn = approved.requestedIn ?? recorded.firstPunchIn;
  let lastPunchOut = approved.requestedOut ?? recorded.lastPunchOut;
  // A recorded "out" before HR's in time isn't an out (e.g. HR set 09:30, device has 09:10, 09:20).
  if (firstPunchIn && lastPunchOut && lastPunchOut <= firstPunchIn) lastPunchOut = null;

  const totalWorkHours =
    firstPunchIn && lastPunchOut
      ? Math.round(((lastPunchOut.getTime() - firstPunchIn.getTime()) / 3_600_000) * 100) / 100
      : 0;

  return {
    firstPunchIn,
    lastPunchOut,
    totalWorkHours,
    // HR set the in time, so the person isn't late. Correcting only the out time keeps the late flag.
    isLate: approved.requestedIn ? false : recorded.isLate,
    fullDayCredit: false,
  };
}

export function regularizedRemark(reason: string): string {
  return `${REGULARIZED_REMARK_PREFIX} ${reason}`.slice(0, 191); // remarks is VARCHAR(191)
}
