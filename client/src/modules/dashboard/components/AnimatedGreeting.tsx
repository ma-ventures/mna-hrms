import { Fragment } from 'react';

/**
 * The dashboard greeting, letters rising in each time it opens: the greeting first
 * ("Good afternoon,"), then the person's first name a beat later, so it reads in order.
 * Pure CSS (one keyframe, per-letter animation-delay) — no animation library, nothing that
 * holds up paint; the browser runs it on the compositor. The name keeps its accent colour.
 */
const STEP = 0.028; // seconds between letters
const NAME_GAP = 0.3; // extra pause before the name starts

export function AnimatedGreeting({ lead, firstName }: { lead: string; firstName: string }) {
  const segments = firstName
    ? [
        { text: `${lead},`, accent: false, space: false, base: 0 },
        { text: firstName, accent: true, space: true, base: NAME_GAP },
      ]
    : [{ text: lead, accent: false, space: false, base: 0 }];

  let idx = 0;
  return (
    // Keyed by the whole line so it re-plays when the greeting changes (morning -> afternoon, birthday).
    <span key={firstName ? `${lead}-${firstName}` : lead}>
      {segments.map((seg, si) => (
        <Fragment key={si}>
          {/* A plain space before the name (not inside an inline-block, so it can wrap and won't collapse). */}
          {seg.space && ' '}
          <span className={seg.accent ? 'text-[#072b53] dark:text-amber-300' : undefined}>
            {[...seg.text].map((ch, j) => {
              const delay = seg.base + idx++ * STEP;
              if (ch === ' ') return <span key={j}>{'\u00A0'}</span>;
              return (
                <span key={j} className="greet-char" style={{ animationDelay: `${delay}s` }}>
                  {ch}
                </span>
              );
            })}
          </span>
        </Fragment>
      ))}
    </span>
  );
}
