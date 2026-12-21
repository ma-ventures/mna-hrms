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
