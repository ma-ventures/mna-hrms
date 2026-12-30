import { DataTable, FROM_MEDIUM, FROM_WIDE } from '../../components/ui/DataTable';
import { CardId, ListCard } from '../../components/ui/ListCard';
import { ActionsMenu } from '../../components/ui/ActionsMenu';
import { RefreshButton } from '../../components/ui/RefreshButton';
import { FILL_CARD, PAGE_FILL } from '../../components/ui/tableLayout';
import { Pagination } from '../../components/ui/Pagination';
import { SelectDropdown } from '../../components/ui/SelectDropdown';
import DesignationSelect from '../../components/ui/DesignationSelect';
import { emailLabel } from '../../utils/email';
import { isPhone10, phoneInputProps, toPhone10 } from '../../utils/phone';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useRefresh } from '../../components/ui/useRefresh';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Award,
  Cake,
  Eye,
  FileUp,
  Maximize2,
  Plus,
  RefreshCw,
  Search,
  Archive,
  X,
} from 'lucide-react';
import { notifyError, notifySuccess } from '../../services/toast';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { useAuth, type UserRole } from '../auth';
import { employeesApi } from './employees.api';
import { readEmployeeSheet, type ImportNote, type ImportRow } from './employeeImport';
import type {
  DepartmentOption,
  EmployeeRecord,
  TeamOption,
} from './types';
import { PersonPhoto } from '../../components/ui/PersonPhoto';
import { biometricPhotoFor } from '../attendance/components/BiometricAvatar';
import { EmployeeIdChip } from '../../components/ui/EmployeeIdChip';
import { anniversarySoon, birthdaySoon } from '../../utils/birthday';
import { joiningDayOf } from '../attendance/dayKind';
import { istToday } from '../attendance/components/DailyPresenceBoard';

const FILTER_LABEL =
  'sr-only md:not-sr-only md:block xl:sr-only md:mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400';

/** A name as saved on the biometric device, tidied for the form: "  SAKSHAM  TALWAR " -> "Saksham Talwar". */
function tidyDeviceName(raw?: string | null) {
  const name = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (!name) return '';
  // Devices usually store names in capitals; mixed-case names are kept as typed.
  return name === name.toUpperCase() ? name.toLowerCase().replace(/(^|[\s.'-])(\p{L})/gu, (_, sep, ch) => sep + ch.toUpperCase()) : name;
}

export function EmployeeDirectory() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, hasPermission } = useAuth();
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [totalEmployees, setTotalEmployees] = useState(0);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [teams, setTeams] = useState<TeamOption[]>([]);
  const [loading, setLoading] = useState(true);
  const { refreshing, refresh } = useRefresh(() => loadDirectory());
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search.trim());
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [teamFilter, setTeamFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'INACTIVE' | 'ON_NOTICE' | 'ALL'>('ACTIVE');
  const [sortBy, setSortBy] = useState<'default' | 'name_asc' | 'name_desc' | 'empId_asc' | 'empId_desc'>('default');

  // Create Employee Modal
  // Status "Active" and the default order are the normal view, so they do not count.
  const activeFilterCount =
    (search.trim() ? 1 : 0) +
    (departmentFilter ? 1 : 0) +
    (teamFilter ? 1 : 0) +
    (statusFilter !== 'ACTIVE' ? 1 : 0) +
    (sortBy !== 'default' ? 1 : 0);
  const resetFilters = () => {
    setSearch('');
    setDepartmentFilter('');
    setTeamFilter('');
    setStatusFilter('ACTIVE');
    setSortBy('default');
  };

  const [createOpen, setCreateOpen] = useState(false);
  /** Face photo from the biometric machine, when Add employee was opened for an unknown device number. */
  // Set only by the biometric prefill; every other way of opening the form clears it.
  const [createPhoto, setCreatePhoto] = useState<{ url: string; employeeId: string } | null>(null);
  const [photoZoom, setPhotoZoom] = useState(false);
  // A closed form never reopens with the large photo already showing.
  useEffect(() => {
    if (!createOpen) setPhotoZoom(false);
  }, [createOpen]);
  useEffect(() => {
    if (!photoZoom) return;
    // Escape closes the large photo only, not the form under it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      setPhotoZoom(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [photoZoom]);
  const [importOpen, setImportOpen] = useState(false);
  const [importRows, setImportRows] = useState<ImportRow[]>([]);
  const [importNotes, setImportNotes] = useState<ImportNote[]>([]);
  const [unknownHeadings, setUnknownHeadings] = useState<string[]>([]);
  const [importBusy, setImportBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [loadingPassword, setLoadingPassword] = useState(false);
  const prefillAppliedRef = useRef(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [form, setForm] = useState({
    employeeId: '',
    name: '',
    email: '',
    password: '',
    role: 'EMPLOYEE' as UserRole,
    phone: '',
    departmentId: '',
    teamId: '',
    jobTitle: '',
    employmentType: 'FULL_TIME' as 'FULL_TIME' | 'INTERN',
    salary: '',
    bloodGroup: '',
    emergencyContactName: '',
    emergencyContactPhone: '',
  });
  const [assetModalTarget, setAssetModalTarget] = useState<EmployeeRecord | null>(null);

  const isHrAdminOrSuper =
    user?.role === 'SUPER_ADMIN' ||
    user?.role === 'HR_ADMIN' ||
    hasPermission('employees:manage_all');

  const loadDirectory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = {
        search: debouncedSearch || undefined,
        departmentId: departmentFilter || undefined,
        teamId: teamFilter || undefined,
        employmentStatus: statusFilter,
        page,
        sortBy,
        limit: PAGE_SIZE,
      };
      // Live site and installed app: real employees only (MNA IDs). Development
      // (npm run dev) also lists the test and demo accounts. A server from before this
      // option rejects it, so the list is asked for again without it.
      const realOnly = import.meta.env.DEV ? {} : { realOnly: '1' as const };
      const [metaRes, listRes] = await Promise.all([
        employeesApi.getMeta(),
        employeesApi.getPage({ ...params, ...realOnly }).catch((err) => {
          if ('realOnly' in realOnly) return employeesApi.getPage(params);
          throw err;
        }),
      ]);
      setDepartments(metaRes.departments);
      setTeams(metaRes.teams);
      setEmployees(listRes.data);
      setTotalEmployees(listRes.total);
    } catch (err: any) {
      setError(err?.message || 'Failed to load employee directory');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, departmentFilter, teamFilter, statusFilter, page, sortBy]);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, departmentFilter, teamFilter, statusFilter, sortBy]);

  useEffect(() => {
    void loadDirectory();
  }, [loadDirectory]);

  // The server sorts the whole list and sends this page only, already in order.
  const displayedEmployees = employees;

  const fillUniquePassword = useCallback(async () => {
    setLoadingPassword(true);
    try {
      const res = await employeesApi.generatePassword();
      setForm((prev) => ({ ...prev, password: res.password }));
    } catch {
      const fallback = String(Math.floor(100000 + Math.random() * 900000));
      setForm((prev) => ({ ...prev, password: prev.password || fallback }));
    } finally {
      setLoadingPassword(false);
    }
  }, []);

  useEffect(() => {
    if (createOpen && !form.password) {
      void fillUniquePassword();
    }
  }, [createOpen, form.password, fillUniquePassword]);

  // Warn while HR types if the ID is already used, by an archived employee too.
  const typedEmployeeId = form.employeeId.trim();
  const debouncedEmployeeId = useDebouncedValue(typedEmployeeId, 400);
  const [takenId, setTakenId] = useState<{ id: string; short: string; message: string } | null>(null);
  useEffect(() => {
    if (!createOpen || !debouncedEmployeeId) return;
    let stale = false;
    employeesApi
      .checkId(debouncedEmployeeId)
      .then((res) => {
        if (stale) return;
        setTakenId(
          res.exists
            ? {
                id: debouncedEmployeeId,
                short: `${res.archived ? 'Already in archive' : 'Already exists'}${res.name ? `: ${res.name}` : ''}`,
                message: res.message || 'This employee ID already exists.',
              }
            : null,
        );
      })
      // The server checks again on submit, so a failed lookup does not block the form.
      .catch(() => {
        if (!stale) setTakenId(null);
      });
    return () => {
      stale = true;
    };
  }, [createOpen, debouncedEmployeeId]);
  const employeeIdError = takenId && takenId.id === typedEmployeeId ? takenId : null;

  // Opened from Attendance for an unknown biometric number: the new employee's ID
  // must be the device's (e.g. MNA0475) so their held punches attach to them. The
  // name saved on the device (when the node could read it) fills the name; HR checks it.
  useEffect(() => {
    const state = location.state as { prefillEmployeeId?: string; prefillName?: string; prefillPhotoUrl?: string } | null;
    const employeeId = state?.prefillEmployeeId;
    if (!employeeId || prefillAppliedRef.current) return;
    prefillAppliedRef.current = true;
    const name = tidyDeviceName(state?.prefillName);
    setCreateError(null);
    setForm((prev) => ({ ...prev, employeeId, ...(name ? { name } : {}) }));
    setCreateOpen(true);
    setCreatePhoto(state?.prefillPhotoUrl ? { url: state.prefillPhotoUrl, employeeId } : null);
  }, [location.state]);

  // Pre-fill Add Employee modal once when navigated from an Accepted Offer Letter
  useEffect(() => {
    const prefill = (location.state as any)?.prefillFromLetter;
    if (!prefill) return;

    const matchedDept = departments.find(
      (d) =>
        d.name.toUpperCase().includes((prefill.departmentName || '').toUpperCase()) ||
        (prefill.departmentName || '').toUpperCase().includes(d.name.toUpperCase()),
    );

    if (!prefillAppliedRef.current) {
      prefillAppliedRef.current = true;
      setForm((prev) => ({
        ...prev,
        name: prefill.name || prev.name,
        email: prefill.email || prev.email,
        phone: prefill.phone || prev.phone,
        jobTitle: prefill.jobTitle || prev.jobTitle,
        employmentType:
          prefill.employmentType === 'INTERN' ||
          (prefill.jobTitle || '').toLowerCase().includes('intern')
            ? 'INTERN'
            : prev.employmentType,
        salary: prefill.salary || prev.salary,
        departmentId: matchedDept?.id || prev.departmentId,
      }));
      setCreateError(null);
      setCreatePhoto(null);
      setCreateOpen(true);
      // Same next MNA number the Add Employee button fills in.
      employeesApi
        .getNextId()
        .then((res) =>
          setForm((prev) => ({ ...prev, employeeId: prev.employeeId || res.employeeId })),
        )
        .catch(() => {});
    } else if (matchedDept?.id) {
      setForm((prev) => (prev.departmentId ? prev : { ...prev, departmentId: matchedDept.id }));
    }
  }, [location.state, departments]);



  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    if ((form.phone && !isPhone10(form.phone)) || (form.emergencyContactPhone && !isPhone10(form.emergencyContactPhone))) {
      setCreateError('Phone and emergency contact must be 10-digit numbers.');
      return;
    }
    setCreating(true);
    try {
      await employeesApi.create({
        employeeId: form.employeeId.trim(),
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
        role: form.role,
        phone: form.phone.trim() || undefined,
        departmentId: form.departmentId || undefined,
        teamId: form.teamId || undefined,
        jobTitle: form.jobTitle.trim() || undefined,
        employmentType: form.employmentType,
        salary: form.salary ? Number(form.salary) : undefined,
        bloodGroup: form.bloodGroup.trim() || undefined,
        emergencyContactName: form.emergencyContactName.trim() || undefined,
        emergencyContactPhone: form.emergencyContactPhone.trim() || undefined,
      });
      const newEmail = form.email.trim();
      setCreateOpen(false);
      navigate(location.pathname, { replace: true, state: null });
      setForm({
        employeeId: '',
        name: '',
        email: '',
        password: '',
        role: 'EMPLOYEE',
        phone: '',
        departmentId: '',
        teamId: '',
        jobTitle: '',
    employmentType: 'FULL_TIME' as 'FULL_TIME' | 'INTERN',
        salary: '',
        bloodGroup: '',
        emergencyContactName: '',
        emergencyContactPhone: '',
      });
      await loadDirectory();
      notifySuccess(`Employee added. Their login details are being emailed to ${newEmail}.`);
    } catch (err: any) {
      const msg = err?.message || 'Failed to create employee';
      setCreateError(msg);
      notifyError(msg);
    } finally {
      setCreating(false);
    }
  };

  const [archiveTarget, setArchiveTarget] = useState<EmployeeRecord | null>(null);
  const [kycConfirmTarget, setKycConfirmTarget] = useState<EmployeeRecord | null>(null);

  const handleVerifyKyc = async () => {
    if (!kycConfirmTarget) return;
    const emp = kycConfirmTarget;
    setKycConfirmTarget(null);
    try {
      await employeesApi.verifyManualKyc(emp.id);
      notifySuccess(`KYE verified for ${emp.user.name}.`);
      await loadDirectory();
    } catch (err: any) {
      notifyError(err, 'Failed to verify KYE');
    }
  };

  const handleArchive = (emp: EmployeeRecord) => {
    setArchiveTarget(emp);
  };

  const confirmArchive = async () => {
    if (!archiveTarget) return;
    try {
      await employeesApi.archive(archiveTarget.id);
      const name = archiveTarget.user.name;
      setArchiveTarget(null);
      await loadDirectory();
      notifySuccess(`${name} archived.`);
    } catch (err: any) {
      const msg = err?.message || 'Failed to archive employee';
      setError(msg);
      notifyError(msg);
    }
  };

  const renderStatusTags = (emp: (typeof displayedEmployees)[number]) => (
    <>
      {emp.user.employmentStatus === 'INACTIVE' && (
        <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">
          INACTIVE
        </span>
      )}
      {emp.user.employmentStatus === 'ON_NOTICE' && (
        <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200">
          ON NOTICE
        </span>
      )}
      {(() => {
        // A heads-up the day before (and on the day), so HR can decide whether to announce it.
        if (emp.user.employmentStatus !== 'ACTIVE' && emp.user.employmentStatus !== 'ON_NOTICE') return null;
        const today = istToday();
        const birthday = birthdaySoon(emp.dateOfBirth, today);
        const anniversary = anniversarySoon(joiningDayOf(emp.hireDate, emp.user.dateOfJoining), today);
        return (
          <>
            {birthday && (
              <span className="inline-flex items-center gap-1 whitespace-nowrap text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-pink-50 text-pink-700 border border-pink-200 dark:bg-pink-950/40 dark:text-pink-300 dark:border-pink-900">
                <Cake className="w-3 h-3" />
                {birthday === 'today' ? 'Birthday today' : 'Birthday tomorrow'}
              </span>
            )}
            {anniversary && (
              <span
                title={`${anniversary.years} ${anniversary.years === 1 ? 'year' : 'years'} with the company`}
                className="inline-flex items-center gap-1 whitespace-nowrap text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900"
              >
                <Award className="w-3 h-3" />
                {anniversary.years}-yr anniversary {anniversary.when}
              </span>
            )}
          </>
        );
      })()}
    </>
  );

  const renderAssetsCell = (emp: (typeof displayedEmployees)[number]) => (
    <>
      {emp.assignedAssetIds && emp.assignedAssetIds.length > 0 ? (
            <button
              type="button"
              onClick={() => setAssetModalTarget(emp)}
              title={`View ${emp.assignedAssetIds.length} assigned asset(s)`}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors"
            >
              Assets Assigned
            </button>
          ) : isHrAdminOrSuper ? (
            <button
              type="button"
              onClick={() =>
                navigate('/assets', {
                  state: {
                    prefillAssignEmployee: {
                      userId: emp.userId,
                      employeeName: emp.user.name,
                      employeeCode: emp.user.employeeId,
                      department: emp.department?.name || 'General',
                      designation: emp.jobTitle || emp.user.role,
                      contactNumber: emp.user.phone || '',
                    },
                  },
                })
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 text-[11px] font-bold whitespace-nowrap cursor-pointer"
            >
              Assign Assets
            </button>
          ) : (
            <span className="text-[11px] text-slate-400">&mdash;</span>
          )}
    </>
  );

  const renderKycCell = (emp: (typeof displayedEmployees)[number]) => {
    const verifiedCount = emp.documents.filter((d) => d.isVerified).length;
    return (
      <>
        {emp.kycVerified || (emp.documents.length > 0 && verifiedCount === emp.documents.length) ? (
              <span className="inline-flex items-center whitespace-nowrap text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg">
                KYE Verified
              </span>
            ) : isHrAdminOrSuper ? (
              <button
                type="button"
                onClick={() => setKycConfirmTarget(emp)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#072b53] hover:bg-[#0a3869] text-white text-[11px] font-bold whitespace-nowrap cursor-pointer"
              >
                Verify KYE
              </button>
            ) : (
              <span className="text-[11px] text-slate-400 whitespace-nowrap">Pending</span>
            )}
      </>
    );
  };

  const renderRowActions = (emp: (typeof displayedEmployees)[number]) => (
    <div className="inline-flex items-center justify-end gap-1.5">
      <button
        type="button"
        onClick={() => navigate(`/employees/${emp.id}`)}
        title="View Profile"
        aria-label="View Profile"
        className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-[#072b53] hover:bg-slate-100 inline-flex items-center justify-center cursor-pointer transition-colors"
      >
        <Eye className="w-4 h-4" />
      </button>
      {isHrAdminOrSuper && emp.userId !== user?.id && (
        <button
          type="button"
          onClick={() => void handleArchive(emp)}
          title="Archive employee"
          aria-label="Archive employee"
          className="p-1.5 rounded-lg border border-rose-200/80 text-rose-600 hover:bg-rose-50 inline-flex items-center justify-center cursor-pointer transition-colors"
        >
          <Archive className="w-4 h-4" />
        </button>
      )}
    </div>
  );

  /** Phones: one card per employee: who, then where they work, then what is pending. */
  const renderCard = (emp: (typeof displayedEmployees)[number]) => (
    <ListCard
      photo={
        <PersonPhoto
          name={emp.user.name}
          sources={[emp.photoUrl, biometricPhotoFor(emp.user)]}
          className="w-10 h-10 rounded-full text-xs shrink-0"
          initialsClassName="bg-[#072b53] text-white"
        />
      }
      title={emp.user.name}
      onOpen={() => navigate(`/employees/${emp.id}`)}
      tags={
        <>
          <CardId>{emp.user.employeeId}</CardId>
          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300">
            {emp.user.role.replace(/_/g, ' ')}
          </span>
          {renderStatusTags(emp)}
        </>
      }
      fields={[
        { label: 'Department', value: emp.department?.name ?? '—' },
        { label: 'Team', value: emp.user.team?.name ?? 'No Team' },
        { label: 'Job title', value: emp.jobTitle ?? '—' },
      ]}
      footer={
        <>
          {renderAssetsCell(emp)}
          {renderKycCell(emp)}
          <div className="ml-auto shrink-0 @max-[20rem]:[&_button[title^=View]]:hidden">{renderRowActions(emp)}</div>
        </>
      }
    />
  );

  const openCreate = () => {
    setCreateError(null);
    setCreatePhoto(null);
    setCreateOpen(true);
    employeesApi
      .getNextId()
      .then((res) => setForm((prev) => ({ ...prev, employeeId: prev.employeeId || res.employeeId })))
      .catch(() => {});
  };

  return (
    <div className={PAGE_FILL}>
      {/* The top bar names the page, so the list starts right away. */}
      <h1 className="sr-only">Employees</h1>

      {error && (
        <div className="shrink-0 p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium">
          {error}
        </div>
      )}

      {/* Filters + Table: always fills the height that is left, so the card and the pager
          stay put while a page loads or has few rows; only the rows scroll */}
      <div className={FILL_CARD}>
        <div className="shrink-0 p-2 sm:p-3 border-b border-slate-200/80 dark:border-slate-800 flex flex-col xl:flex-row xl:items-center gap-2 sm:gap-3">
          {/* Search and filters share one line on wide screens and stack below that */}
          <div className="flex flex-wrap items-center gap-2 min-w-0 xl:contents">
            <div className="relative flex-1 min-w-[8rem] xl:max-w-xs">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search by name, email or employee ID"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-9 py-2 xl:py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#072b53]/30 focus:border-[#072b53]"
              />
              {search && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={resetFilters}
                className="max-sm:order-last max-sm:w-full inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-[#072b53] dark:text-sky-300 bg-[#072b53]/5 hover:bg-[#072b53]/10 dark:bg-sky-400/10 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
                Clear<span className="xl:sr-only"> filters</span> ({activeFilterCount})
              </button>
            )}
            {/* Set apart from the filters by a line on wide screens */}
            <div className="shrink-0 xl:order-last xl:ml-auto xl:pl-3 xl:border-l border-slate-200 dark:border-slate-700">
              {isHrAdminOrSuper ? (
                <ActionsMenu
                  primary={{ label: 'Add Employee', short: 'Add', icon: Plus, onSelect: openCreate }}
                  items={[
                    {
                      label: 'Import Excel / CSV',
                      hint: 'Add many employees from a file',
                      icon: FileUp,
                      onSelect: () => {
                        setImportRows([]);
                        setImportNotes([]);
                        setUnknownHeadings([]);
                        setImportOpen(true);
                      },
                    },
                    {
                      label: 'Refresh',
                      hint: 'Load the latest list',
                      icon: RefreshCw,
                      onSelect: () => void refresh(),
                      disabled: refreshing || loading,
                    },
                  ]}
                />
              ) : (
                <RefreshButton onClick={() => void refresh()} busy={refreshing || loading} />
              )}
            </div>
          </div>

          {/* Four equal filters; their labels are visually hidden on the single-line layout */}
          <div data-tour="emp-filters" className="grid grid-cols-2 md:grid-cols-4 gap-2 md:gap-3 xl:gap-2 xl:w-[540px] 2xl:w-[640px] xl:shrink-0">
            <div>
              <label className={FILTER_LABEL}>Department</label>
              <SelectDropdown
                value={departmentFilter}
                onChange={(val) => setDepartmentFilter(val)}
                className="w-full"
                options={[
                  { value: '', label: 'All departments' },
                  ...departments.map((d) => ({ value: d.id, label: d.name })),
                ]}
              />
            </div>
            <div>
              <label className={FILTER_LABEL}>Team</label>
              <SelectDropdown
                value={teamFilter}
                onChange={(val) => setTeamFilter(val)}
                className="w-full"
                options={[
                  { value: '', label: 'All teams' },
                  ...teams.map((t) => ({ value: t.id, label: t.name })),
                ]}
              />
            </div>
            <div>
              <label className={FILTER_LABEL}>Status</label>
              <SelectDropdown
                value={statusFilter}
                onChange={(val) =>
                  setStatusFilter(val as 'ACTIVE' | 'INACTIVE' | 'ON_NOTICE' | 'ALL')
                }
                className="w-full"
                options={[
                  { value: 'ACTIVE', label: 'Active' },
                  { value: 'ON_NOTICE', label: 'On notice' },
                  { value: 'INACTIVE', label: 'Inactive / Exited' },
                  { value: 'ALL', label: 'All statuses' },
                ]}
              />
            </div>
            <div>
              <label className={FILTER_LABEL}>Sort by</label>
              <SelectDropdown
                value={sortBy}
                onChange={(val) =>
                  setSortBy(val as 'default' | 'name_asc' | 'name_desc' | 'empId_asc' | 'empId_desc')
                }
                className="w-full"
                options={[
                  { value: 'default', label: 'Default order' },
                  { value: 'name_asc', label: 'Name: A → Z' },
                  { value: 'name_desc', label: 'Name: Z → A' },
                  { value: 'empId_asc', label: 'Employee ID: low to high' },
                  { value: 'empId_desc', label: 'Employee ID: high to low' },
                ]}
              />
            </div>
          </div>
        </div>

        <DataTable
          label="Employees"
          rows={displayedEmployees}
          rowKey={(emp) => emp.id}
          loading={loading}
          skeletonRows={PAGE_SIZE}
          renderCard={renderCard}
          skeletonClass="h-[3.375rem] @5xl:h-10"
          resetKey={page}
          onRowClick={(emp) => navigate(`/employees/${emp.id}`)}
          empty="No employees matched your filters."
          columns={[
            {
              key: 'employee',
              header: 'Employee',
              className: 'px-4',
              cell: (emp) => (
                <div className="flex items-center gap-2.5 min-w-0">
                  {/* ID-card photo, else the biometric device photo, else initials. */}
                  <div className="shrink-0">
                    <PersonPhoto
                      name={emp.user.name}
                      sources={[emp.photoUrl, biometricPhotoFor(emp.user)]}
                      className="w-8 h-8 rounded-full shadow-xs text-[11px] shrink-0"
                      initialsClassName="bg-[#072b53] text-white"
                    />
                  </div>
                  <EmployeeIdChip id={emp.user.employeeId} className="hidden @min-[44rem]:inline-block" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-bold text-slate-900">
                      <EmployeeIdChip id={emp.user.employeeId} className="inline-block @min-[44rem]:hidden" />
                      <button
                        type="button"
                        onClick={() => navigate(`/employees/${emp.id}`)}
                        title={emp.user.name}
                        className="max-w-full truncate text-left hover:text-[#072b53] hover:underline cursor-pointer"
                      >
                        {emp.user.name}
                      </button>
                      {renderStatusTags(emp)}
                    </div>
                    <div className="truncate text-[11px] text-slate-500" title={emailLabel(emp.user.email)}>
                      {emailLabel(emp.user.email)}
                    </div>
                  </div>
                </div>
              ),
            },
            {
              key: 'department',
              header: <>Department &amp; Team</>,
              className: `${FROM_MEDIUM} px-4 w-[24%] @5xl:w-[17%]`,
              cell: (emp) => (
                <>
                  <div className="truncate font-medium text-slate-800" title={emp.department?.name}>
                    {emp.department?.name ?? '—'}
                  </div>
                  <div className="truncate text-[11px] text-slate-500" title={emp.user.team?.name}>
                    {emp.user.team?.name ?? 'No Team'}
                  </div>
                  <div className="@5xl:hidden truncate text-[11px] text-slate-500">
                    <span className="font-semibold text-indigo-700">{emp.user.role}</span>
                    {emp.jobTitle ? ` · ${emp.jobTitle}` : ''}
                  </div>
                </>
              ),
            },
            {
              key: 'jobTitle',
              header: 'Job Title',
              className: `${FROM_WIDE} px-4 w-[13%] text-slate-700`,
              cell: (emp) => (
                <div className="line-clamp-2" title={emp.jobTitle ?? undefined}>
                  {emp.jobTitle ?? '—'}
                </div>
              ),
            },
            {
              key: 'role',
              header: 'Role',
              className: `${FROM_WIDE} px-3 w-40`,
              cell: (emp) => (
                <span
                  title={emp.user.role}
                  className="inline-block max-w-full truncate align-middle text-[11px] font-semibold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200"
                >
                  {emp.user.role}
                </span>
              ),
            },
            {
              key: 'assets',
              header: 'Assets',
              className: `${FROM_MEDIUM} px-2 w-32 whitespace-nowrap @5xl:px-3 @5xl:w-36`,
              cell: renderAssetsCell,
            },
            {
              key: 'kyc',
              header: 'KYE',
              className: `${FROM_MEDIUM} px-2 w-28 whitespace-nowrap @5xl:px-3 @5xl:w-32`,
              cell: renderKycCell,
            },
            {
              key: 'actions',
              header: 'Actions',
              className: `${FROM_MEDIUM} px-3 w-24 text-right @5xl:px-4 @5xl:w-28`,
              cell: renderRowActions,
            },
          ]}
        />
        <Pagination
          total={totalEmployees}
          page={page}
          pageSize={PAGE_SIZE}
          onPageChange={setPage}
          compact
          loading={loading}
        />
      </div>

      {importOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setImportOpen(false)}
        >
          <div
            className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-xl sm:rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Import Employees (Excel / CSV)
              </h3>
              <button
                type="button"
                onClick={() => {
                  const csv =
                    'employeeId,fullName,email,phone,role,department,team,jobTitle,employmentType,salary,hireDate,bankName,bankAccountNumber,bankIfsc\n' +
                    'MNA0426,Rahul Verma,rahul@markanthony.in,9876543210,EMPLOYEE,Sales,Sales,Sales Executive,FULL_TIME,35000,2025-06-01,,,\n';
                  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = 'employees_import_template.csv';
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="self-start sm:self-auto text-xs font-semibold text-[#072b53] dark:text-sky-300 hover:underline"
              >
                Download Template CSV
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Upload your Excel or CSV file as it is. Each person needs a name and an employee ID; other empty details, email included, can be filled in on the profile later. Emails or employee IDs already in HRMS are skipped.
            </p>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onClick={(e) => {
                e.currentTarget.value = ''; // so the same file can be chosen again after a correction
              }}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setImportRows([]);
                setImportNotes([]);
                setUnknownHeadings([]);
                try {
                  const preview = await readEmployeeSheet(file, {
                    departments: departments.map((d) => d.name),
                    teams: teams.map((t) => t.name),
                  });
                  setImportRows(preview.rows);
                  setImportNotes(preview.notes);
                  setUnknownHeadings(preview.unknownHeadings);
                } catch (err) {
                  notifyError(err, 'This file could not be read.');
                }
              }}
              className="w-full text-xs file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-slate-100 file:text-slate-700 file:font-semibold"
            />
            {importRows.length > 0 && (
              <div className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                Ready to import {importRows.length} employee(s).
                <span className="block font-normal">
                  {(
                    [
                      ['EMPLOYEE', 'Employee'],
                      ['TEAM_LEADER', 'Team Lead'],
                      ['HR_COORDINATOR', 'HR Coordinator'],
                      ['HR_ADMIN', 'HR Admin'],
                      ['SUPER_ADMIN', 'Super Admin'],
                    ] as const
                  )
                    .map(([role, name]) => [name, importRows.filter((r) => (r.role ?? 'EMPLOYEE') === role).length] as const)
                    .filter(([, count]) => count > 0)
                    .map(([name, count]) => `${name}: ${count}`)
                    .join(' · ')}
                </span>
              </div>
            )}
            {unknownHeadings.length > 0 && (
              <p className="text-xs font-semibold text-rose-700 dark:text-rose-400">
                These columns are not in HRMS and won&apos;t be imported: {unknownHeadings.join(', ')}
              </p>
            )}
            {importNotes.length > 0 && (
              <ul className="max-h-52 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 divide-y divide-slate-200 dark:divide-slate-700 text-xs">
                {importNotes.map((n) => (
                  <li key={n.text} className="px-3 py-2">
                    <span className={n.serious ? 'font-semibold text-rose-700 dark:text-rose-400' : 'text-slate-700 dark:text-slate-300'}>
                      {n.text} ({n.lines.length})
                    </span>
                    <span className="block text-slate-500 dark:text-slate-400">
                      {n.lines.length === 1 ? 'Row' : 'Rows'} {n.lines.slice(0, 12).join(', ')}
                      {n.lines.length > 12 ? ` and ${n.lines.length - 12} more` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex justify-end gap-2 pt-2 [&>button]:flex-1 sm:[&>button]:flex-none">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={importBusy || importRows.length === 0}
                onClick={async () => {
                  try {
                    setImportBusy(true);
                    const res = await employeesApi.bulkImport(importRows);
                    setImportOpen(false);
                    setImportRows([]);
                    setImportNotes([]);
                    await loadDirectory();
                    notifySuccess(`Imported: ${res.created}, Skipped: ${res.skipped}`);
                    if (res.errors.length > 0) {
                      notifyError(
                        `${res.errors.length} row(s) not imported. ${res.errors.slice(0, 3).join(' | ')}`,
                      );
                    }
                  } catch {
                    notifyError('Failed to import employees.');
                  } finally {
                    setImportBusy(false);
                  }
                }}
                className="px-4 py-2 rounded-lg bg-[#072b53] hover:bg-[#0a3869] disabled:opacity-50 text-white text-xs font-semibold"
              >
                {importBusy ? 'Importing...' : 'Import Employees'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Employee Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div className="bg-white dark:bg-[#0f172a] rounded-none sm:rounded-lg border-0 sm:border border-slate-200/80 dark:border-slate-800 shadow-xl w-full max-w-2xl h-dvh sm:h-auto sm:max-h-[90vh] overflow-y-auto">
            <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3 sticky top-0 z-10 bg-white dark:bg-[#0f172a]">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Add New Employee (Auto-Syncs Leave Balances)
              </h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                aria-label="Close"
                className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateSubmit(e)} className="p-4 sm:p-6 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-6 space-y-4">
              {createError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                  {createError}
                </div>
              )}

              {createPhoto && (
                <div className="animate-card-enter-soft flex items-center gap-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3">
                  <button
                    type="button"
                    onClick={() => setPhotoZoom(true)}
                    title="View larger"
                    aria-label="View the photo larger"
                    className="group relative shrink-0 rounded-xl cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#072b53]"
                  >
                    <PersonPhoto
                      name={form.name}
                      sources={[createPhoto.url]}
                      className="w-24 h-32 rounded-xl text-lg object-cover shadow-sm ring-1 ring-slate-200 dark:ring-slate-700 transition-transform duration-200 group-hover:scale-[1.03]"
                      initialsClassName="bg-[#072b53] text-white"
                    />
                    <span className="absolute bottom-1.5 right-1.5 rounded-md bg-slate-900/60 p-1 text-white opacity-80 group-hover:opacity-100">
                      <Maximize2 className="w-3 h-3" aria-hidden />
                    </span>
                  </button>
                  <div className="min-w-0 text-xs">
                    <p className="font-bold text-slate-900 dark:text-white">Photo from the biometric machine</p>
                    {form.employeeId.trim().toUpperCase() === createPhoto.employeeId.toUpperCase() ? (
                      <p className="mt-0.5 text-slate-500 dark:text-slate-400 leading-relaxed">
                        Check it's the right person. It's kept with employee no. {createPhoto.employeeId} and shows on
                        their profile and attendance once you create them.
                      </p>
                    ) : (
                      <p className="mt-0.5 text-amber-700 dark:text-amber-300 leading-relaxed">
                        This photo belongs to employee no. {createPhoto.employeeId}. With a different ID it won't be
                        linked (and their punches won't attach either).
                      </p>
                    )}
                  </div>
                </div>
              )}

              {createPhoto && photoZoom && createPortal(
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-label="Photo from the biometric machine"
                  className="photo-lightbox fixed inset-0 z-[60] flex flex-col items-center justify-center gap-3 bg-slate-950/80 p-4 backdrop-blur-sm cursor-zoom-out"
                  onClick={() => setPhotoZoom(false)}
                >
                  <PersonPhoto
                    name={form.name}
                    sources={[createPhoto.url]}
                    className="photo-lightbox-img w-[min(80vw,22rem)] aspect-[3/4] rounded-3xl object-cover shadow-2xl ring-1 ring-white/20 text-6xl"
                    initialsClassName="bg-[#072b53] text-white font-bold"
                  />
                  <div className="text-center text-white">
                    <div className="text-sm font-bold">{form.name || 'New employee'}</div>
                    <div className="text-[11px] text-white/70">{createPhoto.employeeId} · biometric machine photo · tap anywhere to close</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPhotoZoom(false)}
                    aria-label="Close photo"
                    className="absolute top-4 right-4 rounded-full bg-white/15 p-2 text-white hover:bg-white/25 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>,
                document.body,
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  {/* The warning shares the label's line, so the form does not move when it appears. */}
                  <div className="flex items-baseline justify-between gap-2 mb-1">
                    <label className="shrink-0 text-xs font-semibold text-slate-700">Employee ID *</label>
                    {employeeIdError && (
                      <span
                        id="employee-id-error"
                        role="alert"
                        title={employeeIdError.message}
                        className="min-w-0 truncate text-xs text-rose-600"
                      >
                        {employeeIdError.short}
                      </span>
                    )}
                  </div>
                  <input
                    required
                    placeholder="EMP-011"
                    value={form.employeeId}
                    onChange={(e) => setForm({ ...form, employeeId: e.target.value })}
                    aria-invalid={Boolean(employeeIdError)}
                    aria-describedby={employeeIdError ? 'employee-id-error' : undefined}
                    className={`w-full rounded-lg border px-3 py-2 text-xs ${employeeIdError ? 'border-rose-500' : 'border-slate-300'}`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Full Name *
                  </label>
                  <input
                    required
                    placeholder="Neha Kulkarni"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Work Email *
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="neha@markanthony.in"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Initial Password * (6-Digit)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      readOnly
                      aria-label="Initial password (generated automatically)"
                      title="Generated automatically. Use the refresh button for a new one."
                      placeholder={loadingPassword ? 'Generating...' : '6-digit password'}
                      value={form.password}
                      className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-mono cursor-default"
                    />
                    <button
                      type="button"
                      disabled={loadingPassword}
                      onClick={() => void fillUniquePassword()}
                      title="Generate new 6-digit password"
                      aria-label="Generate new 6-digit password"
                      className="p-2 rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-100 cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingPassword ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Role
                  </label>
<SelectDropdown
                    value={form.role}
                    onChange={(val) => setForm({ ...form, role: val as UserRole })}
                    options={[
                      { value: 'EMPLOYEE', label: 'Employee' },
                      { value: 'TEAM_LEADER', label: 'Team Lead' },
                      { value: 'HR_COORDINATOR', label: 'HR Coordinator' },
                      ...(user?.role === 'SUPER_ADMIN'
                        ? [
                            { value: 'HR_ADMIN', label: 'HR Admin' },
                            { value: 'SUPER_ADMIN', label: 'Super Admin' },
                          ]
                        : []),
                    ]}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Phone
                  </label>
                  <input
                    {...phoneInputProps}
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: toPhone10(e.target.value) })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Department
                  </label>
                  <SelectDropdown
                    value={form.departmentId}
                    onChange={(val) => setForm({ ...form, departmentId: val })}
                    placeholder="Select Department"
                    options={departments.map((d) => ({ value: d.id, label: d.name }))}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Team
                  </label>
                  <SelectDropdown
                    value={form.teamId}
                    onChange={(val) => setForm({ ...form, teamId: val })}
                    placeholder="Select Team"
                    options={teams.map((t) => ({ value: t.id, label: t.name }))}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Designation
                  </label>
                  <DesignationSelect
                    value={form.jobTitle}
                    onChange={(title) => setForm({ ...form, jobTitle: title })}
                    departmentId={form.departmentId || null}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Employment Type
                  </label>
<SelectDropdown
                    value={form.employmentType}
                    onChange={(val) =>
                      setForm({ ...form, employmentType: val as 'FULL_TIME' | 'INTERN' })
                    }
                    options={[
                      { value: 'FULL_TIME', label: 'Full-Time' },
                      { value: 'INTERN', label: 'Intern' },
                    ]}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {form.employmentType === 'INTERN'
                      ? 'Monthly Stipend (INR)'
                      : 'Monthly Gross Salary (INR)'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    placeholder="45000"
                    value={form.salary}
                    onChange={(e) => setForm({ ...form, salary: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Blood Group
                  </label>
                  <input
                    placeholder="O+"
                    value={form.bloodGroup}
                    onChange={(e) => setForm({ ...form, bloodGroup: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Emergency Contact
                  </label>
                  <input
                    {...phoneInputProps}
                    value={form.emergencyContactPhone}
                    onChange={(e) =>
                      setForm({ ...form, emergencyContactPhone: toPhone10(e.target.value) })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 [&>button]:flex-1 sm:[&>button]:flex-none">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating || loadingPassword || Boolean(employeeIdError)}
                  className="px-4 py-2 rounded-lg bg-[#072b53] hover:bg-[#051e3b] text-white shadow-xs text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
                >
                  {creating ? 'Provisioning...' : 'Create Employee'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {assetModalTarget && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div className="bg-white dark:bg-[#0f172a] rounded-t-xl sm:rounded-lg border border-slate-200/80 dark:border-slate-800 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-4 sm:px-5 py-4 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Assigned Assets ({assetModalTarget.assignedAssetIds?.length ?? 0})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {assetModalTarget.user.name} ({assetModalTarget.user.employeeId})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssetModalTarget(null)}
                aria-label="Close"
                className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 max-h-72 overflow-y-auto">
              <div className="flex flex-wrap gap-2">
                {(assetModalTarget.assignedAssetIds ?? []).map((tag) => (
                  <span
                    key={tag}
                    className="font-mono text-xs font-semibold px-2.5 py-1 rounded-md bg-amber-50 text-amber-800 border border-amber-200"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>
            <div className="px-4 sm:px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-3 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex items-center justify-end gap-2 [&>button]:flex-1 sm:[&>button]:flex-none">
              {isHrAdminOrSuper && (
                <button
                  type="button"
                  onClick={() => {
                    const emp = assetModalTarget;
                    setAssetModalTarget(null);
                    navigate('/assets', {
                      state: {
                        prefillAssignEmployee: {
                          userId: emp.userId,
                          employeeName: emp.user.name,
                          employeeCode: emp.user.employeeId,
                          department: emp.department?.name || 'General',
                          designation: emp.jobTitle || emp.user.role,
                          contactNumber: emp.user.phone || '',
                        },
                      },
                    });
                  }}
                  className="px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 text-xs font-bold cursor-pointer"
                >
                  Assign Another Asset
                </button>
              )}
              <button
                type="button"
                onClick={() => setAssetModalTarget(null)}
                className="px-3 py-1.5 rounded-lg bg-[#072b53] hover:bg-[#0a3869] text-white text-xs font-semibold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(kycConfirmTarget)}
        title="Verify Employee KYE"
        message={
          kycConfirmTarget
            ? `Are you sure you want to mark manual KYE as verified for ${kycConfirmTarget.user.name} (${kycConfirmTarget.user.employeeId})?`
            : ''
        }
        confirmLabel="Yes, Verify KYE"
        tone="success"
        onConfirm={handleVerifyKyc}
        onCancel={() => setKycConfirmTarget(null)}
      />

      <ConfirmDialog
        isOpen={Boolean(archiveTarget)}
        title="Archive Employee"
        message={
          archiveTarget
            ? `Archive employee ${archiveTarget.user.name} (${archiveTarget.user.employeeId})?`
            : ''
        }
        confirmLabel="Archive"
        tone="danger"
        onConfirm={confirmArchive}
        onCancel={() => setArchiveTarget(null)}
      />
    </div>
  );
}
