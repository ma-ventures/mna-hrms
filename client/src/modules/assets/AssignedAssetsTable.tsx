import { DataTable, FROM_MEDIUM, FROM_WIDE } from '../../components/ui/DataTable';
import { CardId, ListCard } from '../../components/ui/ListCard';
import type { AssetAssignment } from './types';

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

const modelText = (asset: AssetAssignment) => [asset.laptopBrand, asset.model].filter(Boolean).join(' ');
const typeText = (asset: AssetAssignment) => asset.assetType.replace(/_/g, ' ');

const renderStatus = (a: AssetAssignment) => (
  <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
    {a.status}
  </span>
);

/** The assets a person holds: "My assets", a team member's assets, and the employee profile. */
export function AssignedAssetsTable({ assets, loading = false }: { assets: AssetAssignment[]; loading?: boolean }) {
  return (
    <DataTable
      label="Assigned assets"
      rows={assets}
      rowKey={(a) => a.id}
      loading={loading}
      skeletonRows={4}
      empty="No assets assigned."
      renderCard={(a) => (
        <ListCard
          title={modelText(a) || typeText(a)}
          tags={
            <>
              <CardId>{a.assetTag}</CardId>
              {modelText(a) && <span className="text-[10px] font-semibold">{typeText(a)}</span>}
            </>
          }
          aside={renderStatus(a)}
          fields={[
            { label: 'Serial number', value: a.serialNumber || '—' },
            { label: 'Accessories', value: accessoriesText(a) },
            { label: 'Assigned on', value: assignedOnText(a) },
          ]}
        />
      )}
      columns={[
        {
          key: 'asset',
          header: 'Asset',
          className: 'px-4',
          cell: (a) => (
            <div className="min-w-0">
              <div className="font-mono font-bold text-amber-800 dark:text-amber-400 break-all">{a.assetTag}</div>
              <div className="font-semibold text-slate-800 dark:text-slate-200 break-words">
                {typeText(a)}
              </div>
              <div className="@5xl:hidden text-[11px] text-slate-500 break-words">{accessoriesText(a)}</div>
            </div>
          ),
        },
        {
          key: 'model',
          header: <>Brand &amp; Model</>,
          className: `${FROM_MEDIUM} px-3 text-slate-700 dark:text-slate-300 break-words`,
          cell: (a) => modelText(a) || '—',
        },
        {
          key: 'serial',
          header: 'Serial Number',
          className: `${FROM_MEDIUM} px-3 text-slate-600 dark:text-slate-400`,
          cell: (a) => <span className="font-mono break-all">{a.serialNumber || '—'}</span>,
        },
        {
          key: 'accessories',
          header: 'Accessories',
          className: `${FROM_WIDE} px-3 text-slate-600 dark:text-slate-400`,
          cell: accessoriesText,
        },
        {
          key: 'assignedOn',
          header: 'Assigned On',
          className: `${FROM_MEDIUM} px-3 w-32 text-slate-600 dark:text-slate-400 whitespace-nowrap`,
          cell: assignedOnText,
        },
        {
          key: 'status',
          header: 'Status',
          className: 'pl-1 pr-3 w-28',
          cell: renderStatus,
        },
      ]}
    />
  );
}
