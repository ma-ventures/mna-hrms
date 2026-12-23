import { useEffect, useMemo, useState } from 'react';
import { Check, X } from 'lucide-react';
import { settingsApi } from '../../modules/settings/settings.api';
import type { DesignationItem } from '../../modules/settings/types';
import { employeesApi } from '../../modules/employees/employees.api';
import type { DepartmentOption } from '../../modules/employees/types';
import { notifyError, notifySuccess } from '../../services/toast';
import { SelectDropdown, type SelectOption } from './SelectDropdown';

const ADD_NEW = '__add_new__';

// The company's departments. Designations linked to any other department are listed under General.
const DEPARTMENTS: { label: string; aliases: string[] }[] = [
  { label: 'Sales', aliases: ['sales'] },
  { label: 'Digital', aliases: ['digital'] },
  { label: 'HR', aliases: ['hr', 'human resources'] },
];
const GENERAL = 'General';

/** Maps a department name or code (e.g. "SALES", "Human Resources") to Sales, Digital or HR. */
function companyDepartment(name?: string | null): string | null {
  const key = (name || '').trim().toLowerCase();
  if (!key) return null;
  return DEPARTMENTS.find((d) => d.aliases.includes(key))?.label ?? null;
}

let deptCache: Promise<DepartmentOption[]> | null = null;
function loadDepartments(): Promise<DepartmentOption[]> {
  if (!deptCache) {
    deptCache = employeesApi
      .getMeta()
      .then((m) => m.departments)
      .catch(() => {
        deptCache = null;
        return [];
      });
  }
  return deptCache;
}

// One shared request for every dropdown on the page; cleared when a designation is added.
let cache: Promise<DesignationItem[]> | null = null;
function loadDesignations(): Promise<DesignationItem[]> {
  if (!cache) {
    cache = settingsApi.listDesignations().catch((err) => {
      cache = null;
      throw err;
    });
  }
  return cache;
}

interface DesignationSelectProps {
  value: string;
  onChange: (title: string) => void;
  /** Department a newly added designation is linked to (Master Settings department id). */
  departmentId?: string | null;
  /** Used instead of departmentId when only a name or code is known, e.g. "SALES". */
  departmentName?: string;
  /** Classes for the text box shown while adding a new designation. */
  className?: string;
  required?: boolean;
  /** Red outline, e.g. a required field left empty. */
  invalid?: boolean;
}

/**
 * Designation dropdown backed by Master Settings → Designations.
 * The last option lets HR add a new designation, which is saved to Master Settings
 * (and recorded in the audit log by the server) and then selected.
 */
export default function DesignationSelect({
  value,
  onChange,
  departmentId,
  departmentName,
  className = '',
  invalid = false,
}: DesignationSelectProps) {
  const [items, setItems] = useState<DesignationItem[]>([]);
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [adding, setAdding] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    loadDesignations()
      .then((list) => alive && setItems(list))
      .catch(() => {});
    void loadDepartments().then((list) => alive && setDepartments(list));
    return () => {
      alive = false;
    };
  }, []);

  // Active designations grouped as Sales, Digital, HR, then General.
  const groups = useMemo(() => {
    const order = [...DEPARTMENTS.map((d) => d.label), GENERAL];
    const map = new Map<string, DesignationItem[]>(order.map((k) => [k, []]));
    for (const d of items) {
      if (!d.isActive) continue;
      map.get(companyDepartment(d.department?.name) ?? GENERAL)!.push(d);
    }
    return order.map((k) => [k, map.get(k)!] as const).filter(([, list]) => list.length > 0);
  }, [items]);

  const inList = items.some((d) => d.title.toLowerCase() === value.trim().toLowerCase());

  // New designations are linked only to Sales, Digital or HR; anything else is saved as General.
  const resolveDepartmentId = (): string | null => {
    const picked = departmentId
      ? departments.find((d) => d.id === departmentId)?.name
      : departmentName;
    const label = companyDepartment(picked);
    if (!label) return null;
    return departments.find((d) => companyDepartment(d.name) === label)?.id ?? null;
  };

  const handleAdd = async () => {
    const title = newTitle.trim().replace(/\s+/g, ' ');
    if (!title) return;
    const existing = items.find((d) => d.title.toLowerCase() === title.toLowerCase());
    if (existing) {
      onChange(existing.title);
      setAdding(false);
      setNewTitle('');
      return;
    }
    setSaving(true);
    try {
      await settingsApi.createDesignation({ title, departmentId: resolveDepartmentId() });
      cache = null;
      setItems(await loadDesignations());
      onChange(title);
      setAdding(false);
      setNewTitle('');
      notifySuccess(`Designation "${title}" added to Master Settings`);
    } catch (err) {
      notifyError(err, 'Could not add designation');
    } finally {
      setSaving(false);
    }
  };

  if (adding) {
    return (
      <div className="flex items-center gap-1.5">
        <input
          autoFocus
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void handleAdd();
            } else if (e.key === 'Escape') {
              setAdding(false);
            }
          }}
          placeholder="New designation"
          className={className}
        />
        <button
          type="button"
          onClick={() => void handleAdd()}
          disabled={saving || !newTitle.trim()}
          title="Add designation"
          className="p-2 rounded-lg bg-[#072b53] text-white disabled:opacity-50 shrink-0 cursor-pointer"
        >
          <Check className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => {
            setAdding(false);
            setNewTitle('');
          }}
          title="Cancel"
          className="p-2 rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  // Grouped as Sales, Digital, HR, then General; the group shows as a badge. A title the
  // person holds that is not in the list (older records) stays visible so it is not lost.
  const options: SelectOption[] = [
    ...(value.trim() && !inList ? [{ value, label: value, badge: 'Not in list' }] : []),
    ...groups.flatMap(([dept, list]) => list.map((d) => ({ value: d.title, label: d.title, badge: dept }))),
    { value: ADD_NEW, label: '+ Add new designation…' },
  ];

  return (
    <SelectDropdown
      value={value}
      onChange={(next) => {
        if (next === ADD_NEW) {
          setAdding(true);
          return;
        }
        onChange(next);
      }}
      options={options}
      placeholder="Select designation"
      searchable
      searchPlaceholder="Search designations..."
      invalid={invalid}
    />
  );
}
