import { AlertTriangle, ArrowDown, CheckCircle2, RefreshCw } from 'lucide-react';
import type { PullPhase } from '../../hooks/usePullToRefresh';

interface Props {
  phase: PullPhase;
  /** Pulled past the threshold: letting go will refresh. */
  armed: boolean;
}

/*
 * Sizes come from CSS variables the hook sets on <main> every frame
 * (--ptr-pull, --ptr-sag, --ptr-progress), so this component only re-renders
 * when the phase or "armed" changes, never while the finger moves.
 * The band also covers the page's top padding on phones (12px, p-3).
 */
const BAND_HEIGHT = 'calc(var(--ptr-pull, 0px) + 12px)';

/**
 * Fills the space that opens above the page while it is pulled down: a
 * full-width band whose bottom edge stretches like an elastic sheet. While
 * pulling it shows the progress; once released, a pill with "Refreshing…" and
 * then the result (the page behind is blurred meanwhile, see AppLayout).
 */
export function PullToRefreshIndicator({ phase, armed }: Props) {
  if (phase === 'idle') return null;

  const pulling = phase === 'pulling';
  const isArmed = !pulling || armed;

  let content;
  if (pulling) {
    content = (
      <>
        <span
          className={`w-6 h-6 rounded-full flex items-center justify-center shadow-sm transition-colors duration-150 ${
            isArmed ? 'bg-[#072b53] text-white dark:bg-sky-500' : 'bg-white text-slate-400 dark:bg-slate-800 dark:text-slate-400'
          }`}
        >
          <ArrowDown
            className="w-3.5 h-3.5"
            style={{ transform: `rotate(${isArmed ? 180 : 0}deg)`, transition: 'transform 0.2s ease' }}
          />
        </span>
        <span className={isArmed ? 'text-[#072b53] dark:text-sky-300' : 'text-slate-500 dark:text-slate-400'}>
          {isArmed ? 'Release to refresh' : 'Pull to refresh'}
        </span>
      </>
    );
  } else if (phase === 'refreshing') {
    content = (
      <>
        <span className="w-6 h-6 rounded-full flex items-center justify-center shadow-sm bg-[#072b53] text-white dark:bg-sky-500">
          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
        </span>
        <span className="text-[#072b53] dark:text-sky-300">Refreshing…</span>
      </>
    );
  } else if (phase === 'done') {
    content = (
      <>
        <span className="w-6 h-6 rounded-full flex items-center justify-center shadow-sm bg-emerald-500 text-white">
          <CheckCircle2 className="w-3.5 h-3.5" />
        </span>
        <span className="text-emerald-700 dark:text-emerald-300">Updated just now</span>
      </>
    );
  } else {
    content = (
      <>
        <span className="w-6 h-6 rounded-full flex items-center justify-center shadow-sm bg-amber-500 text-white">
          <AlertTriangle className="w-3.5 h-3.5" />
        </span>
        <span className="text-amber-800 dark:text-amber-300">Couldn&apos;t refresh. Try again.</span>
      </>
    );
  }

  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-30" style={{ height: BAND_HEIGHT }}>
      {/* The band: its bottom edge sags in the middle (elliptical corners) while pulling. */}
      {/* Depth: hairline pattern + top-centre glow (ptr-band in index.css), recessed under the
          header by an inner shadow, and casting a soft shadow onto the page below its edge. */}
      <div
        aria-hidden
        className={`ptr-band absolute inset-x-0 top-0 ${isArmed ? 'ptr-band--armed' : ''}`}
        style={{
          height: `calc(${BAND_HEIGHT} + var(--ptr-sag, 0px) * 0.6)`,
          borderRadius: '0 0 50% 50% / 0 0 var(--ptr-sag, 0px) var(--ptr-sag, 0px)',
        }}
      />
      <div
        role={pulling ? undefined : 'status'}
        aria-live="polite"
        className="absolute inset-x-0 top-0 flex justify-center"
        style={{
          // Centred in the band by flexbox, whatever the content's height (arrow row or the
          // taller pill, at any text size). While pulling, "safe" keeps it from sticking out
          // above the top while the band is still shorter than the content. Once released it
          // stays centred, so when the page slides back up the pill rises with the band, and
          // it fades out in step (gone by the time the band is about a third open).
          height: BAND_HEIGHT,
          alignItems: pulling ? 'safe center' : 'center',
          opacity: pulling
            ? 'calc(var(--ptr-progress, 0) * 1.5)'
            : 'clamp(0, calc((var(--ptr-progress, 0) - 0.3) * 2.1), 1)',
        }}
      >
        <div
          key={phase}
          className={`ptr-row flex items-center gap-2 text-xs font-semibold whitespace-nowrap ${
            pulling
              ? ''
              : 'rounded-full pl-1 pr-3 py-1 bg-white/95 dark:bg-[#0f172a]/95 border border-slate-200 dark:border-slate-700 shadow-md'
          }`}
        >
          {content}
        </div>
      </div>
    </div>
  );
}
