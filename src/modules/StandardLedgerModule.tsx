import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Pencil, Trash2, Check, X, Plus } from 'lucide-react';
import { apiFetch, type SyncMeta } from '../lib/api.ts';
import { formatMoney } from '../../lib/currency.ts';
import { formatDisplayDate, summarizeLedger } from '../../lib/accounting.ts';
import type { AppSettings, CurrencyCode, LedgerEntry } from '../../lib/types.ts';
import { cn, todayIso } from '../lib/utils.ts';
import { DatePickerCell } from '../components/DatePickerCell.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import {
  ExportToolbar,
  PrintBrandHeader,
  PrintSignatureFooter,
  triggerPrintWithPageSetup,
} from '../components/PrintHeaderFooter.tsx';
import { exportRowsToCsv, exportRowsToExcel } from '../lib/export.ts';

interface StandardLedgerModuleProps {
  title: string;
  subtitle: string;
  sheetTabName: string;
  formulaNote: string;
  apiBase: string; // e.g., '/api/cashbook' or '/api/shop'
  debitLabel: string;
  creditLabel: string;
  currency: CurrencyCode;
  settings: AppSettings;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  onDataChanged: () => void;
}

export const StandardLedgerModule: React.FC<StandardLedgerModuleProps> = ({
  title,
  subtitle,
  sheetTabName,
  formulaNote,
  apiBase,
  debitLabel,
  creditLabel,
  currency,
  settings,
  onNotify,
  onDataChanged,
}) => {
  const [entries, setEntries] = useState<LedgerEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Inline new entry draft (bottom row — newest at bottom!)
  const [newDate, setNewDate] = useState(todayIso());
  const [newDesc, setNewDesc] = useState('');
  const [newDebit, setNewDebit] = useState('');
  const [newCredit, setNewCredit] = useState('');
  const newDateRef = useRef<HTMLButtonElement>(null);

  // Inline editing state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState({ date: '', description: '', debit: '', credit: '' });

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<LedgerEntry | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ entries: LedgerEntry[] }>(apiBase);
      setEntries(res.entries);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : `Failed to load ${title}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiBase]);

  const fmt = (val: number, blankIfZero = false) =>
    formatMoney(val, currency, settings.currencyMode, settings.usdToBdtRate, { blankIfZero });

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((row) => {
      const displayDate = formatDisplayDate(row.date).toLowerCase();
      return (
        row.date.toLowerCase().includes(q) ||
        displayDate.includes(q) ||
        row.description.toLowerCase().includes(q) ||
        String(row.debit).includes(q) ||
        String(row.credit).includes(q) ||
        String(row.runningBalance).includes(q)
      );
    });
  }, [entries, searchQuery]);

  const totals = useMemo(() => summarizeLedger(filteredEntries), [filteredEntries]);

  const handleAdd = async () => {
    if (!newDate) {
      onNotify('error', 'Please select a date.');
      return;
    }
    const debit = Number(newDebit) || 0;
    const credit = Number(newCredit) || 0;
    if (!newDesc.trim() && debit === 0 && credit === 0) {
      onNotify('error', 'Enter a description or an amount.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch<{ entries: LedgerEntry[]; sync: SyncMeta }>(apiBase, {
        method: 'POST',
        body: JSON.stringify({
          date: newDate,
          description: newDesc.trim(),
          debit,
          credit,
        }),
      });
      setEntries(res.entries);
      setNewDesc('');
      setNewDebit('');
      setNewCredit('');
      onDataChanged();
      if (res.sync?.warning) {
        onNotify('error', `Entry saved locally, but Google Sheets sync failed: ${res.sync.warning}`);
      } else {
        onNotify(
          'success',
          res.sync?.syncedToSheets
            ? `Entry saved and synced to ${sheetTabName}.`
            : `Entry saved locally to ${sheetTabName}.`
        );
      }
      setTimeout(() => newDateRef.current?.focus(), 40);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save entry');
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (row: LedgerEntry) => {
    setEditingId(row.id);
    setEditDraft({
      date: row.date,
      description: row.description,
      debit: row.debit ? String(row.debit) : '',
      credit: row.credit ? String(row.credit) : '',
    });
  };

  const saveEdit = async () => {
    if (!editingId) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ entries: LedgerEntry[]; sync: SyncMeta }>(
        `${apiBase}/${editingId}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            date: editDraft.date,
            description: editDraft.description.trim(),
            debit: Number(editDraft.debit) || 0,
            credit: Number(editDraft.credit) || 0,
          }),
        }
      );
      setEntries(res.entries);
      setEditingId(null);
      onDataChanged();
      if (res.sync?.warning) {
        onNotify('error', `Entry updated locally, but Google Sheets sync failed: ${res.sync.warning}`);
      } else {
        onNotify(
          'success',
          res.sync?.syncedToSheets
            ? `Entry updated and synced to ${sheetTabName}.`
            : 'Entry updated and running balances recalculated.'
        );
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to update entry');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ entries: LedgerEntry[]; sync: SyncMeta }>(
        `${apiBase}/${deleteTarget.id}`,
        { method: 'DELETE' }
      );
      setEntries(res.entries);
      setDeleteTarget(null);
      onDataChanged();
      if (res.sync?.warning) {
        onNotify('error', `Entry deleted locally, but Google Sheets sync failed: ${res.sync.warning}`);
      } else {
        onNotify(
          'success',
          res.sync?.syncedToSheets
            ? `Entry deleted and synced to ${sheetTabName}.`
            : 'Entry deleted and running balances recalculated.'
        );
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to delete entry');
    } finally {
      setSaving(false);
    }
  };

  const handleExport = (type: 'csv' | 'excel') => {
    const headers = ['Date', 'Description', debitLabel, creditLabel, 'Running Balance'];
    const rows = filteredEntries.map((r) => [
      formatDisplayDate(r.date),
      r.description,
      r.debit,
      r.credit,
      r.runningBalance,
    ]);
    const footer = ['TOTAL', `${filteredEntries.length} entries`, totals.totalDebit, totals.totalCredit, totals.closingBalance];
    if (type === 'csv') exportRowsToCsv(title, headers, rows, footer);
    else exportRowsToExcel(title, headers, rows, footer);
  };

  return (
    <div className="print-expand space-y-4">
      <PrintBrandHeader
        settings={settings}
        reportTitle={`${title} (${sheetTabName})`}
        filterMeta={searchQuery ? `Search filter: "${searchQuery}"` : `${filteredEntries.length} total entries`}
        currency={currency}
      />

      {/* Header */}
      <div className="no-print flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {title}
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {subtitle} · Sheet Tab: <span className="font-mono">{sheetTabName}</span> · {formulaNote}
          </p>
        </div>
        <ExportToolbar
          onPrint={() => triggerPrintWithPageSetup(settings)}
          onExportCsv={() => handleExport('csv')}
          onExportExcel={() => handleExport('excel')}
        />
      </div>

      {/* Persistent Summary Bar */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total Debits</div>
          <div className="mt-1 font-mono text-base font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
            {fmt(totals.totalDebit)}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total Credits</div>
          <div className="mt-1 font-mono text-base font-semibold tabular-nums text-red-600 dark:text-red-400">
            {fmt(totals.totalCredit)}
          </div>
        </div>
        <div className="rounded-lg border border-teal-700/30 bg-teal-50/40 px-4 py-3 dark:border-teal-700/40 dark:bg-teal-950/20">
          <div className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
            {sheetTabName === 'Janata_Power_Plus' ? 'Running Balance' : 'Current Balance'}
          </div>
          <div
            className={cn(
              'mt-1 font-mono text-base font-semibold tabular-nums',
              totals.closingBalance < 0
                ? 'text-red-600 dark:text-red-400'
                : 'text-teal-800 dark:text-teal-300'
            )}
          >
            {fmt(totals.closingBalance)}
          </div>
        </div>
      </div>

      {/* Search Bar */}
      <div className="no-print flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            aria-label="Search entries"
            placeholder="Search entries"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>
        <span className="text-xs text-slate-500 dark:text-slate-400">
          Showing {filteredEntries.length} of {entries.length} entries · Press Enter to save row
        </span>
      </div>

      {/* Ledger Table */}
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 print-expand">
        <table className="print-table w-full min-w-[760px] border-collapse text-xs">
          <thead className="sticky top-0 z-10 bg-slate-50 text-slate-600 dark:bg-slate-800/80 dark:text-slate-300">
            <tr className="border-b border-slate-200 dark:border-slate-700">
              <th className="w-36 px-3 py-2.5 text-left font-semibold">Date</th>
              <th className="px-3 py-2.5 text-left font-semibold">Description</th>
              <th className="w-36 px-3 py-2.5 text-right font-semibold">{debitLabel}</th>
              <th className="w-36 px-3 py-2.5 text-right font-semibold">{creditLabel}</th>
              <th className="w-40 px-3 py-2.5 text-right font-semibold">Running Balance</th>
              <th className="no-print w-24 px-3 py-2.5 text-right font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {loading ? (
              Array.from({ length: 4 }).map((_, i) => (
                <tr key={i}>
                  <td colSpan={6} className="px-3 py-3">
                    <div className="h-5 animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
                  </td>
                </tr>
              ))
            ) : filteredEntries.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-xs text-slate-400">
                  {searchQuery
                    ? 'No ledger entries match your search.'
                    : `No entries recorded yet in ${title}. Use the bottom row below to log your first entry.`}
                </td>
              </tr>
            ) : (
              filteredEntries.map((row) => {
                const isEditing = editingId === row.id;
                return (
                  <tr
                    key={row.id}
                    className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                  >
                    {isEditing ? (
                      <>
                        <td className="px-2 py-1.5">
                          <DatePickerCell
                            compact
                            value={editDraft.date}
                            onChange={(d) => setEditDraft((p) => ({ ...p, date: d }))}
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          <input
                            type="text"
                            value={editDraft.description}
                            onChange={(e) => setEditDraft((p) => ({ ...p, description: e.target.value }))}
                            onKeyDown={(e) => e.key === 'Enter' && saveEdit()}
                            className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs focus:border-teal-600 focus:outline-none dark:border-slate-600 dark:bg-slate-950"
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          <input
                            type="number"
                            step="any"
                            value={editDraft.debit}
                            onChange={(e) => setEditDraft((p) => ({ ...p, debit: e.target.value }))}
                            onKeyDown={(e) => e.key === 'Enter' && saveEdit()}
                            placeholder="0.00"
                            className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-right font-mono text-xs tabular-nums focus:border-teal-600 focus:outline-none dark:border-slate-600 dark:bg-slate-950"
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          <input
                            type="number"
                            step="any"
                            value={editDraft.credit}
                            onChange={(e) => setEditDraft((p) => ({ ...p, credit: e.target.value }))}
                            onKeyDown={(e) => e.key === 'Enter' && saveEdit()}
                            placeholder="0.00"
                            className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-right font-mono text-xs tabular-nums focus:border-teal-600 focus:outline-none dark:border-slate-600 dark:bg-slate-950"
                          />
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-400">
                          Auto
                        </td>
                        <td className="no-print px-2 py-1.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={saveEdit}
                              disabled={saving}
                              className="rounded p-1.5 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/50"
                              aria-label="Save changes"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="rounded p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                              aria-label="Cancel edit"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="px-3 py-2 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {formatDisplayDate(row.date)}
                        </td>
                        <td className="px-3 py-2 text-slate-900 dark:text-slate-100">
                          {row.description || '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          {fmt(row.debit, true)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-red-600 dark:text-red-400">
                          {fmt(row.credit, true)}
                        </td>
                        <td
                          className={cn(
                            'px-3 py-2 text-right font-mono font-medium tabular-nums',
                            row.runningBalance < 0
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-slate-900 dark:text-slate-100'
                          )}
                        >
                          {fmt(row.runningBalance)}
                        </td>
                        <td className="no-print px-2 py-1.5 text-right">
                          <div className="inline-flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => startEdit(row)}
                              className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                              aria-label="Edit entry"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(row)}
                              className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:text-slate-400 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                              aria-label="Delete entry"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </>
                    )}
                  </tr>
                );
              })
            )}

            {/* Inline Quick-Add Row at Bottom (Newest at bottom, Google Sheets style) */}
            <tr className="no-print border-t-2 border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/40">
              <td className="px-2 py-2">
                <DatePickerCell
                  compact
                  inputRef={newDateRef}
                  value={newDate}
                  onChange={setNewDate}
                />
              </td>
              <td className="px-2 py-2">
                <input
                  type="text"
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleAdd()}
                  placeholder="Enter description..."
                  className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </td>
              <td className="px-2 py-2">
                <input
                  type="number"
                  step="any"
                  value={newDebit}
                  onChange={(e) => setNewDebit(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleAdd()}
                  placeholder="0.00"
                  className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-right font-mono text-xs tabular-nums text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </td>
              <td className="px-2 py-2">
                <input
                  type="number"
                  step="any"
                  value={newCredit}
                  onChange={(e) => setNewCredit(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleAdd()}
                  placeholder="0.00"
                  className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-right font-mono text-xs tabular-nums text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </td>
              <td className="px-3 py-2 text-right font-mono text-xs tabular-nums text-slate-400">
                Auto-calc
              </td>
              <td className="px-2 py-2 text-right">
                <button
                  type="button"
                  onClick={handleAdd}
                  disabled={saving}
                  className="inline-flex items-center gap-1 rounded-md bg-teal-700 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </button>
              </td>
            </tr>
          </tbody>
          <tfoot className="border-t-2 border-slate-300 bg-slate-50 font-semibold dark:border-slate-700 dark:bg-slate-800/70">
            <tr>
              <td className="px-3 py-2.5 text-slate-700 dark:text-slate-200">Totals</td>
              <td className="px-3 py-2.5 text-slate-500 dark:text-slate-400">
                {filteredEntries.length} ledger rows
              </td>
              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                {fmt(totals.totalDebit)}
              </td>
              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-red-600 dark:text-red-400">
                {fmt(totals.totalCredit)}
              </td>
              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {fmt(totals.closingBalance)}
              </td>
              <td className="no-print" />
            </tr>
          </tfoot>
        </table>
      </div>

      <PrintSignatureFooter show={settings.printShowSignatures} />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Ledger Entry"
        description={`Delete "${deleteTarget?.description || 'this entry'}" dated ${formatDisplayDate(deleteTarget?.date || '')}? All subsequent Running Balances will immediately recalculate.`}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
        loading={saving}
      />
    </div>
  );
};
