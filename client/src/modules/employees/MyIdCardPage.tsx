import { useCallback, useEffect, useState } from 'react';
import { useRefresh } from '../../components/ui/useRefresh';
import { RefreshButton } from '../../components/ui/RefreshButton';
import { FILL_CARD, PAGE_FILL } from '../../components/ui/tableLayout';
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

  const refreshButton = <RefreshButton onClick={() => void refresh()} busy={refreshing || loading} />;

  return (
    <div className={PAGE_FILL}>
      {/* The top bar names the page, so the card starts right away. */}
      <h1 className="sr-only">My ID Card</h1>

      {employee ? (
        // Stays on screen during a refresh, so the chosen card side is kept.
        <EmployeeIdCardStudio
          employee={employee}
          qrBadge={qrBadge}
          canEditPhoto={false}
          onPhotoUpdated={(updated) => setEmployee(updated)}
          fullPage
          toolbarEnd={refreshButton}
        />
      ) : (
        <div className={FILL_CARD}>
          <div className="shrink-0 flex justify-end p-2 sm:p-3 border-b border-slate-200/80 dark:border-slate-800">
            {refreshButton}
          </div>
          <div className="p-10 text-center text-xs text-slate-500">
            {loading ? 'Loading your ID card...' : 'Employee profile not found for this account.'}
          </div>
        </div>
      )}
    </div>
  );
}
