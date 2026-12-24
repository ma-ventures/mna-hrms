/**
 * Messages exchanged with the attendance agent on the Windows node over the
 * `/ws/attendance-agent` WebSocket. Every frame is JSON `{ event, data }`.
 *
 * Server -> agent:  `sync`               { requestId, requestedBy, force }
 *                   `punch-batch-result` { batchId, ok, upserted?, unmatchedEnrollNos?, rejected?, error?, photosWanted? }
 *                   `enroll-photo-result` { enroll, ok, error? }
 * Agent  -> server: `hello`              AgentHello
 *                   `punch-batch`        { batchId (uuid), days: [{ enroll, date, times[] }] }
 *                   `sync-result`        { requestId, summary }   (answer to `sync`)
 *                   `sync-report`        { summary }              (scheduled sync finished)
 *                   `enroll-photo`       { enroll, data (base64 JPEG) }  (only for numbers in photosWanted)
 *
 * The node never touches the database: it uploads raw punch times for the
 * employee-days that changed, and the server validates and writes them.
 */

export interface AgentHello {
  agentId: string;
  hostname?: string;
  version?: string;
  scheduleMinutes?: number;
}

export interface AgentSyncSummary {
  /** `retry` = re-run right after reconnecting, because the previous upload lost the link. */
  trigger: 'manual' | 'scheduled' | 'startup' | 'retry';
  ok: boolean;
  startedAt: string;
  finishedAt: string;
  durationMs?: number;
  /** Punches read from the device inside the lookback window. */
  punchesRead?: number;
  /** Employee-days whose punches changed since the last successful upload. */
  changedDays?: number;
  /** Rows written to attendance_master (0 when nothing changed). */
  upserted?: number;
  /** True when the database was not touched because nothing changed. */
  skippedNoChanges?: boolean;
  unmatchedEnrollNos?: string[];
  latestPunchAt?: string | null;
  error?: string;
}

export interface AgentInfo extends AgentHello {
  connectedAt: string;
  lastSeenAt: string;
  remoteAddress?: string;
}

export interface AgentStatus {
  online: boolean;
  agent: AgentInfo | null;
  syncInProgress: boolean;
  lastSync: AgentSyncSummary | null;
}
