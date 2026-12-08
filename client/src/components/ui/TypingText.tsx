import { useEffect, useState } from 'react';

export interface TypingSegment {
  text: string;
  className?: string;
}

interface TypingTextProps {
  segments: TypingSegment[];
  /** Milliseconds per character. */
  speed?: number;
  /** Wait before the first character. */
  startDelay?: number;
  /** Called once the last character is shown. */
  onDone?: () => void;
  /** Show the blinking caret (it hides itself a moment after typing ends). */
  caret?: boolean;
  className?: string;
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Types text in character by character. Characters not typed yet are rendered
 * invisible, so the text keeps its final size and the layout never jumps.
 * Screen readers get the full text straight away.
 */
export function TypingText({ segments, speed = 45, startDelay = 0, onDone, caret = true, className }: TypingTextProps) {
  const total = segments.reduce((n, s) => n + s.text.length, 0);
  const [count, setCount] = useState(() => (prefersReducedMotion() ? total : 0));
  const [caretOn, setCaretOn] = useState(caret);

  useEffect(() => {
    if (count >= total) {
      onDone?.();
      const t = window.setTimeout(() => setCaretOn(false), 1200);
      return () => window.clearTimeout(t);
    }
    const t = window.setTimeout(() => setCount((c) => c + 1), count === 0 ? startDelay || speed : speed);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, total]);

  let start = 0;
  return (
    <span className={className} aria-label={segments.map((s) => s.text).join('')}>
      <span aria-hidden="true">
        {segments.map((seg, i) => {
          const shown = Math.max(0, Math.min(seg.text.length, count - start));
          // The caret sits right after the last typed character.
          const caretHere = caretOn && (count === 0 ? i === 0 : count > start && count <= start + seg.text.length);
          start += seg.text.length;
          return (
            <span key={i} className={seg.className}>
              {seg.text.slice(0, shown)}
              {caretHere && <span className="typing-caret" />}
              <span className="opacity-0">{seg.text.slice(shown)}</span>
            </span>
          );
        })}
      </span>
    </span>
  );
}
