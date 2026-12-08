import {
  AlertTriangle,
  Bell,
  CalendarDays,
  CheckCircle2,
  Clock,
  FileText,
  IndianRupee,
  Laptop,
  UserPlus,
  XCircle,
  type LucideIcon,
} from 'lucide-react';

export type Tone = 'success' | 'warning' | 'error' | 'info' | 'brand';

/** Tailwind classes per tone (Untitled UI-style "featured icon" + soft tint). */
export const TONE_STYLES: Record<Tone, { icon: string; ring: string; tint: string; bar: string; dot: string }> = {
  success: {
    icon: 'bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400',
    ring: 'ring-emerald-50 dark:ring-emerald-500/5',
    tint: 'bg-emerald-50/60 dark:bg-emerald-500/[0.06]',
    bar: 'bg-emerald-500',
    dot: 'bg-emerald-500',
  },
  warning: {
    icon: 'bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400',
    ring: 'ring-amber-50 dark:ring-amber-500/5',
    tint: 'bg-amber-50/60 dark:bg-amber-500/[0.06]',
    bar: 'bg-amber-500',
    dot: 'bg-amber-500',
  },
  error: {
    icon: 'bg-rose-100 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400',
    ring: 'ring-rose-50 dark:ring-rose-500/5',
    tint: 'bg-rose-50/60 dark:bg-rose-500/[0.06]',
    bar: 'bg-rose-500',
    dot: 'bg-rose-500',
  },
  info: {
    icon: 'bg-sky-100 text-sky-600 dark:bg-sky-500/15 dark:text-sky-400',
    ring: 'ring-sky-50 dark:ring-sky-500/5',
    tint: 'bg-sky-50/60 dark:bg-sky-500/[0.06]',
    bar: 'bg-sky-500',
    dot: 'bg-sky-500',
  },
  brand: {
    icon: 'bg-[#072b53]/10 text-[#072b53] dark:bg-amber-400/15 dark:text-amber-400',
    ring: 'ring-[#072b53]/5 dark:ring-amber-400/5',
    tint: 'bg-[#072b53]/[0.04] dark:bg-amber-400/[0.05]',
    bar: 'bg-[#072b53] dark:bg-amber-400',
    dot: 'bg-[#072b53] dark:bg-amber-400',
  },
};

/** Maps a notification type (e.g. LEAVE_APPROVED) to a colour tone. */
export function toneFor(type: string | undefined | null): Tone {
  const t = (type || '').toUpperCase();
  if (/REJECT|CANCEL|TERMINAT|FAIL|ERROR|OVERDUE|ABSENT/.test(t)) return 'error';
  if (/PENDING|PROGRESS|REGULARI|REMIND|NOC|EXPIR|LATE|WARN/.test(t)) return 'warning';
  if (/APPROV|PAID|RELEASED|COMPLETED|VERIFIED|ASSIGNED|ISSUED|SUCCESS|WELCOME/.test(t)) return 'success';
  if (/HOLIDAY|ANNOUNCE|WALKIN|INFO|UPDATED/.test(t)) return 'info';
  return 'brand';
}

/** Picks an icon by module, falling back to the tone. */
export function iconFor(type: string | undefined | null): LucideIcon {
  const t = (type || '').toUpperCase();
  if (t.startsWith('LEAVE') || t.startsWith('HOLIDAY')) return CalendarDays;
  if (t.startsWith('PAYROLL') || t.startsWith('PAYSLIP')) return IndianRupee;
  if (t.startsWith('ATTENDANCE')) return Clock;
  if (t.startsWith('ASSET')) return Laptop;
  if (t.startsWith('RECRUIT') || t.startsWith('INDUCTION') || t.startsWith('INTERNSHIP')) return UserPlus;
  if (t.includes('LETTER') || t.startsWith('OFFBOARD') || t.includes('KYC')) return FileText;
  const tone = toneFor(t);
  if (tone === 'success') return CheckCircle2;
  if (tone === 'warning') return AlertTriangle;
  if (tone === 'error') return XCircle;
  return Bell;
}

/** "just now", "5m ago", "3h ago", "2d ago", else a short date. */
export function timeAgo(iso: string): string {
  const diff = Math.max(0, Date.now() - new Date(iso).getTime());
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

/** Good morning / afternoon / evening by the device's local time. */
export function greetingFor(date = new Date()): { text: string; emoji: string } {
  const h = date.getHours();
  if (h >= 5 && h < 12) return { text: 'Good morning', emoji: '☀️' };
  if (h >= 12 && h < 17) return { text: 'Good afternoon', emoji: '🌤️' };
  if (h >= 17 && h < 22) return { text: 'Good evening', emoji: '🌆' };
  return { text: 'Working late', emoji: '🌙' };
}

export const initialsOf = (name: string) =>
  name
    .replace(/\(.*?\)/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');

/** First name without "(Test User)" style suffixes. */
export const firstNameOf = (name: string) => name.replace(/\(.*?\)/g, '').trim().split(/\s+/)[0] || name;
