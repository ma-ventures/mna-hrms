import { GatewayTimeoutException, ServiceUnavailableException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handshakeAgentId, verifyAgentKey } from './attendance-agent.gateway.js';
import { type AgentSocket, AttendanceAgentService, sanitizeSummary } from './attendance-agent.service.js';
import type { AgentSyncSummary } from './attendance-agent.types.js';
import { buildDayRecord, istToday, oldestAcceptedDate, parseBatchDays, punchMethodFromVerify } from './biometric-ingest.js';

const ingestBiometricDays = vi.fn(async (days: { enroll: string }[]) => ({
  upserted: days.filter((d) => d.enroll !== '999').length,
  unmatchedEnrollNos: days.some((d) => d.enroll === '999') ? ['999'] : [],
}));
const ingestor = { ingestBiometricDays } as any;

function fakeSocket(): AgentSocket & { sent: any[] } {
  const sent: any[] = [];
  return {
    readyState: 1,
    sent,
    send: vi.fn((data: string) => sent.push(JSON.parse(data))),
    close: vi.fn(),
  };
}

const summary = (over: Partial<AgentSyncSummary> = {}): AgentSyncSummary => ({
  trigger: 'manual',
  ok: true,
  startedAt: '2026-12-07T08:15:00.000Z',
  finishedAt: '2026-12-07T08:15:30.000Z',
  changedDays: 2,
  upserted: 2,
  ...over,
});

describe('AttendanceAgentService', () => {
  afterEach(() => vi.useRealTimers());

  it('rejects a sync when no agent is connected', () => {
    const svc = new AttendanceAgentService(ingestor);
    expect(() => svc.requestSync('hr@x')).toThrow(ServiceUnavailableException);
    expect(svc.getStatus().online).toBe(false);
  });

  it('sends a sync command and resolves with the matching result', async () => {
    const svc = new AttendanceAgentService(ingestor);
    const sock = fakeSocket();
    svc.attach(sock);
    svc.handleMessage(sock, 'hello', { agentId: 'windows-node', hostname: 'DESKTOP-1' });

    const promise = svc.requestSync('hr@x');
    expect(sock.sent[0]).toMatchObject({ event: 'sync', data: { requestedBy: 'hr@x', force: false } });
    const { requestId } = sock.sent[0].data;

    svc.handleMessage(sock, 'sync-result', { requestId: 'other', summary: summary({ upserted: 99 }) });
    svc.handleMessage(sock, 'sync-result', { requestId, summary: summary() });

    await expect(promise).resolves.toMatchObject({ upserted: 2 });
    const status = svc.getStatus();
    expect(status).toMatchObject({ online: true, syncInProgress: false, agent: { agentId: 'windows-node' } });
    expect(status.lastSync?.upserted).toBe(2);
  });

  it('shares one run between concurrent requests', async () => {
    const svc = new AttendanceAgentService(ingestor);
    const sock = fakeSocket();
    svc.attach(sock);
    const a = svc.requestSync('hr1');
    const b = svc.requestSync('hr2');
    expect(sock.sent).toHaveLength(1);
    svc.handleMessage(sock, 'sync-result', { requestId: sock.sent[0].data.requestId, summary: summary() });
    await expect(Promise.all([a, b])).resolves.toHaveLength(2);
  });

  it('fails the pending sync when the agent disconnects', async () => {
    const svc = new AttendanceAgentService(ingestor);
    const sock = fakeSocket();
    svc.attach(sock);
    const p = svc.requestSync('hr');
    svc.detach(sock);
    await expect(p).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(svc.getStatus().online).toBe(false);
  });

  it('times out when the agent never answers', async () => {
    vi.useFakeTimers();
    const svc = new AttendanceAgentService(ingestor);
    svc.syncTimeoutMs = 1000;
    const sock = fakeSocket();
    svc.attach(sock);
    const p = svc.requestSync('hr');
    vi.advanceTimersByTime(1001);
    await expect(p).rejects.toBeInstanceOf(GatewayTimeoutException);
  });

  it('records scheduled sync reports as the last sync', () => {
    const svc = new AttendanceAgentService(ingestor);
    const sock = fakeSocket();
    svc.attach(sock);
    svc.handleMessage(sock, 'sync-report', { summary: summary({ trigger: 'scheduled', skippedNoChanges: true }) });
    expect(svc.getStatus().lastSync).toMatchObject({ trigger: 'scheduled', skippedNoChanges: true });
  });

  it('ignores messages from a replaced connection', () => {
    const svc = new AttendanceAgentService(ingestor);
    const old = fakeSocket();
    const fresh = fakeSocket();
    svc.attach(old);
    svc.attach(fresh);
    expect(old.close).toHaveBeenCalled();
    svc.handleMessage(old, 'sync-report', { summary: summary() });
    expect(svc.getStatus().lastSync).toBeNull();
  });
});

describe('agent message hardening', () => {
  it('drops malformed results and unknown events without resolving the sync', async () => {
    const svc = new AttendanceAgentService(ingestor);
    const sock = fakeSocket();
    svc.attach(sock);
    const p = svc.requestSync('hr', true);
    expect(sock.sent[0].data.force).toBe(true);
    const { requestId } = sock.sent[0].data;
    svc.handleMessage(sock, 'sync-result', { requestId, summary: { ok: 'yes' } });
    svc.handleMessage(sock, 'exec', { cmd: 'rm -rf /' });
    expect(svc.getStatus().syncInProgress).toBe(true);
    svc.handleMessage(sock, 'sync-result', { requestId, summary: summary() });
    await expect(p).resolves.toMatchObject({ ok: true });
  });

  it('keeps only known, typed and length-capped summary fields', () => {
    const clean = sanitizeSummary({
      ...summary(),
      upserted: -5,
      error: 'x'.repeat(5000),
      unmatchedEnrollNos: ['12', 7, '9'.repeat(100)],
      secret: 'should be dropped',
    })!;
    expect(clean).not.toHaveProperty('secret');
    expect(clean.upserted).toBeUndefined();
    expect(clean.error).toHaveLength(500);
    expect(clean.unmatchedEnrollNos).toEqual(['12', '9'.repeat(20)]);
    expect(sanitizeSummary({ ...summary(), trigger: 'hack' })).toBeNull();
    expect(sanitizeSummary('nope')).toBeNull();
  });
});

describe('punch-batch upload', () => {
  const today = istToday();
  const batchId = () => crypto.randomUUID();
  const day = (enroll = '335', date = today) => ({ enroll, date, times: ['18:30:00', '09:50:12'] });
  const result = (sock: ReturnType<typeof fakeSocket>) => sock.sent.filter((f) => f.event === 'punch-batch-result').at(-1)?.data;

  it('writes valid days and reports unmatched enroll numbers', async () => {
    ingestBiometricDays.mockClear();
    const svc = new AttendanceAgentService(ingestor);
    const sock = fakeSocket();
    svc.attach(sock);
    const id = batchId();
    await svc.handlePunchBatch(sock, id, [day('335'), day('999')]);
    expect(ingestBiometricDays).toHaveBeenCalledOnce();
    expect(result(sock)).toMatchObject({ batchId: id, ok: true, upserted: 1, unmatchedEnrollNos: ['999'] });
  });

  it('refuses a replayed batchId', async () => {
    const svc = new AttendanceAgentService(ingestor);
    const sock = fakeSocket();
    svc.attach(sock);
    const id = batchId();
    await svc.handlePunchBatch(sock, id, [day()]);
    await svc.handlePunchBatch(sock, id, [day()]);
    expect(result(sock)).toMatchObject({ ok: false, error: 'batchId already used' });
  });

  it('ignores batches without a uuid batchId and from a replaced socket', async () => {
    ingestBiometricDays.mockClear();
    const svc = new AttendanceAgentService(ingestor);
    const old = fakeSocket();
    svc.attach(old);
    await svc.handlePunchBatch(old, 'not-a-uuid', [day()]);
    expect(old.sent).toHaveLength(0);
    svc.attach(fakeSocket());
    await svc.handlePunchBatch(old, batchId(), [day()]);
    expect(result(old)).toMatchObject({ ok: false });
    expect(ingestBiometricDays).not.toHaveBeenCalled();
  });

  it('rate-limits a flood of batches', async () => {
    const svc = new AttendanceAgentService(ingestor);
    const sock = fakeSocket();
    svc.attach(sock);
    for (let i = 0; i < 31; i++) await svc.handlePunchBatch(sock, batchId(), [day()]);
    expect(result(sock)).toMatchObject({ ok: false, error: 'rate limited, retry later' });
  });
});

describe('parseBatchDays', () => {
  const now = new Date('2026-12-07T06:00:00Z'); // 11:30 IST

  it('rejects whole frames that are not a sane array', () => {
    expect(() => parseBatchDays('x', now)).toThrow();
    expect(() => parseBatchDays([], now)).toThrow();
    expect(() => parseBatchDays(Array(501).fill({}), now)).toThrow(/too many/);
  });

  it('drops bad entries and keeps good ones', () => {
    const { days, rejected } = parseBatchDays(
      [
        { enroll: '335', date: '2026-12-07', times: ['18:00', '09:30:05'] },
        { enroll: 'MNA0335', date: '2026-12-07', times: ['09:00:00'] }, // non-numeric
        { enroll: '12', date: '2026-12-08', times: ['09:00:00'] }, // future
        { enroll: '12', date: '2026-10-31', times: ['09:00:00'] }, // before 1 Nov (1st of last month)
        { enroll: '15', date: '2026-11-01', times: ['09:00:00'] }, // oldest allowed
        { enroll: '12', date: '2026-02-30', times: ['09:00:00'] }, // not a real date
        { enroll: '13', date: '2026-12-06', times: ['25:00:00'] }, // bad time
        { enroll: '14', date: '2026-12-06', times: Array(101).fill('09:00:00') },
        { enroll: '335', date: '2026-12-07', times: ['10:00:00'] }, // duplicate day
      ],
      now,
    );
    expect(days).toEqual([
      { enroll: '335', date: '2026-12-07', times: ['09:30:05', '18:00:00'] },
      { enroll: '15', date: '2026-11-01', times: ['09:00:00'] },
    ]);
    expect(rejected).toHaveLength(7);
  });

  it('keeps a cleaned, capped device name and ignores bad ones', () => {
    const { days, rejected } = parseBatchDays(
      [
        { enroll: '475', date: '2026-12-07', times: ['09:35:00'], name: '  adarash\u0000 ' },
        { enroll: '476', date: '2026-12-07', times: ['09:40:00'], name: 'x'.repeat(80) },
        { enroll: '477', date: '2026-12-07', times: ['09:45:00'], name: 42 },
        { enroll: '478', date: '2026-12-07', times: ['09:50:00'], name: '   ' },
      ],
      now,
    );
    expect(rejected).toEqual([]);
    expect(days[0].name).toBe('adarash');
    expect(days[1].name).toHaveLength(60);
    expect(days[2]).not.toHaveProperty('name');
    expect(days[3]).not.toHaveProperty('name');
  });

  it('accepts back to the 1st of the previous month, across a year boundary', () => {
    expect(oldestAcceptedDate('2026-12-07')).toBe('2026-11-01');
    expect(oldestAcceptedDate('2027-01-15')).toBe('2026-12-01');
  });

  it('builds in/out, hours and lateness in IST', () => {
    const rec = buildDayRecord({ enroll: '1', date: '2026-12-07', times: ['09:50:00', '18:20:00'] }, 585);
    expect(rec.firstPunchIn.toISOString()).toBe('2026-12-07T04:20:00.000Z');
    expect(rec.lastPunchOut?.toISOString()).toBe('2026-12-07T12:50:00.000Z');
    expect(rec.totalWorkHours).toBe(8.5);
    expect(rec.isLate).toBe(true);
    expect(rec.attendanceDate.toISOString()).toBe('2026-12-07T00:00:00.000Z');
    const single = buildDayRecord({ enroll: '1', date: '2026-12-07', times: ['09:40:00'] }, 585);
    expect(single.lastPunchOut).toBeNull();
    expect(single.isLate).toBe(false);
  });
});

describe('punch verify method (face / fingerprint)', () => {
  const today = istToday();

  it('keeps each verify code with its time when the node sorts differently', () => {
    const { days, rejected } = parseBatchDays([
      { enroll: '427', date: today, times: ['18:30:00', '08:51:00', '10:16:00'], verify: [1, 20, 1] },
    ]);
    expect(rejected).toEqual([]);
    expect(days[0]!.times).toEqual(['08:51:00', '10:16:00', '18:30:00']);
    expect(days[0]!.verify).toEqual([20, 1, 1]);
  });

  it('drops a malformed verify list without rejecting the punches', () => {
    for (const verify of [[20], ['20', 1], [20, -1], [20, 1.5], 'face']) {
      const { days, rejected } = parseBatchDays([{ enroll: '427', date: today, times: ['08:51', '10:16'], verify }]);
      expect(rejected).toEqual([]);
      expect(days[0]!.verify).toBeUndefined();
      expect(days[0]!.times).toEqual(['08:51:00', '10:16:00']);
    }
  });

  it('labels the first punch as in and the last as out', () => {
    const rec = buildDayRecord({ enroll: '427', date: '2026-12-18', times: ['08:51:00', '10:16:00'], verify: [20, 1] }, 585);
    expect(rec.punchInMethod).toBe('FACE');
    expect(rec.punchOutMethod).toBe('FINGERPRINT');
    const single = buildDayRecord({ enroll: '427', date: '2026-12-18', times: ['08:51:00'], verify: [20] }, 585);
    expect(single.punchInMethod).toBe('FACE');
    expect(single.punchOutMethod).toBeNull();
    const old = buildDayRecord({ enroll: '427', date: '2026-12-18', times: ['08:51:00', '10:16:00'] }, 585);
    expect([old.punchInMethod, old.punchOutMethod]).toEqual([null, null]);
  });

  it('maps device codes to methods', () => {
    expect([20, 1, 2, 3, 4, 7, 10, 99, undefined].map((c) => punchMethodFromVerify(c))).toEqual([
      'FACE', 'FINGERPRINT', 'PASSWORD', 'CARD', 'FINGERPRINT', 'FINGERPRINT', null, null, null,
    ]);
  });
});

describe('verifyAgentKey', () => {
  const original = process.env.ATTENDANCE_AGENT_KEY;
  const originalEnv = process.env.NODE_ENV;
  afterEach(() => {
    if (original === undefined) delete process.env.ATTENDANCE_AGENT_KEY;
    else process.env.ATTENDANCE_AGENT_KEY = original;
    process.env.NODE_ENV = originalEnv;
    delete process.env.ATTENDANCE_AGENT_REQUIRE_TLS;
    delete process.env.ATTENDANCE_AGENT_ID;
  });

  it('pins the agent id when ATTENDANCE_AGENT_ID is set', () => {
    process.env.ATTENDANCE_AGENT_KEY = 'secret';
    const withId = (id?: string) => {
      const r = req('secret');
      if (id !== undefined) r.req.headers['x-agent-id'] = id;
      return r;
    };
    expect(verifyAgentKey(withId('anything'))).toBe(true); // not pinned
    expect(verifyAgentKey(withId('bad id!'))).toBe(false); // malformed is always refused
    process.env.ATTENDANCE_AGENT_ID = 'windows-node';
    expect(verifyAgentKey(withId('windows-node'))).toBe(true);
    expect(verifyAgentKey(withId('other-pc'))).toBe(false);
    expect(verifyAgentKey(withId())).toBe(false);
    expect(handshakeAgentId(withId('windows-node').req)).toBe('windows-node');
  });

  it('keeps the handshake agent id even if hello claims another', () => {
    const svc = new AttendanceAgentService(ingestor);
    const sock = fakeSocket();
    svc.attach(sock, '1.2.3.4', 'windows-node');
    svc.handleMessage(sock, 'hello', { agentId: 'imposter', hostname: 'X' });
    expect(svc.getStatus().agent).toMatchObject({ agentId: 'windows-node', hostname: 'X' });
  });

  it('requires TLS in production', () => {
    process.env.ATTENDANCE_AGENT_KEY = 'secret';
    process.env.NODE_ENV = 'production';
    expect(verifyAgentKey(req('secret'))).toBe(false);
    expect(verifyAgentKey({ ...req('secret'), secure: true })).toBe(true);
    const proxied = req('secret');
    proxied.req.headers['x-forwarded-proto'] = 'https';
    expect(verifyAgentKey(proxied)).toBe(true);
  });
  const req = (key?: string) =>
    ({ req: { headers: key ? { 'x-agent-key': key } : {}, socket: { remoteAddress: '1.2.3.4' } } }) as any;

  it('refuses everyone when no key is configured', () => {
    delete process.env.ATTENDANCE_AGENT_KEY;
    expect(verifyAgentKey(req('anything'))).toBe(false);
  });

  it('refuses browser connections even with the right key', () => {
    process.env.ATTENDANCE_AGENT_KEY = 'secret';
    expect(verifyAgentKey({ ...req('secret'), origin: 'https://evil.example' })).toBe(false);
  });

  it('accepts only the configured key', () => {
    process.env.ATTENDANCE_AGENT_KEY = 'secret';
    expect(verifyAgentKey(req('secret'))).toBe(true);
    expect(verifyAgentKey(req('secre'))).toBe(false);
    expect(verifyAgentKey(req())).toBe(false);
  });
});

describe('AttendanceAgentService face photos', () => {
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3000, 7)]);
  const peopleIngestor = {
    ingestBiometricDays: vi.fn(async () => ({
      upserted: 2,
      unmatchedEnrollNos: [],
      people: [
        { enroll: '479', employeeId: 'MNA0479', name: 'A', department: '', late: false },
        { enroll: '0478', employeeId: 'MNA0478', name: 'B', department: '', late: false },
      ],
    })),
  } as any;
  const photos = () => ({
    withoutPhoto: vi.fn(async (ids: string[]) => ids.filter((id) => id === 'MNA0479')),
    saveDevicePhoto: vi.fn(async () => 'hrms/biometric/photos/x.jpg'),
  });
  const batch = async (svc: AttendanceAgentService, sock: AgentSocket) =>
    svc.handlePunchBatch(sock, '7d0e5f0a-1b2c-4d3e-8f4a-5b6c7d8e9f00', [{ enroll: '479', date: istToday(), times: ['09:00:00'] }]);

  it('asks for the photos HRMS is missing and saves one that was asked for', async () => {
    const p = photos();
    const svc = new AttendanceAgentService(peopleIngestor, p as any);
    const sock = fakeSocket();
    svc.attach(sock);
    await batch(svc, sock);
    expect(sock.sent.at(-1)).toMatchObject({ event: 'punch-batch-result', data: { ok: true, photosWanted: ['479'] } });

    await svc.handleEnrollPhoto(sock, { enroll: '479', data: jpeg.toString('base64') });
    expect(p.saveDevicePhoto).toHaveBeenCalledWith('MNA0479', '479', jpeg);
    expect(sock.sent.at(-1)).toMatchObject({ event: 'enroll-photo-result', data: { enroll: '479', ok: true } });

    // Saved: the same photo is not accepted (or asked for) again.
    await svc.handleEnrollPhoto(sock, { enroll: '479', data: jpeg.toString('base64') });
    expect(sock.sent.at(-1).data).toMatchObject({ ok: false, error: 'this photo was not asked for' });
    expect(p.saveDevicePhoto).toHaveBeenCalledTimes(1);
  });

  it('refuses photos nobody asked for, and anything that is not a small JPEG', async () => {
    const p = photos();
    const svc = new AttendanceAgentService(peopleIngestor, p as any);
    const sock = fakeSocket();
    svc.attach(sock);
    await svc.handleEnrollPhoto(sock, { enroll: '479', data: jpeg.toString('base64') });
    expect(sock.sent.at(-1).data).toMatchObject({ ok: false, error: 'this photo was not asked for' });

    await batch(svc, sock);
    await svc.handleEnrollPhoto(sock, { enroll: '478', data: jpeg.toString('base64') }); // not missing, not asked
    expect(sock.sent.at(-1).data.ok).toBe(false);
    await svc.handleEnrollPhoto(sock, { enroll: '479', data: Buffer.from('<svg>not a photo</svg>'.repeat(50)).toString('base64') });
    expect(sock.sent.at(-1).data).toMatchObject({ ok: false, error: 'not a JPEG photo' });
    await svc.handleEnrollPhoto(sock, { enroll: '479', data: Buffer.alloc(400 * 1024, 1).toString('base64') });
    expect(sock.sent.at(-1).data).toMatchObject({ ok: false, error: 'photo missing or too big' });
    expect(p.saveDevicePhoto).not.toHaveBeenCalled();
  });

  it('also asks for a recent number not in HRMS, kept under the ID it will get', async () => {
    const p = { withoutPhoto: vi.fn(async (ids: string[]) => ids), saveDevicePhoto: vi.fn(async () => 'k') };
    const unmatchedIngestor = { ingestBiometricDays: vi.fn(async () => ({ upserted: 0, unmatchedEnrollNos: ['480', '383'], people: [] })) } as any;
    const svc = new AttendanceAgentService(unmatchedIngestor, p as any);
    const sock = fakeSocket();
    svc.attach(sock);
    await svc.handlePunchBatch(sock, '7d0e5f0a-1b2c-4d3e-8f4a-5b6c7d8e9f01', [
      { enroll: '480', date: istToday(), times: ['09:00:00'] },
      { enroll: '383', date: '2026-11-03', times: ['09:00:00'] }, // left long ago: not asked for
    ]);
    expect(sock.sent.at(-1).data.photosWanted).toEqual(['480']);
    await svc.handleEnrollPhoto(sock, { enroll: '480', data: jpeg.toString('base64') });
    expect(p.saveDevicePhoto).toHaveBeenCalledWith('MNA0480', '480', jpeg);
  });

  it('asks for nothing when photos are not set up', async () => {
    const svc = new AttendanceAgentService(peopleIngestor);
    const sock = fakeSocket();
    svc.attach(sock);
    await batch(svc, sock);
    expect(sock.sent.at(-1).data.photosWanted).toBeUndefined();
  });
});
