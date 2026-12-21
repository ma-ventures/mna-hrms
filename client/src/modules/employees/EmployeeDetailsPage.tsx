import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useRefresh } from '../../components/ui/useRefresh';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BadgeCheck,
  Building2,
  Calendar,
  Edit3,
  GraduationCap,
  Landmark,
  Laptop,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  Save,
  Shield,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { notifyError, notifySuccess } from '../../services/toast';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import DesignationSelect from '../../components/ui/DesignationSelect';
import { isPhone10, phoneInputProps, toPhone10 } from '../../utils/phone';
import { useAuth, type UserRole } from '../auth';
import { assetsApi } from '../assets/assets.api';
import type { AssetAssignment } from '../assets/types';
import { employeesApi } from './employees.api';
import { inductionLearningApi, type InductionStatus } from '../onboarding/inductionLearning.api';
import { EmployeeIdCardStudio } from './EmployeeIdCardStudio';
import { PersonPhoto } from '../../components/ui/PersonPhoto';
import { biometricPhotoFor } from '../attendance/components/BiometricAvatar';
import type {
  DepartmentOption,
  EmployeeQrBadge,
  EmployeeRecord,
  TeamOption,
} from './types';

function formatCurrency(amount?: number | null) {
  if (amount == null) return 'Restricted / Not set';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

function formatDate(value?: string | null) {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function toDateInputValue(value?: string | null) {
  if (!value) return '';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toISOString().slice(0, 10);
}

export function EmployeeDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, hasPermission } = useAuth();

  const [employee, setEmployee] = useState<EmployeeRecord | null>(null);
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [teams, setTeams] = useState<TeamOption[]>([]);
  const [qrBadge, setQrBadge] = useState<EmployeeQrBadge | null>(null);
  const [assignedAssets, setAssignedAssets] = useState<AssetAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const { refreshing, refresh } = useRefresh(() => loadEmployee());
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<'profile' | 'assets' | 'vault' | 'qr'>('profile');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const [editForm, setEditForm] = useState({
    name: '',
    email: '',
    phone: '',
    role: 'EMPLOYEE' as UserRole,
    departmentId: '',
    teamId: '',
    jobTitle: '',
    employmentType: 'FULL_TIME' as 'FULL_TIME' | 'INTERN',
    salary: '',
    gender: '',
    dateOfBirth: '',
    bloodGroup: '',
    address: '',
    emergencyContactName: '',
    emergencyContactPhone: '',
    bankName: '',
    bankAccountNumber: '',
    bankIfsc: '',
    panNumber: '',
    aadhaarNumber: '',
    uanNumber: '',
  });

  const [kycConfirmOpen, setKycConfirmOpen] = useState(false);
  const [kycBusy, setKycBusy] = useState(false);

  // Super Admin emergency override: complete someone's induction for them.
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const [inductionStatus, setInductionStatus] = useState<InductionStatus | null>(null);
  const [inductionConfirmOpen, setInductionConfirmOpen] = useState(false);
  const [inductionBusy, setInductionBusy] = useState(false);
  const targetUserId = employee?.userId;
  useEffect(() => {
    if (!isSuperAdmin || !targetUserId) return;
    let cancelled = false;
    inductionLearningApi
      .getStatusFor(targetUserId)
      .then((res) => !cancelled && setInductionStatus(res.status))
      .catch(() => !cancelled && setInductionStatus(null));
    return () => {
      cancelled = true;
    };
  }, [isSuperAdmin, targetUserId]);

  const isHrAdminOrSuper =
    user?.role === 'SUPER_ADMIN' ||
    user?.role === 'HR_ADMIN' ||
    hasPermission('employees:manage_all');
  const canVerifyKyc =
    isHrAdminOrSuper ||
    user?.role === 'HR_COORDINATOR' ||
    hasPermission('documents:vault_all');
  const isSelf = Boolean(employee && user?.id === employee.userId);
  const canEdit = isHrAdminOrSuper || isSelf;
  const isIntern = Boolean(
    (employee as { employmentType?: string } | null)?.employmentType === 'INTERN' ||
      (employee?.jobTitle || '').toLowerCase().includes('intern'),
  );
  const canManageIntern = isHrAdminOrSuper || user?.role === 'HR_COORDINATOR';
  const [internBusy, setInternBusy] = useState(false);
  const [convertModalOpen, setConvertModalOpen] = useState(false);
  const [convertJobTitle, setConvertJobTitle] = useState('');
  const [convertSalary, setConvertSalary] = useState('');

  const hydrateEditForm = (emp: EmployeeRecord) => {
    setEditForm({
      name: emp.user.name ?? '',
      email: emp.user.email ?? '',
      phone: toPhone10(emp.user.phone),
      role: emp.user.role,
      departmentId: emp.departmentId ?? '',
      teamId: emp.user.teamId ?? '',
      jobTitle: emp.jobTitle ?? '',
      employmentType: ((emp as { employmentType?: string }).employmentType === 'INTERN' ? 'INTERN' : 'FULL_TIME'),
      salary: emp.salary != null ? String(emp.salary) : '',
      gender: emp.gender ?? '',
      dateOfBirth: toDateInputValue(emp.dateOfBirth),
      bloodGroup: emp.bloodGroup ?? '',
      address: emp.address ?? '',
      emergencyContactName: emp.emergencyContactName ?? '',
      emergencyContactPhone: toPhone10(emp.emergencyContactPhone),
      bankName: emp.bankName ?? '',
      bankAccountNumber: emp.bankAccountNumber ?? '',
      bankIfsc: emp.bankIfsc ?? '',
      panNumber: emp.panNumber ?? '',
      aadhaarNumber: emp.aadhaarNumber ?? '',
      uanNumber: emp.uanNumber ?? '',
    });
  };

  const loadEmployee = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const [empRes, metaRes, qrRes, assetRows] = await Promise.all([
        employeesApi.getOne(id),
        employeesApi.getMeta(),
        employeesApi.getQrBadge(id).catch(() => null),
        (isHrAdminOrSuper
          ? assetsApi.list({ status: 'ASSIGNED' })
          : assetsApi.getMyAssets()
        ).catch(() => [] as AssetAssignment[]),
      ]);
      setEmployee(empRes);
      setDepartments(metaRes.departments);
      setTeams(metaRes.teams);
      setQrBadge(qrRes);
      setAssignedAssets(
        assetRows.filter((a) => a.userId === empRes.userId && a.status === 'ASSIGNED'),
      );
      hydrateEditForm(empRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load employee details');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void loadEmployee();
  }, [loadEmployee]);

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!employee) return;
    if (
      (editForm.phone && !isPhone10(editForm.phone)) ||
      (editForm.emergencyContactPhone && !isPhone10(editForm.emergencyContactPhone))
    ) {
      setError('Phone and emergency contact phone must be 10-digit numbers.');
      return;
    }
    setSaving(true);
    setError(null);
    setSaveMessage(null);

    try {
      const payload: Record<string, unknown> = {
        name: editForm.name.trim() || undefined,
        phone: editForm.phone.trim() || undefined,
        gender: editForm.gender.trim() || undefined,
        dateOfBirth: editForm.dateOfBirth || undefined,
        bloodGroup: editForm.bloodGroup.trim() || undefined,
        address: editForm.address.trim() || undefined,
        emergencyContactName: editForm.emergencyContactName.trim() || undefined,
        emergencyContactPhone: editForm.emergencyContactPhone.trim() || undefined,
        bankName: editForm.bankName.trim() || undefined,
        bankAccountNumber: editForm.bankAccountNumber.trim() || undefined,
        bankIfsc: editForm.bankIfsc.trim() || undefined,
        panNumber: editForm.panNumber.trim() || undefined,
        aadhaarNumber: editForm.aadhaarNumber.trim() || undefined,
        uanNumber: editForm.uanNumber.trim() || undefined,
      };

      if (isHrAdminOrSuper) {
        // Sent only when it was really changed, so an ordinary save never touches the sign-in ID.
        const email = editForm.email.trim().toLowerCase();
        if (email && email !== (employee.user.email ?? '').toLowerCase()) {
          payload.email = email;
        }
        payload.role = editForm.role;
        payload.departmentId = editForm.departmentId || undefined;
        payload.teamId = editForm.teamId || undefined;
        payload.jobTitle = editForm.jobTitle.trim() || undefined;
        payload.employmentType = editForm.employmentType;
        if (editForm.salary.trim() !== '') {
          payload.salary = Number(editForm.salary);
        }
      }

      const updated = await employeesApi.update(employee.id, payload);
      setEmployee(updated);
      hydrateEditForm(updated);
      setEditing(false);
      const msg = 'Employee details updated successfully.';
      setSaveMessage(msg);
      notifySuccess(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update employee details';
      setError(msg);
      notifyError(msg);
    } finally {
      setSaving(false);
    }
  };

  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false);

  const handleArchive = () => {
    if (!employee) return;
    setArchiveConfirmOpen(true);
  };

  const confirmArchive = async () => {
    if (!employee) return;
    try {
      await employeesApi.archive(employee.id);
      setArchiveConfirmOpen(false);
      notifySuccess(`${employee.user.name} archived successfully.`);
      navigate('/employees');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to archive employee';
      setError(msg);
      notifyError(msg);
    }
  };

  const handleVerifyManualKyc = async () => {
    if (!employee) return;
    setKycBusy(true);
    try {
      const updated = await employeesApi.verifyManualKyc(employee.id);
      setEmployee(updated);
      setKycConfirmOpen(false);
      notifySuccess(`KYC marked as verified for ${employee.user.name}.`);
    } catch (err) {
      notifyError(err, 'Failed to verify KYC');
    } finally {
      setKycBusy(false);
    }
  };

  const handleForceCompleteInduction = async () => {
    if (!employee) return;
    setInductionBusy(true);
    try {
      const res = await inductionLearningApi.forceCompleteFor(employee.userId);
      setInductionStatus(res.status);
      setInductionConfirmOpen(false);
      notifySuccess(`Induction marked complete for ${employee.user.name}.`);
    } catch (err) {
      notifyError(err, 'Failed to complete the induction');
    } finally {
      setInductionBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto py-16 text-center text-xs text-slate-500">
        Loading employee dossier...
      </div>
    );
  }

  if (!employee) {
    return (
      <div className="max-w-3xl mx-auto space-y-4">
        <button
          type="button"
          onClick={() => navigate('/employees')}
          className="group inline-flex items-center gap-1.5 w-fit h-7 pl-0.5 pr-2.5 rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <span className="grid place-items-center w-5.5 h-5.5 rounded-full bg-[#072b53] text-white dark:bg-slate-700">
            <ArrowLeft className="w-3 h-3 transition-transform group-hover:-translate-x-0.5" />
          </span>
          Back to Employee Directory
        </button>
        <div className="p-6 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {error ?? 'Employee record could not be found.'}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Top Breadcrumb & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <button
          type="button"
          onClick={() => navigate('/employees')}
          className="group inline-flex items-center gap-1.5 w-fit h-7 pl-0.5 pr-2.5 rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <span className="grid place-items-center w-5.5 h-5.5 rounded-full bg-[#072b53] text-white dark:bg-slate-700">
            <ArrowLeft className="w-3 h-3 transition-transform group-hover:-translate-x-0.5" />
          </span>
          <span className="sm:hidden">Back to Directory</span>
          <span className="hidden sm:inline">Back to Employee Directory</span>
        </button>

        <div className="flex flex-wrap items-center gap-2 [&>button]:flex-1 sm:[&>button]:flex-none [&>button]:justify-center [&>button]:whitespace-nowrap">
          <button
            type="button"
            disabled={refreshing || loading}
            onClick={() => void refresh()}
            className="disabled:opacity-60 whitespace-nowrap inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white dark:bg-[#0f172a] dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing || loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          {canEdit && !editing && (
            <button
              type="button"
              onClick={() => {
                hydrateEditForm(employee);
                setActiveTab('profile');
                setEditing(true);
                setSaveMessage(null);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#072b53] hover:bg-[#051e3b] text-white text-xs font-semibold shadow-xs"
            >
              <Edit3 className="w-3.5 h-3.5" />
              Edit Details
            </button>
          )}

          {isIntern && canManageIntern && !employee.user.isArchived && (
            <>
              <button
                type="button"
                onClick={() => {
                  setConvertJobTitle(employee.jobTitle || 'Executive');
                  setConvertSalary(String(employee.salary || ''));
                  setConvertModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs"
              >
                <span className="sm:hidden">Convert (PPO)</span>
                <span className="hidden sm:inline">Convert to Full-Time (PPO)</span>
              </button>
              <button
                type="button"
                disabled={internBusy}
                onClick={async () => {
                  if (!window.confirm('Reject PPO, mark intern inactive for asset collection, and issue Internship Completion Certificate?')) return;
                  try {
                    setInternBusy(true);
                    await employeesApi.rejectInternPpo(employee.id, 'PPO not offered');
                    navigate('/offboarding');
                  } catch {
                    setSaveMessage('Failed to process PPO rejection.');
                  } finally {
                    setInternBusy(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold hover:bg-rose-100 disabled:opacity-50"
              >
                <span className="sm:hidden">Reject PPO</span>
                <span className="hidden sm:inline">Reject PPO &amp; Issue Certificate</span>
              </button>
            </>
          )}

          {isSuperAdmin && inductionStatus === 'IN_PROGRESS' && employee.user.role !== 'SUPER_ADMIN' && (
            <button
              type="button"
              disabled={inductionBusy}
              onClick={() => setInductionConfirmOpen(true)}
              title="Emergency override: mark this person's whole induction as passed"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 text-xs font-semibold hover:bg-amber-100 disabled:opacity-50 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
            >
              <GraduationCap className="w-3.5 h-3.5" />
              Complete Induction
            </button>
          )}

          {isHrAdminOrSuper && employee.userId !== user?.id && !employee.user.isArchived && (
            <button
              type="button"
              onClick={() => void handleArchive()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold hover:bg-rose-100"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Archive
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {error}
        </div>
      )}

      {saveMessage && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
          {saveMessage}
        </div>
      )}

      {/* Profile Hero Header */}
      <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-4 sm:p-6 shadow-xs">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3 sm:gap-4 min-w-0">
            {/* ID-card photo (set by the employee or HR), else the biometric device photo, else initials. */}
            <PersonPhoto
              name={employee.user.name}
              sources={[employee.photoUrl, biometricPhotoFor(employee.user)]}
              className="w-14 h-14 sm:w-16 sm:h-16 rounded-lg border-2 border-amber-400 shadow-sm shrink-0 text-lg sm:text-xl"
              initialsClassName="bg-[#072b53] text-white"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-xl font-bold break-words text-slate-900 dark:text-white tracking-tight">
                  {employee.user.name}
                </h1>
                <span className="font-mono text-[11px] font-semibold text-slate-600 bg-slate-100 dark:bg-slate-800 dark:text-slate-300 px-2 py-0.5 rounded">
                  {employee.user.employeeId}
                </span>
                <span
                  className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                    employee.user.employmentStatus === 'ACTIVE'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-amber-50 text-amber-700 border-amber-200'
                  }`}
                >
                  {employee.user.employmentStatus}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {employee.jobTitle ?? 'Team Member'} &bull;{' '}
                {employee.department?.name ?? 'General'} &bull;{' '}
                {employee.user.team?.name ?? 'No Team Assigned'}
              </p>
              <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-1.5 sm:gap-4 mt-2 text-xs text-slate-600 dark:text-slate-300">
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="break-all">{employee.user.email}</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 text-slate-400" />
                  {employee.user.phone ?? 'No phone'}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Shield className="w-3.5 h-3.5 text-slate-400" />
                  {employee.user.role}
                </span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3 shrink-0">
            <div className="px-3 sm:px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/60 min-w-0 border border-slate-200/80 dark:border-slate-800">
              <div className="text-[10px] font-semibold uppercase text-slate-400">Monthly Gross</div>
              <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                {formatCurrency(employee.salary)}
              </div>
            </div>
            <div className="px-3 sm:px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/60 min-w-0 border border-slate-200/80 dark:border-slate-800">
              <div className="text-[10px] font-semibold uppercase text-slate-400">Joined</div>
              <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                {formatDate(employee.hireDate ?? employee.user.dateOfJoining)}
              </div>
            </div>
            <div className="px-3 sm:px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/60 min-w-0 border border-slate-200/80 dark:border-slate-800 col-span-2 sm:col-span-1">
              <div className="text-[10px] font-semibold uppercase text-slate-400">KYC Docs</div>
              <div className="mt-0.5">
                {employee.kycVerified ||
                (employee.documents.length > 0 &&
                  employee.documents.every((d) => d.isVerified)) ? (
                  <span className="inline-flex items-center gap-1 text-sm font-bold text-emerald-700">
                    <BadgeCheck className="w-4 h-4" />
                    Verified
                  </span>
                ) : (
                  <span className="text-sm font-bold text-amber-600">Not Verified</span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Section Tabs */}
        <div className="mt-4 sm:mt-6 pt-2 border-t border-slate-200/80 dark:border-slate-800 flex items-center gap-1 sm:gap-3 overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
          {(['profile', 'assets', 'vault', 'qr'] as const).map((tab) => {
            const assetCount = Math.max(
              assignedAssets.length,
              employee.assignedAssetIds?.length ?? 0,
            );
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`shrink-0 px-2.5 sm:px-3 py-2 text-xs font-semibold border-b-2 whitespace-nowrap transition-colors cursor-pointer ${
                  activeTab === tab
                    ? 'border-[#072b53] text-[#072b53] dark:border-white dark:text-white'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <span className="sm:hidden">
                  {tab === 'profile'
                    ? 'Profile'
                    : tab === 'assets'
                      ? `Assets (${assetCount})`
                      : tab === 'vault'
                        ? 'KYC'
                        : 'ID Card'}
                </span>
                <span className="hidden sm:inline">
                  {tab === 'profile'
                    ? 'Full Employee Dossier'
                    : tab === 'assets'
                      ? `Assigned Assets (${assetCount})`
                      : tab === 'vault'
                        ? 'KYC Document Vault'
                        : 'Digital & Physical ID Card'}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab 1: Full Profile */}
      {activeTab === 'profile' && !editing && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Employment & Organization */}
          <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 shadow-xs space-y-4 min-w-0">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
              <Building2 className="w-4 h-4 text-[#072b53]" />
              Employment &amp; Organization
            </div>
            <dl className="space-y-2.5 text-xs">
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 shrink-0">Employee ID</dt>
                <dd className="min-w-0 text-right break-words font-mono font-semibold text-slate-900 dark:text-slate-100">
                  {employee.user.employeeId}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 shrink-0">System Role</dt>
                <dd className="min-w-0 text-right break-words font-semibold text-slate-900 dark:text-slate-100">
                  {employee.user.role}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 shrink-0">Department</dt>
                <dd className="min-w-0 text-right break-words font-semibold text-slate-900 dark:text-slate-100">
                  {employee.department?.name ?? '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 shrink-0">Team</dt>
                <dd className="min-w-0 text-right break-words font-semibold text-slate-900 dark:text-slate-100">
                  {employee.user.team?.name ?? '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 shrink-0">Job Title</dt>
                <dd className="min-w-0 text-right break-words font-semibold text-slate-900 dark:text-slate-100">
                  {employee.jobTitle ?? '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 shrink-0">Hire Date</dt>
                <dd className="min-w-0 font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  {formatDate(employee.hireDate ?? employee.user.dateOfJoining)}
                </dd>
              </div>
              <div className="flex justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <dt className="text-slate-500 shrink-0">Assigned Asset IDs</dt>
                <dd className="min-w-0 text-right break-words font-mono font-semibold text-slate-900 dark:text-slate-100">
                  {employee.assignedAssetIds && employee.assignedAssetIds.length > 0
                    ? employee.assignedAssetIds.join(', ')
                    : 'None'}
                </dd>
              </div>
              <div className="flex justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <dt className="text-slate-500 shrink-0">Monthly Gross</dt>
                <dd className="min-w-0 text-right break-words font-bold text-slate-900 dark:text-slate-100">
                  {formatCurrency(employee.salary)}
                </dd>
              </div>
            </dl>
          </div>

          {/* Personal & Emergency Contact */}
          <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 shadow-xs space-y-4 min-w-0">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
              <UserCheck className="w-4 h-4 text-[#072b53]" />
              Personal &amp; Emergency Contact
            </div>
            <dl className="space-y-2.5 text-xs">
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 shrink-0">Phone</dt>
                <dd className="min-w-0 text-right break-words font-semibold text-slate-900 dark:text-slate-100">
                  {employee.user.phone ?? '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 shrink-0">Gender</dt>
                <dd className="min-w-0 text-right break-words font-semibold text-slate-900 dark:text-slate-100">
                  {employee.gender ?? '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 shrink-0">Date of Birth</dt>
                <dd className="min-w-0 text-right break-words font-semibold text-slate-900 dark:text-slate-100">
                  {formatDate(employee.dateOfBirth)}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 shrink-0">Blood Group</dt>
                <dd className="min-w-0 text-right break-words font-semibold text-slate-900 dark:text-slate-100">
                  {employee.bloodGroup ?? '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 shrink-0">Emergency Contact</dt>
                <dd className="min-w-0 text-right break-words font-semibold text-slate-900 dark:text-slate-100">
                  {employee.emergencyContactName ?? '—'}
                  {employee.emergencyContactPhone ? ` (${employee.emergencyContactPhone})` : ''}
                </dd>
              </div>
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1">
                <dt className="text-slate-500 inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-slate-400" />
                  Address
                </dt>
                <dd className="font-medium text-slate-800 dark:text-slate-200 break-words">
                  {employee.address ?? 'Not provided'}
                </dd>
              </div>
            </dl>
          </div>

          {/* Banking & Statutory KYC */}
          <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 shadow-xs space-y-4 min-w-0">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
              <Landmark className="w-4 h-4 text-[#072b53]" />
              Banking &amp; Statutory KYC
            </div>
            <dl className="space-y-2.5 text-xs">
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 shrink-0">Bank Name</dt>
                <dd className="min-w-0 text-right break-words font-semibold text-slate-900 dark:text-slate-100">
                  {employee.bankName ?? 'Restricted / Not set'}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 shrink-0">Account Number</dt>
                <dd className="min-w-0 text-right break-words font-mono font-semibold text-slate-900 dark:text-slate-100">
                  {employee.bankAccountNumber ?? 'Restricted / Not set'}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 shrink-0">IFSC Code</dt>
                <dd className="min-w-0 text-right break-words font-mono font-semibold text-slate-900 dark:text-slate-100">
                  {employee.bankIfsc ?? '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <dt className="text-slate-500 shrink-0">Manual KYC Status</dt>
                <dd>
                  {employee.kycVerified ? (
                    <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                      KYC Verified
                    </span>
                  ) : (
                    <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">
                      Pending Verification
                    </span>
                  )}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      )}

      {/* Tab 1: Edit Form */}
      {activeTab === 'profile' && editing && (
        <form
          onSubmit={(e) => void handleSaveEdit(e)}
          className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-4 sm:p-6 shadow-xs space-y-5"
        >
          <div className="flex items-center justify-between border-b border-slate-200/80 dark:border-slate-800 pb-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Edit Employee Dossier
            </h2>
            <button
              type="button"
              onClick={() => setEditing(false)}
              aria-label="Close editor"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Full Name</label>
              <input
                required
                value={editForm.name}
                onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            {isHrAdminOrSuper && (
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Work Email</label>
                <input
                  type="email"
                  required
                  value={editForm.email}
                  onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                {editForm.email.trim().toLowerCase() !==
                  (employee?.user.email ?? '').toLowerCase() && (
                  <p className="mt-1 text-[11px] text-amber-700">
                    This is the sign-in ID. After saving, the employee signs in with the new email,
                    and password reset codes go there.
                  </p>
                )}
              </div>
            )}
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Phone</label>
              <input
                {...phoneInputProps}
                value={editForm.phone}
                onChange={(e) => setEditForm({ ...editForm, phone: toPhone10(e.target.value) })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>

            {isHrAdminOrSuper && (
              <>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Role</label>
                  <select
                    value={editForm.role}
                    onChange={(e) => setEditForm({ ...editForm, role: e.target.value as UserRole })}
                    disabled={
                      user?.role !== 'SUPER_ADMIN' &&
                      (editForm.role === 'HR_ADMIN' || editForm.role === 'SUPER_ADMIN')
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-100 disabled:text-slate-500"
                  >
                    <option value="EMPLOYEE">EMPLOYEE</option>
                    <option value="TEAM_LEADER">TEAM_LEADER</option>
                    <option value="HR_COORDINATOR">HR_COORDINATOR</option>
                    {/* Only a Super Admin can grant or remove these; others see them read-only. */}
                    {(user?.role === 'SUPER_ADMIN' ||
                      editForm.role === 'HR_ADMIN' ||
                      editForm.role === 'SUPER_ADMIN') && (
                      <>
                        <option value="HR_ADMIN">HR_ADMIN</option>
                        <option value="SUPER_ADMIN">SUPER_ADMIN</option>
                      </>
                    )}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Department</label>
                  <select
                    value={editForm.departmentId}
                    onChange={(e) => setEditForm({ ...editForm, departmentId: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  >
                    <option value="">None</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Team</label>
                  <select
                    value={editForm.teamId}
                    onChange={(e) => setEditForm({ ...editForm, teamId: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  >
                    <option value="">None</option>
                    {teams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Designation</label>
                  <DesignationSelect
                    value={editForm.jobTitle}
                    onChange={(title) => setEditForm({ ...editForm, jobTitle: title })}
                    departmentId={editForm.departmentId || null}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">
                    Employment Type
                  </label>
                  <select
                    value={editForm.employmentType}
                    onChange={(e) =>
                      setEditForm({
                        ...editForm,
                        employmentType: e.target.value as 'FULL_TIME' | 'INTERN',
                      })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
                  >
                    <option value="FULL_TIME">Full-Time</option>
                    <option value="INTERN">Intern</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">
                    {editForm.employmentType === 'INTERN'
                      ? 'Monthly Stipend (INR)'
                      : 'Monthly Gross (INR)'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={editForm.salary}
                    onChange={(e) => setEditForm({ ...editForm, salary: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block font-semibold text-slate-600 mb-1">Gender</label>
              <input
                value={editForm.gender}
                onChange={(e) => setEditForm({ ...editForm, gender: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Date of Birth</label>
              <input
                type="date"
                max={new Date().toISOString().split('T')[0]}
                value={editForm.dateOfBirth}
                onChange={(e) => setEditForm({ ...editForm, dateOfBirth: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Blood Group</label>
              <input
                value={editForm.bloodGroup}
                onChange={(e) => setEditForm({ ...editForm, bloodGroup: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">
                Emergency Contact Name
              </label>
              <input
                value={editForm.emergencyContactName}
                onChange={(e) =>
                  setEditForm({ ...editForm, emergencyContactName: e.target.value })
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">
                Emergency Contact Phone
              </label>
              <input
                {...phoneInputProps}
                value={editForm.emergencyContactPhone}
                onChange={(e) =>
                  setEditForm({ ...editForm, emergencyContactPhone: toPhone10(e.target.value) })
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block font-semibold text-slate-600 mb-1">Address</label>
              <input
                value={editForm.address}
                onChange={(e) => setEditForm({ ...editForm, address: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Bank Name</label>
              <input
                value={editForm.bankName}
                onChange={(e) => setEditForm({ ...editForm, bankName: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Bank Account Number</label>
              <input
                value={editForm.bankAccountNumber}
                onChange={(e) => setEditForm({ ...editForm, bankAccountNumber: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">IFSC Code</label>
              <input
                value={editForm.bankIfsc}
                onChange={(e) => setEditForm({ ...editForm, bankIfsc: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 [&>button]:flex-1 sm:[&>button]:flex-none [&>button]:justify-center">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#072b53] hover:bg-[#051e3b] text-white text-xs font-semibold disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      )}

      {/* Tab 2: Assigned Assets */}
      {activeTab === 'assets' && (
        <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-4 sm:p-6 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Laptop className="w-4 h-4 text-[#072b53]" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Assigned Company Assets
              </h3>
            </div>
            {isHrAdminOrSuper && (
              <button
                type="button"
                onClick={() =>
                  navigate('/assets', {
                    state: {
                      prefillAssignEmployee: {
                        userId: employee.userId,
                        employeeName: employee.user.name,
                        employeeCode: employee.user.employeeId,
                        department: employee.department?.name || 'General',
                        designation: employee.jobTitle || employee.user.role,
                        contactNumber: employee.user.phone || '',
                      },
                    },
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 text-xs font-bold cursor-pointer"
              >
                Assign Assets
              </button>
            )}
          </div>

          {assignedAssets.length > 0 ? (
            <>
            <div className="md:hidden space-y-2.5">
              {assignedAssets.map((asset) => {
                const accessories = [
                  asset.chargerReceived && 'Charger',
                  asset.mouseReceived && 'Mouse',
                  asset.keyboardReceived && 'Keyboard',
                  asset.simCardReceived &&
                    `SIM${asset.simCardNumber ? ` (${asset.simCardNumber})` : ''}`,
                ].filter(Boolean);
                return (
                  <div
                    key={asset.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] shadow-xs overflow-hidden"
                  >
                    <div className="p-3 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono text-xs font-bold text-amber-800 dark:text-amber-400">
                          {asset.assetTag}
                        </div>
                        <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                          {asset.assetType}
                          {[asset.laptopBrand, asset.model].filter(Boolean).length > 0
                            ? ` · ${[asset.laptopBrand, asset.model].filter(Boolean).join(' ')}`
                            : ''}
                        </div>
                      </div>
                      <span className="shrink-0 inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                        {asset.status}
                      </span>
                    </div>
                    <dl className="px-3 py-2.5 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-x-3 gap-y-2.5 text-[11px]">
                      <div className="min-w-0">
                        <dt className="text-slate-400">Serial No.</dt>
                        <dd className="font-mono text-slate-700 dark:text-slate-300 break-all">
                          {asset.serialNumber || '—'}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-slate-400">Assigned On</dt>
                        <dd className="text-slate-700 dark:text-slate-300">
                          {formatDate(asset.collectedAt || asset.reportDate)}
                        </dd>
                      </div>
                      <div className="col-span-2 min-w-0">
                        <dt className="text-slate-400">Accessories</dt>
                        <dd className="text-slate-700 dark:text-slate-300">
                          {accessories.length > 0 ? accessories.join(', ') : '—'}
                        </dd>
                      </div>
                    </dl>
                  </div>
                );
              })}
            </div>
            <div className="hidden md:block overflow-x-auto border border-slate-200/80 dark:border-slate-800 rounded-lg">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/60 text-[10px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200/80 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">Asset ID</th>
                    <th className="py-2.5 px-3">Type</th>
                    <th className="py-2.5 px-3">Brand &amp; Model</th>
                    <th className="py-2.5 px-3">Serial Number</th>
                    <th className="py-2.5 px-3">Accessories</th>
                    <th className="py-2.5 px-3">Assigned On</th>
                    <th className="py-2.5 px-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {assignedAssets.map((asset) => {
                    const accessories = [
                      asset.chargerReceived && 'Charger',
                      asset.mouseReceived && 'Mouse',
                      asset.keyboardReceived && 'Keyboard',
                      asset.simCardReceived &&
                        `SIM${asset.simCardNumber ? ` (${asset.simCardNumber})` : ''}`,
                    ].filter(Boolean);
                    return (
                      <tr key={asset.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-3 font-mono font-bold text-amber-800 whitespace-nowrap">
                          {asset.assetTag}
                        </td>
                        <td className="py-3 px-3 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          {asset.assetType}
                        </td>
                        <td className="py-3 px-3 text-slate-700 dark:text-slate-300">
                          {[asset.laptopBrand, asset.model].filter(Boolean).join(' ') || '—'}
                        </td>
                        <td className="py-3 px-3 font-mono text-slate-600 dark:text-slate-400">
                          {asset.serialNumber || '—'}
                        </td>
                        <td className="py-3 px-3 text-slate-600 dark:text-slate-400">
                          {accessories.length > 0 ? accessories.join(', ') : '—'}
                        </td>
                        <td className="py-3 px-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {formatDate(asset.collectedAt || asset.reportDate)}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                            {asset.status}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </>
          ) : employee.assignedAssetIds && employee.assignedAssetIds.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {employee.assignedAssetIds.map((tag) => (
                <span
                  key={tag}
                  className="font-mono text-xs font-semibold px-3 py-1.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200"
                >
                  {tag}
                </span>
              ))}
            </div>
          ) : (
            <div className="p-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
              No assets currently assigned to this employee.
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Manual KYC Status */}
      {activeTab === 'vault' && (
        <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-3 sm:p-6 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 sm:p-5 rounded-lg bg-slate-50/80 dark:bg-slate-900/50 border border-slate-200/80 dark:border-slate-800">
            <div className="flex items-start gap-3">
              <div
                className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                  employee.kycVerified ||
                  (employee.documents.length > 0 &&
                    employee.documents.every((d) => d.isVerified))
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-amber-100 text-amber-700'
                }`}
              >
                {employee.kycVerified ||
                (employee.documents.length > 0 &&
                  employee.documents.every((d) => d.isVerified)) ? (
                  <BadgeCheck className="w-5 h-5" />
                ) : (
                  <Shield className="w-5 h-5" />
                )}
              </div>
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-white">
                  Manual KYC Verification
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  {employee.kycVerified
                    ? `KYC has been manually verified by HR${employee.kycVerifiedAt ? ` on ${formatDate(employee.kycVerifiedAt)}` : ''}.`
                    : employee.documents.length > 0 &&
                        employee.documents.every((d) => d.isVerified)
                      ? 'KYC status is verified.'
                      : 'KYC has not been verified yet. HR can mark manual KYC as verified after offline check.'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:gap-3 shrink-0 [&>*]:flex-1 sm:[&>*]:flex-none [&>*]:justify-center">
              {employee.kycVerified ||
              (employee.documents.length > 0 &&
                employee.documents.every((d) => d.isVerified)) ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-lg whitespace-nowrap">
                  <BadgeCheck className="w-4 h-4" />
                  KYC Verified
                </span>
              ) : (
                <>
                  <span className="inline-flex items-center text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg whitespace-nowrap">
                    Not Verified
                  </span>
                  {canVerifyKyc && (
                    <button
                      type="button"
                      disabled={kycBusy}
                      onClick={() => setKycConfirmOpen(true)}
                      className="px-3.5 py-1.5 rounded-lg bg-[#072b53] hover:bg-[#0a3869] text-white text-xs font-bold whitespace-nowrap cursor-pointer disabled:opacity-50"
                    >
                      Verify KYC
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tab 4: Live Digital & Physical ID Card */}
      {activeTab === 'qr' && (
        <EmployeeIdCardStudio
          employee={employee}
          qrBadge={qrBadge}
          canEditPhoto={
            user?.role === 'SUPER_ADMIN' ||
            user?.role === 'HR_ADMIN' ||
            user?.role === 'HR_COORDINATOR'
          }
          onPhotoUpdated={(updated) => setEmployee(updated)}
        />
      )}
      <ConfirmDialog
        isOpen={inductionConfirmOpen}
        title="Complete Induction"
        message={
          employee
            ? `Mark the whole induction as passed for ${employee.user.name} (${employee.user.employeeId})? They will go straight to the dashboard from now on. This is recorded in the audit log.`
            : 'Mark the induction as passed?'
        }
        confirmLabel="Yes, Complete Induction"
        tone="danger"
        onConfirm={handleForceCompleteInduction}
        onCancel={() => setInductionConfirmOpen(false)}
      />

      <ConfirmDialog
        isOpen={kycConfirmOpen}
        title="Verify Employee KYC"
        message={
          employee
            ? `Are you sure you want to mark manual KYC as verified for ${employee.user.name} (${employee.user.employeeId})?`
            : 'Mark KYC as verified?'
        }
        confirmLabel="Yes, Verify KYC"
        tone="success"
        onConfirm={handleVerifyManualKyc}
        onCancel={() => setKycConfirmOpen(false)}
      />

      <ConfirmDialog
        isOpen={archiveConfirmOpen}
        title="Archive Employee"
        message={
          employee
            ? `Archive ${employee.user.name} (${employee.user.employeeId})?`
            : 'Archive this employee?'
        }
        confirmLabel="Archive"
        tone="danger"
        onConfirm={confirmArchive}
        onCancel={() => setArchiveConfirmOpen(false)}
      />

      {convertModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setConvertModalOpen(false)}
        >
          <div
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-t-xl sm:rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Convert Intern to Full-Time (PPO)
            </h3>
            <p className="text-xs text-slate-500">
              Update the employee&apos;s full-time designation and monthly gross salary, then release their official Full-Time Offer Letter.
            </p>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Full-Time Designation
                </label>
                <input
                  type="text"
                  value={convertJobTitle}
                  onChange={(e) => setConvertJobTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                  placeholder="e.g. Sales Executive / Frontend Developer"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Monthly Gross Salary (₹)
                </label>
                <input
                  type="number"
                  value={convertSalary}
                  onChange={(e) => setConvertSalary(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                  placeholder="e.g. 35000"
                />
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConvertModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={internBusy || !convertJobTitle.trim() || !Number(convertSalary)}
                onClick={async () => {
                  try {
                    setInternBusy(true);
                    const updated = await employeesApi.convertInternToFullTime(employee.id, {
                      jobTitle: convertJobTitle.trim(),
                      salary: Number(convertSalary),
                    });
                    setEmployee(updated);
                    setConvertModalOpen(false);
                    navigate(`/letters?employeeId=${employee.id}&letterType=EXPERIENCE_LETTER&employmentType=INTERN&nextAction=PPO_OFFER`);
                  } catch {
                    setSaveMessage('Failed to convert intern to full-time.');
                  } finally {
                    setInternBusy(false);
                  }
                }}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold"
              >
                {internBusy ? 'Converting...' : 'Convert & Release Offer Letter'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
