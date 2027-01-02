import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, Fingerprint, Link2, UserPlus, X } from 'lucide-react';
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog';
import { SelectDropdown } from '../../../components/ui/SelectDropdown';
import { notifyError, notifySuccess } from '../../../services/toast';
import { employeesApi } from '../../employees/employees.api';
import type { EmployeeRecord } from '../../employees/types';
import { attendanceApi } from '../attendance.api';
import type { UnmappedBiometric } from '../types';
import { PersonPhoto } from '../../../components/ui/PersonPhoto';

function dayLabel(date: string) {
  const d = new Date(`${date}T00:00:00`);
  return Number.isNaN(d.getTime()) ? date : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

/**
 * Device numbers that punched on the biometric device but match nobody in HRMS.
 * Their punches are held on the server. HR either links the number to an existing
 * employee (whose HRMS ID then becomes the device's, e.g. MNA0475) or adds a new
 * employee with that ID; either way the held days go onto their attendance.
 */
export function UnmappedBiometricPanel({
  canMap,
  refreshKey,
  focus,
  onMapped,
}: {
  /** Super Admin / HR Admin: mapping changes an employee's ID. */
  canMap: boolean;
  /** Bump to reload, e.g. after a biometric sync. */
  refreshKey?: number;
  /** Scroll here on load (opened from the notification). */
  focus?: boolean;
  onMapped?: () => void;
}) {
  const navigate = useNavigate();
  const ref = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState<UnmappedBiometric[]>([]);
  const [employees, setEmployees] = useState<EmployeeRecord[] | null>(null);
  const [mapping, setMapping] = useState<string | null>(null); // enroll being mapped
  const [choice, setChoice] = useState('');
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<{ row: UnmappedBiometric; emp: EmployeeRecord } | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await attendanceApi.getUnmappedBiometric());
    } catch {
      setRows([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  useEffect(() => {
    if (focus && rows.length) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [focus, rows.length]);

  const openMap = (enroll: string) => {
    setMapping(enroll);
    setChoice('');
    if (!employees) {
      employeesApi
        .getAll()
        .then((list) => setEmployees(list.filter((e) => !e.user.isArchived && e.user.role !== 'SUPER_ADMIN')))
        .catch((err) => notifyError(err, 'Could not load employees.'));
    }
  };

  const options = useMemo(
    () => [...(employees ?? [])].sort((a, b) => a.user.name.localeCompare(b.user.name)),
    [employees],
  );

  const askMap = (row: UnmappedBiometric) => {
    const emp = options.find((e) => e.user.id === choice);
    if (emp) setPending({ row, emp });
  };

  const confirmMap = async () => {
    if (!pending) return;
    const { row, emp } = pending;
    setSaving(true);
    try {
      const res = await attendanceApi.mapBiometric(row.enroll, emp.user.id);
      notifySuccess(
        `${res.name} is now ${res.employeeId}` +
          (res.appliedDays ? ` · ${res.appliedDays} day(s) added to attendance` : ''),
      );
      setPending(null);
      setMapping(null);
      await load();
      onMapped?.();
    } catch (err) {
      notifyError(err, 'Could not link the biometric number.');
    } finally {
      setSaving(false);
    }
  };

  const pendingMessage = pending
    ? [
        pending.emp.user.employeeId === pending.row.suggestedEmployeeId
          ? `Employee no. ${pending.row.suggestedEmployeeId}${pending.row.deviceName ? ` ("${pending.row.deviceName}" on the device)` : ''} will be linked to ${pending.emp.user.name}.`
          : `${pending.emp.user.name}'s HRMS ID will change from ${pending.emp.user.employeeId} to ${pending.row.suggestedEmployeeId} to match the biometric device.` +
            (pending.row.deviceName
              ? ` The device has this number saved as "${pending.row.deviceName}". Check that this is the same person.`
              : ''),
        `${pending.row.days} held day${pending.row.days === 1 ? '' : 's'} will be added to their attendance.`,
      ].join(' ')
    : '';

  const [modalOpen, setModalOpen] = useState(false);

  if (!rows.length) return null;

  return (
    // Opens smoothly (height grows from 0 and fades in) instead of shoving the page down at once.
    <div className="reveal-down">
    <div className="min-h-0 overflow-hidden">
    <button
      type="button"
      data-tour="att-unmapped"
      ref={ref as any}
      onClick={() => setModalOpen(true)}
      className="w-full text-left rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10 hover:bg-amber-100/70 dark:hover:bg-amber-500/15 px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors cursor-pointer"
    >
      <div className="flex items-center gap-2 min-w-0">
        <Fingerprint className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
          {rows.length === 1 ? '1 employee number from the biometric is' : `${rows.length} employee numbers from the biometric are`} not in HRMS
        </span>
      </div>
      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 dark:text-amber-300 shrink-0">
        View <ChevronRight className="w-3.5 h-3.5" />
      </span>
    </button>

    {modalOpen && createPortal(
      <div
        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/60 backdrop-blur-sm animate-overlay-in"
        onClick={() => setModalOpen(false)}
      >
        <div
          className="w-full max-w-2xl max-h-[90dvh] sm:max-h-[85vh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-white dark:bg-[#0f172a] border border-amber-200 dark:border-amber-500/30 shadow-2xl overflow-hidden animate-modal-in"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-4 sm:px-5 py-3.5 border-b border-amber-100 dark:border-amber-500/20 bg-amber-50/70 dark:bg-amber-500/10 flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Fingerprint className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                {rows.length === 1 ? '1 employee number from the biometric is' : `${rows.length} employee numbers from the biometric are`} not in HRMS
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              aria-label="Close"
              className="p-1.5 rounded-lg text-slate-500 hover:bg-amber-100 dark:hover:bg-amber-500/20 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="p-4 sm:p-5 overflow-y-auto space-y-3">
            <p className="text-xs text-slate-600 dark:text-slate-400">
              These people punched on the device but nobody in HRMS has their number. Their punches are kept and are
              added to attendance once you link the number to an employee or add them as a new employee.
            </p>
            <div className="divide-y divide-amber-100 dark:divide-amber-500/20 rounded-lg border border-amber-100 dark:border-amber-500/20 bg-white dark:bg-[#0f172a]">
        {rows.map((row) => (
          <div key={row.enroll} className="reveal-row p-3 text-xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
              {row.photoUrl && (
                <PersonPhoto
                  name={row.deviceName}
                  sources={[row.photoUrl]}
                  className="w-9 h-9 rounded-full text-[10px] shrink-0"
                  initialsClassName="bg-amber-100 text-amber-800"
                />
              )}
              <div className="min-w-0">
                <span className="font-bold text-slate-900 dark:text-slate-100">Employee no. {row.suggestedEmployeeId}</span>
                {row.deviceName && (
                  <span className="font-semibold text-slate-800 dark:text-slate-200"> · {row.deviceName}</span>
                )}
                <span className="text-slate-500 dark:text-slate-400"> (biometric {row.enroll})</span>
                <span className="text-slate-500 dark:text-slate-400">
                  {' '}
                  &bull; {row.days} day(s) &bull; {dayLabel(row.firstDate)}
                  {row.lastDate !== row.firstDate ? ` – ${dayLabel(row.lastDate)}` : ''}
                  {row.lastTimes.length ? ` · last punches ${row.lastTimes.map((t) => t.slice(0, 5)).join(', ')}` : ''}
                </span>
              </div>
              </div>
              {canMap ? (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => (mapping === row.enroll ? setMapping(null) : openMap(row.enroll))}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Link2 size={13} /> Map to employee
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      navigate('/employees', {
                        state: {
                          prefillEmployeeId: row.suggestedEmployeeId,
                          prefillName: row.deviceName ?? undefined,
                          prefillPhotoUrl: row.photoUrl ?? undefined,
                        },
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#072b53] hover:bg-[#0a3869] text-white font-bold cursor-pointer"
                  >
                    <UserPlus size={13} /> New employee ({row.suggestedEmployeeId})
                  </button>
                </div>
              ) : (
                <span className="text-slate-500 dark:text-slate-400">Ask an HR Admin to link this number.</span>
              )}
            </div>

            {mapping === row.enroll && (
              <div className="flex flex-wrap items-center gap-2">
                <SelectDropdown
                  className="min-w-[260px]"
                  ariaLabel="Employee to link"
                  value={choice}
                  onChange={setChoice}
                  disabled={!employees}
                  searchable
                  searchPlaceholder="Search by name or ID"
                  placeholder={employees ? 'Choose the employee…' : 'Loading employees…'}
                  options={options.map((e) => ({ value: e.user.id, label: e.user.name, sublabel: e.user.employeeId }))}
                />
                <button
                  type="button"
                  disabled={!choice || saving}
                  onClick={() => askMap(row)}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {saving ? 'Linking…' : `Link and set ID to ${row.suggestedEmployeeId}`}
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      <ConfirmDialog
        isOpen={Boolean(pending)}
        title={pending ? `Link employee no. ${pending.row.suggestedEmployeeId}?` : ''}
        message={pendingMessage}
        confirmLabel={pending ? `Link and set ID to ${pending.row.suggestedEmployeeId}` : 'Link'}
        tone="primary"
        onConfirm={confirmMap}
        onCancel={() => {
          if (!saving) setPending(null);
        }}
      />
          </div>
        </div>
      </div>,
      document.body,
    )}
    </div>
    </div>
  );
}
