import { useEffect, useState } from 'react';
import { CameraOff } from 'lucide-react';
import { LazyImage } from './LazyImage';

/** "Anand Satheesan" -> "AS"; one word -> its first two letters. */
export function initialsOf(name?: string | null) {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

/**
 * A person's face from the first photo that loads, in the order given (e.g. ID-card photo,
 * then biometric device photo); initials when none is set or every one fails to load.
 */
export function PersonPhoto({
  name,
  sources,
  className,
  initialsClassName,
  missingNote,
}: {
  name?: string | null;
  /** Photo URLs in order of preference; empty ones are skipped. */
  sources: (string | null | undefined)[];
  /** Size, shape and border, shared by the photo and the initials box. */
  className: string;
  /** Colours and font for the initials box. */
  initialsClassName?: string;
  /** Shown when there is no photo at all (e.g. "Image not updated"): a small camera-off badge
   *  on the initials, with this text as its tooltip / label, so rows keep the same height. */
  missingNote?: string;
}) {
  const list = sources.filter((s): s is string => !!s && s.trim() !== '');
  const key = list.join('\n');
  const [failed, setFailed] = useState<string[]>([]);
  useEffect(() => setFailed([]), [key]);
  const src = list.find((s) => !failed.includes(s)) ?? null;

  if (src) {
    return (
      <LazyImage
        src={src}
        alt={name ?? ''}
        onError={() => setFailed((f) => [...f, src])}
        className={className}
      />
    );
  }
  const box = (
    <div
      className={`${className} ${initialsClassName ?? 'bg-[#072b53] text-amber-400'} font-black flex items-center justify-center select-none`}
      aria-label={name ?? undefined}
      title={missingNote}
    >
      {initialsOf(name)}
    </div>
  );
  if (!missingNote) return box;
  return (
    <div className="relative shrink-0" title={missingNote}>
      {box}
      <span
        className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-slate-100 dark:bg-slate-800 ring-2 ring-white dark:ring-[#0f172a] flex items-center justify-center text-slate-500 dark:text-slate-400"
        aria-label={missingNote}
      >
        <CameraOff className="w-2.5 h-2.5" aria-hidden />
      </span>
    </div>
  );
}
