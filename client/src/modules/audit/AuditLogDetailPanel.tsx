import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { auditApi } from './audit.api';
import {
  MODULE_BADGE_CLASSES,
  MODULE_LABELS,
  actionLabel,
  actorLabel,
  formatDateTime,
  toValueRows,
} from './audit.format';
import type { AuditLogDetail, AuditLogItem, AuditTarget } from './types';
import { PersonPhoto } from '../../components/ui/PersonPhoto';
import { useBiometricPhotos, useIdCardPhotos } from '../attendance/components/BiometricAvatar';

interface AuditLogDetailPanelProps {
  /** The row that was clicked; shown at once while the full entry loads. */
  log: AuditLogItem;
  onClose: () => void;
}

export function AuditLogDetailPanel({ log, onClose }: AuditLogDetailPanelProps) {
  const [detail, setDetail] = useState<AuditLogDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let cancelled = false;
    setDetail(null);
    setError(null);
    auditApi
      .getLog(log.id)
      .then((data) => {
        if (!cancelled) setDetail(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load this entry.');
      });
    return () => {
      cancelled = true;
    };
  }, [log.id]);

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    closeButtonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      previouslyFocused?.focus();
    };
  }, [onClose]);

  const actor = actorLabel(log);
  // Faces by user id: the ID-card photo first, then the biometric device photo.
  const idPhotos = useIdCardPhotos();
  const bioPhotos = useBiometricPhotos();
  const photosOf = (person: { id: string | null }) =>
    person.id ? [idPhotos.get(person.id), bioPhotos.get(person.id)] : [];

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-slate-900/50" aria-hidden onClick={onClose} />
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="audit-detail-title"
        className="relative flex h-full h-dvh w-full sm:max-w-md flex-col bg-white shadow-2xl dark:bg-[#0f172a]"
      >
        <header className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 sm:px-5 py-4 dark:border-slate-800">
          <div className="min-w-0 space-y-1.5">
            <span
              className={`inline-flex rounded-md border px-2 py-0.5 text-[10.5px] font-bold ${MODULE_BADGE_CLASSES[log.module]}`}
            >
              {MODULE_LABELS[log.module]}
            </span>
            <h2
              id="audit-detail-title"
              className="text-base font-bold text-slate-900 dark:text-white break-words"
            >
              {actionLabel(log.actionType)}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {formatDateTime(log.createdAt)}
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="shrink-0 rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex-1 space-y-6 overflow-y-auto px-4 sm:px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-xs">
          <Section title="Done by">
            {log.actor ? (
              <>
                <PersonHeader name={actor.name} hint={actor.detail} sources={photosOf(log.actor)} />
                <PersonFields person={log.actor} />
              </>
            ) : (
              <Field label="Who" value={actor.name} hint={actor.detail} />
            )}
            <Field label="Stored action name" value={log.actionType} mono />
          </Section>

          {log.target && (
            <Section title="Affected person">
              <PersonHeader name={log.target.name} sources={photosOf(log.target)} />
              <PersonFields person={log.target} />
            </Section>
          )}

          {error ? (
            <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
              {error}
            </p>
          ) : !detail ? (
            <p className="text-slate-500">Loading details…</p>
          ) : (
            <>
              <ValueSection title="Before" payload={detail.oldValue} />
              <ValueSection title="After" payload={detail.newValue} />
            </>
          )}
        </div>
      </aside>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2.5">
      <h3 className="text-[10.5px] font-bold uppercase tracking-[0.12em] text-slate-400 dark:text-slate-500">
        {title}
      </h3>
      <dl className="space-y-2">{children}</dl>
    </section>
  );
}

function Field({
  label,
  value,
  hint,
  mono = false,
}: {
  label: string;
  value: string;
  hint?: string;
  mono?: boolean;
}) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr] sm:grid-cols-[7.5rem_1fr] gap-2 sm:gap-3">
      <dt className="text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className={`min-w-0 break-words text-slate-900 dark:text-slate-100 ${mono ? 'font-mono text-[11px]' : 'font-medium'}`}>
        {value}
        {hint && <span className="ml-1.5 font-normal text-slate-500 dark:text-slate-400">({hint})</span>}
      </dd>
    </div>
  );
}

/** The person's face and name, at the top of their section. */
function PersonHeader({
  name,
  hint,
  sources,
}: {
  name: string;
  hint?: string;
  sources: (string | null | undefined)[];
}) {
  return (
    <div className="flex items-center gap-3 pb-1">
      <PersonPhoto
        name={name}
        sources={sources}
        className="h-12 w-12 shrink-0 rounded-full ring-2 ring-slate-200 dark:ring-slate-700 text-sm"
        missingNote="Image not updated"
      />
      <div className="min-w-0">
        <div className="text-sm font-bold text-slate-900 dark:text-white break-words">{name}</div>
        {hint && <div className="text-slate-500 dark:text-slate-400">{hint}</div>}
      </div>
    </div>
  );
}

function PersonFields({ person }: { person: Pick<AuditTarget, 'employeeId' | 'email'> }) {
  return (
    <>
      {person.employeeId && <Field label="Employee ID" value={person.employeeId} mono />}
      {person.email && <Field label="Email" value={person.email} />}
    </>
  );
}

function ValueSection({ title, payload }: { title: string; payload: unknown }) {
  const rows = toValueRows(payload);
  return (
    <Section title={title}>
      {rows.length === 0 ? (
        <p className="text-slate-500 dark:text-slate-400">Nothing recorded.</p>
      ) : (
        rows.map((row) =>
          row.multiline ? (
            <div key={row.label} className="space-y-1">
              <dt className="text-slate-500 dark:text-slate-400">{row.label}</dt>
              <dd className="min-w-0">
                <pre className="max-h-64 overflow-auto max-w-full whitespace-pre-wrap break-all sm:whitespace-pre sm:break-normal rounded-lg border border-slate-200 bg-slate-50 p-2.5 font-mono text-[11px] text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
                  {row.value}
                </pre>
              </dd>
            </div>
          ) : (
            <Field key={row.label} label={row.label} value={row.value} />
          ),
        )
      )}
    </Section>
  );
}
