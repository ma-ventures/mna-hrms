import { useRef, type ClipboardEvent, type KeyboardEvent } from 'react';

interface OtpInputProps {
  /** The code typed so far, digits only. */
  value: string;
  onChange: (value: string) => void;
  length?: number;
  disabled?: boolean;
  autoFocus?: boolean;
}

/**
 * A one-time code typed one digit per box. Typing moves to the next box,
 * Backspace moves back, the arrow keys move sideways, and pasting the whole
 * code fills every box at once.
 */
export function OtpInput({
  value,
  onChange,
  length = 6,
  disabled = false,
  autoFocus = false,
}: OtpInputProps) {
  const boxes = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length }, (_, i) => value[i] ?? '');

  const focusBox = (index: number) => {
    const box = boxes.current[Math.max(0, Math.min(length - 1, index))];
    box?.focus();
    box?.select();
  };

  const setDigit = (index: number, digit: string) => {
    const next = [...digits];
    next[index] = digit;
    // Boxes fill left to right, so the code is everything before the first gap.
    const firstGap = next.findIndex((d) => d === '');
    onChange((firstGap === -1 ? next : next.slice(0, firstGap)).join(''));
  };

  const handleChange = (index: number, raw: string) => {
    const typed = raw.replace(/\D/g, '');
    if (!typed) {
      setDigit(index, '');
      return;
    }
    if (typed.length > 1) {
      // Several digits at once: a phone's "paste code" suggestion, or autofill.
      fill(typed, index);
      return;
    }
    // Typing into a box further right than the code reaches lands in the first empty box.
    const target = Math.min(index, value.length);
    setDigit(target, typed);
    focusBox(target + 1);
  };

  const fill = (text: string, from: number) => {
    const start = Math.min(from, value.length);
    const merged = (value.slice(0, start) + text.replace(/\D/g, '')).slice(0, length);
    onChange(merged);
    focusBox(merged.length);
  };

  const handleKeyDown = (index: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      e.preventDefault();
      setDigit(index - 1, '');
      focusBox(index - 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      focusBox(index - 1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      focusBox(index + 1);
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    fill(e.clipboardData.getData('text'), 0);
  };

  return (
    <div className="flex items-center justify-between gap-2" role="group" aria-label="One-time code">
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(el) => {
            boxes.current[index] = el;
          }}
          type="text"
          inputMode="numeric"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          aria-label={`Digit ${index + 1} of ${length}`}
          value={digit}
          disabled={disabled}
          autoFocus={autoFocus && index === 0}
          onChange={(e) => handleChange(index, e.target.value)}
          onKeyDown={(e) => handleKeyDown(index, e)}
          onPaste={handlePaste}
          onFocus={(e) => e.target.select()}
          className="w-11 h-14 sm:w-12 rounded-lg border-2 border-slate-300 bg-slate-50 text-center font-mono text-2xl font-bold text-[#072b53] focus:outline-none focus:border-[#072b53] focus:bg-white disabled:opacity-50"
        />
      ))}
    </div>
  );
}
