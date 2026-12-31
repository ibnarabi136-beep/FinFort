import React, { useEffect, useMemo, useState } from 'react';
import { Search, Plus, Pencil, Trash2, Check, X } from 'lucide-react';
import { apiFetch, type SyncMeta } from '../lib/api.ts';
import { formatDisplayDate } from '../../lib/accounting.ts';
import type { AppSettings, CurrencyCode, CustomerRecord } from '../../lib/types.ts';
import { cn } from '../lib/utils.ts';
import { DatePickerCell } from '../components/DatePickerCell.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import {
  ExportToolbar,
  PrintBrandHeader,
  PrintSignatureFooter,
  triggerPrintWithPageSetup,
} from '../components/PrintHeaderFooter.tsx';
import { exportRowsToCsv, exportRowsToExcel } from '../lib/export.ts';

interface CrmModuleProps {
  activeList: 'customers' | 'cumilla';
  onListChange: (list: 'customers' | 'cumilla') => void;
  currency: CurrencyCode;
  settings: AppSettings;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

const emptyDraft = {
  shopName: '',
  customerName: '',
  contacts: '',
  scaleOfBusiness: '',
  lastDateOfPurchase: '',
  lastFollowUp: '',
  notes: '',
};

export const CrmModule: React.FC<CrmModuleProps> = ({
  activeList,
  onListChange,
  currency,
  settings,
  onNotify,
}) => {
  const [records, setRecords] = useState<CustomerRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [draft, setDraft] = useState(emptyDraft);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState(emptyDraft);
  const [deleteTarget, setDeleteTarget] = useState<CustomerRecord | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ records: CustomerRecord[] }>(`/api/crm/${activeList}`);
      setRecords(res.records);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to load customers');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setEditingId(null);
    setSearchQuery('');
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeList]);

  // High-performance live search across every column
  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return records;
    return records.filter((c) =>
      [
        String(c.sl),
        c.shopName,
        c.customerName,
        c.contacts,
        c.scaleOfBusiness,
        c.lastDateOfPurchase,
        formatDisplayDate(c.lastDateOfPurchase),
        c.lastFollowUp,
        formatDisplayDate(c.lastFollowUp),
        c.notes,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [records, searchQuery]);

  const handleAdd = async () => {
    if (!draft.shopName.trim() && !draft.customerName.trim() && !draft.contacts.trim()) {
      return onNotify('error', 'Enter at least a Shop Name, Customer Name, or Contact.');
    }
    setSaving(true);
    try {
      const res = await apiFetch<{ records: CustomerRecord[]; sync: SyncMeta }>(`/api/crm/${activeList}`, {
        method: 'POST',
        body: JSON.stringify(draft),
      });
      setRecords(res.records);
      setDraft(emptyDraft);
      if (res.sync?.warning) {
        onNotify('error', `Customer saved locally, but Google Sheets sync failed: ${res.sync.warning}`);
      } else {
        onNotify('success', res.sync?.syncedToSheets ? 'Customer saved and synced to Google Sheets.' : 'Customer saved.');
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to add customer');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!editingId) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ records: CustomerRecord[]; sync: SyncMeta }>(
        `/api/crm/${activeList}/${editingId}`,
        {
          method: 'PUT',
          body: JSON.stringify(editDraft),
        }
      );
      setRecords(res.records);
      setEditingId(null);
      if (res.sync?.warning) {
        onNotify('error', `Customer updated locally, but Google Sheets sync failed: ${res.sync.warning}`);
      } else {
        onNotify('success', res.sync?.syncedToSheets ? 'Customer updated and synced to Google Sheets.' : 'Customer updated.');
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to update customer');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ records: CustomerRecord[]; sync: SyncMeta }>(
        `/api/crm/${activeList}/${deleteTarget.id}`,
        { method: 'DELETE' }
      );
      setRecords(res.records);
      setDeleteTarget(null);
      if (res.sync?.warning) {
        onNotify('error', `Customer removed locally, but Google Sheets sync failed: ${res.sync.warning}`);
      } else {
        onNotify('success', res.sync?.syncedToSheets ? 'Customer removed and synced to Google Sheets.' : 'Customer removed.');
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to remove customer');
    } finally {
      setSaving(false);
    }
  };

  const listLabel = activeList === 'customers' ? 'Customers' : 'Cumilla Customers';

  const handleExport = (type: 'csv' | 'excel') => {
    const headers = ['SL', 'Shop Name', 'Customer Name', 'Contacts', 'Scale of Business', 'Last Date of Purchase', 'Last Follow Up', 'Notes'];
    const rows = filtered.map((c) => [
      c.sl,
      c.shopName,
      c.customerName,
      c.contacts,
      c.scaleOfBusiness,
      c.lastDateOfPurchase ? formatDisplayDate(c.lastDateOfPurchase) : '',
      c.lastFollowUp ? formatDisplayDate(c.lastFollowUp) : '',
      c.notes,
    ]);
    type === 'csv'
      ? exportRowsToCsv(`CRM_${listLabel}`, headers, rows)
      : exportRowsToExcel(`CRM_${listLabel}`, headers, rows);
  };

  return (
    <div className="print-expand space-y-4">
      <PrintBrandHeader
        settings={settings}
        reportTitle={`Customer Database (CRM) — ${listLabel}`}
        filterMeta={searchQuery ? `Search: "${searchQuery}" (${filtered.length} rows)` : `${records.length} total records`}
        currency={currency}
      />

      <div className="no-print flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Customer Database (CRM)
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Two high-capacity ledgers with instant cross-column live search
          </p>
        </div>
        <ExportToolbar
          onPrint={() => triggerPrintWithPageSetup(settings)}
          onExportCsv={() => handleExport('csv')}
          onExportExcel={() => handleExport('excel')}
        />
      </div>

      {/* Sub-Tabs & Live Search */}
      <div className="no-print flex flex-col gap-3 border-b border-slate-200 pb-3 dark:border-slate-800 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1 w-fit dark:bg-slate-800">
          {([
            { id: 'customers', label: 'Customers' },
            { id: 'cumilla', label: 'Cumilla Customers' },
          ] as const).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onListChange(t.id)}
              className={cn(
                'rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0',
                activeList === t.id
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-full sm:w-80">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Live search Name, Shop, Contact, Address, Scale..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-8 text-xs focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {filtered.length} / {records.length}
          </span>
        </div>
      </div>

      {/* 8-Column CRM Table */}
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 print-expand">
        <table className="print-table w-full min-w-[1080px] border-collapse text-xs">
          <thead className="bg-slate-50 text-slate-600 dark:bg-slate-800/80 dark:text-slate-300">
            <tr className="border-b border-slate-200 dark:border-slate-700">
              <th className="w-14 px-2.5 py-2.5 text-center font-semibold">SL</th>
              <th className="w-40 px-2.5 py-2.5 text-left font-semibold">Shop Name</th>
              <th className="w-36 px-2.5 py-2.5 text-left font-semibold">Customer Name</th>
              <th className="w-36 px-2.5 py-2.5 text-left font-semibold">Contacts</th>
              <th className="w-28 px-2.5 py-2.5 text-left font-semibold">Scale</th>
              <th className="w-32 px-2.5 py-2.5 text-left font-semibold">Last Purchase</th>
              <th className="w-32 px-2.5 py-2.5 text-left font-semibold">Last Follow Up</th>
              <th className="px-2.5 py-2.5 text-left font-semibold">Notes / Address</th>
              <th className="no-print w-20 px-2 py-2.5 text-right font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {!loading && filtered.length === 0 && (
              <tr>
                <td colSpan={9} className="px-4 py-8 text-center text-slate-400">
                  {searchQuery ? 'No customers match your search.' : `No records yet in ${listLabel}. Add one in the bottom row below.`}
                </td>
              </tr>
            )}
            {filtered.map((c) =>
              editingId === c.id ? (
                <tr key={c.id}>
                  <td className="px-2 py-1.5 text-center font-mono text-slate-400">{c.sl}</td>
                  <td className="px-1.5 py-1.5"><input type="text" value={editDraft.shopName} onChange={(e) => setEditDraft((p) => ({ ...p, shopName: e.target.value }))} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-950" /></td>
                  <td className="px-1.5 py-1.5"><input type="text" value={editDraft.customerName} onChange={(e) => setEditDraft((p) => ({ ...p, customerName: e.target.value }))} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-950" /></td>
                  <td className="px-1.5 py-1.5"><input type="text" value={editDraft.contacts} onChange={(e) => setEditDraft((p) => ({ ...p, contacts: e.target.value }))} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs dark:border-slate-600 dark:bg-slate-950" /></td>
                  <td className="px-1.5 py-1.5"><input type="text" value={editDraft.scaleOfBusiness} onChange={(e) => setEditDraft((p) => ({ ...p, scaleOfBusiness: e.target.value }))} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-950" /></td>
                  <td className="px-1.5 py-1.5"><DatePickerCell compact allowClear value={editDraft.lastDateOfPurchase} onChange={(d) => setEditDraft((p) => ({ ...p, lastDateOfPurchase: d }))} /></td>
                  <td className="px-1.5 py-1.5"><DatePickerCell compact allowClear value={editDraft.lastFollowUp} onChange={(d) => setEditDraft((p) => ({ ...p, lastFollowUp: d }))} /></td>
                  <td className="px-1.5 py-1.5"><input type="text" value={editDraft.notes} onChange={(e) => setEditDraft((p) => ({ ...p, notes: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && handleSaveEdit()} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-950" /></td>
                  <td className="no-print px-1.5 py-1.5 text-right">
                    <div className="inline-flex gap-1">
                      <button type="button" onClick={handleSaveEdit} className="rounded p-1 text-emerald-600 hover:bg-emerald-50"><Check className="h-3.5 w-3.5" /></button>
                      <button type="button" onClick={() => setEditingId(null)} className="rounded p-1 text-slate-500 hover:bg-slate-100"><X className="h-3.5 w-3.5" /></button>
                    </div>
                  </td>
                </tr>
              ) : (
                <tr key={c.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                  <td className="px-2.5 py-2 text-center font-mono tabular-nums text-slate-500">{c.sl}</td>
                  <td className="px-2.5 py-2 font-medium text-slate-900 dark:text-slate-100">{c.shopName || '—'}</td>
                  <td className="px-2.5 py-2">{c.customerName || '—'}</td>
                  <td className="px-2.5 py-2 font-mono text-slate-700 dark:text-slate-300">{c.contacts || '—'}</td>
                  <td className="px-2.5 py-2 text-slate-600 dark:text-slate-400">{c.scaleOfBusiness || '—'}</td>
                  <td className="px-2.5 py-2 font-mono tabular-nums text-slate-600 dark:text-slate-400">{c.lastDateOfPurchase ? formatDisplayDate(c.lastDateOfPurchase) : '—'}</td>
                  <td className="px-2.5 py-2 font-mono tabular-nums text-slate-600 dark:text-slate-400">{c.lastFollowUp ? formatDisplayDate(c.lastFollowUp) : '—'}</td>
                  <td className="px-2.5 py-2 text-slate-600 dark:text-slate-300">{c.notes || '—'}</td>
                  <td className="no-print px-1.5 py-1.5 text-right">
                    <div className="inline-flex gap-0.5">
                      <button type="button" onClick={() => { setEditingId(c.id); setEditDraft({ shopName: c.shopName, customerName: c.customerName, contacts: c.contacts, scaleOfBusiness: c.scaleOfBusiness, lastDateOfPurchase: c.lastDateOfPurchase, lastFollowUp: c.lastFollowUp, notes: c.notes }); }} className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"><Pencil className="h-3.5 w-3.5" /></button>
                      <button type="button" onClick={() => setDeleteTarget(c)} className="rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
                  </td>
                </tr>
              )
            )}

            {/* Add New Customer Row */}
            <tr className="no-print border-t-2 border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/40">
              <td className="px-2 py-2 text-center font-mono text-slate-400">{records.length + 1}</td>
              <td className="px-1.5 py-2"><input type="text" placeholder="Shop Name" value={draft.shopName} onChange={(e) => setDraft((p) => ({ ...p, shopName: e.target.value }))} className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900" /></td>
              <td className="px-1.5 py-2"><input type="text" placeholder="Customer Name" value={draft.customerName} onChange={(e) => setDraft((p) => ({ ...p, customerName: e.target.value }))} className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900" /></td>
              <td className="px-1.5 py-2"><input type="text" placeholder="017XX-XXXXXX" value={draft.contacts} onChange={(e) => setDraft((p) => ({ ...p, contacts: e.target.value }))} className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900" /></td>
              <td className="px-1.5 py-2"><input type="text" placeholder="Optional" value={draft.scaleOfBusiness} onChange={(e) => setDraft((p) => ({ ...p, scaleOfBusiness: e.target.value }))} className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900" /></td>
              <td className="px-1.5 py-2"><DatePickerCell compact allowClear value={draft.lastDateOfPurchase} onChange={(d) => setDraft((p) => ({ ...p, lastDateOfPurchase: d }))} placeholder="Date" /></td>
              <td className="px-1.5 py-2"><DatePickerCell compact allowClear value={draft.lastFollowUp} onChange={(d) => setDraft((p) => ({ ...p, lastFollowUp: d }))} placeholder="Date" /></td>
              <td className="px-1.5 py-2"><input type="text" placeholder="Address / location notes" value={draft.notes} onChange={(e) => setDraft((p) => ({ ...p, notes: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && handleAdd()} className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900" /></td>
              <td className="px-1.5 py-2 text-right">
                <button type="button" onClick={handleAdd} disabled={saving} className="inline-flex items-center gap-1 rounded-md bg-teal-700 px-2 py-1.5 text-xs font-medium text-white hover:bg-teal-800"><Plus className="h-3.5 w-3.5" />Add</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <PrintSignatureFooter show={settings.printShowSignatures} />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Customer Record"
        description={`Remove "${deleteTarget?.shopName || deleteTarget?.customerName || 'this customer'}" from ${listLabel}? Serial numbers will automatically update.`}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
        loading={saving}
      />
    </div>
  );
};
