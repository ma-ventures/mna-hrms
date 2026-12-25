import { useCallback, useEffect, useState } from 'react';
import { Fingerprint, RefreshCw } from 'lucide-react';
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog';
import { notifyError, notifyInfo, notifySuccess } from '../../../services/toast';
import { attendanceApi } from '../attendance.api';
import type { BiometricAgentStatus, BiometricSyncSummary } from '../types';

const POLL_MS = 30_000;

function timeLabel(iso?: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true });
}

function describe(s: BiometricSyncSummary): string {
  if (!s.ok) return `Sync failed: ${s.error ?? 'unknown error'}`;
  if (s.skippedNoChanges) return 'No new punches since the last sync.';
  const parts = [`${s.upserted ?? 0} attendance record(s) updated`];
  if (s.unmatchedEnrollNos?.length) parts.push(`${s.unmatchedEnrollNos.length} device user(s) not in HRMS`);
  return parts.join(' · ');
}

/**
 * HR control for the biometric sync: shows whether the Windows node is
 * online and when it last synced, and lets HR pull new punches on demand.
 * The node also syncs by itself every 15 minutes (on the quarter hour).
 */
export function BiometricSyncPanel({ onSynced }: { onSynced?: () => void }) {
  const [status, setStatus] = useState<BiometricAgentStatus | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [confirmFull, setConfirmFull] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setStatus(await attendanceApi.getBiometricStatus());
    } catch {
      setStatus(null);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [refresh]);

  const runSync = async (force: boolean) => {
    setSyncing(true);
    notifyInfo(force ? 'Resending all machine punches since the 1st of last month…' : 'Fetching new punches from the office biometrics machine…');
    try {
      const { summary, status: next } = await attendanceApi.syncBiometric(force);
      setStatus(next);
      if (summary.ok) {
        notifySuccess(describe(summary));
        if (!summary.skippedNoChanges) onSynced?.();
      } else {
        notifyError(describe(summary));
      }
    } catch (err) {
      notifyError(err, 'Could not reach the office biometrics machine.');
      void refresh();
    } finally {
      setSyncing(false);
    }
  };

  const online = !!status?.online;
  const last = status?.lastSync;
  const busy = syncing || !!status?.syncInProgress;

  return (
    // `contents`: the pieces join the page's button grid, so they line up with its other buttons.
    <div className="contents">
      <span
        title={[
          status?.agent
            ? `${status.agent.hostname ?? status.agent.agentId} · seen ${timeLabel(status.agent.lastSeenAt)}`
            : 'The office biometrics machine is not connected to HRMS',
          last && `Last synced ${timeLabel(last.finishedAt)}: ${describe(last)}`,
        ]
          .filter(Boolean)
          .join('\n')}
        role="status"
        className={`inline-flex h-9 items-center gap-1.5 px-3 rounded-lg border text-xs font-semibold whitespace-nowrap ${
          online
            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30'
            : 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/30'
        }`}
      >
        <span className={`h-2 w-2 rounded-full ${online ? 'bg-emerald-500' : 'bg-rose-500'}`} />
        Biometric sync {online ? 'online' : 'offline'}
      </span>

      {last && (
        <span className="hidden min-[1800px]:inline text-[11px] text-slate-500 dark:text-slate-400" title={describe(last)}>
          Last synced {timeLabel(last.finishedAt)}
          {last.ok ? (last.skippedNoChanges ? ' · no new punches' : ` · ${last.upserted ?? 0} updated`) : ' · failed'}
        </span>
      )}

      {/* Offline: nothing to sync from, so the buttons are not shown at all. */}
      {online && (
      <>
      <button
        type="button"
        disabled={busy}
        onClick={() => void runSync(false)}
        title="Fetch new punches from the office biometrics machine now"
        className="inline-flex h-9 items-center justify-center gap-1.5 px-2 sm:px-3.5 rounded-lg bg-[#072b53] hover:bg-[#0a3869] text-white text-xs font-bold shadow-sm cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {busy ? <RefreshCw size={14} className="animate-spin" /> : <Fingerprint size={14} />}
        {busy ? 'Syncing…' : 'Sync machine'}
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => setConfirmFull(true)}
        title="Re-upload everything since the 1st of last month (use after adding a missing employee)"
        className="inline-flex h-9 items-center justify-center px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
      >
        Resync all
      </button>
      </>
      )}

      <ConfirmDialog
        isOpen={confirmFull}
        title="Resync all machine punches?"
        message="This sends every machine punch again from the 1st of last month, including days that did not change. Use it after adding or linking an employee who was missing."
        confirmLabel="Resync all"
        tone="primary"
        onConfirm={() => {
          setConfirmFull(false);
          void runSync(true);
        }}
        onCancel={() => setConfirmFull(false)}
      />
    </div>
  );
}
