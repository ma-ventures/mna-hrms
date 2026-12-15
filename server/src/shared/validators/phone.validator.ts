import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { Matches } from 'class-validator';

/**
 * A phone number as its 10 digits. Spaces, dashes and brackets are dropped,
 * and a leading +91 / 91 / 0 is removed, so "+91 98765 43210" and
 * "098765-43210" both become "9876543210". Anything else that isn't exactly
 * 10 digits is rejected.
 */
export function normalizePhone(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const digits = value.replace(/\D/g, '');
  // Text with no digits at all stays as typed, so it fails validation instead of becoming "".
  if (!digits) return value.trim() === '' ? '' : value;
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

/**
 * Accepts only a 10-digit phone number (after normalizePhone). An empty string
 * passes, so an optional field can still be cleared; add @IsNotEmpty() when
 * the number is required.
 */
export function IsPhone10() {
  return applyDecorators(
    Transform(({ value }) => normalizePhone(value)),
    Matches(/^(\d{10})?$/, { message: '$property must be a 10-digit phone number' }),
  );
}
