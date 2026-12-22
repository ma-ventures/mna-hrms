import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react';

interface FloatingInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'placeholder'> {
  label: string;
  /** Icon shown inside the field on the left. */
  icon?: ReactNode;
  /** Element shown inside the field on the right (e.g. show/hide password). */
  trailing?: ReactNode;
  /**
   * Types the label in softly, letter by letter (each letter fades in). Letters stay hidden
   * while `start` is false; `delayMs` waits before the first letter.
   */
  typeLabel?: { start: boolean; delayMs?: number };
}

/** Time between letters when the label types in. */
const LETTER_MS = 20;

/**
 * Text field whose label sits inside the box like a placeholder and floats up
 * onto the border when the field is focused or has a value. Pure CSS (peer +
 * :placeholder-shown), so it also handles browser autofill.
 */
export const FloatingInput = forwardRef<HTMLInputElement, FloatingInputProps>(function FloatingInput(
  { label, icon, trailing, typeLabel, id, className = '', ...props },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? autoId;

  return (
    <div className={`floating-field relative ${className}`} data-icon={icon ? '' : undefined}>
      <input
        ref={ref}
        id={inputId}
        // A single space keeps :placeholder-shown true while the field is empty.
        placeholder=" "
        className={`peer w-full ${icon ? 'pl-12' : 'pl-4'} ${trailing ? 'pr-12' : 'pr-4'} py-3 sm:py-3.5 rounded-xl border-2 border-slate-300 bg-white text-slate-900 text-base font-normal transition-[border-color,box-shadow] duration-200 hover:border-slate-400 focus:outline-none focus:border-[#072b53] focus:ring-2 focus:ring-[#072b53]/20`}
        {...props}
      />
      {icon && (
        <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-slate-400 transition-colors duration-200 peer-focus:text-[#072b53]">
          {icon}
        </div>
      )}
      <label
        htmlFor={inputId}
        className={`floating-label absolute top-0 left-3 px-1 bg-white rounded pointer-events-none origin-left text-slate-500 font-semibold peer-focus:text-[#072b53]`}
      >
        {typeLabel ? (
          <span className={typeLabel.start ? 'type-label-on' : 'type-label-wait'} aria-label={label}>
            {[...label].map((ch, i) => (
              <span
                key={i}
                aria-hidden
                className="type-label-char"
                style={{ animationDelay: `${(typeLabel.delayMs ?? 0) + i * LETTER_MS}ms` }}
              >
                {ch === ' ' ? '\u00a0' : ch}
              </span>
            ))}
          </span>
        ) : (
          label
        )}
      </label>
      {trailing && <div className="absolute inset-y-0 right-0 flex items-center">{trailing}</div>}
    </div>
  );
});
