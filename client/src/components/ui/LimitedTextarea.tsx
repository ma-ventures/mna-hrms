import type { TextareaHTMLAttributes } from 'react';

/** Most characters the server can save in a reason, note or remark (DB_TEXT_MAX on the server). */
export const TEXT_MAX = 191;

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value'> & { value: string };

/** A text box that stops at the most the server can save, with a count so nobody is cut off by surprise. */
export function LimitedTextarea({ value, maxLength = TEXT_MAX, ...props }: Props) {
  const full = value.length >= maxLength;
  return (
    <>
      <textarea {...props} value={value} maxLength={maxLength} />
      <span
        className={`block text-right text-[10.5px] tabular-nums ${
          full ? 'font-semibold text-rose-600 dark:text-rose-400' : 'text-slate-400'
        }`}
      >
        {full && <span role="status">Limit reached </span>}
        {value.length}/{maxLength}
      </span>
    </>
  );
}
