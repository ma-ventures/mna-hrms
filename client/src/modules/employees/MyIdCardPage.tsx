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
      ) : loading ? (
        // A card-shaped skeleton while it loads, in place of the old loading text.
        <div className={FILL_CARD} aria-busy="true" aria-label="Loading your ID card">
          <div className="shrink-0 flex justify-end p-2 sm:p-3 border-b border-slate-200/80 dark:border-slate-800">
            {refreshButton}
          </div>
          <div className="flex-1 min-h-0 flex items-center justify-center p-4 sm:p-6">
            <div className="w-full max-w-5xl mx-auto flex flex-col lg:flex-row lg:items-center gap-6 sm:gap-8">
              {/* The CR80 card (85.6 × 54 mm) */}
              <div className="w-full max-w-sm mx-auto lg:mx-0">
                <div className="aspect-[85.6/54] w-full rounded-2xl skeleton-shimmer" />
                <div className="mt-3 flex justify-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full skeleton-shimmer" />
                  <span className="h-2.5 w-2.5 rounded-full skeleton-shimmer" />
                </div>
              </div>
              {/* The notes beside it (shown from lg up, like the real layout) */}
              <div className="hidden lg:block flex-1 space-y-3">
                <div className="h-28 w-full rounded-lg skeleton-shimmer" />
                <div className="h-4 w-3/4 rounded skeleton-shimmer" />
                <div className="h-4 w-1/2 rounded skeleton-shimmer" />
                <div className="h-4 w-2/3 rounded skeleton-shimmer" />
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className={FILL_CARD}>
          <div className="shrink-0 flex justify-end p-2 sm:p-3 border-b border-slate-200/80 dark:border-slate-800">
            {refreshButton}
          </div>
          <div className="p-10 text-center text-xs text-slate-500">
            Employee profile not found for this account.
          </div>
        </div>
      )}
    </div>
  );
}
