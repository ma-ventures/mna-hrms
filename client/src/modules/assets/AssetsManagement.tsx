import { TableSkeleton } from '../../components/ui/TableSkeleton';
import { CountUp } from '../../components/ui/CountUp';
import { Pagination } from '../../components/ui/Pagination';
import { PersonPhoto } from '../../components/ui/PersonPhoto';
import { biometricPhotoFor, useBiometricPhotos, useIdCardPhotos } from '../attendance/components/BiometricAvatar';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useRefresh } from '../../components/ui/useRefresh';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Download,
  Eye,
  Laptop,
  PackageCheck,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { notifyError, notifyInfo, notifySuccess } from '../../services/toast';
import { isPhone10, phoneInputProps, toPhone10 } from '../../utils/phone';
import { useAuth } from '../auth';
import { employeesApi } from '../employees/employees.api';
import type { EmployeeRecord } from '../employees/types';
import { assetsApi } from './assets.api';
import { buildAssetReportHtml, downloadAssetReportFile } from './downloadAssetReport';
import type { AssetAssignment, AssetStatus, AssetType } from './types';

/**
 * The current time as `YYYY-MM-DDTHH:mm` in the browser's own time zone, the
 * format date and datetime-local inputs expect. toISOString() is UTC, which
 * showed 9:30 AM at 3:00 PM IST.
 */
function localDateTimeValue(date = new Date()) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function statusBadge(status: AssetStatus) {
  if (status === 'AVAILABLE') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (status === 'ASSIGNED') return 'bg-indigo-50 text-indigo-700 border-indigo-200';
  if (status === 'RETURNED') return 'bg-amber-50 text-amber-700 border-amber-200';
  return 'bg-rose-50 text-rose-700 border-rose-200';
}

function accessoriesText(asset: AssetAssignment) {
  const list = [
    asset.chargerReceived && 'Charger',
    asset.mouseReceived && 'Mouse',
    asset.keyboardReceived && 'Keyboard',
    asset.simCardReceived && `SIM${asset.simCardNumber ? ` (${asset.simCardNumber})` : ''}`,
  ].filter(Boolean);
  return list.length > 0 ? list.join(', ') : '—';
}

function assignedOnText(asset: AssetAssignment) {
  const d = asset.collectedAt || asset.reportDate;
  return d
    ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    : '—';
}

/** Inventory rows per page; each page is fetched from the server. */
const ASSET_PAGE_SIZE = 10;

/** Phone layout of an employee's assigned assets: one card per asset instead of a 7-column table. */
function AssignedAssetCards({ assets }: { assets: AssetAssignment[] }) {
  return (
    <div className="md:hidden p-2 space-y-2.5 bg-slate-50/70 dark:bg-slate-950/40">
      {assets.map((asset) => (
        <div key={asset.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] shadow-xs overflow-hidden text-xs">
          <div className="p-3 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="font-mono font-bold text-amber-800 break-all">{asset.assetTag}</div>
              <div className="font-semibold text-slate-800 dark:text-slate-200">
                {asset.assetType.replace(/_/g, ' ')}
                {[asset.laptopBrand, asset.model].filter(Boolean).length > 0 && (
                  <span className="font-normal text-slate-600 dark:text-slate-400">
                    {' '}
                    &bull; {[asset.laptopBrand, asset.model].filter(Boolean).join(' ')}
                  </span>
                )}
              </div>
            </div>
            <span className="shrink-0 inline-flex items-center px-2.5 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
              {asset.status}
            </span>
          </div>
          <div className="px-3 py-2.5 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-x-3 gap-y-2.5">
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase text-slate-400">Serial No.</div>
              <div className="font-mono text-slate-700 dark:text-slate-300 break-all">
                {asset.serialNumber || '—'}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase text-slate-400">Assigned On</div>
              <div className="text-slate-700 dark:text-slate-300">{assignedOnText(asset)}</div>
            </div>
            <div className="col-span-2">
              <div className="text-[10px] font-bold uppercase text-slate-400">Accessories</div>
              <div className="text-slate-700 dark:text-slate-300">{accessoriesText(asset)}</div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function AssetsManagement() {
  const { user, hasPermission, employeeMode } = useAuth();
  const canManageAssets = hasPermission('assets:manage_all');
  const isTlPortal = user?.role === 'TEAM_LEADER' && !employeeMode;
  const location = useLocation();
  const navigate = useNavigate();
  const prefillAssignEmployee = (
    location.state as {
      prefillAssignEmployee?: {
        userId: string;
        employeeName: string;
        employeeCode?: string;
        department?: string;
        designation?: string;
        contactNumber?: string;
      };
    } | null
  )?.prefillAssignEmployee ?? null;
  const [assets, setAssets] = useState<AssetAssignment[]>([]);
  // Inventory (HR): one page at a time from the server, with counts over the whole inventory.
  const [assetPage, setAssetPage] = useState(1);
  const [assetTotal, setAssetTotal] = useState(0);
  const [assetSummary, setAssetSummary] = useState<{
    total: number;
    available: number;
    assigned: number;
    flagged: number;
  } | null>(null);
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [empDropdownOpen, setEmpDropdownOpen] = useState(false);
  const [empSearch, setEmpSearch] = useState('');
  const [selectedEmpId, setSelectedEmpId] = useState('');
  const empDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (empDropdownRef.current && !empDropdownRef.current.contains(event.target as Node)) {
        setEmpDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const selectedEmp = useMemo(
    () => employees.find((emp) => emp.id === selectedEmpId) ?? null,
    [employees, selectedEmpId],
  );

  const filteredDirectoryEmployees = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter(
      (emp) =>
        emp.user.name.toLowerCase().includes(q) ||
        emp.user.employeeId.toLowerCase().includes(q) ||
        (emp.department?.name ?? '').toLowerCase().includes(q),
    );
  }, [employees, empSearch]);
  const [loading, setLoading] = useState(true);
  const { refreshing, refresh } = useRefresh(() => loadData());
  // Faces for the holder on the phone cards: ID-card photo first, then the biometric photo.
  const idPhotos = useIdCardPhotos();
  const bioPhotos = useBiometricPhotos();
  const [busy, setBusy] = useState(false);
  const [tlEmployeeModal, setTlEmployeeModal] = useState<{
    employeeName: string;
    employeeCode: string;
    assets: AssetAssignment[];
  } | null>(null);

  const teamEmployeeGroups = useMemo(() => {
    const map = new Map<
      string,
      { key: string; employeeName: string; employeeCode: string; assets: AssetAssignment[] }
    >();
    for (const emp of employees) {
      if (emp.user?.id === user?.id) continue;
      const key = emp.user?.id || emp.user?.employeeId || emp.user?.name || emp.id;
      map.set(key, {
        key,
        employeeName: emp.user?.name || '—',
        employeeCode: emp.user?.employeeId || '',
        assets: [],
      });
    }
    for (const asset of assets) {
      const key = asset.userId || asset.employeeCode || asset.employeeName || asset.id;
      const existing =
        map.get(key) ||
        Array.from(map.values()).find(
          (g) =>
            (asset.employeeCode && g.employeeCode === asset.employeeCode) ||
            (asset.employeeName && g.employeeName === asset.employeeName),
        );
      if (existing) {
        existing.assets.push(asset);
      } else {
        map.set(key, {
          key,
          employeeName: asset.employeeName || '—',
          employeeCode: asset.employeeCode || '',
          assets: [asset],
        });
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      a.employeeName.localeCompare(b.employeeName),
    );
  }, [assets, employees, user?.id]);

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search.trim());
  const [statusFilter, setStatusFilter] = useState<'ALL' | AssetStatus>('ALL');

  const [addInventoryOpen, setAddInventoryOpen] = useState(false);
  const [assignTarget, setAssignTarget] = useState<AssetAssignment | null>(null);
  const [previewAsset, setPreviewAsset] = useState<AssetAssignment | null>(null);
  const [returnTarget, setReturnTarget] = useState<AssetAssignment | null>(null);
  const [returnStatus, setReturnStatus] = useState<AssetStatus>('AVAILABLE');
  const [returnNotes, setReturnNotes] = useState('');

  const todayDate = localDateTimeValue().slice(0, 10);
  const nowDateTime = localDateTimeValue();

  const [inventoryForm, setInventoryForm] = useState({
    assetType: 'LAPTOP' as AssetType,
    laptopBrand: '',
    model: '',
    serialNumber: '',
    chargerReceived: true,
    mouseReceived: false,
    keyboardReceived: false,
    simCardReceived: false,
    simCardNumber: '',
  });

  const [assignForm, setAssignForm] = useState({
    reportDate: todayDate,
    userId: '',
    employeeName: '',
    employeeCode: '',
    department: '',
    designation: '',
    contactNumber: '',
    collectedAt: nowDateTime,
    chargerReceived: true,
    mouseReceived: false,
    keyboardReceived: false,
    simCardReceived: false,
    simCardNumber: '',
    employeeSignature: '',
    employeeSignedDate: todayDate,
    authorizedRepresentative: '',
    authorizedSignedDate: todayDate,
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      if (!canManageAssets) {
        if (isTlPortal) {
          const [rows, empRows] = await Promise.all([
            assetsApi.getTeamAssets(),
            employeesApi.getAll().catch(() => [] as EmployeeRecord[]),
          ]);
          setAssets(rows);
          setEmployees(empRows);
        } else {
          const rows = await assetsApi.getMyAssets();
          setAssets(rows);
          setEmployees([]);
        }
        return;
      }
      const [assetRes, empRows] = await Promise.all([
        assetsApi.listPage({
          search: debouncedSearch || undefined,
          status: statusFilter === 'ALL' ? undefined : statusFilter,
          page: assetPage,
          limit: ASSET_PAGE_SIZE,
        }),
        employeesApi.getAll().catch(() => [] as EmployeeRecord[]),
      ]);
      setAssets(assetRes.data);
      setAssetTotal(assetRes.total);
      setAssetSummary(assetRes.summary);
      setEmployees(empRows);
    } catch (err) {
      notifyError(err, 'Failed to load asset inventory');
    } finally {
      setLoading(false);
    }
  }, [canManageAssets, isTlPortal, debouncedSearch, statusFilter, assetPage]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    setAssetPage(1);
  }, [debouncedSearch, statusFilter]);

  useEffect(() => {
    if (loading || !prefillAssignEmployee || !canManageAssets) return;
    const employee = prefillAssignEmployee;
    navigate(location.pathname, { replace: true, state: null });
    // The page on screen may not hold a free asset, so ask the server for one.
    void (async () => {
      const firstOf = async (status: AssetStatus) =>
        (await assetsApi.listPage({ status, page: 1, limit: 1 }).catch(() => null))?.data[0];
      const available = (await firstOf('AVAILABLE')) ?? (await firstOf('RETURNED'));
      if (available) {
        openAssignModal(available, employee);
      } else {
        notifyInfo(
          `No available assets in inventory to assign to ${employee.employeeName}. Please add a new asset first.`,
        );
        setAddInventoryOpen(true);
      }
    })();
  }, [loading, prefillAssignEmployee, canManageAssets, navigate, location.pathname]);

  const stats = useMemo(
    // HR's inventory: counted by the server over every asset, not just this page.
    () =>
      assetSummary ?? {
        total: assets.length,
        available: assets.filter((a) => a.status === 'AVAILABLE').length,
        assigned: assets.filter((a) => a.status === 'ASSIGNED').length,
        flagged: assets.filter(
          (a) => a.status === 'RETURNED' || a.status === 'DAMAGED' || a.status === 'LOST',
        ).length,
      },
    [assets, assetSummary],
  );

  const handleSelectEmployeeForAssign = (employeeRecordId: string) => {
    const emp = employees.find((e) => e.id === employeeRecordId);
    if (!emp) return;
    setAssignForm((prev) => ({
      ...prev,
      userId: emp.userId,
      employeeName: emp.user.name,
      employeeCode: emp.user.employeeId,
      department: emp.department?.name ?? 'General',
      designation: emp.jobTitle ?? emp.user.role,
      contactNumber: emp.user.phone ? toPhone10(emp.user.phone) : prev.contactNumber,
      employeeSignature: emp.user.name,
    }));
  };

  const handleAddInventorySubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await assetsApi.create({
        assetType: inventoryForm.assetType,
        laptopBrand: inventoryForm.laptopBrand,
        model: inventoryForm.model,
        serialNumber: inventoryForm.serialNumber,
        chargerReceived: inventoryForm.chargerReceived,
        mouseReceived: inventoryForm.mouseReceived,
        keyboardReceived: inventoryForm.keyboardReceived,
        simCardReceived: inventoryForm.simCardReceived,
        simCardNumber: inventoryForm.simCardNumber.trim() || undefined,
      });
      setAddInventoryOpen(false);
      setInventoryForm({
        assetType: 'LAPTOP',
        laptopBrand: '',
        model: '',
        serialNumber: '',
        chargerReceived: true,
        mouseReceived: false,
        keyboardReceived: false,
        simCardReceived: false,
        simCardNumber: '',
      });
      notifySuccess('Asset added to inventory (Unassigned).');
      await loadData();
    } catch (err) {
      notifyError(err, 'Failed to add asset to inventory');
    } finally {
      setBusy(false);
    }
  };

  const openAssignModal = (
    asset: AssetAssignment,
    prefill?: {
      userId: string;
      employeeName: string;
      employeeCode?: string;
      department?: string;
      designation?: string;
      contactNumber?: string;
    },
  ) => {
    setAssignTarget(asset);
    setAssignForm({
      reportDate: todayDate,
      userId: prefill?.userId ?? '',
      employeeName: prefill?.employeeName ?? '',
      employeeCode: prefill?.employeeCode ?? '',
      department: prefill?.department ?? '',
      designation: prefill?.designation ?? '',
      contactNumber: toPhone10(prefill?.contactNumber),
      collectedAt: localDateTimeValue(),
      chargerReceived: asset.chargerReceived,
      mouseReceived: asset.mouseReceived,
      keyboardReceived: asset.keyboardReceived,
      simCardReceived: asset.simCardReceived,
      simCardNumber: asset.simCardNumber ?? '',
      employeeSignature: prefill?.employeeName ?? '',
      employeeSignedDate: todayDate,
      authorizedRepresentative: '',
      authorizedSignedDate: todayDate,
    });
  };

  const handleAssignSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!assignTarget) return;
    if (!isPhone10(assignForm.contactNumber)) {
      notifyError('Contact number must be a 10-digit number.');
      return;
    }
    setBusy(true);
    try {
      await assetsApi.assign(assignTarget.id, {
        reportDate: assignForm.reportDate,
        userId: assignForm.userId || undefined,
        employeeName: assignForm.employeeName,
        employeeCode: assignForm.employeeCode,
        department: assignForm.department,
        designation: assignForm.designation,
        contactNumber: assignForm.contactNumber,
        collectedAt: new Date(assignForm.collectedAt).toISOString(),
        chargerReceived: assignForm.chargerReceived,
        mouseReceived: assignForm.mouseReceived,
        keyboardReceived: assignForm.keyboardReceived,
        simCardReceived: assignForm.simCardReceived,
        simCardNumber: assignForm.simCardNumber.trim() || undefined,
        employeeSignature: assignForm.employeeSignature || undefined,
        employeeSignedDate: assignForm.employeeSignedDate || undefined,
        authorizedRepresentative: assignForm.authorizedRepresentative || undefined,
        authorizedSignedDate: assignForm.authorizedSignedDate || undefined,
      });
      setAssignTarget(null);
      notifySuccess(`Assigned ${assignTarget.assetTag} to ${assignForm.employeeName}. They have been notified and can see it on their Assets page.`);
      await loadData();
    } catch (err) {
      notifyError(err, 'Failed to assign asset');
    } finally {
      setBusy(false);
    }
  };

  const handleStatusUpdate = async (e: FormEvent) => {
    e.preventDefault();
    if (!returnTarget) return;
    setBusy(true);
    try {
      await assetsApi.update(returnTarget.id, {
        status: returnStatus,
        returnedAt:
          returnStatus === 'RETURNED' || returnStatus === 'AVAILABLE'
            ? new Date().toISOString()
            : undefined,
        returnNotes: returnNotes.trim() || undefined,
      });
      setReturnTarget(null);
      setReturnNotes('');
      notifySuccess(
        returnStatus === 'AVAILABLE'
          ? 'Asset returned to Available inventory pool.'
          : `Asset status updated to ${returnStatus}.`,
      );
      await loadData();
    } catch (err) {
      notifyError(err, 'Failed to update asset status');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (asset: AssetAssignment) => {
    if (!window.confirm(`Delete asset record ${asset.assetTag} (${asset.serialNumber})?`)) return;
    setBusy(true);
    try {
      await assetsApi.remove(asset.id);
      notifySuccess('Asset record deleted.');
      await loadData();
    } catch (err) {
      notifyError(err, 'Failed to delete asset record');
    } finally {
      setBusy(false);
    }
  };

  if (!canManageAssets) {
    return (
      <div className="space-y-6 max-w-7xl mx-auto">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="p-2 rounded-lg bg-[#072b53] text-amber-400 shadow-sm">
                <Laptop className="w-5 h-5" />
              </span>
              <h1 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white">
                {isTlPortal ? 'Team Assigned Assets' : 'My Assigned Assets'}
              </h1>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {isTlPortal
                ? 'Company IT hardware and accessories currently assigned to your team members.'
                : 'Company IT hardware and accessories currently assigned to you.'}
            </p>
          </div>

          <button
            type="button"
            disabled={refreshing || loading}
            onClick={() => void refresh()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-60 self-start sm:self-auto"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing || loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
          {loading ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Loading your assigned assets...
            </div>
          ) : assets.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <Laptop className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-sm font-bold text-slate-800 dark:text-white">
                No Assets Assigned
              </div>
              <p className="text-xs text-slate-500">
                You currently do not have any company assets assigned to your account.
              </p>
            </div>
          ) : (
            isTlPortal ? (
              <div className="p-3 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                {teamEmployeeGroups.map((group) => (
                  <button
                    key={group.key}
                    type="button"
                    onClick={() => setTlEmployeeModal(group)}
                    className="text-left rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/60 hover:bg-white dark:hover:bg-slate-800/80 hover:border-amber-300 dark:hover:border-amber-700 hover:shadow-md p-4 transition-all group flex flex-col justify-between gap-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-sm text-slate-900 dark:text-white truncate group-hover:text-amber-800 dark:group-hover:text-amber-400 transition-colors">
                          {group.employeeName}
                        </div>
                        {group.employeeCode && (
                          <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                            {group.employeeCode}
                          </div>
                        )}
                      </div>
                      <div className="w-8 h-8 rounded-lg bg-amber-50 dark:bg-amber-900/30 border border-amber-200/70 dark:border-amber-800/60 flex items-center justify-center text-amber-700 dark:text-amber-400 shrink-0">
                        <Laptop className="w-4 h-4" />
                      </div>
                    </div>
                    <div className="pt-3 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-between">
                      <span className="text-[11px] font-medium text-slate-500">
                        Assets Assigned
                      </span>
                      <span className="inline-flex items-center justify-center min-w-[24px] h-6 px-2 rounded-full bg-amber-100 dark:bg-amber-900/50 text-amber-900 dark:text-amber-300 text-xs font-bold">
                        {group.assets.length}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            ) : (
            <>
            <AssignedAssetCards assets={assets} />
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/80 dark:bg-slate-900/50 border-b border-slate-200/80 dark:border-slate-800 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  <tr>
                    <th className="py-3 px-4">Asset ID</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">Brand &amp; Model</th>
                    <th className="py-3 px-4">Serial Number</th>
                    <th className="py-3 px-4">Accessories</th>
                    <th className="py-3 px-4">Assigned On</th>
                    <th className="py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {assets.map((asset) => {
                    const accessories = [
                      asset.chargerReceived && 'Charger',
                      asset.mouseReceived && 'Mouse',
                      asset.keyboardReceived && 'Keyboard',
                      asset.simCardReceived &&
                        `SIM${asset.simCardNumber ? ` (${asset.simCardNumber})` : ''}`,
                    ].filter(Boolean);
                    return (
                      <tr key={asset.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                        <td className="py-3.5 px-4 font-mono font-bold text-amber-800 whitespace-nowrap">
                          {asset.assetTag}
                        </td>
                        <td className="py-3.5 px-4 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          {asset.assetType}
                        </td>
                        <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300">
                          {[asset.laptopBrand, asset.model].filter(Boolean).join(' ') || '—'}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-slate-600 dark:text-slate-400">
                          {asset.serialNumber || '—'}
                        </td>
                        <td className="py-3.5 px-4 text-slate-600 dark:text-slate-400">
                          {accessories.length > 0 ? accessories.join(', ') : '—'}
                        </td>
                        <td className="py-3.5 px-4 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {asset.collectedAt || asset.reportDate
                            ? new Date(asset.collectedAt || asset.reportDate!).toLocaleDateString(
                                'en-IN',
                                { day: '2-digit', month: 'short', year: 'numeric' },
                              )
                            : '—'}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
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
            )
          )}
        </div>

      {tlEmployeeModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setTlEmployeeModal(null)}
        >
          <div
            className="w-full max-w-4xl rounded-t-xl sm:rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[85dvh] sm:max-h-[85vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 sm:px-6 py-3 sm:py-4 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                  {tlEmployeeModal.employeeName}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {tlEmployeeModal.employeeCode ? `${tlEmployeeModal.employeeCode} · ` : ''}
                  {tlEmployeeModal.assets.length} asset{tlEmployeeModal.assets.length === 1 ? '' : 's'} assigned
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTlEmployeeModal(null)}
                aria-label="Close"
                className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto">
              {tlEmployeeModal.assets.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No assets assigned to this employee.
                </div>
              ) : (
              <>
              <AssignedAssetCards assets={tlEmployeeModal.assets} />
              <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/80 dark:bg-slate-900/50 border-b border-slate-200/80 dark:border-slate-800 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  <tr>
                    <th className="py-3 px-4">Asset ID</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">Brand &amp; Model</th>
                    <th className="py-3 px-4">Serial Number</th>
                    <th className="py-3 px-4">Accessories</th>
                    <th className="py-3 px-4">Assigned On</th>
                    <th className="py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {tlEmployeeModal.assets.map((asset) => {
                    const accessories = [
                      asset.chargerReceived && 'Charger',
                      asset.mouseReceived && 'Mouse',
                      asset.keyboardReceived && 'Keyboard',
                      asset.simCardReceived &&
                        `SIM${asset.simCardNumber ? ` (${asset.simCardNumber})` : ''}`,
                    ].filter(Boolean);
                    return (
                      <tr key={asset.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                        <td className="py-3.5 px-4 font-mono font-bold text-amber-800 whitespace-nowrap">
                          {asset.assetTag}
                        </td>
                        <td className="py-3.5 px-4 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          {asset.assetType}
                        </td>
                        <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300">
                          {[asset.laptopBrand, asset.model].filter(Boolean).join(' ') || '—'}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-slate-600 dark:text-slate-400">
                          {asset.serialNumber || '—'}
                        </td>
                        <td className="py-3.5 px-4 text-slate-600 dark:text-slate-400">
                          {accessories.length > 0 ? accessories.join(', ') : '—'}
                        </td>
                        <td className="py-3.5 px-4 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {asset.collectedAt || asset.reportDate
                            ? new Date(asset.collectedAt || asset.reportDate!).toLocaleDateString(
                                'en-IN',
                                { day: '2-digit', month: 'short', year: 'numeric' },
                              )
                            : '—'}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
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
              )}
            </div>
            <div className="px-4 sm:px-6 py-3 sm:py-3.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-slate-200/80 dark:border-slate-800 flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setTlEmployeeModal(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      </div>
    );
  }

  // Included accessories and row actions, shared by the desktop table and the phone cards.
  const renderIncludedItems = (asset: AssetAssignment) => (
    <div className="flex flex-wrap gap-1">
      {asset.chargerReceived && (
        <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
          Charger
        </span>
      )}
      {asset.mouseReceived && (
        <span className="text-[10px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded">
          Mouse
        </span>
      )}
      {asset.keyboardReceived && (
        <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
          Keyboard
        </span>
      )}
      {asset.simCardReceived && (
        <span className="text-[10px] font-semibold text-sky-700 bg-sky-50 border border-sky-200 px-1.5 py-0.5 rounded">
          SIM{asset.simCardNumber ? ` (${asset.simCardNumber})` : ''}
        </span>
      )}
    </div>
  );

  const renderRowActions = (asset: AssetAssignment) => (
    <>
      {(asset.status === 'AVAILABLE' || asset.status === 'RETURNED') && (
        <button
          type="button"
          onClick={() => openAssignModal(asset)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#072b53] hover:bg-[#051e3b] text-white text-[11px] font-semibold"
        >
          <UserPlus className="w-3.5 h-3.5" />
          Assign
        </button>
      )}
      {asset.employeeName && (
        <button
          type="button"
          onClick={() => setPreviewAsset(asset)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
        >
          <Eye className="w-3.5 h-3.5" />
          Report
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          setReturnTarget(asset);
          setReturnStatus(asset.status === 'ASSIGNED' ? 'AVAILABLE' : asset.status);
          setReturnNotes(asset.returnNotes ?? '');
        }}
        className="px-2.5 py-1 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
      >
        Status
      </button>
      <button
        type="button"
        onClick={() => void handleDelete(asset)}
        className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 inline-flex items-center"
        title="Delete"
        aria-label="Delete asset"
      >
        <Trash2 className="w-3.5 h-3.5" />
      </button>
    </>
  );

  return (
    <div className="space-y-4 sm:space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <span className="shrink-0 p-2 rounded-lg bg-[#072b53] text-amber-400 shadow-sm">
              <Laptop className="w-5 h-5" />
            </span>
            <h1 className="text-lg sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white">
              Asset Inventory &amp; Collection Reports
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Track all company assets (Assigned &amp; Unassigned), assign hardware to employees, and generate Laptop Collection Reports.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={refreshing || loading}
            onClick={() => void refresh()}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing || loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setAddInventoryOpen(true)}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#072b53] hover:bg-[#0a3869] text-white text-xs font-bold shadow-sm cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4 text-amber-400" />
            Add Asset to Inventory
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-3.5 sm:p-5 shadow-xs">
          <div className="flex items-start justify-between gap-2 text-[11px] sm:text-xs text-slate-500 font-semibold">
            <span className="leading-tight">Total Inventory</span>
            <Laptop className="w-4 h-4 shrink-0 text-slate-400" />
          </div>
          <div className="text-2xl font-extrabold text-slate-900 dark:text-white mt-2">
            <CountUp value={stats.total} />
          </div>
        </div>
        <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-3.5 sm:p-5 shadow-xs">
          <div className="flex items-start justify-between gap-2 text-[11px] sm:text-xs text-slate-500 font-semibold">
            <span className="leading-tight">Available (Unassigned)</span>
            <PackageCheck className="w-4 h-4 shrink-0 text-emerald-500" />
          </div>
          <div className="text-2xl font-extrabold text-emerald-700 mt-2"><CountUp value={stats.available} /></div>
        </div>
        <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-3.5 sm:p-5 shadow-xs">
          <div className="flex items-start justify-between gap-2 text-[11px] sm:text-xs text-slate-500 font-semibold">
            <span className="leading-tight">Assigned to Employees</span>
            <CheckCircle2 className="w-4 h-4 shrink-0 text-indigo-500" />
          </div>
          <div className="text-2xl font-extrabold text-indigo-700 mt-2"><CountUp value={stats.assigned} /></div>
        </div>
        <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-3.5 sm:p-5 shadow-xs">
          <div className="flex items-start justify-between gap-2 text-[11px] sm:text-xs text-slate-500 font-semibold">
            <span className="leading-tight">Returned / Dam. / Lost</span>
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-500" />
          </div>
          <div className="text-2xl font-extrabold text-rose-600 mt-2"><CountUp value={stats.flagged} /></div>
        </div>
      </div>

      {/* Filters & Table */}
      <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
        <div className="p-3 sm:p-4 border-b border-slate-200/80 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="relative flex-1 lg:max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search asset tag, brand, model, serial, employee..."
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          {/* Status chips scroll sideways on phones instead of wrapping into three rows */}
          <div className="flex items-center gap-1.5 overflow-x-auto -mx-3 px-3 sm:mx-0 sm:px-0 sm:flex-wrap pb-0.5">
            {(['ALL', 'AVAILABLE', 'ASSIGNED', 'RETURNED', 'DAMAGED', 'LOST'] as const).map(
              (st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`shrink-0 whitespace-nowrap px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                    statusFilter === st
                      ? 'bg-[#072b53] text-white border-[#072b53]'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {st === 'AVAILABLE' ? 'UNASSIGNED' : st}
                </button>
              ),
            )}
          </div>
        </div>

        {/* Phones: one card per asset */}
        <div className="md:hidden p-2 space-y-2.5 bg-slate-50/70 dark:bg-slate-950/40">
          {loading ? (
            Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] shadow-xs overflow-hidden p-3 space-y-2 animate-pulse">
                <div className="h-3 w-1/3 rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-3 w-2/3 rounded bg-slate-100 dark:bg-slate-800/60" />
                <div className="h-3 w-1/2 rounded bg-slate-100 dark:bg-slate-800/60" />
              </div>
            ))
          ) : assets.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">No assets found in inventory.</div>
          ) : (
            assets.map((asset) => (
              // Phone card, kept compact: name + status, tag/serial on one line, inline
              // accessories, the holder in one row, then the actions.
              <div key={asset.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] shadow-xs text-xs p-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="shrink-0 text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                        {asset.assetType.replace(/_/g, ' ')}
                      </span>
                      <span className="font-semibold text-slate-900 dark:text-white truncate">
                        {[asset.laptopBrand, asset.model].filter(Boolean).join(' ') || 'Asset'}
                      </span>
                    </div>
                    <div className="mt-0.5 font-mono text-[10.5px] text-slate-500 truncate">
                      {asset.assetTag}
                      {asset.serialNumber && <> &middot; S/N {asset.serialNumber}</>}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 text-[9px] font-bold px-2 py-0.5 rounded-full border ${statusBadge(asset.status)}`}
                  >
                    {asset.status === 'AVAILABLE' ? 'UNASSIGNED' : asset.status}
                  </span>
                </div>

                {(asset.chargerReceived || asset.mouseReceived || asset.keyboardReceived || asset.simCardReceived) && (
                  <div className="flex items-center gap-1.5">
                    <span className="shrink-0 text-[9px] font-bold uppercase text-slate-400">Includes</span>
                    {renderIncludedItems(asset)}
                  </div>
                )}

                <div className="flex items-center gap-2 rounded-lg bg-slate-50 dark:bg-slate-900/60 px-2 py-1.5">
                  {asset.employeeName ? (
                    <>
                      <PersonPhoto
                        name={asset.employeeName}
                        sources={[
                          asset.userId ? idPhotos.get(asset.userId) : null,
                          asset.userId ? bioPhotos.get(asset.userId) : null,
                        ]}
                        className="shrink-0 w-8 h-8 rounded-full object-cover ring-1 ring-slate-200 dark:ring-slate-700 text-[10px]"
                        initialsClassName="bg-[#072b53] text-white font-bold"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-semibold text-slate-900 dark:text-white truncate">{asset.employeeName}</span>
                          <span className="shrink-0 font-mono text-[9.5px] text-slate-500">{asset.employeeCode}</span>
                        </div>
                        <div className="text-[10.5px] text-slate-500 truncate">
                          {[asset.department, asset.designation].filter(Boolean).join(' • ')}
                        </div>
                      </div>
                    </>
                  ) : (
                    <span className="text-[11px] italic text-slate-400 py-1">Unassigned (in stock)</span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">{renderRowActions(asset)}</div>
              </div>
            ))
          )}
        </div>

        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50/80 dark:bg-slate-900/50 border-b border-slate-200/80 dark:border-slate-800 text-[11px] font-bold text-slate-500 uppercase">
                <th className="py-3 px-4">Asset Tag</th>
                <th className="py-3 px-4">Asset &amp; Serial</th>
                <th className="py-3 px-4">Included Items</th>
                <th className="py-3 px-4">Assigned To</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {loading ? (
                <TableSkeleton rows={6} cols={6} />
              ) : assets.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">
                    No assets found in inventory.
                  </td>
                </tr>
              ) : (
                assets.map((asset) => (
                  <tr key={asset.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 font-mono font-bold text-slate-800 dark:text-slate-200">
                      {asset.assetTag}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 mr-1.5">
                          {asset.assetType.replace(/_/g, ' ')}
                        </span>
                        {asset.laptopBrand} {asset.model}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">
                        S/N: {asset.serialNumber}
                      </div>
                    </td>
                    <td className="py-3 px-4">{renderIncludedItems(asset)}</td>
                    <td className="py-3 px-4">
                      {asset.employeeName ? (
                        <>
                          <div className="font-bold text-slate-900 dark:text-white">
                            {asset.employeeName}{' '}
                            <span className="font-mono text-[10px] text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded ml-1">
                              {asset.employeeCode}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {asset.department} &bull; {asset.designation}
                          </div>
                        </>
                      ) : (
                        <span className="text-[11px] italic text-slate-400">
                          Unassigned (In Stock)
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${statusBadge(
                          asset.status,
                        )}`}
                      >
                        {asset.status === 'AVAILABLE' ? 'UNASSIGNED' : asset.status}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center justify-end gap-1.5">{renderRowActions(asset)}</div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {!loading && (
          <Pagination
            total={assetTotal}
            page={assetPage}
            pageSize={ASSET_PAGE_SIZE}
            onPageChange={setAssetPage}
          />
        )}
      </div>

      {/* Add Asset to Inventory Modal (Unassigned) */}
      {addInventoryOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div className="bg-white dark:bg-[#0f172a] sm:rounded-lg border-0 sm:border border-slate-200 shadow-xl w-full max-w-xl overflow-hidden flex flex-col h-dvh sm:h-auto sm:max-h-[92vh]">
            <div className="px-4 sm:px-6 py-3 sm:py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Add Asset to Company Inventory
                </h2>
                <p className="text-[11px] text-slate-500">
                  Registers hardware as Unassigned (Available) so you can assign it anytime.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddInventoryOpen(false)}
                aria-label="Close"
                className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleAddInventorySubmit(e)} className="flex-1 overflow-y-auto p-4 sm:p-6 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Asset Type *</label>
                  <select
                    value={inventoryForm.assetType}
                    onChange={(e) =>
                      setInventoryForm({ ...inventoryForm, assetType: e.target.value as AssetType })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  >
                    <option value="LAPTOP">Laptop</option>
                    <option value="MOUSE">Mouse</option>
                    <option value="KEYBOARD">Keyboard</option>
                    <option value="SIM_CARD">SIM Card</option>
                    <option value="OTHER">Other</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">
                    Brand / Carrier *
                  </label>
                  <input
                    required
                    placeholder="Dell / Apple / Logitech / Airtel"
                    value={inventoryForm.laptopBrand}
                    onChange={(e) =>
                      setInventoryForm({ ...inventoryForm, laptopBrand: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Model *</label>
                  <input
                    required
                    placeholder="Latitude 5440 / MX Master"
                    value={inventoryForm.model}
                    onChange={(e) => setInventoryForm({ ...inventoryForm, model: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Serial Number *</label>
                  <input
                    required
                    value={inventoryForm.serialNumber}
                    onChange={(e) =>
                      setInventoryForm({ ...inventoryForm, serialNumber: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                <div className="font-semibold text-slate-700">Included Accessories</div>
                <div className="flex flex-wrap gap-4">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={inventoryForm.chargerReceived}
                      onChange={(e) =>
                        setInventoryForm({ ...inventoryForm, chargerReceived: e.target.checked })
                      }
                    />
                    <span>Charger</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={inventoryForm.mouseReceived}
                      onChange={(e) =>
                        setInventoryForm({ ...inventoryForm, mouseReceived: e.target.checked })
                      }
                    />
                    <span>Mouse</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={inventoryForm.keyboardReceived}
                      onChange={(e) =>
                        setInventoryForm({ ...inventoryForm, keyboardReceived: e.target.checked })
                      }
                    />
                    <span>Keyboard</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={inventoryForm.simCardReceived}
                      onChange={(e) =>
                        setInventoryForm({ ...inventoryForm, simCardReceived: e.target.checked })
                      }
                    />
                    <span>SIM Card</span>
                  </label>
                </div>
                {(inventoryForm.simCardReceived || inventoryForm.assetType === 'SIM_CARD') && (
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">
                      SIM Card / Mobile Number
                    </label>
                    <input
                      placeholder="+91 98450 11212"
                      value={inventoryForm.simCardNumber}
                      onChange={(e) =>
                        setInventoryForm({ ...inventoryForm, simCardNumber: e.target.value })
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    />
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddInventoryOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-[#072b53] hover:bg-[#051e3b] text-white text-xs font-semibold disabled:opacity-50"
                >
                  {busy ? 'Saving...' : 'Add to Inventory'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Assign Inventory Asset Modal */}
      {assignTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div className="bg-white dark:bg-[#0f172a] sm:rounded-lg border-0 sm:border border-slate-200 shadow-xl w-full max-w-3xl h-dvh sm:h-auto sm:max-h-[92vh] overflow-y-auto">
            <div className="px-4 sm:px-6 py-3 sm:py-4 border-b border-slate-200 flex items-center justify-between gap-3 sticky top-0 bg-white dark:bg-[#0f172a] z-10">
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white break-words">
                  Assign Asset &bull; {assignTarget.assetTag} ({assignTarget.laptopBrand}{' '}
                  {assignTarget.model})
                </h2>
                <p className="text-[11px] text-slate-500 break-words">
                  S/N: {assignTarget.serialNumber}
                  <span className="hidden sm:inline"> &bull; Generates the Laptop Collection Report</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssignTarget(null)}
                aria-label="Close"
                className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleAssignSubmit(e)} className="p-4 sm:p-6 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-5 text-xs">
              {employees.length > 0 && (
                <div ref={empDropdownRef} className="relative p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Select Employee from Directory
                  </label>
                  <button
                    type="button"
                    onClick={() => setEmpDropdownOpen((o) => !o)}
                    className="w-full flex items-center justify-between gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-left text-xs shadow-2xs transition hover:border-slate-400 focus:border-slate-900 focus:outline-none"
                  >
                    {selectedEmp ? (
                      <span className="flex items-center gap-2.5 min-w-0">
                        <PersonPhoto
                          name={selectedEmp.user.name}
                          sources={[selectedEmp.photoUrl, biometricPhotoFor(selectedEmp.user)]}
                          className="h-6 w-6 shrink-0 rounded-full text-[10px]"
                          initialsClassName="bg-slate-900 text-white font-bold"
                        />
                        <span className="truncate font-semibold text-slate-800">
                          {selectedEmp.user.name}
                        </span>
                        <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                          {selectedEmp.user.employeeId}
                        </span>
                        <span className="truncate text-slate-400">
                          {selectedEmp.department?.name ?? 'General'}
                        </span>
                      </span>
                    ) : (
                      <span className="text-slate-400">-- Select Employee to Auto-Fill --</span>
                    )}
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${empDropdownOpen ? 'rotate-180' : ''}`}
                    />
                  </button>

                  {empDropdownOpen && (
                    <div className="absolute left-3.5 right-3.5 top-full z-30 mt-1.5 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
                      <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-2">
                        <Search className="h-3.5 w-3.5 text-slate-400" />
                        <input
                          type="text"
                          value={empSearch}
                          onChange={(e) => setEmpSearch(e.target.value)}
                          placeholder="Search by name, ID, or department..."
                          className="w-full bg-transparent text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none"
                          autoFocus
                        />
                        {empSearch && (
                          <button
                            type="button"
                            onClick={() => setEmpSearch('')}
                            className="text-slate-400 hover:text-slate-600"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                      <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
                        {filteredDirectoryEmployees.length === 0 ? (
                          <div className="px-3 py-4 text-center text-slate-400">
                            No matching employees found
                          </div>
                        ) : (
                          filteredDirectoryEmployees.map((emp) => {
                            const isSelected = emp.id === selectedEmpId;
                            return (
                              <button
                                key={emp.id}
                                type="button"
                                onClick={() => {
                                  setSelectedEmpId(emp.id);
                                  handleSelectEmployeeForAssign(emp.id);
                                  setEmpDropdownOpen(false);
                                  setEmpSearch('');
                                }}
                                className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left transition hover:bg-slate-50 ${
                                  isSelected ? 'bg-slate-50' : ''
                                }`}
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <PersonPhoto
                                    name={emp.user.name}
                                    sources={[emp.photoUrl, biometricPhotoFor(emp.user)]}
                                    className="h-7 w-7 shrink-0 rounded-full text-[10px]"
                                    initialsClassName="bg-slate-100 text-slate-700 font-bold"
                                  />
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5">
                                      <span className="truncate font-semibold text-slate-800">
                                        {emp.user.name}
                                      </span>
                                      <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                                        {emp.user.employeeId}
                                      </span>
                                    </div>
                                    <div className="truncate text-[11px] text-slate-500">
                                      {emp.department?.name ?? 'General'}
                                    </div>
                                  </div>
                                </div>
                                {isSelected && <Check className="h-4 w-4 shrink-0 text-emerald-600" />}
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Report Date *</label>
                  <input
                    type="date"
                    required
                    value={assignForm.reportDate}
                    onChange={(e) => setAssignForm({ ...assignForm, reportDate: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Employee Name *</label>
                  <input
                    required
                    value={assignForm.employeeName}
                    onChange={(e) =>
                      setAssignForm({ ...assignForm, employeeName: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Employee ID *</label>
                  <input
                    required
                    value={assignForm.employeeCode}
                    onChange={(e) =>
                      setAssignForm({ ...assignForm, employeeCode: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Department *</label>
                  <input
                    required
                    value={assignForm.department}
                    onChange={(e) => setAssignForm({ ...assignForm, department: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Designation *</label>
                  <input
                    required
                    value={assignForm.designation}
                    onChange={(e) => setAssignForm({ ...assignForm, designation: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Contact Number *</label>
                  <input
                    required
                    {...phoneInputProps}
                    value={assignForm.contactNumber}
                    onChange={(e) =>
                      setAssignForm({ ...assignForm, contactNumber: toPhone10(e.target.value) })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div className="sm:col-span-2 lg:col-span-3">
                  <label className="block font-semibold text-slate-600 mb-1">
                    Date &amp; Time of Collection *
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={assignForm.collectedAt}
                    onChange={(e) => setAssignForm({ ...assignForm, collectedAt: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">
                    Employee Signature
                  </label>
                  <input
                    value={assignForm.employeeSignature}
                    onChange={(e) =>
                      setAssignForm({ ...assignForm, employeeSignature: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">
                    Employee Signature Date
                  </label>
                  <input
                    type="date"
                    min={assignForm.reportDate || undefined}
                    value={assignForm.employeeSignedDate}
                    onChange={(e) =>
                      setAssignForm({ ...assignForm, employeeSignedDate: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">
                    Authorized Representative
                  </label>
                  <input
                    value={assignForm.authorizedRepresentative}
                    onChange={(e) =>
                      setAssignForm({ ...assignForm, authorizedRepresentative: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">
                    Authorized Date
                  </label>
                  <input
                    type="date"
                    min={assignForm.reportDate || undefined}
                    value={assignForm.authorizedSignedDate}
                    onChange={(e) =>
                      setAssignForm({ ...assignForm, authorizedSignedDate: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAssignTarget(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-[#072b53] hover:bg-[#051e3b] text-white text-xs font-semibold disabled:opacity-50"
                >
                  {busy ? 'Assigning...' : 'Assign Asset'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Update Return / Status Modal */}
      {returnTarget && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div className="bg-white dark:bg-[#0f172a] rounded-t-xl sm:rounded-lg border border-slate-200 shadow-xl w-full max-w-md overflow-hidden max-h-[92dvh] overflow-y-auto">
            <div className="px-4 sm:px-6 py-3 sm:py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white min-w-0 break-words">
                Update Asset Status &bull; {returnTarget.assetTag}
              </h2>
              <button
                type="button"
                onClick={() => setReturnTarget(null)}
                aria-label="Close"
                className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleStatusUpdate(e)} className="p-4 sm:p-6 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Status</label>
                <select
                  value={returnStatus}
                  onChange={(e) => setReturnStatus(e.target.value as AssetStatus)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="AVAILABLE">UNASSIGNED (Return to Available Pool)</option>
                  <option value="RETURNED">RETURNED</option>
                  <option value="ASSIGNED">ASSIGNED</option>
                  <option value="DAMAGED">DAMAGED</option>
                  <option value="LOST">LOST</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">
                  Return / Condition Notes
                </label>
                <textarea
                  rows={3}
                  value={returnNotes}
                  onChange={(e) => setReturnNotes(e.target.value)}
                  placeholder="Condition details, charger returned, etc."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReturnTarget(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-[#072b53] hover:bg-[#051e3b] text-white text-xs font-semibold disabled:opacity-50"
                >
                  Save Status
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable Report Preview Modal */}
      {previewAsset && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div className="bg-white sm:rounded-lg border-0 sm:border border-slate-200 shadow-xl w-full max-w-4xl h-dvh sm:h-[90vh] flex flex-col overflow-hidden text-slate-900">
            <div className="px-4 sm:px-6 py-3 sm:py-3.5 bg-[#072b53] text-white flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h2 className="text-sm font-bold truncate">
                  <span className="hidden sm:inline">Collection Report &mdash; </span>
                  {previewAsset.employeeName}
                </h2>
                <p className="text-[11px] text-slate-200 truncate">
                  {previewAsset.assetTag} &bull; {previewAsset.laptopBrand} {previewAsset.model}
                </p>
              </div>
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                <button
                  type="button"
                  aria-label="Download"
                  onClick={() => {
                    downloadAssetReportFile(previewAsset);
                    notifySuccess(`Downloaded report ${previewAsset.assetTag}`);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 sm:py-1 rounded bg-white/15 hover:bg-white/25 text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Download</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const frame = document.getElementById(
                      'asset-report-frame',
                    ) as HTMLIFrameElement | null;
                    frame?.contentWindow?.print();
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 sm:py-1 rounded bg-white/15 hover:bg-white/25 text-xs font-semibold"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Print</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewAsset(null)}
                  aria-label="Close"
                  className="p-1.5 rounded hover:bg-white/15"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <iframe
              id="asset-report-frame"
              title="Laptop Collection Report Preview"
              srcDoc={buildAssetReportHtml(previewAsset)}
              className="w-full flex-1 border-0 bg-[#e5e7eb]"
            />
          </div>
        </div>
      )}
    </div>
  );
}
