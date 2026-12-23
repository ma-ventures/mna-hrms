import { AttendanceStatus } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { crmDayValues, crmWorkedMinutes, effectiveSource, parseCrmEvent, unmappedKey } from './crm-day.js';

const at = (hhmm: string, ymd = '2026-12-22') => new Date(`${ymd}T${hhmm}:00+05:30`);
const session = (inAt: string, outAt: string | null, extra: Partial<{ kind: string; autoClosed: boolean }> = {}) => ({
  kind: extra.kind ?? 'site',
  inAt: at(inAt),
  outAt: outAt ? at(outAt) : null,
  autoClosed: extra.autoClosed ?? false,
});

describe('effectiveSource', () => {
  it('sends Sales and Pune to the CRM app, everyone else to the machine', () => {
    expect(effectiveSource({ departmentName: 'Sales' })).toBe('CRM');
    expect(effectiveSource({ departmentName: 'Digital', office: 'PUNE' })).toBe('CRM');
    expect(effectiveSource({ departmentName: 'Digital', office: 'BENGALURU' })).toBe('MACHINE');
    expect(effectiveSource({ departmentName: 'Accounts' })).toBe('MACHINE');
    expect(effectiveSource({ departmentName: 'HR', teamName: 'Sales Team A' })).toBe('CRM');
  });

  it("lets HR's choice win over the rule", () => {
    expect(effectiveSource({ departmentName: 'Sales', attendanceSource: 'MACHINE' })).toBe('MACHINE');
    expect(effectiveSource({ departmentName: 'Digital', attendanceSource: 'CRM' })).toBe('CRM');
    expect(effectiveSource({ departmentName: 'Digital', office: 'PUNE', attendanceSource: 'AUTO' })).toBe('CRM');
  });
});

describe('crmWorkedMinutes', () => {
  it('counts sessions and the travel between them', () => {
    const w = crmWorkedMinutes([session('10:00', '12:00'), session('12:45', '15:00')]);
    expect(w.site).toBe(255);
    expect(w.travel).toBe(45);
    expect(w.total).toBe(300);
  });

  it('counts nothing for an auto-closed session or the gap after it', () => {
    const w = crmWorkedMinutes([session('10:00', '19:00', { autoClosed: true }), session('19:30', '20:00')]);
    expect(w.total).toBe(30);
  });

  it('counts an open session up to now only when asked (live view)', () => {
    const s = [session('10:00', null)];
    expect(crmWorkedMinutes(s).total).toBe(0);
    expect(crmWorkedMinutes(s, at('11:30')).total).toBe(90);
  });

  it('splits office and site time', () => {
    const w = crmWorkedMinutes([session('09:30', '11:00', { kind: 'office' }), session('11:30', '13:00')]);
    expect(w.office).toBe(90);
    expect(w.site).toBe(90);
    expect(w.travel).toBe(30);
  });
});

describe('crmDayValues', () => {
  const opts = { cutoffMinutes: 10 * 60, finished: true };

  it('returns null without sessions', () => {
    expect(crmDayValues([], opts)).toBeNull();
  });

  it('a full finished day is present, with first in and last proper out', () => {
    const v = crmDayValues([session('09:55', '13:00'), session('13:30', '18:40')], opts)!;
    expect(v.status).toBe(AttendanceStatus.PRESENT);
    expect(v.firstPunchIn).toEqual(at('09:55'));
    expect(v.lastPunchOut).toEqual(at('18:40'));
    expect(v.totalWorkHours).toBe(8.75);
    expect(v.isLate).toBe(false);
    expect(v.source).toBe('CRM');
    expect(v.remarks.startsWith('Synced from')).toBe(true);
  });

  it('marks late after the cutoff minute', () => {
    expect(crmDayValues([session('10:00', '19:00')], opts)!.isLate).toBe(false);
    expect(crmDayValues([session('10:01', '19:00')], opts)!.isLate).toBe(true);
  });

  it('a finished day with only an auto-closed out is a half day with no out time', () => {
    const v = crmDayValues([session('10:00', '23:59', { autoClosed: true })], opts)!;
    expect(v.lastPunchOut).toBeNull();
    expect(v.totalWorkHours).toBe(0);
    expect(v.status).toBe(AttendanceStatus.HALF_DAY);
  });

  it('short finished days follow the hours', () => {
    expect(crmDayValues([session('10:00', '15:00')], opts)!.status).toBe(AttendanceStatus.HALF_DAY);
    expect(crmDayValues([session('10:00', '12:00')], opts)!.status).toBe(AttendanceStatus.ABSENT);
  });

  it('today stays present while it is going', () => {
    expect(crmDayValues([session('10:00', '11:00')], { ...opts, finished: false })!.status).toBe(AttendanceStatus.PRESENT);
  });
});

describe('parseCrmEvent', () => {
  const good = {
    type: 'session.upsert',
    code: 'MNA0031',
    version: '2026-12-22T08:00:00.000Z',
    session: { id: 'visit-9', date: '2026-12-22', kind: 'site', siteName: 'Sattva Ekatra', inAt: '2026-12-22T05:00:00Z', outAt: null, withinFenceIn: 1 },
  };

  it('reads a session', () => {
    const p = parseCrmEvent(good);
    expect(p.ok).toBe(true);
    if (p.ok && p.event.type === 'session.upsert') {
      expect(p.event.session.withinFenceIn).toBe(true);
      expect(p.event.session.outAt).toBeNull();
      expect(p.event.session.autoClosed).toBe(false);
      expect(unmappedKey(p.event)).toBe('session:visit-9');
    }
  });

  it('accepts numeric ids', () => {
    const p = parseCrmEvent({ ...good, session: { ...good.session, id: 42 } });
    expect(p.ok && p.event.type === 'session.upsert' && p.event.session.id).toBe('42');
  });

  it('says what is wrong', () => {
    expect(parseCrmEvent({ ...good, code: '' })).toEqual({ ok: false, reason: 'code (employee code) is required' });
    expect(parseCrmEvent({ ...good, version: 'x' }).ok).toBe(false);
    expect(parseCrmEvent({ ...good, session: { ...good.session, date: '22-12-2026' } }).ok).toBe(false);
    expect(parseCrmEvent({ ...good, session: { ...good.session, kind: 'home' } }).ok).toBe(false);
    expect(
      parseCrmEvent({ ...good, session: { ...good.session, outAt: '2026-12-22T04:00:00Z' } }),
    ).toEqual({ ok: false, reason: 'session.outAt is before inAt' });
    expect(parseCrmEvent({ ...good, type: 'session.delete' }).ok).toBe(false);
    expect(parseCrmEvent(null).ok).toBe(false);
  });

  it('reads a break and a flags summary', () => {
    const b = parseCrmEvent({
      type: 'break.upsert',
      code: 'MNA0031',
      version: 1766390400000,
      break: { id: 'b1', date: '2026-12-22', type: 'lunch', startAt: '2026-12-22T08:00:00Z', capMinutes: 45 },
    });
    expect(b.ok && b.event.type === 'break.upsert' && b.event.break.capMinutes).toBe(45);
    const f = parseCrmEvent({ type: 'flags.summary', code: 'MNA0031', version: '2026-12-22T08:00:00Z', date: '2026-12-22', openFlags: 2, totalFlags: 1 });
    // Total can never be below open.
    expect(f.ok && f.event.type === 'flags.summary' && f.event.totalFlags).toBe(2);
    expect(f.ok && unmappedKey(f.event)).toBe('flags:mna0031:2026-12-22');
  });
});
