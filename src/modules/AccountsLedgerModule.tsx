import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Search, Pencil, Trash2, Check, X, Building2 } from 'lucide-react';
import { apiFetch, type SyncMeta } from '../lib/api.ts';
import { formatMoney, formatSupplierBalance } from '../../lib/currency.ts';
import {
  formatDisplayDate,
  formatQtyPcs,
  normalizeEntryType,
  summarizeLedger,
} from '../../lib/accounting.ts';
import type {
  AccountIndexEntry,
  AppSettings,
  CurrencyCode,
  FinanceLedgerEntry,
  LedgerEntry,
  PayableCategory,
  SupplierLedgerEntry,
} from '../../lib/types.ts';
import { cn, todayIso } from '../lib/utils.ts';
import { DatePickerCell } from '../components/DatePickerCell.tsx';
import { SearchableComboBox } from '../components/SearchableComboBox.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import {
  ExportToolbar,
  PrintBrandHeader,
  PrintSignatureFooter,
  triggerPrintWithPageSetup,
} from '../components/PrintHeaderFooter.tsx';
import { exportRowsToCsv, exportRowsToExcel } from '../lib/export.ts';

interface AccountsLedgerModuleProps {
  mode: PayableCategory | 'receivable';
  initialAccountId?: string;
  currency: CurrencyCode;
  settings: AppSettings;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  onDataChanged: () => void;
}

const MODE_META: Record<
  PayableCategory | 'receivable',
  { title: string; subtitle: string; indexTab: string; nameLabel: string; amountLabel: string }
> = {
  finance: {
    title: 'Payables — Finance (Bank Loans)',
    subtitle: 'Creating a bank loan automatically creates a dedicated Google Sheet tab.',
    indexTab: 'Payables_Finance_Index',
    nameLabel: 'Bank Name',
    amountLabel: 'Total / Remaining Loan',
  },
  supplier: {
    title: 'Payables — Suppliers',
    subtitle: 'Supplier name alone is enough to save and automatically create a dedicated Google Sheet tab.',
    indexTab: 'Payables_Supplier_Index',
    nameLabel: 'Supplier Name',
    amountLabel: 'Opening Balance (optional)',
  },
  accounts: {
    title: 'Payables — Accounts',
    subtitle: 'Miscellaneous people and payable accounts with auto-created Google Sheet tabs.',
    indexTab: 'Payables_Accounts_Index',
    nameLabel: 'Person / Account Name',
    amountLabel: 'Opening Balance (optional)',
  },
  receivable: {
    title: 'Receivables',
    subtitle: 'Customer receivable ledgers with auto-created dedicated Google Sheet tabs.',
    indexTab: 'Receivables_Index',
    nameLabel: 'Customer Name',
    amountLabel: 'Opening Balance (optional)',
  },
};

export const AccountsLedgerModule: React.FC<AccountsLedgerModuleProps> = ({
  mode,
  initialAccountId,
  currency,
  settings,
  onNotify,
  onDataChanged,
}) => {
  const meta = MODE_META[mode];
  const [accounts, setAccounts] = useState<AccountIndexEntry[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [entries, setEntries] = useState<Array<LedgerEntry | FinanceLedgerEntry | SupplierLedgerEntry>>([]);
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [loadingEntries, setLoadingEntries] = useState(false);
  const [saving, setSaving] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Create account modal/form
  const [showNewForm, setShowNewForm] = useState(false);
  const [newAccName, setNewAccName] = useState('');
  const [newAccAmount, setNewAccAmount] = useState('');
  const [newAccDetails, setNewAccDetails] = useState('');

  // Entry draft
  const [draft, setDraft] = useState({
    date: todayIso(),
    entryType: '',
    description: '',
    voucher: '',
    rate: '',
    qty: '',
    invoice: '',
    bankCash: settings.bankCashOptions[0] || '',
    debit: '',
    credit: '',
  });
  const dateRef = useRef<HTMLButtonElement>(null);

  // Edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState({
    date: '',
    entryType: '',
    description: '',
    voucher: '',
    rate: '',
    qty: '',
    invoice: '',
    bankCash: '',
    debit: '',
    credit: '',
  });

  const [deleteTarget, setDeleteTarget] = useState<LedgerEntry | null>(null);
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [editAccName, setEditAccName] = useState('');
  const [editAccDetails, setEditAccDetails] = useState('');
  const [deleteAccountTarget, setDeleteAccountTarget] = useState<AccountIndexEntry | null>(null);

  const loadAccounts = async (preferId?: string) => {
    setLoadingAccounts(true);
    try {
      const res = await apiFetch<{ accounts: AccountIndexEntry[] }>(`/api/accounts/${mode}`);
      setAccounts(res.accounts);
      const targetId = preferId || initialAccountId || selectedId;
      if (targetId && res.accounts.some((a) => a.id === targetId)) {
        setSelectedId(targetId);
      } else if (res.accounts.length > 0) {
        setSelectedId(res.accounts[0].id);
      } else {
        setSelectedId('');
        setEntries([]);
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to load accounts');
    } finally {
      setLoadingAccounts(false);
    }
  };

  const loadEntries = async (accountId: string) => {
    if (!accountId) {
      setEntries([]);
      return;
    }
    setLoadingEntries(true);
    try {
      const res = await apiFetch<{
        account: AccountIndexEntry;
        entries: Array<LedgerEntry | FinanceLedgerEntry | SupplierLedgerEntry>;
      }>(`/api/accounts/${mode}/${accountId}/entries`);
      setEntries(res.entries);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to load ledger entries');
    } finally {
      setLoadingEntries(false);
    }
  };

  useEffect(() => {
    setShowNewForm(false);
    setEditingId(null);
    setSearchQuery('');
    loadAccounts(initialAccountId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, initialAccountId]);

  useEffect(() => {
    if (selectedId) loadEntries(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, mode]);

  const selectedAccount = accounts.find((a) => a.id === selectedId) || null;

  const fmt = (val: number, blankIfZero = false) =>
    formatMoney(val, currency, settings.currencyMode, settings.usdToBdtRate, { blankIfZero });

  const fmtBal = (val: number) =>
    mode === 'supplier'
      ? formatSupplierBalance(val, currency, settings.currencyMode, settings.usdToBdtRate)
      : fmt(val);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((r) => {
      const blob = JSON.stringify(r).toLowerCase() + ' ' + formatDisplayDate(r.date).toLowerCase();
      return blob.includes(q);
    });
  }, [entries, searchQuery]);

  const totals = useMemo(() => summarizeLedger(filteredEntries), [filteredEntries]);

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAccName.trim()) {
      onNotify('error', `${meta.nameLabel} is required.`);
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch<{
        account: AccountIndexEntry;
        accounts: AccountIndexEntry[];
        sync: SyncMeta;
      }>(`/api/accounts/${mode}`, {
        method: 'POST',
        body: JSON.stringify({
          name: newAccName.trim(),
          openingOrLoanAmount: Number(newAccAmount) || 0,
          contactOrDetails: newAccDetails.trim(),
        }),
      });
      setAccounts(res.accounts);
      setSelectedId(res.account.id);
      setNewAccName('');
      setNewAccAmount('');
      setNewAccDetails('');
      setShowNewForm(false);
      onDataChanged();
      if (res.sync?.warning) {
        onNotify('error', `Google Sheets sync warning: ${res.sync.warning}`);
      } else {
        onNotify(
          'success',
          res.sync?.syncedToSheets
            ? `Created "${res.account.name}" and new Google Sheet tab "${res.account.sheetTab}".`
            : `Created "${res.account.name}" (Sheet tab: ${res.account.sheetTab}).`
        );
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to create account');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAccountRename = async () => {
    if (!editingAccountId || !editAccName.trim()) return;
    setSaving(true);
    try {
      const res = await apiFetch<{
        account: AccountIndexEntry;
        accounts: AccountIndexEntry[];
        sync: { syncedToSheets?: boolean; warning?: string };
      }>(`/api/accounts/${mode}/${editingAccountId}`, {
        method: 'PUT',
        body: JSON.stringify({ name: editAccName.trim(), contactOrDetails: editAccDetails.trim() }),
      });
      setAccounts(res.accounts);
      setEditingAccountId(null);
      onDataChanged();
      if (res.sync?.warning) onNotify('error', `Sheet rename warning: ${res.sync.warning}`);
      else {
        onNotify(
          'success',
          res.sync?.syncedToSheets
            ? `Renamed account and Google Sheet tab to "${res.account.sheetTab}".`
            : `Renamed account to "${res.account.name}".`
        );
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to rename account');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (!deleteAccountTarget) return;
    setSaving(true);
    try {
      const res = await apiFetch<{
        accounts: AccountIndexEntry[];
        sync: { syncedToSheets?: boolean; warning?: string };
      }>(`/api/accounts/${mode}/${deleteAccountTarget.id}`, {
        method: 'DELETE',
      });
      setAccounts(res.accounts);
      if (selectedId === deleteAccountTarget.id) {
        const nextId = res.accounts[0]?.id || '';
        setSelectedId(nextId);
        if (!nextId) setEntries([]);
      }
      setDeleteAccountTarget(null);
      onDataChanged();
      if (res.sync?.warning) onNotify('error', `Sheet delete warning: ${res.sync.warning}`);
      else {
        onNotify(
          'success',
          res.sync?.syncedToSheets
            ? `Deleted "${deleteAccountTarget.name}" and its Google Sheet tab.`
            : `Deleted "${deleteAccountTarget.name}".`
        );
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to delete account');
    } finally {
      setSaving(false);
    }
  };

  const buildPayload = (src: typeof draft) => {
    if (mode === 'finance') {
      return {
        date: src.date,
        description: src.description.trim(),
        voucher: src.voucher.trim(),
        debit: Number(src.debit) || 0,
        credit: Number(src.credit) || 0,
      };
    }
    if (mode === 'supplier') {
      return {
        date: src.date,
        entryType: normalizeEntryType(src.entryType),
        description: src.description.trim(),
        rate: Number(src.rate) || 0,
        qty: Number(src.qty) || 0,
        invoice: src.invoice.trim(),
        bankCash: src.bankCash,
        debit: Number(src.debit) || 0,
        credit: Number(src.credit) || 0,
      };
    }
    return {
      date: src.date,
      description: src.description.trim(),
      debit: Number(src.debit) || 0,
      credit: Number(src.credit) || 0,
    };
  };

  const handleAddEntry = async () => {
    if (!selectedAccount) return;
    if (!draft.date) return onNotify('error', 'Select a date.');
    setSaving(true);
    try {
      const res = await apiFetch<{ entries: Array<LedgerEntry | FinanceLedgerEntry | SupplierLedgerEntry>; sync: SyncMeta }>(
        `/api/accounts/${mode}/${selectedAccount.id}/entries`,
        {
          method: 'POST',
          body: JSON.stringify(buildPayload(draft)),
        }
      );
      setEntries(res.entries);
      setDraft((p) => ({
        ...p,
        entryType: '',
        description: '',
        voucher: '',
        rate: '',
        qty: '',
        invoice: '',
        debit: '',
        credit: '',
      }));
      await loadAccounts(selectedAccount.id);
      onDataChanged();
      if (res.sync?.warning) {
        onNotify('error', `Entry saved locally, but Google Sheets sync failed: ${res.sync.warning}`);
      } else {
        onNotify(
          'success',
          res.sync?.syncedToSheets
            ? `Entry saved and synced to ${selectedAccount.sheetTab}.`
            : `Entry added to ${selectedAccount.name}.`
        );
      }
      setTimeout(() => dateRef.current?.focus(), 40);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to add entry');
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (row: LedgerEntry | FinanceLedgerEntry | SupplierLedgerEntry) => {
    setEditingId(row.id);
    const fin = row as FinanceLedgerEntry;
    const sup = row as SupplierLedgerEntry;
    setEditDraft({
      date: row.date,
      entryType: sup.entryType || '',
      description: row.description,
      voucher: fin.voucher || '',
      rate: sup.rate ? String(sup.rate) : '',
      qty: sup.qty ? String(sup.qty) : '',
      invoice: sup.invoice || '',
      bankCash: sup.bankCash || '',
      debit: row.debit ? String(row.debit) : '',
      credit: row.credit ? String(row.credit) : '',
    });
  };

  const handleSaveEdit = async () => {
    if (!selectedAccount || !editingId) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ entries: Array<LedgerEntry | FinanceLedgerEntry | SupplierLedgerEntry>; sync: SyncMeta }>(
        `/api/accounts/${mode}/${selectedAccount.id}/entries/${editingId}`,
        {
          method: 'PUT',
          body: JSON.stringify(buildPayload(editDraft)),
        }
      );
      setEntries(res.entries);
      setEditingId(null);
      await loadAccounts(selectedAccount.id);
      onDataChanged();
      if (res.sync?.warning) {
        onNotify('error', `Entry updated locally, but Google Sheets sync failed: ${res.sync.warning}`);
      } else {
        onNotify(
          'success',
          res.sync?.syncedToSheets
            ? `Entry updated and synced to ${selectedAccount.sheetTab}.`
            : 'Entry updated and running balances recalculated.'
        );
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to update entry');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedAccount || !deleteTarget) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ entries: Array<LedgerEntry | FinanceLedgerEntry | SupplierLedgerEntry>; sync: SyncMeta }>(
        `/api/accounts/${mode}/${selectedAccount.id}/entries/${deleteTarget.id}`,
        { method: 'DELETE' }
      );
      setEntries(res.entries);
      setDeleteTarget(null);
      await loadAccounts(selectedAccount.id);
      onDataChanged();
      if (res.sync?.warning) {
        onNotify('error', `Entry deleted locally, but Google Sheets sync failed: ${res.sync.warning}`);
      } else {
        onNotify(
          'success',
          res.sync?.syncedToSheets
            ? `Entry deleted and synced to ${selectedAccount.sheetTab}.`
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
    if (!selectedAccount) return;
    const reportName = `${mode === 'supplier' ? 'Supplier Ledger' : mode === 'finance' ? 'Finance Ledger' : mode === 'receivable' ? 'Receivable Ledger' : 'Payable Account'} — ${selectedAccount.name}`;
    let headers: string[];
    let rows: Array<Array<string | number>>;
    let footer: Array<string | number>;

    if (mode === 'finance') {
      headers = ['Date', 'Description', 'Voucher', 'Debit', 'Credit', 'Running Balance'];
      rows = filteredEntries.map((r) => [
        formatDisplayDate(r.date),
        r.description,
        (r as FinanceLedgerEntry).voucher || '',
        r.debit,
        r.credit,
        r.runningBalance,
      ]);
      footer = ['TOTAL', `${filteredEntries.length} rows`, '', totals.totalDebit, totals.totalCredit, totals.closingBalance];
    } else if (mode === 'supplier') {
      headers = ['Date', 'Entry Type', 'Description', 'Rate', 'Qty', 'Invoice', 'Bank/Cash', 'Debit', 'Credit', 'Running Balance'];
      rows = filteredEntries.map((r) => {
        const s = r as SupplierLedgerEntry;
        return [
          formatDisplayDate(s.date),
          s.entryType || '',
          s.description,
          s.rate,
          s.qty,
          s.invoice || '',
          s.bankCash || '',
          s.debit,
          s.credit,
          s.runningBalance,
        ];
      });
      footer = ['TOTAL', '', `${filteredEntries.length} rows`, '', '', '', '', totals.totalDebit, totals.totalCredit, totals.closingBalance];
    } else {
      headers = ['Date', 'Description', 'Debit', 'Credit', 'Running Balance'];
      rows = filteredEntries.map((r) => [formatDisplayDate(r.date), r.description, r.debit, r.credit, r.runningBalance]);
      footer = ['TOTAL', `${filteredEntries.length} rows`, totals.totalDebit, totals.totalCredit, totals.closingBalance];
    }
    type === 'csv'
      ? exportRowsToCsv(reportName, headers, rows, footer)
      : exportRowsToExcel(reportName, headers, rows, footer);
  };

  return (
    <div className="print-expand space-y-4">
      <PrintBrandHeader
        settings={settings}
        reportTitle={selectedAccount ? `${meta.title} — ${selectedAccount.name}` : meta.title}
        filterMeta={selectedAccount ? `Sheet Tab: ${selectedAccount.sheetTab} · Formula: Prev + Credit - Debit` : ''}
        currency={currency}
      />

      <div className="no-print flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {meta.title}
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {meta.subtitle} · Formula: <span className="font-mono">Prev + Credit − Debit</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowNewForm((s) => !s)}
            className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            New {meta.nameLabel.replace(' Name', '')}
          </button>
          <ExportToolbar
            onPrint={() => triggerPrintWithPageSetup(settings)}
            onExportCsv={() => handleExport('csv')}
            onExportExcel={() => handleExport('excel')}
            disabled={!selectedAccount}
          />
        </div>
      </div>

      {/* Create New Account Form */}
      {showNewForm && (
        <form
          onSubmit={handleCreateAccount}
          className="no-print rounded-lg border border-teal-700/30 bg-white p-4 dark:border-teal-700/40 dark:bg-slate-900"
        >
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Add New {meta.nameLabel.replace(' Name', '')} (Creates Dedicated Google Sheet Tab)
          </h3>
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                {meta.nameLabel} *
              </label>
              <input
                type="text"
                required
                value={newAccName}
                onChange={(e) => setNewAccName(e.target.value)}
                placeholder={mode === 'finance' ? 'e.g. Brac Bank' : mode === 'supplier' ? 'e.g. ABC Motors' : 'Enter name...'}
                className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-xs focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                {meta.amountLabel}
              </label>
              <input
                type="number"
                step="any"
                value={newAccAmount}
                onChange={(e) => setNewAccAmount(e.target.value)}
                placeholder="0.00"
                className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-right font-mono text-xs focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                Contact / Details (optional)
              </label>
              <input
                type="text"
                value={newAccDetails}
                onChange={(e) => setNewAccDetails(e.target.value)}
                placeholder="Phone, account no., or notes"
                className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-xs focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" onClick={() => setShowNewForm(false)} className="rounded-md border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60">
              {saving ? 'Creating...' : 'Save & Create Sheet Tab'}
            </button>
          </div>
        </form>
      )}

      {/* Split Layout: Account List + Active Individual Ledger */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 print-expand">
        {/* Left Account List */}
        <aside className="no-print lg:col-span-3 rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
          <div className="border-b border-slate-100 px-3.5 py-2.5 text-xs font-semibold text-slate-700 dark:border-slate-800 dark:text-slate-300">
            Accounts ({accounts.length}) · {meta.indexTab}
          </div>
          <div className="max-h-[540px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {loadingAccounts ? (
              <div className="p-4 text-xs text-slate-400">Loading accounts...</div>
            ) : accounts.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                <Building2 className="mx-auto mb-2 h-6 w-6 text-slate-300 dark:text-slate-600" />
                No accounts yet. Click &quot;New&quot; above to add your first ledger tab.
              </div>
            ) : (
              accounts.map((acc) => {
                const active = acc.id === selectedId;
                const isEditingAcc = editingAccountId === acc.id;
                if (isEditingAcc) {
                  return (
                    <div key={acc.id} className="space-y-1.5 bg-slate-50 p-2.5 dark:bg-slate-800/60">
                      <input
                        type="text"
                        value={editAccName}
                        onChange={(e) => setEditAccName(e.target.value)}
                        placeholder="Account name"
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs focus:border-teal-600 focus:outline-none dark:border-slate-600 dark:bg-slate-950"
                        autoFocus
                      />
                      <input
                        type="text"
                        value={editAccDetails}
                        onChange={(e) => setEditAccDetails(e.target.value)}
                        placeholder="Details (optional)"
                        onKeyDown={(e) => e.key === 'Enter' && handleSaveAccountRename()}
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px] focus:border-teal-600 focus:outline-none dark:border-slate-600 dark:bg-slate-950"
                      />
                      <div className="flex justify-end gap-1">
                        <button type="button" onClick={handleSaveAccountRename} disabled={saving} className="rounded p-1 text-emerald-600 hover:bg-emerald-50"><Check className="h-3.5 w-3.5" /></button>
                        <button type="button" onClick={() => setEditingAccountId(null)} className="rounded p-1 text-slate-500 hover:bg-slate-100"><X className="h-3.5 w-3.5" /></button>
                      </div>
                    </div>
                  );
                }
                return (
                  <div
                    key={acc.id}
                    className={cn(
                      'group flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs transition-colors',
                      active
                        ? 'bg-teal-50/70 text-teal-900 dark:bg-teal-950/40 dark:text-teal-200'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(acc.id);
                        setEditingId(null);
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="truncate font-medium">{acc.name}</div>
                      <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        Tab: {acc.sheetTab} · {acc.entryCount || 0} rows
                      </div>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="font-mono text-[11px] font-semibold tabular-nums">
                        {fmtBal(acc.balance || 0)}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingAccountId(acc.id);
                          setEditAccName(acc.name);
                          setEditAccDetails(acc.contactOrDetails || '');
                        }}
                        className="rounded p-1 text-slate-400 opacity-0 transition-opacity hover:bg-slate-200/70 hover:text-teal-700 group-hover:opacity-100 focus:opacity-100 dark:hover:bg-slate-700"
                        aria-label={`Rename ${acc.name}`}
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteAccountTarget(acc)}
                        className="rounded p-1 text-slate-400 opacity-0 transition-opacity hover:bg-red-50 hover:text-red-600 group-hover:opacity-100 focus:opacity-100 dark:hover:bg-red-950/40"
                        aria-label={`Delete ${acc.name}`}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Active Ledger */}
        <section className="lg:col-span-9 space-y-3 print-expand">
          {!selectedAccount ? (
            <div className="rounded-lg border border-slate-200 bg-white px-6 py-16 text-center text-xs text-slate-400 dark:border-slate-800 dark:bg-slate-900">
              Select an account on the left or create a new one to start recording transactions.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Total Debits</div>
                  <div className="mt-1 font-mono text-base font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {fmt(totals.totalDebit)}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Total Credits</div>
                  <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {fmt(totals.totalCredit)}
                  </div>
                </div>
                <div className="rounded-lg border border-teal-700/30 bg-teal-50/40 px-4 py-3 dark:border-teal-700/40 dark:bg-teal-950/20">
                  <div className="text-[11px] text-slate-600 dark:text-slate-400">
                    {selectedAccount.name} Balance
                  </div>
                  <div className={cn('mt-1 font-mono text-base font-semibold tabular-nums', totals.closingBalance < 0 ? 'text-amber-700 dark:text-amber-400' : 'text-teal-800 dark:text-teal-300')}>
                    {fmtBal(totals.closingBalance)}
                  </div>
                </div>
              </div>

              <div className="no-print flex items-center justify-between gap-2">
                <div className="relative w-full max-w-sm">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Search entries"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Tab: <span className="font-mono">{selectedAccount.sheetTab}</span>
                </span>
              </div>

              <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 print-expand">
                <table className={cn('print-table w-full border-collapse text-xs', mode === 'supplier' ? 'min-w-[1060px]' : 'min-w-[740px]')}>
                  <thead className="bg-slate-50 text-slate-600 dark:bg-slate-800/80 dark:text-slate-300">
                    <tr className="border-b border-slate-200 dark:border-slate-700">
                      <th className="w-32 px-2.5 py-2.5 text-left font-semibold">Date</th>
                      {mode === 'supplier' && <th className="w-24 px-2 py-2.5 text-left font-semibold">Entry Type</th>}
                      <th className="px-2.5 py-2.5 text-left font-semibold">Description</th>
                      {mode === 'finance' && <th className="w-28 px-2 py-2.5 text-left font-semibold">Voucher</th>}
                      {mode === 'supplier' && (
                        <>
                          <th className="w-24 px-2 py-2.5 text-right font-semibold">Rate</th>
                          <th className="w-24 px-2 py-2.5 text-right font-semibold">Qty</th>
                          <th className="w-24 px-2 py-2.5 text-left font-semibold">Invoice</th>
                          <th className="w-32 px-2 py-2.5 text-left font-semibold">Bank/Cash</th>
                        </>
                      )}
                      <th className="w-28 px-2.5 py-2.5 text-right font-semibold">Debit</th>
                      <th className="w-28 px-2.5 py-2.5 text-right font-semibold">Credit</th>
                      <th className="w-36 px-2.5 py-2.5 text-right font-semibold">Running Balance</th>
                      <th className="no-print w-20 px-2 py-2.5 text-right font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {!loadingEntries && filteredEntries.length === 0 && (
                      <tr>
                        <td colSpan={mode === 'supplier' ? 11 : mode === 'finance' ? 7 : 6} className="px-4 py-8 text-center text-slate-400">
                          No entries logged yet for {selectedAccount.name}.
                        </td>
                      </tr>
                    )}
                    {filteredEntries.map((row) => {
                      const fin = row as FinanceLedgerEntry;
                      const sup = row as SupplierLedgerEntry;
                      if (editingId === row.id) {
                        return (
                          <tr key={row.id}>
                            <td className="px-1.5 py-1.5"><DatePickerCell compact value={editDraft.date} onChange={(d) => setEditDraft((p) => ({ ...p, date: d }))} /></td>
                            {mode === 'supplier' && (
                              <td className="px-1.5 py-1.5">
                                <SearchableComboBox compact allowCustom value={editDraft.entryType} onChange={(v) => setEditDraft((p) => ({ ...p, entryType: v }))} options={settings.entryTypePrefixes} placeholder="RV" />
                              </td>
                            )}
                            <td className="px-1.5 py-1.5"><input type="text" value={editDraft.description} onChange={(e) => setEditDraft((p) => ({ ...p, description: e.target.value }))} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-950" /></td>
                            {mode === 'finance' && <td className="px-1.5 py-1.5"><input type="text" value={editDraft.voucher} onChange={(e) => setEditDraft((p) => ({ ...p, voucher: e.target.value }))} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs dark:border-slate-600 dark:bg-slate-950" /></td>}
                            {mode === 'supplier' && (
                              <>
                                <td className="px-1.5 py-1.5"><input type="number" step="any" value={editDraft.rate} onChange={(e) => setEditDraft((p) => ({ ...p, rate: e.target.value }))} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-right font-mono text-xs dark:border-slate-600 dark:bg-slate-950" /></td>
                                <td className="px-1.5 py-1.5"><input type="number" step="any" value={editDraft.qty} onChange={(e) => setEditDraft((p) => ({ ...p, qty: e.target.value }))} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-right font-mono text-xs dark:border-slate-600 dark:bg-slate-950" /></td>
                                <td className="px-1.5 py-1.5"><input type="text" value={editDraft.invoice} onChange={(e) => setEditDraft((p) => ({ ...p, invoice: e.target.value }))} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs dark:border-slate-600 dark:bg-slate-950" /></td>
                                <td className="px-1.5 py-1.5"><SearchableComboBox compact allowCustom value={editDraft.bankCash} onChange={(v) => setEditDraft((p) => ({ ...p, bankCash: v }))} options={settings.bankCashOptions} /></td>
                              </>
                            )}
                            <td className="px-1.5 py-1.5"><input type="number" step="any" value={editDraft.debit} onChange={(e) => setEditDraft((p) => ({ ...p, debit: e.target.value }))} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-right font-mono text-xs dark:border-slate-600 dark:bg-slate-950" /></td>
                            <td className="px-1.5 py-1.5"><input type="number" step="any" value={editDraft.credit} onChange={(e) => setEditDraft((p) => ({ ...p, credit: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && handleSaveEdit()} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-right font-mono text-xs dark:border-slate-600 dark:bg-slate-950" /></td>
                            <td className="px-2 py-1.5 text-right font-mono text-slate-400">Auto</td>
                            <td className="no-print px-1.5 py-1.5 text-right">
                              <div className="inline-flex gap-1">
                                <button type="button" onClick={handleSaveEdit} className="rounded p-1 text-emerald-600 hover:bg-emerald-50"><Check className="h-3.5 w-3.5" /></button>
                                <button type="button" onClick={() => setEditingId(null)} className="rounded p-1 text-slate-500 hover:bg-slate-100"><X className="h-3.5 w-3.5" /></button>
                              </div>
                            </td>
                          </tr>
                        );
                      }
                      return (
                        <tr key={row.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                          <td className="px-2.5 py-2 font-mono tabular-nums">{formatDisplayDate(row.date)}</td>
                          {mode === 'supplier' && <td className="px-2 py-2 font-mono font-medium text-teal-800 dark:text-teal-300">{sup.entryType || '—'}</td>}
                          <td className="px-2.5 py-2">{row.description || '—'}</td>
                          {mode === 'finance' && <td className="px-2 py-2 font-mono text-slate-600 dark:text-slate-300">{fin.voucher || '—'}</td>}
                          {mode === 'supplier' && (
                            <>
                              <td className="px-2 py-2 text-right font-mono tabular-nums">{sup.rate ? fmt(sup.rate) : '—'}</td>
                              <td className="px-2 py-2 text-right font-mono tabular-nums">{formatQtyPcs(sup.qty)}</td>
                              <td className="px-2 py-2 font-mono text-slate-600 dark:text-slate-300">{sup.invoice || '—'}</td>
                              <td className="px-2 py-2 text-slate-600 dark:text-slate-300">{sup.bankCash || '—'}</td>
                            </>
                          )}
                          <td className="px-2.5 py-2 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">{fmt(row.debit, true)}</td>
                          <td className="px-2.5 py-2 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">{fmt(row.credit, true)}</td>
                          <td className={cn('px-2.5 py-2 text-right font-mono font-medium tabular-nums', row.runningBalance < 0 ? 'text-amber-700 dark:text-amber-400' : 'text-slate-900 dark:text-slate-100')}>
                            {fmtBal(row.runningBalance)}
                          </td>
                          <td className="no-print px-1.5 py-1.5 text-right">
                            <div className="inline-flex gap-0.5">
                              <button type="button" onClick={() => startEdit(row)} className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"><Pencil className="h-3.5 w-3.5" /></button>
                              <button type="button" onClick={() => setDeleteTarget(row)} className="rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"><Trash2 className="h-3.5 w-3.5" /></button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}

                    {/* Quick-add bottom row */}
                    <tr className="no-print border-t-2 border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/40">
                      <td className="px-1.5 py-2"><DatePickerCell compact inputRef={dateRef} value={draft.date} onChange={(d) => setDraft((p) => ({ ...p, date: d }))} /></td>
                      {mode === 'supplier' && (
                        <td className="px-1.5 py-2">
                          <SearchableComboBox compact allowCustom value={draft.entryType} onChange={(v) => setDraft((p) => ({ ...p, entryType: v }))} options={settings.entryTypePrefixes} placeholder="RV" />
                        </td>
                      )}
                      <td className="px-1.5 py-2"><input type="text" placeholder="Description..." value={draft.description} onChange={(e) => setDraft((p) => ({ ...p, description: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && handleAddEntry()} className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900" /></td>
                      {mode === 'finance' && <td className="px-1.5 py-2"><input type="text" placeholder="Voucher" value={draft.voucher} onChange={(e) => setDraft((p) => ({ ...p, voucher: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && handleAddEntry()} className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900" /></td>}
                      {mode === 'supplier' && (
                        <>
                          <td className="px-1.5 py-2"><input type="number" step="any" placeholder="0" value={draft.rate} onChange={(e) => setDraft((p) => ({ ...p, rate: e.target.value }))} className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-right font-mono text-xs dark:border-slate-700 dark:bg-slate-900" /></td>
                          <td className="px-1.5 py-2"><input type="number" step="any" placeholder="pcs" value={draft.qty} onChange={(e) => setDraft((p) => ({ ...p, qty: e.target.value }))} className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-right font-mono text-xs dark:border-slate-700 dark:bg-slate-900" /></td>
                          <td className="px-1.5 py-2"><input type="text" placeholder="INV" value={draft.invoice} onChange={(e) => setDraft((p) => ({ ...p, invoice: e.target.value }))} className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900" /></td>
                          <td className="px-1.5 py-2"><SearchableComboBox compact allowCustom value={draft.bankCash} onChange={(v) => setDraft((p) => ({ ...p, bankCash: v }))} options={settings.bankCashOptions} placeholder="Bank/Cash" /></td>
                        </>
                      )}
                      <td className="px-1.5 py-2"><input type="number" step="any" placeholder="0.00" value={draft.debit} onChange={(e) => setDraft((p) => ({ ...p, debit: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && handleAddEntry()} className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-right font-mono text-xs dark:border-slate-700 dark:bg-slate-900" /></td>
                      <td className="px-1.5 py-2"><input type="number" step="any" placeholder="0.00" value={draft.credit} onChange={(e) => setDraft((p) => ({ ...p, credit: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && handleAddEntry()} className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-right font-mono text-xs dark:border-slate-700 dark:bg-slate-900" /></td>
                      <td className="px-2 py-2 text-right font-mono text-slate-400">Auto-calc</td>
                      <td className="px-1.5 py-2 text-right">
                        <button type="button" onClick={handleAddEntry} disabled={saving} className="inline-flex items-center gap-1 rounded-md bg-teal-700 px-2 py-1.5 text-xs font-medium text-white hover:bg-teal-800"><Plus className="h-3.5 w-3.5" />Add</button>
                      </td>
                    </tr>
                  </tbody>
                  <tfoot className="border-t-2 border-slate-300 bg-slate-50 font-semibold dark:border-slate-700 dark:bg-slate-800/70">
                    <tr>
                      <td className="px-2.5 py-2.5" colSpan={mode === 'supplier' ? 7 : mode === 'finance' ? 3 : 2}>
                        Closing Totals ({filteredEntries.length} rows)
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">{fmt(totals.totalDebit)}</td>
                      <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">{fmt(totals.totalCredit)}</td>
                      <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">{fmtBal(totals.closingBalance)}</td>
                      <td className="no-print" />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </>
          )}
        </section>
      </div>

      <PrintSignatureFooter show={settings.printShowSignatures} />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Ledger Entry"
        description={`Delete "${deleteTarget?.description || 'this entry'}" from ${selectedAccount?.name}? Subsequent Running Balances will immediately recalculate.`}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
        loading={saving}
      />

      <ConfirmDialog
        open={Boolean(deleteAccountTarget)}
        title="Delete Account & Google Sheet Tab"
        description={`Delete "${deleteAccountTarget?.name}" and permanently remove its dedicated Google Sheet tab "${deleteAccountTarget?.sheetTab}"?`}
        confirmLabel="Delete Account"
        onConfirm={handleDeleteAccount}
        onCancel={() => setDeleteAccountTarget(null)}
        loading={saving}
      />
    </div>
  );
};
