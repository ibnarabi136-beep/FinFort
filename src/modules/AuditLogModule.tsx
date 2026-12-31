import React, { useEffect, useMemo, useState } from 'react';
import { Search, RefreshCw } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { AppSettings, AuditLogEntry, CurrencyCode } from '../../lib/types.ts';
import { cn } from '../lib/utils.ts';
import {
  ExportToolbar,
  PrintBrandHeader,
  PrintSignatureFooter,
  triggerPrintWithPageSetup,
} from '../components/PrintHeaderFooter.tsx';
import { exportRowsToCsv, exportRowsToExcel } from '../lib/export.ts';

interface AuditLogModuleProps {
  currency: CurrencyCode;
  settings: AppSettings;
  refreshTick: number;
}

export const AuditLogModule: React.FC<AuditLogModuleProps> = ({
  currency,
  settings,
  refreshTick,
}) => {
  const [entries, setEntries] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [actionFilter, setActionFilter] = useState<'ALL' | 'Added' | 'Edited' | 'Deleted'>('ALL');

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ entries: AuditLogEntry[] }>('/api/audit');
      setEntries(res.entries);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [refreshTick]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries.filter((e) => {
      if (actionFilter !== 'ALL' && e.action !== actionFilter) return false;
      if (!q) return true;
      return `${e.timestamp} ${e.module} ${e.action} ${e.summary} ${e.previousValue} ${e.newValue}`
        .toLowerCase()
        .includes(q);
    });
  }, [entries, searchQuery, actionFilter]);

  const handleExport = (type: 'csv' | 'excel') => {
    const headers = ['Timestamp', 'Module / Tab', 'Action', 'Record Summary', 'Previous Value', 'New Value'];
    const rows = filtered.map((e) => [e.timestamp, e.module, e.action, e.summary, e.previousValue, e.newValue]);
    type === 'csv' ? exportRowsToCsv('FinFort_Audit_Log', headers, rows) : exportRowsToExcel('FinFort_Audit_Log', headers, rows);
  };

  return (
    <div className="print-expand space-y-4">
      <PrintBrandHeader
        settings={settings}
        reportTitle="Audit Log (Audit_Log)"
        filterMeta={actionFilter === 'ALL' ? `${filtered.length} events` : `Action: ${actionFilter} (${filtered.length})`}
        currency={currency}
      />

      <div className="no-print flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Audit Log
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Automatic record of every Create, Edit, and Delete across all FinFort modules
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
          <ExportToolbar
            onPrint={() => triggerPrintWithPageSetup(settings)}
            onExportCsv={() => handleExport('csv')}
            onExportExcel={() => handleExport('excel')}
          />
        </div>
      </div>

      <div className="no-print flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Search module, summary, or values..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900"
          />
        </div>
        <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1 w-fit dark:bg-slate-800">
          {(['ALL', 'Added', 'Edited', 'Deleted'] as const).map((a) => (
            <button
              key={a}
              type="button"
              onClick={() => setActionFilter(a)}
              className={cn(
                'rounded px-2.5 py-1 text-xs font-medium transition-colors',
                actionFilter === a
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
              )}
            >
              {a === 'ALL' ? 'All Actions' : a}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 print-expand">
        <table className="print-table w-full min-w-[900px] border-collapse text-xs">
          <thead className="bg-slate-50 text-slate-600 dark:bg-slate-800/80 dark:text-slate-300">
            <tr className="border-b border-slate-200 dark:border-slate-700">
              <th className="w-40 px-3 py-2.5 text-left font-semibold">Timestamp</th>
              <th className="w-40 px-3 py-2.5 text-left font-semibold">Module / Tab</th>
              <th className="w-24 px-3 py-2.5 text-left font-semibold">Action</th>
              <th className="px-3 py-2.5 text-left font-semibold">Record Summary</th>
              <th className="w-56 px-3 py-2.5 text-left font-semibold">Previous Value</th>
              <th className="w-56 px-3 py-2.5 text-left font-semibold">New Value</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {!loading && filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                  No audit events logged yet.
                </td>
              </tr>
            ) : (
              filtered.map((item) => (
                <tr key={item.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="px-3 py-2 font-mono text-[11px] tabular-nums text-slate-500">
                    {new Date(item.timestamp).toLocaleString('en-GB')}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px] text-slate-700 dark:text-slate-300">{item.module}</td>
                  <td
                    className={cn(
                      'px-3 py-2 font-medium',
                      item.action === 'Added' && 'text-emerald-700 dark:text-emerald-400',
                      item.action === 'Edited' && 'text-amber-700 dark:text-amber-400',
                      item.action === 'Deleted' && 'text-red-600 dark:text-red-400'
                    )}
                  >
                    {item.action}
                  </td>
                  <td className="px-3 py-2 text-slate-900 dark:text-slate-100">{item.summary}</td>
                  <td className="px-3 py-2 font-mono text-[10.5px] text-slate-500 break-all max-w-[220px]">
                    {item.previousValue || '—'}
                  </td>
                  <td className="px-3 py-2 font-mono text-[10.5px] text-slate-700 dark:text-slate-300 break-all max-w-[220px]">
                    {item.newValue || '—'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <PrintSignatureFooter show={settings.printShowSignatures} />
    </div>
  );
};
