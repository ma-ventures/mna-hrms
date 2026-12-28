/**
 * Small SVG/HTML chart kit for the dashboard: donut, bar list, line, columns
 * and a month calendar. No chart library: each chart sizes itself to its box
 * (ResizeObserver) so it fits the one-screen dashboard.
 *
 * Colors come from CSS variables (--viz-*) in index.css, with their own dark
 * values; the attendance and asset sets were checked for colour-blind
 * separation in both modes. Text never wears a series color: identity comes
 * from the swatch beside it.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ListEnd } from '../ui/ListEnd';

/* ------------------------------------------------------------------ */
/* Shared bits                                                         */
/* ------------------------------------------------------------------ */

export function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const r = entry.contentRect;
      setSize({ width: Math.floor(r.width), height: Math.floor(r.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

interface Tip {
  x: number;
  y: number;
  content: ReactNode;
}

/**
 * The dark hover tooltip. `tip` is relative to `box` (or to the viewport when
 * there is no box). It is drawn on document.body with fixed positioning, so a
 * card's `overflow-hidden` or a scrolling list never clips it; near the edges
 * of the screen it flips its anchor so it stays in view.
 */
function Tooltip({ tip, box, light }: { tip: Tip | null; box?: HTMLElement | null; light?: boolean }) {
  if (!tip || typeof document === 'undefined') return null;
  const r = box?.getBoundingClientRect();
  const x = tip.x + (r?.left ?? 0);
  const y = tip.y + (r?.top ?? 0);
  const align = x < 160 ? 'left' : x > window.innerWidth - 160 ? 'right' : 'center';
  // Too close to the top to fit above the pointer: show it below instead.
  const below = y < 60;
  return createPortal(
    <div
      className={`viz-tooltip viz-tooltip-${align}${below ? ' viz-tooltip-below' : ''}${light ? ' viz-tooltip-light' : ''}`}
      style={{ position: 'fixed', left: x, top: y, zIndex: 60 }}
      role="tooltip"
    >
      {tip.content}
    </div>,
    document.body,
  );
}

function pointerIn(e: React.MouseEvent, el: HTMLElement | null) {
  const r = el?.getBoundingClientRect();
  return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
}

/**
 * The charts' dark hover tooltip for any other dashboard markup: call
 * `show(e, content)` on mouse move and `hide` on mouse leave, and render
 * `tooltip` anywhere in the component. `light` gives a white card instead.
 */
export function useHoverTip({ light = false }: { light?: boolean } = {}) {
  const [tip, setTip] = useState<Tip | null>(null);
  return {
    show: (e: React.MouseEvent, content: ReactNode) => setTip({ x: e.clientX, y: e.clientY, content }),
    hide: () => setTip(null),
    tooltip: <Tooltip tip={tip} light={light} />,
  };
}

export function Swatch({ color }: { color: string }) {
  return <span className="inline-block w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: color }} />;
}

export const fmtInt = (n: number) => n.toLocaleString('en-IN');

/* ------------------------------------------------------------------ */
/* Donut                                                               */
/* ------------------------------------------------------------------ */

export interface DonutSegment {
  key: string;
  label: string;
  value: number;
  color: string;
}

function arcPath(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number) {
  const sweep = Math.min(a1 - a0, Math.PI * 2 - 0.0001);
  const end = a0 + sweep;
  const large = sweep > Math.PI ? 1 : 0;
  const p = (r: number, a: number) => `${cx + r * Math.cos(a)} ${cy + r * Math.sin(a)}`;
  return `M${p(r1, a0)} A${r1} ${r1} 0 ${large} 1 ${p(r1, end)} L${p(r0, end)} A${r0} ${r0} 0 ${large} 0 ${p(r0, a0)} Z`;
}

export function DonutChart({
  segments,
  centerValue,
  centerLabel,
}: {
  segments: DonutSegment[];
  centerValue: string;
  centerLabel: string;
}) {
  const [boxRef, box] = useSize<HTMLDivElement>();
  const [hover, setHover] = useState<string | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const maskId = `donut-sweep-${useId().replace(/:/g, '')}`;
  const total = segments.reduce((s, x) => s + x.value, 0);
  // Phones: the card is narrow, so the ring would be squeezed beside the legend. Stack instead —
  // ring centred on top, legend below. Wider screens keep them side by side.
  const [stacked, setStacked] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 639.98px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639.98px)');
    const onChange = () => setStacked(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const size = stacked
    ? Math.max(0, Math.min(box.width, 150))
    : // Leave the legend at least ~150px so labels like "Not in yet" fit.
      Math.max(0, Math.min(box.height, box.width - 150, 180));
  const r1 = size / 2 - 2;
  const r0 = r1 * 0.66;
  const c = size / 2;

  let angle = -Math.PI / 2;
  const arcs = segments
    .filter((s) => s.value > 0)
    .map((s) => {
      const a0 = angle;
      const a1 = angle + (s.value / total) * Math.PI * 2;
      angle = a1;
      return { ...s, a0, a1 };
    });

  const pct = (v: number) => (total ? Math.round((v / total) * 100) : 0);
  const showTip = (e: React.MouseEvent, s: DonutSegment) => {
    setHover(s.key);
    const p = pointerIn(e, boxRef.current);
    setTip({
      ...p,
      content: (
        <>
          <strong>{s.label}</strong> · {fmtInt(s.value)} ({pct(s.value)}%)
        </>
      ),
    });
  };
  const clear = () => {
    setHover(null);
    setTip(null);
  };

  return (
    <div ref={boxRef} className={`relative flex-1 min-h-0 flex gap-3 ${stacked ? 'flex-col items-center justify-center' : 'items-center'}`}>
      {size > 40 && (
        <svg width={size} height={size} className="shrink-0" role="img" aria-label={`${centerLabel}: ${centerValue}`}>
          {total > 0 && (
            // Sweeps the ring in clockwise once data arrives (keyed so it replays when data first loads).
            <defs key="sweep">
              <mask id={maskId}>
                <circle
                  cx={c}
                  cy={c}
                  r={(r0 + r1) / 2}
                  fill="none"
                  stroke="#fff"
                  strokeWidth={r1 - r0 + 6}
                  pathLength={1}
                  transform={`rotate(-90 ${c} ${c})`}
                  className="viz-sweep"
                />
              </mask>
            </defs>
          )}
          {total === 0 ? (
            <path d={arcPath(c, c, r0, r1, 0, Math.PI * 2)} fill="var(--viz-track)" />
          ) : (
            <g mask={`url(#${maskId})`}>
            {arcs.map((s) => (
              <path
                key={s.key}
                d={arcPath(c, c, r0, r1, s.a0, s.a1)}
                fill={s.color}
                stroke="var(--viz-surface)"
                strokeWidth={2}
                opacity={hover && hover !== s.key ? 0.35 : 1}
                onMouseMove={(e) => showTip(e, s)}
                onMouseLeave={clear}
                className="transition-opacity"
              />
            ))}
            </g>
          )}
          <text x={c} y={c - 2} textAnchor="middle" className="viz-center-value" style={{ fontSize: Math.max(14, size * 0.15) }}>
            {centerValue}
          </text>
          <text x={c} y={c + Math.max(14, size * 0.12)} textAnchor="middle" className="viz-center-label">
            {centerLabel}
          </text>
        </svg>
      )}
      {/* Six or more rows (Today's attendance) sit tighter so they fit a short card. */}
      <ul className={`flex-1 min-w-0 text-xs ${stacked ? 'w-full pb-1.5' : ''} ${segments.length > 5 ? 'space-y-0' : 'space-y-1'}`}>
        {segments.map((s) => (
          <li
            key={s.key}
            onMouseMove={(e) => showTip(e, s)}
            onMouseLeave={clear}
            className={`flex items-center gap-2 rounded-md px-1.5 ${segments.length > 5 ? 'py-0.5' : 'py-1'} transition-colors ${hover === s.key ? 'bg-slate-100 dark:bg-slate-800' : ''}`}
          >
            <Swatch color={s.color} />
            <span className="flex-1 truncate text-slate-600 dark:text-slate-300">{s.label}</span>
            <span className="font-bold text-slate-900 dark:text-white tabular-nums">{fmtInt(s.value)}</span>
          </li>
        ))}
      </ul>
      <Tooltip tip={tip} box={boxRef.current} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Bar list (horizontal bars, one per row)                             */
/* ------------------------------------------------------------------ */

export interface BarRow {
  key: string;
  label: string;
  value: number;
  /** Per-row scale (e.g. allocated leave); default: the largest value. */
  max?: number;
  color?: string;
  /** Text shown at the bar end; default: the value. */
  valueLabel?: string;
  tooltip?: ReactNode;
}

export function BarList({ rows, track = false, empty }: { rows: BarRow[]; track?: boolean; empty?: string }) {
  const [boxRef] = useSize<HTMLDivElement>();
  const [tip, setTip] = useState<Tip | null>(null);
  const maxAll = Math.max(1, ...rows.map((r) => r.max ?? r.value));
  if (rows.length === 0) {
    return <p className="text-xs text-slate-500 py-6 text-center w-full">{empty ?? 'No data yet.'}</p>;
  }
  return (
    <div ref={boxRef} className="relative flex-1 min-h-0 flex flex-col">
      <div className="fit-list gap-2.5">
        {rows.map((r, i) => {
          const max = r.max ?? maxAll;
          const w = max > 0 ? Math.min(100, (r.value / max) * 100) : 0;
          return (
            <div
              key={r.key}
              className="group"
              onMouseMove={(e) =>
                setTip({ ...pointerIn(e, boxRef.current), content: r.tooltip ?? `${r.label}: ${fmtInt(r.value)}` })
              }
              onMouseLeave={() => setTip(null)}
            >
              <div className="flex items-baseline justify-between gap-2 text-xs mb-1">
                <span className="truncate text-slate-600 dark:text-slate-300 group-hover:text-slate-900 dark:group-hover:text-white">
                  {r.label}
                </span>
                <span className="font-bold text-slate-900 dark:text-white tabular-nums shrink-0">
                  {r.valueLabel ?? fmtInt(r.value)}
                </span>
              </div>
              <div className={`bar-list-bar h-2.5 w-full ${track ? 'bg-[var(--viz-track)] rounded-r' : ''}`}>
                <div
                  className="viz-grow-x h-full rounded-r-[4px] transition-[width] duration-500"
                  style={{
                    width: `${w}%`,
                    minWidth: r.value > 0 ? 3 : 0,
                    background: r.color ?? 'var(--viz-blue)',
                    animationDelay: `${Math.min(i, 12) * 50}ms`,
                  }}
                />
              </div>
            </div>
          );
        })}
        <ListEnd />
      </div>
      <Tooltip tip={tip} box={boxRef.current} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Line (one series, breaks across missing days)                       */
/* ------------------------------------------------------------------ */

export interface LinePoint {
  key: string;
  xLabel: string;
  value: number | null;
  /** Optional second, muted series on the same x axis (e.g. last month). */
  compare?: number | null;
  /** Date shown in the marker under the hover line; defaults to xLabel. */
  hoverLabel?: string;
  tooltip: ReactNode;
}

export function LineChart({
  points,
  yMin = 0,
  yMax,
  yTicks,
  ySuffix = '',
  color = 'var(--viz-blue)',
  compareColor = 'var(--viz-text-2)',
  animateKey,
  pointLabels = false,
}: {
  points: LinePoint[];
  /** Print each point's value above it (for short ranges). */
  pointLabels?: boolean;
  /** Bottom of the axis (default 0); raise it so small differences show. */
  yMin?: number;
  yMax: number;
  yTicks: number[];
  ySuffix?: string;
  color?: string;
  compareColor?: string;
  /** Change it (e.g. the selected range) to replay the draw-in animation. */
  animateKey?: string;
}) {
  const [boxRef, box] = useSize<HTMLDivElement>();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  // On a narrow card (phone) the fixed side padding eats a big share of the width and squeezes
  // the line; trim it there so the data gets more room, keeping just enough for the axis and
  // the end-value labels.
  const narrow = box.width > 0 && box.width < 380;
  const pad = { l: narrow ? 26 : 34, r: narrow ? 32 : 40, t: 10, b: 22 };
  const w = Math.max(0, box.width - pad.l - pad.r);
  const h = Math.max(0, box.height - pad.t - pad.b);
  const n = points.length;
  const x = (i: number) => pad.l + (n <= 1 ? w / 2 : (i / (n - 1)) * w);
  const y = (v: number) => pad.t + h - ((Math.min(Math.max(v, yMin), yMax) - yMin) / Math.max(1, yMax - yMin)) * h;

  // Every day that has a value, in order. The curve runs through all of them;
  // a stretch over missing days (Sundays, holidays) is drawn dashed instead of
  // breaking the line, so the shape never looks cut off.
  const curve = (vals: Array<number | null | undefined>) => {
    const pts = vals.flatMap((v, i) => (v === null || v === undefined ? [] : [{ i, v, px: x(i), py: y(v) }]));
    // Smooth but never overshooting (monotone cubic, Fritsch-Carlson).
    const tan: number[] = pts.map(() => 0);
    if (pts.length > 1) {
      const d = pts.slice(1).map((p, k) => (p.py - pts[k].py) / Math.max(1e-6, p.px - pts[k].px));
      pts.forEach((_, k) => {
        if (k === 0) tan[k] = d[0];
        else if (k === pts.length - 1) tan[k] = d[k - 1];
        else tan[k] = d[k - 1] * d[k] <= 0 ? 0 : (2 * d[k - 1] * d[k]) / (d[k - 1] + d[k]);
      });
    }
    const seg = (k: number) => {
      const a0 = pts[k];
      const a1 = pts[k + 1];
      const dx = (a1.px - a0.px) / 3;
      return `C${a0.px + dx} ${a0.py + tan[k] * dx} ${a1.px - dx} ${a1.py - tan[k + 1] * dx} ${a1.px} ${a1.py}`;
    };
    const segments = pts.slice(1).map((p, k) => ({ d: `M${pts[k].px} ${pts[k].py} ${seg(k)}`, gap: p.i - pts[k].i > 1 }));
    const area =
      pts.length > 1
        ? `M${pts[0].px} ${y(yMin)} L${pts[0].px} ${pts[0].py} ${pts.slice(1).map((_, k) => seg(k)).join(' ')} L${pts[pts.length - 1].px} ${y(yMin)} Z`
        : '';
    return { pts, segments, area };
  };
  const { pts, segments, area } = curve(points.map((p) => p.value));
  const hasCompare = points.some((p) => p.compare !== undefined && p.compare !== null);
  const cmp = hasCompare ? curve(points.map((p) => p.compare)) : null;
  const lastIdx = pts.length ? pts[pts.length - 1].i : undefined;
  // As many date labels as fit (about one per 46px).
  const labelEvery = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(w / 46))));
  // Don't print a regular label so close to the last one that they overlap.
  const showLabel = (i: number) => i === n - 1 || (i % labelEvery === 0 && n - 1 - i >= labelEvery * 0.75);
  const gradId = `line-fill-${useId().replace(/:/g, '')}`;

  const onMove = (e: React.MouseEvent) => {
    const { x: px } = pointerIn(e, boxRef.current);
    const i = Math.round(((px - pad.l) / Math.max(1, w)) * (n - 1));
    setHoverIdx(Math.max(0, Math.min(n - 1, i)));
  };
  const hp = hoverIdx !== null ? points[hoverIdx] : null;

  return (
    <div ref={boxRef} className="relative flex-1 min-h-0">
      {box.width > 0 && box.height > 40 && (
        <svg width={box.width} height={box.height} role="img" aria-label="Line chart">
          <g key={`ticks-${animateKey ?? ''}`} className="viz-fade-in">
          {yTicks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={pad.l + w} y1={y(t)} y2={y(t)} stroke="var(--viz-grid)" strokeWidth={1} />
              <text x={pad.l - 6} y={y(t) + 3} textAnchor="end" className="viz-axis">
                {t}
                {ySuffix}
              </text>
            </g>
          ))}
          </g>
          {points.map((p, i) =>
            showLabel(i) ? (
              <text key={p.key} x={x(i)} y={box.height - 6} textAnchor="middle" className="viz-axis">
                {p.xLabel}
              </text>
            ) : null,
          )}
          <defs>
            <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.22} />
              <stop offset="100%" stopColor={color} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          {/* Drawn in left to right once there is data; keyed so it plays when data first loads. */}
          <g key={`${animateKey ?? ''}-${pts.length ? 'data' : 'empty'}`} className="viz-reveal-x">
          {cmp?.segments.map((sg, k) => (
            <path
              key={`c${k}`}
              d={sg.d}
              fill="none"
              stroke={compareColor}
              strokeWidth={1.75}
              strokeDasharray={sg.gap ? '2 4' : '5 4'}
              opacity={sg.gap ? 0.5 : 0.9}
              strokeLinecap="round"
            />
          ))}
          {area && <path d={area} fill={`url(#${gradId})`} />}
          {segments.map((sg, k) => (
            <path
              key={k}
              d={sg.d}
              fill="none"
              stroke={color}
              strokeWidth={sg.gap ? 1.5 : 2.25}
              strokeDasharray={sg.gap ? '3 4' : undefined}
              opacity={sg.gap ? 0.55 : 1}
              strokeLinecap="round"
            />
          ))}
          {pts.map((p) => (
            <circle key={p.i} cx={p.px} cy={p.py} r={2.25} fill={color} />
          ))}
          {pointLabels &&
            pts.map((p) =>
              p.i === lastIdx ? null : (
                <text key={`v${p.i}`} x={p.px} y={p.py - 8} textAnchor="middle" className="viz-end-label" style={{ fontSize: 10 }}>
                  {p.v}
                  {ySuffix}
                </text>
              ),
            )}
          {lastIdx !== undefined && (
            <>
              <circle cx={x(lastIdx)} cy={y(points[lastIdx].value!)} r={4} fill={color} stroke="var(--viz-surface)" strokeWidth={2} />
              <text x={x(lastIdx) + 8} y={y(points[lastIdx].value!) + 4} className="viz-end-label">
                {points[lastIdx].value}
                {ySuffix}
              </text>
            </>
          )}
          </g>
          {hp && hoverIdx !== null && (
            <g pointerEvents="none">
              <line x1={x(hoverIdx)} x2={x(hoverIdx)} y1={pad.t} y2={pad.t + h} stroke="var(--viz-text-2)" strokeWidth={1} strokeDasharray="3 3" />
              {/* Date marker on the axis, so it's clear which day the line points at. */}
              {(() => {
                const text = hp.hoverLabel ?? hp.xLabel;
                const bw = text.length * 6 + 14;
                const bx = Math.max(2, Math.min(box.width - bw - 2, x(hoverIdx) - bw / 2));
                return (
                  <g>
                    <rect x={bx} y={box.height - 19} width={bw} height={17} rx={4} fill="#072b53" />
                    <text x={bx + bw / 2} y={box.height - 7} textAnchor="middle" fontSize={10} fontWeight={700} fill="#ffffff">
                      {text}
                    </text>
                  </g>
                );
              })()}
              {hp.compare !== undefined && hp.compare !== null && (
                <circle cx={x(hoverIdx)} cy={y(hp.compare)} r={3.5} fill={compareColor} stroke="var(--viz-surface)" strokeWidth={2} />
              )}
              {hp.value !== null && (
                <circle cx={x(hoverIdx)} cy={y(hp.value)} r={4} fill={color} stroke="var(--viz-surface)" strokeWidth={2} />
              )}
            </g>
          )}
          <rect
            x={pad.l}
            y={pad.t}
            width={w}
            height={h}
            fill="transparent"
            onMouseMove={onMove}
            onMouseLeave={() => setHoverIdx(null)}
          />
        </svg>
      )}
      {hp && hoverIdx !== null && (
        <Tooltip tip={{ x: x(hoverIdx), y: hp.value !== null ? y(hp.value) : pad.t + h / 2, content: hp.tooltip }} box={boxRef.current} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Columns (stacked, optional dashed reference line)                   */
/* ------------------------------------------------------------------ */

export interface ColumnDatum {
  key: string;
  label: string;
  segments: Array<{ key: string; value: number; color: string }>;
  tooltip: ReactNode;
  /** Text above the column; default: none. */
  capLabel?: string;
}

export function ColumnChart({
  columns,
  yMax,
  yTicks,
  ySuffix = '',
  reference,
}: {
  columns: ColumnDatum[];
  yMax: number;
  yTicks: number[];
  ySuffix?: string;
  reference?: { value: number; label: string };
}) {
  const [boxRef, box] = useSize<HTMLDivElement>();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const padLR = { l: 30, r: reference ? 56 : 8 };
  const w = Math.max(0, box.width - padLR.l - padLR.r);
  const band = columns.length ? w / columns.length : 0;
  // When the columns get tight (narrow cards), the value labels above the bars collide, so
  // slant them diagonally instead of laying them flat. Extra top padding gives the tilted
  // text room so it isn't clipped at the top.
  const slant = band > 0 && band < 48;
  const pad = { ...padLR, t: slant ? 30 : 16, b: 22 };
  const h = Math.max(0, box.height - pad.t - pad.b);
  const barW = Math.min(24, band * 0.6);
  const y = (v: number) => pad.t + h - (Math.min(v, yMax) / yMax) * h;
  const GAP = 2;

  return (
    <div ref={boxRef} className="relative flex-1 min-h-0">
      {box.width > 0 && box.height > 40 && (
        <svg width={box.width} height={box.height} role="img" aria-label="Column chart">
          {yTicks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={pad.l + w} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'var(--viz-axis)' : 'var(--viz-grid)'} strokeWidth={1} />
              <text x={pad.l - 6} y={y(t) + 3} textAnchor="end" className="viz-axis">
                {t}
                {ySuffix}
              </text>
            </g>
          ))}
          {columns.map((col, i) => {
            const cx = pad.l + band * i + band / 2;
            const nonZero = col.segments.filter((s) => s.value > 0);
            let acc = 0;
            return (
              <g key={col.key} opacity={hoverIdx !== null && hoverIdx !== i ? 0.45 : 1} className="transition-opacity">
                <g
                  className="viz-grow-y"
                  style={{ transformOrigin: `0 ${y(0)}px`, animationDelay: `${Math.min(i, 31) * 25}ms` }}
                >
                {nonZero.map((s, k) => {
                  const y0 = y(acc);
                  acc += s.value;
                  const y1 = y(acc);
                  const top = k === nonZero.length - 1;
                  const hgt = Math.max(0, y0 - y1 - (k > 0 ? GAP : 0));
                  const yTop = y1;
                  if (top) {
                    const r = Math.min(4, hgt, barW / 2);
                    const x0 = cx - barW / 2;
                    const x1 = cx + barW / 2;
                    const yb = yTop + hgt;
                    return (
                      <path
                        key={s.key}
                        d={`M${x0} ${yb} L${x0} ${yTop + r} Q${x0} ${yTop} ${x0 + r} ${yTop} L${x1 - r} ${yTop} Q${x1} ${yTop} ${x1} ${yTop + r} L${x1} ${yb} Z`}
                        fill={s.color}
                      />
                    );
                  }
                  return <rect key={s.key} x={cx - barW / 2} y={yTop} width={barW} height={hgt} fill={s.color} />;
                })}
                </g>
                {col.capLabel && (
                  <text
                    x={cx}
                    y={y(acc) - (slant ? 6 : 4)}
                    textAnchor={slant ? 'start' : 'middle'}
                    transform={slant ? `rotate(-40 ${cx} ${y(acc) - 6})` : undefined}
                    className="viz-cap-label"
                  >
                    {col.capLabel}
                  </text>
                )}
                <text x={cx} y={box.height - 6} textAnchor="middle" className="viz-axis">
                  {col.label}
                </text>
                <rect
                  x={pad.l + band * i}
                  y={pad.t}
                  width={band}
                  height={h}
                  fill="transparent"
                  onMouseEnter={() => setHoverIdx(i)}
                  onMouseLeave={() => setHoverIdx(null)}
                />
              </g>
            );
          })}
          {reference && (
            <g pointerEvents="none">
              <line
                x1={pad.l}
                x2={pad.l + w}
                y1={y(reference.value)}
                y2={y(reference.value)}
                stroke="var(--viz-text-2)"
                strokeWidth={1.5}
                strokeDasharray="6 4"
              />
              <text x={pad.l + w + 4} y={y(reference.value) + 3} className="viz-axis">
                {reference.label}
              </text>
            </g>
          )}
        </svg>
      )}
      {hoverIdx !== null && columns[hoverIdx] && (
        <Tooltip
          tip={{
            x: pad.l + band * hoverIdx + band / 2,
            y: y(columns[hoverIdx].segments.reduce((s, x) => s + x.value, 0)),
            content: columns[hoverIdx].tooltip,
          }}
          box={boxRef.current}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Month calendar                                                      */
/* ------------------------------------------------------------------ */

export interface CalendarDay {
  date: string; // yyyy-MM-dd
  day: number;
  /** Fill for the cell; null = an empty day (future, Sunday, no record). */
  color: string | null;
  /** Dark text on light fills (yellow). */
  darkText?: boolean;
  muted?: boolean;
  outlined?: boolean;
  marker?: string;
  tooltip: ReactNode;
}

export function MonthCalendar({ days, firstWeekday }: { days: CalendarDay[]; firstWeekday: number }) {
  const [boxRef] = useSize<HTMLDivElement>();
  const [tip, setTip] = useState<Tip | null>(null);
  const blanks = (firstWeekday + 6) % 7; // Monday-first grid
  const rows = Math.ceil((blanks + days.length) / 7);
  return (
    <div className="flex-1 min-h-0 flex flex-col gap-1">
      <div className="grid grid-cols-7 gap-1 text-[10px] font-semibold text-slate-400 text-center">
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
          <span key={i}>{d}</span>
        ))}
      </div>
      <div
        ref={boxRef}
        className="relative flex-1 min-h-0 grid grid-cols-7 gap-1"
        style={{ gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: blanks }).map((_, i) => (
          <span key={`b${i}`} />
        ))}
        {days.map((d) => (
          <div
            key={d.date}
            onMouseMove={(e) => setTip({ ...pointerIn(e, boxRef.current), content: d.tooltip })}
            onMouseLeave={() => setTip(null)}
            className={`rounded-md flex items-center justify-center text-[11px] font-semibold tabular-nums relative cursor-default ${
              d.outlined ? 'border border-dashed border-slate-300 dark:border-slate-700' : ''
            } ${d.color ? '' : 'bg-[var(--viz-track)]'} ${
              d.color ? (d.darkText ? 'text-[#0b0b0b]' : 'text-white') : d.muted ? 'text-slate-300 dark:text-slate-600' : 'text-slate-500 dark:text-slate-400'
            }`}
            style={d.color ? { background: d.color } : undefined}
          >
            {d.day}
            {d.marker && (
              <span className="absolute top-0.5 right-1 text-[8px] font-bold opacity-80">{d.marker}</span>
            )}
          </div>
        ))}
        <Tooltip tip={tip} box={boxRef.current} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Legend row                                                          */
/* ------------------------------------------------------------------ */

export function Legend({ items }: { items: Array<{ key: string; label: string; color: string; value?: number | string }> }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300 shrink-0">
      {items.map((i) => (
        <span key={i.key} className="inline-flex items-center gap-1.5">
          <Swatch color={i.color} />
          {i.label}
          {i.value !== undefined && <strong className="text-slate-900 dark:text-white tabular-nums">{i.value}</strong>}
        </span>
      ))}
    </div>
  );
}
