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
