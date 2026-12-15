/**
 * Phone numbers across the HRMS are exactly 10 digits. The server enforces
 * this too, and turns "+91 98765 43210" into "9876543210".
 */

/** The digits of a phone number, without a +91 / 0 prefix, at most 10. */
export function toPhone10(raw: string | null | undefined): string {
  let digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits.slice(0, 10);
}

export function isPhone10(value: string | null | undefined): boolean {
  return /^\d{10}$/.test(String(value ?? ''));
}

/** Spread onto a phone <input>: numeric keypad, 10 characters, and a 10-digit pattern for the browser's own check. */
export const phoneInputProps = {
  type: 'tel',
  inputMode: 'numeric',
  maxLength: 10,
  pattern: '\\d{10}',
  title: 'Enter a 10-digit phone number',
  placeholder: '10-digit number',
} as const;
