import { describe, expect, it } from 'vitest';
import { announcedFrom, anniversaryYears, cleanNote, recursOn, standardWish } from './celebrations.service.js';

describe('recursOn', () => {
  it('matches the same month and day in any year', () => {
    expect(recursOn('2003-12-25', '2026-12-25')).toBe(true);
    expect(recursOn('2003-12-25', '2026-12-26')).toBe(false);
  });
  it('keeps 29 February on 28 February outside leap years', () => {
    expect(recursOn('2000-02-29', '2027-02-28')).toBe(true);
    expect(recursOn('2000-02-29', '2028-02-28')).toBe(false);
    expect(recursOn('2000-02-29', '2028-02-29')).toBe(true);
  });
});

describe('anniversaryYears', () => {
  it('counts completed years on the day', () => {
    expect(anniversaryYears('2024-12-25', '2026-12-25')).toBe(2);
    expect(anniversaryYears('2025-12-25', '2026-12-25')).toBe(1);
  });
  it('is null on the joining day itself and on other days', () => {
    expect(anniversaryYears('2026-12-25', '2026-12-25')).toBeNull();
    expect(anniversaryYears('2024-12-24', '2026-12-25')).toBeNull();
  });
});

describe('announcedFrom', () => {
  const rows = [
    { targetUserId: 'a', actionType: 'EMPLOYEE_BIRTHDAY_ANNOUNCED' },
    { targetUserId: 'b', actionType: 'EMPLOYEE_BIRTHDAY_ANNOUNCED' },
    { targetUserId: 'a', actionType: 'EMPLOYEE_BIRTHDAY_ANNOUNCEMENT_UNDONE' },
    { targetUserId: 'c', actionType: 'EMPLOYEE_WORK_ANNIVERSARY_ANNOUNCED' },
  ];
  it('lets the latest entry win, per kind', () => {
    expect([...announcedFrom(rows, 'BIRTHDAY')]).toEqual(['b']);
    expect([...announcedFrom(rows, 'ANNIVERSARY')]).toEqual(['c']);
  });
  it('treats announcing again after an undo as announced', () => {
    const again = [...rows, { targetUserId: 'a', actionType: 'EMPLOYEE_BIRTHDAY_ANNOUNCED' }];
    expect(announcedFrom(again, 'BIRTHDAY').has('a')).toBe(true);
  });
});

describe('wish text', () => {
  it('writes the standard wishes with the first name', () => {
    expect(standardWish('BIRTHDAY', 'SAKSHAM TALWAR')).toBe('Happy birthday, Saksham! Wishing you a wonderful year ahead.');
    expect(standardWish('ANNIVERSARY', 'Priya Menon (Test User)', 3)).toBe(
      'Happy work anniversary, Priya! Congratulations on 3 years with Mark Anthony Ventures.',
    );
    expect(standardWish('ANNIVERSARY', 'Arjun', 1)).toContain('1 year with');
  });
  it('keeps a personal message to one plain line of at most 200 characters', () => {
    expect(cleanNote('  Happy\n\nbirthday \t!  ')).toBe('Happy birthday !');
    expect(cleanNote('x'.repeat(300))).toHaveLength(200);
    expect(cleanNote(undefined)).toBe('');
  });
});
