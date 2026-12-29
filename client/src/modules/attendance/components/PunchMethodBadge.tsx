import { CreditCard, Fingerprint, KeyRound, PencilLine, ScanFace, Smartphone, type LucideIcon } from 'lucide-react';
import { Tooltip } from '../../../components/ui/Tooltip';
import type { AttendanceMasterRecord, PunchMethod } from '../types';

const METHODS: Record<PunchMethod, { label: string; Icon: LucideIcon }> = {
  FACE: { label: 'Face', Icon: ScanFace },
  FINGERPRINT: { label: 'Fingerprint', Icon: Fingerprint },
  PASSWORD: { label: 'Password', Icon: KeyRound },
  CARD: { label: 'Card', Icon: CreditCard },
};

const CRM_APP = { label: 'CRM app', Icon: Smartphone };
const BY_HR = { label: 'Corrected by HR', Icon: PencilLine };

const SOURCE_TAGS = {
  CRM: {
    label: 'CRM app',
    Icon: Smartphone,
    tip: 'Punched in the CRM app',
    tone: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900',
  },
  MACHINE: {
    label: 'Biometric',
    Icon: Fingerprint,
    tip: 'Punched on the office biometric machine',
    tone: 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-900',
  },
  HR: {
    label: 'HR edited',
    Icon: PencilLine,
    tip: 'Times corrected by HR',
    tone: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900',
  },
};

/** Small tag saying in words where a day's punches came from. Nothing without a punch, or when it isn't known. */
export function PunchSourceTag({
  record,
}: {
  record: Pick<AttendanceMasterRecord, 'source' | 'punchInMethod' | 'remarks' | 'firstPunchIn' | 'lastPunchOut'>;
}) {
  if (!record.firstPunchIn && !record.lastPunchOut) return null;
  // Days from before the source was saved: only the machine has a punch method or this remark.
  const fromMachine = !!record.punchInMethod || !!record.remarks?.toLowerCase().includes('biometric');
  const source = record.source ?? (fromMachine ? 'MACHINE' : null);
  if (!source) return null;
  const { label, Icon, tip, tone } = SOURCE_TAGS[source];
  return (
    <span
      title={tip}
      className={`inline-flex h-[18px] shrink-0 items-center gap-1 rounded border px-1.5 text-[10px] font-semibold leading-none whitespace-nowrap ${tone}`}
    >
      <Icon className="w-2.5 h-2.5" aria-hidden />
      {label}
    </span>
  );
}

/**
 * Where a punch came from: a pencil for an HR correction, a phone for the CRM app, or how the biometric machine verified it
 * (face, fingerprint...). `icon` = just the icon (lists), `label` = icon + word (cards).
 * Renders nothing when neither is known (HR-entered times, older days).
 */
export function PunchMethodBadge({
  method,
  source,
  variant = 'icon',
  short = false,
  className = '',
}: {
  method?: PunchMethod | null;
  source?: AttendanceMasterRecord['source'];
  variant?: 'icon' | 'label';
  /** Label without "Biometric ·", for lists that are all machine punches. */
  short?: boolean;
  className?: string;
}) {
  const fromApp = source === 'CRM';
  const byHr = source === 'HR';
  const m = byHr ? BY_HR : fromApp ? CRM_APP : method ? METHODS[method] : undefined;
  if (!m) return null;
  const { label, Icon } = m;
  const tip = byHr
    ? 'Time set by HR (a correction), not a punch'
    : fromApp
      ? 'Punched in the CRM app'
      : `Biometric machine, verified by ${label.toLowerCase()}`;
  if (variant === 'label') {
    return (
      <span className={`inline-flex items-center gap-1 text-[10px] font-semibold ${className}`}>
        <Icon className="w-3 h-3" aria-hidden /> {fromApp || byHr || short ? label : `Biometric · ${label}`}
      </span>
    );
  }
  return (
    <Tooltip content={tip}>
      <span tabIndex={0} className={`inline-flex align-[-2px] outline-none ${className}`}>
        <Icon className="w-3 h-3" aria-hidden />
        <span className="sr-only">{`(${tip})`}</span>
      </span>
    </Tooltip>
  );
}
