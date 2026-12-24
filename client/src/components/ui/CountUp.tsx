import { useEffect, useRef, useState } from 'react';

/** "₹31,99,145" → prefix "₹", number 3199145, suffix "", grouped; null when there's no number. */
function parse(text: string) {
  const m = /^(\D*?)(\d[\d,]*(?:\.\d+)?)(.*)$/s.exec(text);
  if (!m) return null;
  const raw = m[2];
  const decimals = raw.includes('.') ? raw.split('.')[1].length : 0;
  return { prefix: m[1], value: Number(raw.replace(/,/g, '')), suffix: m[3], grouped: raw.includes(','), decimals };
}

function format(n: number, p: NonNullable<ReturnType<typeof parse>>) {
  const fixed = p.grouped
    ? n.toLocaleString('en-IN', { minimumFractionDigits: p.decimals, maximumFractionDigits: p.decimals })
    : n.toFixed(p.decimals);
  return `${p.prefix}${fixed}${p.suffix}`;
}

const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;

/**
 * Shows `value` (a string such as "75", "₹31,99,145" or "9h / Day") and, when the
 * number in it changes (e.g. the dashboard data arrives), counts quickly from the
 * previous number to the new one instead of snapping. Text without a number is
 * shown as is. With `active` false it waits at the starting number.
 */
export function CountUp({
  value: rawValue,
  duration = 900,
  active = true,
}: {
  value: string | number;
  duration?: number;
  /** Hold at 0 until true (e.g. until the card scrolls into view). */
  active?: boolean;
}) {
  const value = String(rawValue);
  const [shown, setShown] = useState(() => {
    const p = parse(value);
    return p ? format(0, p) : value;
  });
  const from = useRef(0);

  useEffect(() => {
    const p = parse(value);
    if (p && !active) {
      setShown(format(from.current, p));
      return;
    }
    if (!p || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown(value);
      if (p) from.current = p.value;
      return;
    }
    const start = from.current;
    const target = p.value;
    if (start === target) {
      setShown(value);
      return;
    }
    const scale = 10 ** p.decimals;
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      // The first frame can be stamped just before t0; without the floor it would show a negative number.
      const t = Math.min(1, Math.max(0, now - t0) / duration);
      const n = Math.round((start + (target - start) * easeOutCubic(t)) * scale) / scale;
      from.current = n;
      setShown(t < 1 ? format(n, p) : value);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration, active]);

  return <span className="tabular-nums">{shown}</span>;
}
