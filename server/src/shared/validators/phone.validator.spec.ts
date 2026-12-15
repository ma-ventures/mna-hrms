import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { IsPhone10, normalizePhone } from './phone.validator.js';

class Sample {
  @IsPhone10()
  phone?: string;
}

const errorsFor = (phone: unknown) => validateSync(plainToInstance(Sample, { phone })).length;

describe('normalizePhone', () => {
  it('keeps the 10 digits of common Indian formats', () => {
    expect(normalizePhone('9876543210')).toBe('9876543210');
    expect(normalizePhone('+91 98765 43210')).toBe('9876543210');
    expect(normalizePhone('919876543210')).toBe('9876543210');
    expect(normalizePhone('098765-43210')).toBe('9876543210');
  });
});

describe('IsPhone10', () => {
  it('accepts exactly 10 digits, after cleanup', () => {
    expect(errorsFor('9876543210')).toBe(0);
    expect(errorsFor('+91 98765 43210')).toBe(0);
  });

  it('accepts an empty string so an optional number can be cleared', () => {
    expect(errorsFor('')).toBe(0);
  });

  it('rejects anything that is not 10 digits', () => {
    expect(errorsFor('98765')).toBe(1);
    expect(errorsFor('98765432101')).toBe(1);
    expect(errorsFor('12345678901234')).toBe(1);
    expect(errorsFor('abcdefghij')).toBe(1);
  });
});
