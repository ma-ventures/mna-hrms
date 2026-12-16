import { describe, expect, it } from 'vitest';
import { biometricCodeMap } from './attendance.service.js';

describe('biometricCodeMap (device enroll number -> user)', () => {
  const users = [
    { id: 'ritu', employeeId: 'EMP-031' }, // test account
    { id: 'pradeep', employeeId: 'MNA0031' }, // real employee
    { id: 'raman', employeeId: 'EMP-025' },
    { id: 'madan', employeeId: 'MNA0025' },
    { id: 'emp27', employeeId: '27' }, // old CPTAMS placeholder
    { id: 'ganesh', employeeId: 'EMP-027' },
    { id: 'testonly', employeeId: 'EMP-099' },
  ];

  it('gives a number to the real MNA employee, whatever the order', () => {
    for (const list of [users, [...users].reverse()]) {
      const map = biometricCodeMap(list);
      expect(map.get('31')).toBe('pradeep');
      expect(map.get('25')).toBe('madan');
    }
  });

  it('prefers an exact ID match, and never matches a test account by number', () => {
    const map = biometricCodeMap(users);
    expect(map.get('27')).toBe('emp27');
    expect(map.get('99')).toBeUndefined();
    // A test account can still be matched by its full ID on purpose.
    expect(map.get('emp-099')).toBe('testonly');
  });
});
