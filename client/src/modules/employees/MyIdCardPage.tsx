import { useCallback, useEffect, useState } from 'react';
import { useRefresh } from '../../components/ui/useRefresh';
import { CreditCard, RefreshCw } from 'lucide-react';
import { notifyError } from '../../services/toast';
import { employeesApi } from './employees.api';
import { EmployeeIdCardStudio } from './EmployeeIdCardStudio';
import type { EmployeeQrBadge, EmployeeRecord } from './types';

export function MyIdCardPage() {
  const [employee, setEmployee] = useState<EmployeeRecord | null>(null);
  const [qrBadge, setQrBadge] = useState<EmployeeQrBadge | null>(null);
  const [loading, setLoading] = useState(true);
  const { refreshing, refresh } = useRefresh(() => loadMyCard());

  const loadMyCard = useCallback(async () => {
    setLoading(true);
    try {
      const profile = await employeesApi.getMyProfile();
      setEmployee(profile);
      const badge = await employeesApi.getQrBadge(profile.id).catch(() => null);
      setQrBadge(badge);
    } catch (err) {
      notifyError(err, 'Failed to load your ID card');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMyCard();
  }, [loadMyCard]);

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-lg bg-[#072b53] text-amber-400 shadow-sm">
              <CreditCard className="w-5 h-5" />
            </span>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white">
              My Digital &amp; Physical ID Card
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Show the digital card on your phone, or print the physical card. Wrong details? Ask HR to update your profile.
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

      {loading ? (
        <div className="p-12 text-center text-xs text-slate-500">Loading your ID card...</div>
      ) : !employee ? (
        <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-10 text-center text-xs text-slate-500">
          Employee profile not found for this account.
        </div>
      ) : (
        <EmployeeIdCardStudio
          employee={employee}
          qrBadge={qrBadge}
          canEditPhoto={false}
          onPhotoUpdated={(updated) => setEmployee(updated)}
        />
      )}
    </div>
  );
}
