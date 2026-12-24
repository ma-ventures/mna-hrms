import { useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { SelectDropdown } from "../../../components/ui/SelectDropdown";
import { notifyError, notifySuccess } from "../../../services/toast";
import {
  liveApi,
  type AttendanceSourceSetting,
  type LiveRow,
  type WorkOffice,
} from "../live.api";

const SOURCES: Array<{
  value: AttendanceSourceSetting;
  label: string;
  hint: string;
}> = [
  {
    value: "AUTO",
    label: "Automatic",
    hint: "CRM app for Sales and for Pune; the biometric machine for everyone else.",
  },
  {
    value: "CRM",
    label: "CRM app",
    hint: "Always the punches from the CRM app.",
  },
  {
    value: "MACHINE",
    label: "Biometric machine",
    hint: "Always the office biometrics machine.",
  },
];

/** HR sets where a person works and where their attendance comes from. */
export function AttendanceSettingsModal({
  row,
  onClose,
  onSaved,
}: {
  row: LiveRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 shadow-xl w-full max-w-md overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Attendance settings
            </h2>
            <p className="text-[11px] text-slate-500">
              {row.user.name} ({row.user.employeeId})
              {row.user.department ? ` · ${row.user.department}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <AttendanceSettingsForm
          row={row}
          onSaved={onSaved}
          onCancel={onClose}
          className="p-6"
        />
      </div>
    </div>
  );
}

/** The office and source form, used in the modal and inside the day drawer. */
export function AttendanceSettingsForm({
  row,
  onSaved,
  onCancel,
  className = "",
}: {
  row: LiveRow;
  onSaved: () => void;
  /** Without it (inline use) there is no Cancel, and Save is enabled only once something changed. */
  onCancel?: () => void;
  className?: string;
}) {
  const [office, setOffice] = useState<WorkOffice | "">(row.office ?? "");
  const [source, setSource] = useState<AttendanceSourceSetting>(
    row.sourceSetting,
  );
  const [busy, setBusy] = useState(false);
  // What was last saved, so the inline form knows when there is something new to save.
  const [saved, setSaved] = useState({ office: row.office ?? null, source: row.sourceSetting });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await liveApi.updateSettings(row.user.id, {
        office: office || null,
        attendanceSource: source,
      });
      notifySuccess(`Attendance settings saved for ${row.user.name}.`);
      setSaved({ office: office || null, source });
      onSaved();
    } catch (err) {
      notifyError(err, "Could not save the attendance settings");
    } finally {
      setBusy(false);
    }
  };

  const dirty = (office || null) !== saved.office || source !== saved.source;

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className={`space-y-4 text-xs ${className}`}
    >
      {!row.hasEmployeeRecord && (
        <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 dark:bg-amber-950/30 dark:border-amber-900 dark:text-amber-200">
          This person has no employee record yet. Add it in the Employee
          Directory first.
        </div>
      )}
      <div>
        <span className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
          Office
        </span>
        <SelectDropdown
          ariaLabel="Office"
          value={office}
          onChange={(v) => setOffice(v as WorkOffice | "")}
          options={[
            { value: "", label: "Not set (Bengaluru)" },
            { value: "BENGALURU", label: "Bengaluru" },
            { value: "PUNE", label: "Pune" },
          ]}
        />
      </div>
      <fieldset>
        <legend className="font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
          Attendance comes from
        </legend>
        <div className="space-y-1.5">
          {SOURCES.map((s) => (
            <label
              key={s.value}
              className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer ${
                source === s.value
                  ? "border-[#072b53] bg-slate-50 dark:border-slate-400 dark:bg-slate-800/60"
                  : "border-slate-200 dark:border-slate-700"
              }`}
            >
              <input
                type="radio"
                name="source"
                checked={source === s.value}
                onChange={() => setSource(s.value)}
                className="mt-0.5 accent-[#072b53]"
              />
              <span>
                <span className="block font-semibold text-slate-800 dark:text-slate-100">
                  {s.label}
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                  {s.hint}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <p className="text-[11px] text-slate-500">
        Right now: {row.source === "CRM" ? "CRM app" : "biometric machine"}. The
        change applies from today; days already recorded stay as they are, and
        HR corrections are always kept.
      </p>
      <div className="flex justify-end gap-2 pt-1">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
          >
            Cancel
          </button>
        )}
        <button
          type="submit"
          disabled={busy || !row.hasEmployeeRecord || (!onCancel && !dirty)}
          className="px-4 py-2 rounded-lg bg-[#072b53] hover:bg-[#051e3b] text-white shadow-xs font-semibold disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
        >
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}
