import type { ReactNode } from 'react';
import { QrCode } from 'lucide-react';
import logoImg from '../../assets/malogo.png';

/*
 * The physical ID card (CR80, portrait). Drawn at 230 × 365 px on screen; the
 * print window scales it to the real 54 × 85.6 mm (see ID_CARD_PRINT_ZOOM), so
 * the preview and the printed card are the same markup.
 */
export const ID_CARD_PRINT_ZOOM = 54 / 25.4 * 96 / 230; // 54 mm in CSS px ÷ 230 px

const NAVY = '#072b53';

export interface IdCardData {
  name: string;
  employeeId: string;
  jobTitle: string;
  department: string;
  joined: string;
  bloodGroup?: string | null;
  phone?: string | null;
  emergencyName?: string | null;
  emergencyPhone?: string | null;
  photoUrl?: string | null;
  qrDataUrl?: string | null;
}

function initialsOf(name: string) {
  return name
    .split(' ')
    .filter(Boolean)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

/** Thin diagonal gold lines over the navy header. */
const headerPattern = {
  backgroundColor: NAVY,
  backgroundImage:
    'repeating-linear-gradient(135deg, rgba(251,191,36,0.07) 0 1px, transparent 1px 9px), radial-gradient(120% 90% at 50% 0%, #0d4277 0%, #072b53 60%)',
};

function CardShell({ children }: { children: ReactNode }) {
  return (
    <div className="idc-card keep-light relative w-[230px] h-[365px] shrink-0 rounded-[14px] overflow-hidden bg-white border border-slate-200 shadow-[0_10px_30px_-12px_rgba(7,43,83,0.45)] flex flex-col">
      {children}
      {/* Gold edge along the bottom */}
      <div className="absolute inset-x-0 bottom-0 h-[5px] bg-gradient-to-r from-amber-500 via-amber-300 to-amber-500" />
    </div>
  );
}

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center justify-center gap-2">
      <img src={logoImg} alt="" className={compact ? 'h-6 w-auto' : 'h-7 w-auto'} />
      <div className="text-left leading-none">
        <div className="text-[10px] font-black tracking-[0.16em] text-amber-400">MARK ANTHONY</div>
        <div className="mt-[3px] text-[7.5px] font-bold tracking-[0.42em] text-slate-300">VENTURES</div>
      </div>
    </div>
  );
}

function Detail({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0 text-center">
      <div className="text-[6.5px] font-bold uppercase tracking-[0.14em] text-slate-400">{label}</div>
      <div className={`mt-0.5 truncate text-[10px] font-extrabold text-slate-900 ${mono ? 'font-mono tracking-tight' : ''}`}>
        {value}
      </div>
    </div>
  );
}

export function IdCardFront({ data }: { data: IdCardData }) {
  return (
    <CardShell>
      <div className="relative h-[104px] shrink-0 px-4 pt-3.5 text-center" style={headerPattern}>
        <Brand />
        <div className="mt-2 text-[7px] font-semibold uppercase tracking-[0.3em] text-slate-400">
          Employee Identity Card
        </div>
      </div>

      {/* Portrait photo overlapping the header */}
      <div className="relative z-10 -mt-9 flex justify-center">
        <div className="rounded-[12px] bg-gradient-to-b from-amber-300 to-amber-500 p-[2.5px] shadow-lg">
          {data.photoUrl ? (
            <img
              src={data.photoUrl}
              alt={data.name}
              className="block w-[96px] h-[116px] rounded-[10px] object-cover border-[3px] border-white"
            />
          ) : (
            <div
              className="flex w-[96px] h-[116px] items-center justify-center rounded-[10px] border-[3px] border-white text-[26px] font-black text-amber-400"
              style={{ background: `linear-gradient(160deg, #0d4277, ${NAVY})` }}
            >
              {initialsOf(data.name)}
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-1 flex-col items-center px-4 pt-2.5 text-center min-h-0">
        <div className="line-clamp-2 text-[14px] font-extrabold leading-tight text-slate-900">{data.name}</div>
        <div className="mt-1 line-clamp-1 text-[9px] font-bold uppercase tracking-[0.12em]" style={{ color: NAVY }}>
          {data.jobTitle}
        </div>
        <span className="mt-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-[2px] text-[8.5px] font-semibold text-amber-800">
          {data.department}
        </span>

        {/* Only details that never change on a printed card. Blood group is on the back, in the emergency box. */}
        <div className="mt-auto mb-4 grid w-full grid-cols-2 gap-1 border-t border-slate-100 pt-2.5">
          <Detail label="Emp ID" value={data.employeeId} mono />
          <Detail label="Joined" value={data.joined} />
        </div>
      </div>
    </CardShell>
  );
}

function QrFrame({ src }: { src?: string | null }) {
  const corner = 'absolute w-4 h-4 border-amber-400';
  return (
    <div className="relative p-2">
      <span className={`${corner} left-0 top-0 border-l-[2.5px] border-t-[2.5px] rounded-tl-md`} />
      <span className={`${corner} right-0 top-0 border-r-[2.5px] border-t-[2.5px] rounded-tr-md`} />
      <span className={`${corner} left-0 bottom-0 border-l-[2.5px] border-b-[2.5px] rounded-bl-md`} />
      <span className={`${corner} right-0 bottom-0 border-r-[2.5px] border-b-[2.5px] rounded-br-md`} />
      {src ? (
        <img src={src} alt="Scan to verify ID" className="block w-[112px] h-[112px]" />
      ) : (
        <QrCode className="w-[112px] h-[112px]" style={{ color: NAVY }} />
      )}
    </div>
  );
}

function Row({ label, value, note }: { label: string; value: string; note?: string | null }) {
  return (
    <div className="flex items-baseline justify-between gap-2 py-[5px]">
      <span className="shrink-0 text-[7px] font-bold uppercase tracking-[0.1em] text-slate-400">{label}</span>
      <span className="min-w-0 truncate text-right text-[9.5px] font-bold" style={{ color: NAVY }}>
        {note && <span className="mr-1 font-medium text-slate-500">{note}</span>}
        {value}
      </span>
    </div>
  );
}

export function IdCardBack({ data }: { data: IdCardData }) {
  return (
    <CardShell>
      <div className="shrink-0 px-4 py-2.5" style={headerPattern}>
        <Brand compact />
      </div>

      <div className="flex flex-1 flex-col items-center px-4 pt-3 min-h-0">
        <QrFrame src={data.qrDataUrl} />
        <div className="mt-1 text-[8px] font-semibold text-slate-500">Scan to verify this ID</div>
        <div className="font-mono text-[10px] font-extrabold tracking-tight" style={{ color: NAVY }}>
          {data.employeeId}
        </div>

        {/* Plain printed rows: one normal contact (the employee's), one emergency number. */}
        <div className="mt-2.5 w-full divide-y divide-slate-200 border-y border-slate-200">
          <Row label="Contact" value={data.phone || '—'} />
          <Row label="Emergency" value={data.emergencyPhone || '—'} note={data.emergencyName} />
          <Row label="Blood group" value={data.bloodGroup || '—'} />
        </div>

        <div className="mt-auto mb-4 w-full">
          <div className="flex items-end justify-between gap-3">
            <p className="text-[6.5px] leading-snug text-slate-500">
              This card is the property of Mark Anthony Ventures. If found, please return it to HR Administration.
            </p>
            <div className="shrink-0 flex flex-col items-center">
              <img src={logoImg} alt="" className="h-4 w-auto" />
              <div className="mt-0.5 text-[7px] font-bold tracking-wide" style={{ color: NAVY }}>
                markanthony.in
              </div>
            </div>
          </div>
        </div>
      </div>
    </CardShell>
  );
}

/**
 * Preview only: hangs a card from a lanyard (a woven navy strap with gold stitched edges, a
 * metal crimp, swivel and lobster clasp through a slot in the card). Printing copies just the
 * .idc-card, so none of this is printed.
 */
export function Lanyard({ children, id, className = '' }: { children: ReactNode; id: string; className?: string }) {
  // One strap end: a band drawn along `d`, shaded across its width (the gradient runs along the
  // normal from a to b), with a weave texture and the brand woven in.
  const strap = (d: string, a: [number, number], b: [number, number], key: string) => (
    <g key={key}>
      <linearGradient id={`${id}-${key}-g`} gradientUnits="userSpaceOnUse" x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]}>
        <stop offset="0" stopColor="#020f1f" />
        <stop offset="0.07" stopColor="#b7861c" />
        <stop offset="0.12" stopColor="#f2c94c" />
        <stop offset="0.17" stopColor="#061f3d" />
        <stop offset="0.45" stopColor="#124b86" />
        <stop offset="0.55" stopColor="#0d3c6e" />
        <stop offset="0.83" stopColor="#061f3d" />
        <stop offset="0.88" stopColor="#d4a52f" />
        <stop offset="0.93" stopColor="#8a6414" />
        <stop offset="1" stopColor="#020f1f" />
      </linearGradient>
      <path d={d} fill="none" stroke={`url(#${id}-${key}-g)`} strokeWidth="21" />
      <path d={d} fill="none" stroke={`url(#${id}-weave)`} strokeWidth="21" />
      <path id={`${id}-${key}-p`} d={d} fill="none" />
      <text fontSize="6" fontWeight="800" letterSpacing="2" fill="#f8e3a3" fillOpacity="0.92" dy="2.1">
        <textPath href={`#${id}-${key}-p`} startOffset="26">MARK ANTHONY ✦ MARK ANTHONY</textPath>
      </text>
    </g>
  );
  return (
    <div className={`idc-hang group flex-col items-center ${className || 'flex'}`}>
      <div className="flex flex-col items-center">
        <svg width="230" height="196" viewBox="0 0 230 196" aria-hidden className="relative z-10 -mb-[11px] overflow-visible">
          <defs>
            {/* Fine diagonal weave over the fabric */}
            <pattern id={`${id}-weave`} width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
              <rect width="3" height="3" fill="transparent" />
              <line x1="0" y1="0" x2="0" y2="3" stroke="#ffffff" strokeOpacity="0.07" strokeWidth="1" />
              <line x1="1.5" y1="0" x2="1.5" y2="3" stroke="#000000" strokeOpacity="0.12" strokeWidth="0.6" />
            </pattern>
            {/* Straps fade in from above, as if coming from round the neck */}
            <linearGradient id={`${id}-fade`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="#fff" stopOpacity="0" />
              <stop offset="0.22" stopColor="#fff" stopOpacity="1" />
            </linearGradient>
            <mask id={`${id}-mask`} maskUnits="userSpaceOnUse" x="-20" y="-20" width="270" height="240">
              <rect x="-20" y="-20" width="270" height="240" fill={`url(#${id}-fade)`} />
            </mask>
            <linearGradient id={`${id}-metal`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="#ffffff" />
              <stop offset="0.35" stopColor="#cbd5e1" />
              <stop offset="0.6" stopColor="#64748b" />
              <stop offset="0.85" stopColor="#cbd5e1" />
              <stop offset="1" stopColor="#94a3b8" />
            </linearGradient>
            <linearGradient id={`${id}-metal-h`} x1="0" x2="1">
              <stop offset="0" stopColor="#94a3b8" />
              <stop offset="0.3" stopColor="#f8fafc" />
              <stop offset="0.55" stopColor="#64748b" />
              <stop offset="1" stopColor="#cbd5e1" />
            </linearGradient>
            <filter id={`${id}-shadow`} x="-20%" y="-20%" width="140%" height="140%">
              <feDropShadow dx="0" dy="2" stdDeviation="1.6" floodColor="#0f172a" floodOpacity="0.35" />
            </filter>
          </defs>

          <g mask={`url(#${id}-mask)`} filter={`url(#${id}-shadow)`}>
            {/* The back strap end first, so the front one overlaps it at the fold */}
            {strap('M 196 -14 C 178 40, 146 92, 121 128', [186, 52], [204, 66], 'r')}
            {strap('M 34 -14 C 52 40, 84 92, 109 128', [44, 66], [62, 52], 'l')}
          </g>

          <g filter={`url(#${id}-shadow)`}>
            {/* Sewn fold where the two ends join */}
            <path d="M 97 120 L 133 120 L 128 140 L 102 140 Z" fill="#05203f" />
            <path d="M 100 125 L 130 125 M 101 134 L 129 134" stroke="#d4a52f" strokeWidth="0.6" strokeDasharray="1.6 1.4" />
            {/* Metal crimp */}
            <rect x="99" y="137" width="32" height="11" rx="2.5" fill={`url(#${id}-metal)`} stroke="#475569" strokeWidth="0.6" />
            <rect x="101" y="138.6" width="28" height="1.4" rx="0.7" fill="#ffffff" fillOpacity="0.8" />
            {/* Swivel */}
            <rect x="111.5" y="148" width="7" height="6" rx="1.2" fill={`url(#${id}-metal-h)`} stroke="#475569" strokeWidth="0.5" />
            <circle cx="115" cy="159" r="5" fill="none" stroke={`url(#${id}-metal-h)`} strokeWidth="2.6" />
            {/* Lobster clasp, hooked through the card's slot */}
            <path
              d="M 115 164 C 107 166, 105 176, 108 184 C 110 190, 120 190, 122 184 C 124 178, 123 170, 118 166"
              fill="none"
              stroke={`url(#${id}-metal-h)`}
              strokeWidth="3.2"
              strokeLinecap="round"
            />
            <path d="M 122 176 L 125.5 176" stroke="#475569" strokeWidth="2" strokeLinecap="round" />
            <path d="M 109 177 C 108.5 181, 110 186, 114 187" fill="none" stroke="#ffffff" strokeOpacity="0.7" strokeWidth="0.8" />
          </g>
        </svg>
        <div className="relative">
          {children}
          {/* The punched slot: you see the background through it */}
          <span
            aria-hidden
            className="pointer-events-none absolute left-1/2 top-[3px] z-10 h-[5px] w-[34px] -translate-x-1/2 rounded-full bg-slate-50 dark:bg-slate-900 shadow-[inset_0_1.5px_2px_rgba(15,23,42,0.55),0_0.5px_0_rgba(255,255,255,0.6)]"
          />
        </div>
      </div>
    </div>
  );
}
