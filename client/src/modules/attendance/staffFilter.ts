/**
 * The live site lists only real staff (MNA employee IDs) on Attendance and Live Attendance.
 * In local development everyone shows, so test accounts and other codes can be checked.
 */
export const SHOW_ALL_STAFF = import.meta.env.DEV;

export const isListedStaff = (employeeId?: string | null) =>
  SHOW_ALL_STAFF || !!employeeId?.startsWith('MNA');
