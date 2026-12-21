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
          className={`w-8 h-8 rounded-full flex items-center justify-center shadow-sm transition-colors duration-150 ${
            isArmed ? 'bg-[#072b53] text-white dark:bg-sky-500' : 'bg-white text-slate-400 dark:bg-slate-800 dark:text-slate-400'
          }`}
        >
          <ArrowDown
            className="w-4 h-4"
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
        <span className="w-8 h-8 rounded-full flex items-center justify-center shadow-sm bg-[#072b53] text-white dark:bg-sky-500">
          <RefreshCw className="w-4 h-4 animate-spin" />
        </span>
        <span className="text-[#072b53] dark:text-sky-300">Refreshing…</span>
      </>
    );
  } else if (phase === 'done') {
    content = (
      <>
        <span className="w-8 h-8 rounded-full flex items-center justify-center shadow-sm bg-emerald-500 text-white">
          <CheckCircle2 className="w-4 h-4" />
        </span>
        <span className="text-emerald-700 dark:text-emerald-300">Updated just now</span>
      </>
    );
  } else {
    content = (
      <>
        <span className="w-8 h-8 rounded-full flex items-center justify-center shadow-sm bg-amber-500 text-white">
          <AlertTriangle className="w-4 h-4" />
        </span>
        <span className="text-amber-800 dark:text-amber-300">Couldn&apos;t refresh. Try again.</span>
      </>
    );
  }

  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-30" style={{ height: BAND_HEIGHT }}>
      {/* The band: its bottom edge sags in the middle (elliptical corners) while pulling. */}
      <div
        aria-hidden
        className={`absolute inset-x-0 top-0 transition-colors duration-150 ${
          isArmed ? 'bg-[#dfe7f2] dark:bg-[#12233f]' : 'bg-[#ebf0f7] dark:bg-[#0e1b31]'
        }`}
        style={{
          height: `calc(${BAND_HEIGHT} + var(--ptr-sag, 0px) * 0.6)`,
          borderRadius: '0 0 50% 50% / 0 0 var(--ptr-sag, 0px) var(--ptr-sag, 0px)',
        }}
      />
      <div
        role={pulling ? undefined : 'status'}
        aria-live="polite"
        className="absolute inset-x-0 flex justify-center"
        style={{
          top: `max(0px, calc(${BAND_HEIGHT} / 2 - 16px))`,
          opacity: pulling ? 'calc(var(--ptr-progress, 0) * 1.5)' : 1,
        }}
      >
        <div
          key={phase}
          className={`ptr-row flex items-center gap-2.5 text-sm font-semibold whitespace-nowrap ${
            pulling
              ? ''
              : 'rounded-full pl-1.5 pr-4 py-1.5 bg-white/95 dark:bg-[#0f172a]/95 border border-slate-200 dark:border-slate-700 shadow-lg'
          }`}
        >
          {content}
        </div>
      </div>
    </div>
  );
}
