import { randomUUID } from 'node:crypto';
import {
  GatewayTimeoutException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { BiometricPhotosService } from '../../../shared/storage/biometric-photos.service.js';
import { AttendanceService, canonicalEnroll, employeeIdForEnroll } from '../attendance.service.js';
import { istToday } from './biometric-ingest.js';
import { isBatchId, parseBatchDays } from './biometric-ingest.js';
import type { AgentHello, AgentInfo, AgentStatus, AgentSyncSummary } from './attendance-agent.types.js';

/** The part of a `ws` WebSocket this service needs (keeps it testable). */
export interface AgentSocket {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

const WS_OPEN = 1;
/** Max punch-batch frames accepted per minute (a full 7-day resync is 1-3). */
const MAX_BATCHES_PER_MINUTE = 30;
/** How long a batchId is remembered, so a captured frame can't be replayed. */
const BATCH_ID_TTL_MS = 60 * 60_000;
/** Photos asked for in one batch reply (a new person or two a day is normal). */
const MAX_PHOTOS_WANTED = 10;
/** A photo is accepted only for a number the server asked for, within this time. */
const PHOTO_WANTED_TTL_MS = 60 * 60_000;
/** After a photo is saved, don't ask for that person again for a day (S3 lists lag behind). */
const PHOTO_SAVED_QUIET_MS = 24 * 60 * 60_000;
const MAX_PHOTOS_PER_MINUTE = 20;
/** The device's enrolment photos are ~3-7 KB JPEGs; anything far bigger is not one. */
const PHOTO_MAX_BYTES = 150 * 1024;
const PHOTO_MIN_BYTES = 500;

interface PendingSync {
  requestId: string;
  promise: Promise<AgentSyncSummary>;
  resolve: (summary: AgentSyncSummary) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

/**
 * Tracks the single attendance agent (the Windows node next to the biometric
 * device) and relays HR's "sync now" requests to it.
 *
 * State is in memory: after an API restart the agent reconnects within
 * seconds and reports again, so nothing needs to be persisted.
 */
@Injectable()
export class AttendanceAgentService {
  private readonly logger = new Logger(AttendanceAgentService.name);
  private socket: AgentSocket | null = null;
  private info: AgentInfo | null = null;
  private lastSync: AgentSyncSummary | null = null;
  private pending: PendingSync | null = null;
  /** Id checked at the handshake; when present, `hello` can't change it. */
  private verifiedAgentId: string | null = null;
  /** batchId -> expiry; replayed ids are refused. */
  private readonly seenBatchIds = new Map<string, number>();
  private batchTimes: number[] = [];
  /** Batches are written one at a time, in arrival order. */
  private batchQueue: Promise<void> = Promise.resolve();
  /** Device number -> the employee whose photo was asked for, and until when it is accepted. */
  private readonly photosWanted = new Map<string, { employeeId: string; until: number }>();
  /** Employee ID -> when its photo was saved (not asked for again for a day). */
  private readonly photosSaved = new Map<string, number>();
  private photoTimes: number[] = [];

  constructor(
    private readonly attendanceService: AttendanceService,
    private readonly biometricPhotos?: BiometricPhotosService,
  ) {}

  /** How long HR waits for the node to answer a sync request. */
  syncTimeoutMs = Number(process.env.ATTENDANCE_AGENT_SYNC_TIMEOUT_MS) || 180_000;

  attach(socket: AgentSocket, remoteAddress?: string, agentId?: string): void {
    if (this.socket && this.socket !== socket) {
      this.logger.warn('A new attendance agent connected; closing the previous connection.');
      this.socket.close(4000, 'Replaced by a newer agent connection');
      this.failPending('The Windows node reconnected while the sync was running. Try again.');
    }
    const now = new Date().toISOString();
    this.socket = socket;
    this.info = { agentId: agentId ?? 'unknown', connectedAt: now, lastSeenAt: now, remoteAddress };
    this.verifiedAgentId = agentId ?? null;
    this.logger.log(`Attendance agent ${agentId ?? '(unnamed)'} connected${remoteAddress ? ` from ${remoteAddress}` : ''}.`);
  }

  detach(socket: AgentSocket): void {
    if (this.socket !== socket) return;
    this.socket = null;
    this.logger.warn('Attendance agent disconnected.');
    this.failPending('The Windows node went offline during the sync.');
  }

  touch(socket: AgentSocket): void {
    if (this.socket === socket && this.info) this.info.lastSeenAt = new Date().toISOString();
  }

  /** Handles one `{ event, data }` frame from the agent. */
  handleMessage(socket: AgentSocket, event: string, data: unknown): void {
    if (this.socket !== socket) return;
    this.touch(socket);
    const payload = (data ?? {}) as Record<string, unknown>;

    // Allowlist: only these events exist. Anything else is dropped.
    switch (event) {
      case 'hello': {
        const hello = pickHello(payload as unknown as AgentHello);
        if (this.verifiedAgentId) {
          if (hello.agentId !== this.verifiedAgentId) {
            this.logger.warn(`Agent "${this.verifiedAgentId}" sent hello as "${hello.agentId}"; keeping the handshake id.`);
          }
          hello.agentId = this.verifiedAgentId;
        }
        this.info = { ...this.info!, ...hello };
        this.logger.log(`Attendance agent identified as ${this.info.agentId} (${this.info.hostname ?? '?'}).`);
        break;
      }
      case 'sync-result': {
        const summary = sanitizeSummary(payload.summary);
        if (!summary || typeof payload.requestId !== 'string') {
          this.logger.warn('Dropped malformed sync-result from agent.');
          break;
        }
        this.lastSync = summary;
        if (this.pending && payload.requestId === this.pending.requestId) {
          const { resolve, timer } = this.pending;
          clearTimeout(timer);
          this.pending = null;
          resolve(summary);
        }
        break;
      }
      case 'sync-report': {
        const summary = sanitizeSummary(payload.summary);
        if (summary) this.lastSync = summary;
        else this.logger.warn('Dropped malformed sync-report from agent.');
        break;
      }
      case 'punch-batch': {
        const batchId = payload.batchId;
        this.batchQueue = this.batchQueue.then(() => this.handlePunchBatch(socket, batchId, payload.days));
        break;
      }
      case 'enroll-photo': {
        this.batchQueue = this.batchQueue.then(() => this.handleEnrollPhoto(socket, payload));
        break;
      }
      default:
        this.logger.warn(`Dropped unknown agent event "${event.slice(0, 40)}".`);
    }
  }

  /**
   * Asks the agent to sync now and resolves with its summary. A request made
   * while another one is running shares that run's result.
   */
  requestSync(requestedBy: string, force = false): Promise<AgentSyncSummary> {
    if (!this.socket || this.socket.readyState !== WS_OPEN) {
      throw new ServiceUnavailableException(
        'The Windows node is offline, so the biometric device cannot be reached right now.',
      );
    }
    if (this.pending) return this.pending.promise;

    const requestId = randomUUID();
    let resolve!: (s: AgentSyncSummary) => void;
    let reject!: (e: Error) => void;
    const promise = new Promise<AgentSyncSummary>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const timer = setTimeout(() => {
      if (this.pending?.requestId === requestId) {
        this.pending = null;
        reject(new GatewayTimeoutException('The Windows node did not finish the sync in time.'));
      }
    }, this.syncTimeoutMs);
    timer.unref?.();

    this.pending = { requestId, promise, resolve, reject, timer };
    this.socket.send(JSON.stringify({ event: 'sync', data: { requestId, requestedBy, force } }));
    this.logger.log(`Sync requested by ${requestedBy}${force ? ' (full resync)' : ''} (request ${requestId}).`);
    return promise;
  }

  getStatus(): AgentStatus {
    const online = !!this.socket && this.socket.readyState === WS_OPEN;
    return {
      online,
      agent: this.info,
      syncInProgress: !!this.pending,
      lastSync: this.lastSync,
    };
  }

  /**
   * Validates and writes one batch of employee-days from the node, then
   * answers with `punch-batch-result`. The node only marks those days as
   * uploaded once it gets `ok: true` back.
   */
  async handlePunchBatch(socket: AgentSocket, batchId: unknown, days: unknown): Promise<void> {
    if (!isBatchId(batchId)) {
      this.logger.warn('Dropped punch-batch without a valid batchId.');
      return;
    }
    const reply = (result: Record<string, unknown>) => {
      if (socket.readyState === WS_OPEN) {
        socket.send(JSON.stringify({ event: 'punch-batch-result', data: { batchId, ...result } }));
      }
    };
    if (this.socket !== socket) return reply({ ok: false, error: 'connection was replaced' });

    const now = Date.now();
    for (const [id, exp] of this.seenBatchIds) if (exp < now) this.seenBatchIds.delete(id);
    if (this.seenBatchIds.has(batchId)) {
      this.logger.warn(`Refused replayed punch-batch ${batchId}.`);
      return reply({ ok: false, error: 'batchId already used' });
    }
    this.batchTimes = this.batchTimes.filter((t) => now - t < 60_000);
    if (this.batchTimes.length >= MAX_BATCHES_PER_MINUTE) {
      this.logger.warn('Attendance agent is sending punch batches too fast; refusing.');
      return reply({ ok: false, error: 'rate limited, retry later' });
    }
    this.batchTimes.push(now);
    this.seenBatchIds.set(batchId, now + BATCH_ID_TTL_MS);

    let parsed;
    try {
      parsed = parseBatchDays(days);
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Rejected punch-batch ${batchId}: ${error}`);
      return reply({ ok: false, error });
    }
    if (parsed.rejected.length) {
      this.logger.warn(`punch-batch ${batchId}: dropped ${parsed.rejected.length} invalid entr(ies): ${parsed.rejected.slice(0, 5).join('; ')}`);
    }

    try {
      const res = parsed.days.length
        ? await this.attendanceService.ingestBiometricDays(parsed.days)
        : { upserted: 0, unmatchedEnrollNos: [] as string[], people: [] };
      this.logger.log(
        `punch-batch ${batchId} from ${this.info?.agentId ?? 'agent'}: ${parsed.days.length} day(s), ${res.upserted} written` +
          (res.unmatchedEnrollNos.length ? `, unmatched enroll ${res.unmatchedEnrollNos.join(',')}` : ''),
      );
      // Numbers not in HRMS yet that punched in the last couple of days: their photo is kept
      // under the ID they will get (480 -> MNA0480), for the Add employee form. Old numbers
      // (people who left) are not asked for.
      const recentFrom = new Date(Date.parse(`${istToday()}T00:00:00Z`) - 2 * 86_400_000).toISOString().slice(0, 10);
      const unmatched = new Set(res.unmatchedEnrollNos.map(canonicalEnroll));
      const newcomers = [
        ...new Set(parsed.days.filter((d) => unmatched.has(canonicalEnroll(d.enroll)) && d.date >= recentFrom).map((d) => canonicalEnroll(d.enroll))),
      ].map((enroll) => ({ enroll, employeeId: employeeIdForEnroll(enroll) }));
      const photosWanted = await this.askForPhotos([...(res.people ?? []), ...newcomers]);
      reply({
        ok: true,
        upserted: res.upserted,
        // Device numbers of people in this batch with no face photo in HRMS yet: the node
        // reads those from the device and sends them back as `enroll-photo`.
        ...(photosWanted.length ? { photosWanted } : {}),
        unmatchedEnrollNos: res.unmatchedEnrollNos.slice(0, 200),
        rejected: parsed.rejected.slice(0, 20),
        // Names for the node's console; capped so the reply stays well under its 64 KB limit.
        people: (res.people ?? []).slice(0, 300).map((p) => ({
          enroll: p.enroll.slice(0, 20),
          employeeId: p.employeeId.slice(0, 20),
          name: p.name.slice(0, 60),
          department: p.department.slice(0, 40),
          late: p.late,
          ...(p.regularized ? { regularized: true } : {}),
        })),
      });
    } catch (err) {
      this.logger.error(`punch-batch ${batchId} failed to write: ${err instanceof Error ? err.message : err}`);
      // Let the node retry this exact batch on the next sync with a fresh id.
      this.seenBatchIds.delete(batchId);
      reply({ ok: false, error: 'server could not save the batch' });
    }
  }

  /** Device numbers (from this batch's people) whose photo HRMS doesn't have yet. */
  private async askForPhotos(people: Array<{ enroll: string; employeeId: string }>): Promise<string[]> {
    if (!this.biometricPhotos || !people.length) return [];
    try {
      const now = Date.now();
      for (const [id, at] of this.photosSaved) if (now - at > PHOTO_SAVED_QUIET_MS) this.photosSaved.delete(id);
      for (const [e, w] of this.photosWanted) if (w.until < now) this.photosWanted.delete(e);
      const byId = new Map<string, string>();
      for (const p of people) {
        const id = p.employeeId?.trim().toUpperCase();
        const enroll = canonicalEnroll(p.enroll);
        if (id && /^\d{1,9}$/.test(enroll) && !this.photosSaved.has(id)) byId.set(id, enroll);
      }
      const missing = await this.biometricPhotos.withoutPhoto([...byId.keys()]);
      const wanted: string[] = [];
      for (const id of missing.slice(0, MAX_PHOTOS_WANTED)) {
        const enroll = byId.get(id)!;
        this.photosWanted.set(enroll, { employeeId: id, until: now + PHOTO_WANTED_TTL_MS });
        wanted.push(enroll);
      }
      if (wanted.length) this.logger.log(`Asking the node for face photos of device number(s) ${wanted.join(', ')}.`);
      return wanted;
    } catch (err) {
      this.logger.warn(`Could not check biometric photos: ${err instanceof Error ? err.message : err}`);
      return [];
    }
  }

  /**
   * A face photo the node read from the device, for a number the server asked for.
   * Checked (asked for, size, JPEG) and stored in S3 like the manual upload script.
   */
  async handleEnrollPhoto(socket: AgentSocket, payload: Record<string, unknown>): Promise<void> {
    const enroll = typeof payload.enroll === 'string' ? canonicalEnroll(payload.enroll) : '';
    const reply = (ok: boolean, error?: string) => {
      if (socket.readyState === WS_OPEN) {
        socket.send(JSON.stringify({ event: 'enroll-photo-result', data: { enroll: enroll.slice(0, 20), ok, ...(error ? { error } : {}) } }));
      }
    };
    if (this.socket !== socket || !this.biometricPhotos) return reply(false, 'photos are not accepted here');
    if (!/^\d{1,9}$/.test(enroll)) return reply(false, 'bad device number');
    const now = Date.now();
    const wanted = this.photosWanted.get(enroll);
    if (!wanted || wanted.until < now) return reply(false, 'this photo was not asked for');

    this.photoTimes = this.photoTimes.filter((t) => now - t < 60_000);
    if (this.photoTimes.length >= MAX_PHOTOS_PER_MINUTE) return reply(false, 'rate limited, retry later');
    this.photoTimes.push(now);

    const b64 = typeof payload.data === 'string' ? payload.data : '';
    if (!b64 || b64.length > Math.ceil(PHOTO_MAX_BYTES / 3) * 4 + 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) {
      return reply(false, 'photo missing or too big');
    }
    const jpeg = Buffer.from(b64, 'base64');
    const isJpeg = jpeg.length >= PHOTO_MIN_BYTES && jpeg[0] === 0xff && jpeg[1] === 0xd8 && jpeg[2] === 0xff;
    if (!isJpeg || jpeg.length > PHOTO_MAX_BYTES) return reply(false, 'not a JPEG photo');

    try {
      await this.biometricPhotos.saveDevicePhoto(wanted.employeeId, enroll, jpeg);
      this.photosWanted.delete(enroll);
      this.photosSaved.set(wanted.employeeId, now);
      this.logger.log(`Saved the device face photo of ${wanted.employeeId} (device ${enroll}, ${Math.round(jpeg.length / 1024)} KB).`);
      reply(true);
    } catch (err) {
      this.logger.error(`Could not save the face photo of ${wanted.employeeId}: ${err instanceof Error ? err.message : err}`);
      reply(false, 'server could not save the photo');
    }
  }

  private failPending(message: string): void {
    if (!this.pending) return;
    const { reject, timer } = this.pending;
    clearTimeout(timer);
    this.pending = null;
    reject(new ServiceUnavailableException(message));
  }
}

const str = (v: unknown, max = 100) => (typeof v === 'string' ? v.slice(0, max) : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : undefined);
const TRIGGERS = new Set(['manual', 'scheduled', 'startup', 'retry']);

/**
 * Rebuilds a summary from the agent field by field: unknown fields are
 * dropped, types are checked and strings/arrays are capped, so nothing the
 * agent sends can grow memory or reach the dashboard unvalidated.
 */
export function sanitizeSummary(raw: unknown): AgentSyncSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  const trigger = str(s.trigger, 20);
  const startedAt = str(s.startedAt, 40);
  const finishedAt = str(s.finishedAt, 40);
  if (!trigger || !TRIGGERS.has(trigger) || typeof s.ok !== 'boolean' || !startedAt || !finishedAt) return null;
  return {
    trigger: trigger as AgentSyncSummary['trigger'],
    ok: s.ok,
    startedAt,
    finishedAt,
    durationMs: num(s.durationMs),
    punchesRead: num(s.punchesRead),
    changedDays: num(s.changedDays),
    upserted: num(s.upserted),
    skippedNoChanges: typeof s.skippedNoChanges === 'boolean' ? s.skippedNoChanges : undefined,
    unmatchedEnrollNos: Array.isArray(s.unmatchedEnrollNos)
      ? s.unmatchedEnrollNos.filter((v): v is string => typeof v === 'string').slice(0, 200).map((v) => v.slice(0, 20))
      : undefined,
    latestPunchAt: str(s.latestPunchAt, 40) ?? null,
    error: str(s.error, 500),
  };
}

function pickHello(hello: AgentHello): Partial<AgentInfo> {
  return {
    agentId: str(hello.agentId) ?? 'unknown',
    hostname: str(hello.hostname),
    version: str(hello.version, 30),
    scheduleMinutes: typeof hello.scheduleMinutes === 'number' ? hello.scheduleMinutes : undefined,
  };
}
