import { CreditCard, Fingerprint, KeyRound, ScanFace, type LucideIcon } from 'lucide-react';
import type { PunchMethod } from '../types';

const METHODS: Record<PunchMethod, { label: string; Icon: LucideIcon }> = {
  FACE: { label: 'Face', Icon: ScanFace },
  FINGERPRINT: { label: 'Fingerprint', Icon: Fingerprint },
  PASSWORD: { label: 'Password', Icon: KeyRound },
  CARD: { label: 'Card', Icon: CreditCard },
};

/**
 * How the biometric verified a punch. `icon` = just the icon (lists), `label` = icon + word (cards).
 * Renders nothing when the method is unknown (HR-entered times, app punches, older days).
 */
export function PunchMethodBadge({
  method,
  variant = 'icon',
  className = '',
}: {
  method?: PunchMethod | null;
  variant?: 'icon' | 'label';
  className?: string;
}) {
  const m = method ? METHODS[method] : undefined;
  if (!m) return null;
  const { label, Icon } = m;
  if (variant === 'label') {
    return (
      <span className={`inline-flex items-center gap-1 text-[10px] font-semibold ${className}`}>
        <Icon className="w-3 h-3" aria-hidden /> {label}
      </span>
    );
  }
  return (
    <span className={`inline-flex align-[-2px] ${className}`} title={`Verified by ${label.toLowerCase()}`}>
      <Icon className="w-3 h-3" aria-hidden />
      <span className="sr-only">{`(${label})`}</span>
    </span>
  );
}
