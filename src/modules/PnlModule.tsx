import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Pencil,
  Trash2,
  Check,
  X,
  Search,
  UserPlus,
  Users,
  FileText,
  CalendarSearch,
} from 'lucide-react';
import { apiFetch, type SyncMeta } from '../lib/api.ts';
import { formatMoney } from '../../lib/currency.ts';
import { computePnlStatement, formatDisplayDate, isDateInRange } from '../../lib/accounting.ts';
import type {
  AppSettings,
  CurrencyCode,
  EmployeeRecord,
  OperatingExpenseEntry,
  PayrollEntry,
  SalesCogsEntry,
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

export type PnlSubTab = 'sales' | 'expenses' | 'payroll' | 'statement';

interface PnlModuleProps {
  activeSubTab: PnlSubTab;
  onSubTabChange: (tab: PnlSubTab) => void;
  currency: CurrencyCode;
  settings: AppSettings;
  onSettingsUpdated: (next: AppSettings) => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  onDataChanged: () => void;
}

export const PnlModule: React.FC<PnlModuleProps> = ({
  activeSubTab,
  onSubTabChange,
  currency,
  settings,
  onSettingsUpdated,
  onNotify,
  onDataChanged,
}) => {
  const [sales, setSales] = useState<SalesCogsEntry[]>([]);
  const [expenses, setExpenses] = useState<OperatingExpenseEntry[]>([]);
  const [payroll, setPayroll] = useState<PayrollEntry[]>([]);
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Shared Date Range filters
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [lookupDate, setLookupDate] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  // Drafts
  const [salesDraft, setSalesDraft] = useState({ date: todayIso(), refInvoice: '', salesRevenue: '', grossProfit: '', note: '' });
  const [expDraft, setExpDraft] = useState({ date: todayIso(), description: '', category: settings.expenseCategories[0] || '', amount: '' });
  const [payDraft, setPayDraft] = useState({ date: todayIso(), employeeName: '', description: '', amount: '' });
  const salesDateRef = useRef<HTMLButtonElement>(null);
  const expDateRef = useRef<HTMLButtonElement>(null);
  const payDateRef = useRef<HTMLButtonElement>(null);

  // Editing
  const [editSalesId, setEditSalesId] = useState<string | null>(null);
  const [editSales, setEditSales] = useState({ date: '', refInvoice: '', salesRevenue: '', grossProfit: '', note: '' });
  const [editExpId, setEditExpId] = useState<string | null>(null);
  const [editExp, setEditExp] = useState({ date: '', description: '', category: '', amount: '' });
  const [editPayId, setEditPayId] = useState<string | null>(null);
  const [editPay, setEditPay] = useState({ date: '', employeeName: '', description: '', amount: '' });

  // Employee modal & Salary Record Lookup
  const [showAddEmp, setShowAddEmp] = useState(false);
  const [showEmployeeDir, setShowEmployeeDir] = useState(false);
  const [editingEmpId, setEditingEmpId] = useState<string | null>(null);
  const [editEmpForm, setEditEmpForm] = useState({ name: '', phone: '', address: '', roleNotes: '' });
  const [empForm, setEmpForm] = useState({ name: '', phone: '', address: '', roleNotes: '' });
  const [showSalaryRecord, setShowSalaryRecord] = useState(false);
  const [salaryLookupName, setSalaryLookupName] = useState('');

  // Owner's Drawings input for Statement
  const [drawingsInput, setDrawingsInput] = useState(String(settings.ownersDrawings || 0));

  useEffect(() => {
    setDrawingsInput(String(settings.ownersDrawings || 0));
  }, [settings.ownersDrawings]);

  // Delete confirmation
  const [deleteInfo, setDeleteInfo] = useState<{ kind: 'sales' | 'expense' | 'payroll' | 'employee'; id: string; label: string } | null>(null);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [sRes, eRes, pRes] = await Promise.all([
        apiFetch<{ entries: SalesCogsEntry[] }>('/api/pnl/sales'),
        apiFetch<{ entries: OperatingExpenseEntry[] }>('/api/pnl/expenses'),
        apiFetch<{ entries: PayrollEntry[]; employees: EmployeeRecord[] }>('/api/pnl/payroll'),
      ]);
      setSales(sRes.entries);
      setExpenses(eRes.entries);
      setPayroll(pRes.entries);
      setEmployees(pRes.employees);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to load P&L data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fmt = (val: number) => formatMoney(val, currency, settings.currencyMode, settings.usdToBdtRate);

  // Filtered Lists
  const filteredSales = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sales.filter((r) => {
      if (lookupDate && r.date !== lookupDate) return false;
      if (!lookupDate && (fromDate || toDate) && !isDateInRange(r.date, fromDate, toDate)) return false;
      if (!q) return true;
      return (
        r.date.includes(q) ||
        formatDisplayDate(r.date).toLowerCase().includes(q) ||
        r.refInvoice.toLowerCase().includes(q) ||
        r.note.toLowerCase().includes(q) ||
        String(r.salesRevenue).includes(q) ||
        String(r.grossProfit).includes(q)
      );
    });
  }, [sales, fromDate, toDate, lookupDate, searchQuery]);

  const salesTotals = useMemo(
    () => ({
      revenue: filteredSales.reduce((s, r) => s + r.salesRevenue, 0),
      grossProfit: filteredSales.reduce((s, r) => s + r.grossProfit, 0),
    }),
    [filteredSales]
  );

  const filteredExpenses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return expenses.filter((r) => {
      if ((fromDate || toDate) && !isDateInRange(r.date, fromDate, toDate)) return false;
      if (!q) return true;
      return (
        r.date.includes(q) ||
        formatDisplayDate(r.date).toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q) ||
        String(r.amount).includes(q)
      );
    });
  }, [expenses, fromDate, toDate, searchQuery]);

  const expenseTotal = useMemo(
    () => filteredExpenses.reduce((s, r) => s + r.amount, 0),
    [filteredExpenses]
  );

  const filteredPayroll = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return payroll.filter((r) => {
      if ((fromDate || toDate) && !isDateInRange(r.date, fromDate, toDate)) return false;
      if (!q) return true;
      return (
        r.date.includes(q) ||
        formatDisplayDate(r.date).toLowerCase().includes(q) ||
        r.employeeName.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        String(r.amount).includes(q)
      );
    });
  }, [payroll, fromDate, toDate, searchQuery]);

  const payrollTotal = useMemo(
    () => filteredPayroll.reduce((s, r) => s + r.amount, 0),
    [filteredPayroll]
  );

  const employeeOptions = useMemo(() => {
    const set = new Set<string>(employees.map((e) => e.name));
    payroll.forEach((p) => {
      if (p.employeeName) set.add(p.employeeName);
    });
    return Array.from(set).sort();
  }, [employees, payroll]);

  const salaryRecordRows = useMemo(() => {
    const q = salaryLookupName.trim().toLowerCase();
    if (!q) return [];
    return payroll.filter((p) => p.employeeName.toLowerCase().includes(q));
  }, [payroll, salaryLookupName]);

  const salaryRecordTotal = useMemo(
    () => salaryRecordRows.reduce((s, r) => s + r.amount, 0),
    [salaryRecordRows]
  );

  const statement = useMemo(
    () =>
      computePnlStatement(
        sales,
        expenses,
        payroll,
        Number(drawingsInput) || 0,
        fromDate || undefined,
        toDate || undefined
      ),
    [sales, expenses, payroll, drawingsInput, fromDate, toDate]
  );

  // Handlers
  const addSale = async () => {
    if (!salesDraft.date) return onNotify('error', 'Select a date.');
    setSaving(true);
    try {
      const res = await apiFetch<{ entries: SalesCogsEntry[]; sync: SyncMeta }>('/api/pnl/sales', {
        method: 'POST',
        body: JSON.stringify({
          date: salesDraft.date,
          refInvoice: salesDraft.refInvoice.trim(),
          salesRevenue: Number(salesDraft.salesRevenue) || 0,
          grossProfit: Number(salesDraft.grossProfit) || 0,
          note: salesDraft.note.trim(),
        }),
      });
      setSales(res.entries);
      setSalesDraft((p) => ({ ...p, refInvoice: '', salesRevenue: '', grossProfit: '', note: '' }));
      onDataChanged();
      if (res.sync?.warning) onNotify('error', `Sales entry saved locally, sync warning: ${res.sync.warning}`);
      else onNotify('success', res.sync?.syncedToSheets ? 'Sales & COGS entry synced to Google Sheets.' : 'Sales & COGS entry saved.');
      setTimeout(() => salesDateRef.current?.focus(), 40);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save entry');
    } finally {
      setSaving(false);
    }
  };

  const saveSaleEdit = async () => {
    if (!editSalesId) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ entries: SalesCogsEntry[]; sync: SyncMeta }>(`/api/pnl/sales/${editSalesId}`, {
        method: 'PUT',
        body: JSON.stringify({
          date: editSales.date,
          refInvoice: editSales.refInvoice.trim(),
          salesRevenue: Number(editSales.salesRevenue) || 0,
          grossProfit: Number(editSales.grossProfit) || 0,
          note: editSales.note.trim(),
        }),
      });
      setSales(res.entries);
      setEditSalesId(null);
      onDataChanged();
      if (res.sync?.warning) onNotify('error', `Sales entry updated locally, sync warning: ${res.sync.warning}`);
      else onNotify('success', res.sync?.syncedToSheets ? 'Sales entry updated and synced to Google Sheets.' : 'Sales entry updated.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to update entry');
    } finally {
      setSaving(false);
    }
  };

  const addExpense = async () => {
    if (!expDraft.date || !expDraft.category.trim()) {
      return onNotify('error', 'Select date and expense category.');
    }
    setSaving(true);
    try {
      const res = await apiFetch<{ entries: OperatingExpenseEntry[]; sync: SyncMeta }>('/api/pnl/expenses', {
        method: 'POST',
        body: JSON.stringify({
          date: expDraft.date,
          description: expDraft.description.trim(),
          category: expDraft.category.trim(),
          amount: Number(expDraft.amount) || 0,
        }),
      });
      setExpenses(res.entries);
      setExpDraft((p) => ({ ...p, description: '', amount: '' }));
      onDataChanged();
      if (res.sync?.warning) onNotify('error', `Expense saved locally, sync warning: ${res.sync.warning}`);
      else onNotify('success', res.sync?.syncedToSheets ? 'Operating expense synced to Google Sheets.' : 'Operating expense saved.');
      setTimeout(() => expDateRef.current?.focus(), 40);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save expense');
    } finally {
      setSaving(false);
    }
  };

  const saveExpenseEdit = async () => {
    if (!editExpId) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ entries: OperatingExpenseEntry[]; sync: SyncMeta }>(`/api/pnl/expenses/${editExpId}`, {
        method: 'PUT',
        body: JSON.stringify({
          date: editExp.date,
          description: editExp.description.trim(),
          category: editExp.category.trim(),
          amount: Number(editExp.amount) || 0,
        }),
      });
      setExpenses(res.entries);
      setEditExpId(null);
      onDataChanged();
      if (res.sync?.warning) onNotify('error', `Expense updated locally, sync warning: ${res.sync.warning}`);
      else onNotify('success', res.sync?.syncedToSheets ? 'Expense updated and synced to Google Sheets.' : 'Expense updated.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to update expense');
    } finally {
      setSaving(false);
    }
  };

  const addEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!empForm.name.trim()) return onNotify('error', 'Employee name is required.');
    setSaving(true);
    try {
      const res = await apiFetch<{ employees: EmployeeRecord[]; employee: EmployeeRecord; sync: SyncMeta }>(
        '/api/pnl/employees',
        {
          method: 'POST',
          body: JSON.stringify(empForm),
        }
      );
      setEmployees(res.employees);
      setPayDraft((p) => ({ ...p, employeeName: res.employee.name }));
      setEmpForm({ name: '', phone: '', address: '', roleNotes: '' });
      setShowAddEmp(false);
      if (res.sync?.warning) onNotify('error', `Employee enlisted locally, sync warning: ${res.sync.warning}`);
      else onNotify('success', res.sync?.syncedToSheets ? `Enlisted "${res.employee.name}" and synced to Google Sheets.` : `Enlisted employee "${res.employee.name}".`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to enlist employee');
    } finally {
      setSaving(false);
    }
  };

  const saveEmployeeEdit = async () => {
    if (!editingEmpId || !editEmpForm.name.trim()) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ employees: EmployeeRecord[]; sync: SyncMeta }>(`/api/pnl/employees/${editingEmpId}`, {
        method: 'PUT',
        body: JSON.stringify(editEmpForm),
      });
      setEmployees(res.employees);
      setEditingEmpId(null);
      if (res.sync?.warning) onNotify('error', `Employee updated locally, sync warning: ${res.sync.warning}`);
      else onNotify('success', res.sync?.syncedToSheets ? `Updated "${editEmpForm.name.trim()}" and synced to Google Sheets.` : `Updated employee "${editEmpForm.name.trim()}".`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to update employee');
    } finally {
      setSaving(false);
    }
  };

  const addPayroll = async () => {
    if (!payDraft.date || !payDraft.employeeName.trim()) {
      return onNotify('error', 'Select date and employee name.');
    }
    setSaving(true);
    try {
      const res = await apiFetch<{ entries: PayrollEntry[]; sync: SyncMeta }>('/api/pnl/payroll', {
        method: 'POST',
        body: JSON.stringify({
          date: payDraft.date,
          employeeName: payDraft.employeeName.trim(),
          description: payDraft.description.trim(),
          amount: Number(payDraft.amount) || 0,
        }),
      });
      setPayroll(res.entries);
      setPayDraft((p) => ({ ...p, description: '', amount: '' }));
      onDataChanged();
      if (res.sync?.warning) onNotify('error', `Payroll saved locally, sync warning: ${res.sync.warning}`);
      else onNotify('success', res.sync?.syncedToSheets ? 'Payroll entry synced to Google Sheets.' : 'Payroll entry saved.');
      setTimeout(() => payDateRef.current?.focus(), 40);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save payroll entry');
    } finally {
      setSaving(false);
    }
  };

  const savePayrollEdit = async () => {
    if (!editPayId) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ entries: PayrollEntry[]; sync: SyncMeta }>(`/api/pnl/payroll/${editPayId}`, {
        method: 'PUT',
        body: JSON.stringify({
          date: editPay.date,
          employeeName: editPay.employeeName.trim(),
          description: editPay.description.trim(),
          amount: Number(editPay.amount) || 0,
        }),
      });
      setPayroll(res.entries);
      setEditPayId(null);
      onDataChanged();
      if (res.sync?.warning) onNotify('error', `Payroll updated locally, sync warning: ${res.sync.warning}`);
      else onNotify('success', res.sync?.syncedToSheets ? 'Payroll entry updated and synced to Google Sheets.' : 'Payroll entry updated.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to update payroll entry');
    } finally {
      setSaving(false);
    }
  };

  const saveDrawingsToSettings = async () => {
    setSaving(true);
    try {
      const nextSettings: AppSettings = { ...settings, ownersDrawings: Number(drawingsInput) || 0 };
      const res = await apiFetch<{ settings: AppSettings; sync: SyncMeta }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(nextSettings),
      });
      onSettingsUpdated(res.settings);
      onDataChanged();
      if (res.sync?.warning) onNotify('error', `Drawings saved locally, sync warning: ${res.sync.warning}`);
      else onNotify('success', res.sync?.syncedToSheets ? "Owner's Drawings synced to Google Sheets." : "Owner's Drawings saved to Settings.");
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save drawings');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteInfo) return;
    setSaving(true);
    try {
      const url =
        deleteInfo.kind === 'sales'
          ? `/api/pnl/sales/${deleteInfo.id}`
          : deleteInfo.kind === 'expense'
            ? `/api/pnl/expenses/${deleteInfo.id}`
            : deleteInfo.kind === 'employee'
              ? `/api/pnl/employees/${deleteInfo.id}`
              : `/api/pnl/payroll/${deleteInfo.id}`;
      let sync: SyncMeta | undefined;
      if (deleteInfo.kind === 'sales') {
        const res = await apiFetch<{ entries: SalesCogsEntry[]; sync: SyncMeta }>(url, { method: 'DELETE' });
        setSales(res.entries);
        sync = res.sync;
      } else if (deleteInfo.kind === 'expense') {
        const res = await apiFetch<{ entries: OperatingExpenseEntry[]; sync: SyncMeta }>(url, { method: 'DELETE' });
        setExpenses(res.entries);
        sync = res.sync;
      } else if (deleteInfo.kind === 'employee') {
        const res = await apiFetch<{ employees: EmployeeRecord[]; sync: SyncMeta }>(url, { method: 'DELETE' });
        setEmployees(res.employees);
        sync = res.sync;
      } else {
        const res = await apiFetch<{ entries: PayrollEntry[]; sync: SyncMeta }>(url, { method: 'DELETE' });
        setPayroll(res.entries);
        sync = res.sync;
      }
      setDeleteInfo(null);
      if (deleteInfo.kind !== 'employee') onDataChanged();
      if (sync?.warning) onNotify('error', `Deleted locally, sync warning: ${sync.warning}`);
      else onNotify('success', sync?.syncedToSheets ? 'Entry deleted and synced to Google Sheets.' : 'Entry deleted.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to delete entry');
    } finally {
      setSaving(false);
    }
  };

  const handleExport = (type: 'csv' | 'excel') => {
    if (activeSubTab === 'sales') {
      const headers = ['Date', 'Ref/Invoice', 'Sales Revenue', 'Gross Profit', 'Note'];
      const rows = filteredSales.map((r) => [formatDisplayDate(r.date), r.refInvoice, r.salesRevenue, r.grossProfit, r.note]);
      const footer = ['TOTAL', `${filteredSales.length} rows`, salesTotals.revenue, salesTotals.grossProfit, ''];
      type === 'csv' ? exportRowsToCsv('Sales_COGS_Log', headers, rows, footer) : exportRowsToExcel('Sales_COGS_Log', headers, rows, footer);
    } else if (activeSubTab === 'expenses') {
      const headers = ['Date', 'Description', 'Expense Category', 'Amount'];
      const rows = filteredExpenses.map((r) => [formatDisplayDate(r.date), r.description, r.category, r.amount]);
      const footer = ['TOTAL', `${filteredExpenses.length} rows`, '', expenseTotal];
      type === 'csv' ? exportRowsToCsv('Operating_Expense_Log', headers, rows, footer) : exportRowsToExcel('Operating_Expense_Log', headers, rows, footer);
    } else if (activeSubTab === 'payroll') {
      if (showSalaryRecord && salaryLookupName.trim()) {
        const headers = ['Date', 'Employee Name', 'Description', 'Amount'];
        const rows = salaryRecordRows.map((r) => [formatDisplayDate(r.date), r.employeeName, r.description, r.amount]);
        const footer = ['TOTAL PAID', salaryLookupName, `${salaryRecordRows.length} payments`, salaryRecordTotal];
        type === 'csv' ? exportRowsToCsv(`Salary_Record_${salaryLookupName}`, headers, rows, footer) : exportRowsToExcel(`Salary_Record_${salaryLookupName}`, headers, rows, footer);
      } else {
        const headers = ['Date', 'Employee Name', 'Description', 'Amount'];
        const rows = filteredPayroll.map((r) => [formatDisplayDate(r.date), r.employeeName, r.description, r.amount]);
        const footer = ['TOTAL', `${filteredPayroll.length} rows`, '', payrollTotal];
        type === 'csv' ? exportRowsToCsv('Payroll_Wages', headers, rows, footer) : exportRowsToExcel('Payroll_Wages', headers, rows, footer);
      }
    } else {
      const headers = ['Line Item', `Amount (${currency})`];
      const rows: Array<Array<string | number>> = [
        ['Total Sales Revenue', statement.salesRevenue],
        ['Gross Profit', statement.grossProfit],
        ['Gross Margin %', `${statement.grossMarginPct}%`],
        ['Total Operating Expenses', statement.operatingExpenses],
        ['Total Payroll & Wages', statement.payrollWages],
        ['Net Profit', statement.netProfit],
        ["Owner's Drawings", statement.ownersDrawings],
        ["Net Profit After Owner's Drawings", statement.netProfitAfterDrawings],
        ['', ''],
        ['Expense Category Breakdown', ''],
        ...statement.expenseBreakdown.map((c) => [c.category, c.amount]),
      ];
      type === 'csv' ? exportRowsToCsv('PnL_Statement', headers, rows) : exportRowsToExcel('PnL_Statement', headers, rows);
    }
  };

  const tabTitles: Record<PnlSubTab, string> = {
    sales: 'Sales & COGS Log (Sales_COGS_Log)',
    expenses: 'Operating Expense Log (Operating_Expense_Log)',
    payroll: showSalaryRecord && salaryLookupName ? `Salary Record — ${salaryLookupName}` : 'Payroll & Wages (Payroll_Wages)',
    statement: 'Profit & Loss Statement Dashboard',
  };

  return (
    <div className="print-expand space-y-4">
      <PrintBrandHeader
        settings={settings}
        reportTitle={tabTitles[activeSubTab]}
        filterMeta={
          lookupDate
            ? `Date Lookup: ${formatDisplayDate(lookupDate)}`
            : fromDate || toDate
              ? `Range: ${fromDate ? formatDisplayDate(fromDate) : 'Start'} to ${toDate ? formatDisplayDate(toDate) : 'Today'}`
              : 'All Dates'
        }
        currency={currency}
      />

      {/* Header & Toolbar */}
      <div className="no-print flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            P&amp;L Management
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Sales &amp; COGS · Operating Expenses · Payroll &amp; Wages · P&amp;L Statement
          </p>
        </div>
        <ExportToolbar
          onPrint={() => triggerPrintWithPageSetup(settings)}
          onExportCsv={() => handleExport('csv')}
          onExportExcel={() => handleExport('excel')}
        />
      </div>

      {/* Sub-Tab Bar */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-2 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-800">
          {([
            { id: 'sales', label: 'Sales & COGS Log' },
            { id: 'expenses', label: 'Operating Expense Log' },
            { id: 'payroll', label: 'Payroll & Wages' },
            { id: 'statement', label: 'P&L Statement Dashboard' },
          ] as const).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                onSubTabChange(t.id);
                setSearchQuery('');
              }}
              className={cn(
                'rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0',
                activeSubTab === t.id
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Date Range Filter */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="w-32">
            <DatePickerCell compact value={fromDate} onChange={(d) => { setLookupDate(''); setFromDate(d); }} placeholder="From date" allowClear />
          </div>
          <span className="text-xs text-slate-400">to</span>
          <div className="w-32">
            <DatePickerCell compact value={toDate} onChange={(d) => { setLookupDate(''); setToDate(d); }} placeholder="To date" allowClear />
          </div>
        </div>
      </div>

      {/* TAB 3A: Sales & COGS Log */}
      {activeSubTab === 'sales' && (
        <div className="space-y-4">
          {/* Sticky Summary Dashboard */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total Sales Revenue</div>
              <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {fmt(salesTotals.revenue)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total Gross Profit</div>
              <div className="mt-1 font-mono text-base font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                {fmt(salesTotals.grossProfit)}
              </div>
            </div>
            <div className="no-print rounded-lg border border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <CalendarSearch className="h-3.5 w-3.5" />
                Single-Date Sales Lookup
              </div>
              <DatePickerCell compact value={lookupDate} onChange={setLookupDate} placeholder="Pick single date..." allowClear />
            </div>
          </div>

          <div className="no-print relative max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search entries"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 print-expand">
            <table className="print-table w-full min-w-[760px] border-collapse text-xs">
              <thead className="bg-slate-50 text-slate-600 dark:bg-slate-800/80 dark:text-slate-300">
                <tr className="border-b border-slate-200 dark:border-slate-700">
                  <th className="w-36 px-3 py-2.5 text-left font-semibold">Date</th>
                  <th className="w-36 px-3 py-2.5 text-left font-semibold">Ref/Invoice</th>
                  <th className="w-40 px-3 py-2.5 text-right font-semibold">Sales Revenue</th>
                  <th className="w-40 px-3 py-2.5 text-right font-semibold">Gross Profit</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Note</th>
                  <th className="no-print w-24 px-3 py-2.5 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {!loading && filteredSales.length === 0 && (
                  <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-400">No sales records found for this filter.</td></tr>
                )}
                {filteredSales.map((row) =>
                  editSalesId === row.id ? (
                    <tr key={row.id}>
                      <td className="px-2 py-1.5"><DatePickerCell compact value={editSales.date} onChange={(d) => setEditSales((p) => ({ ...p, date: d }))} /></td>
                      <td className="px-2 py-1.5"><input type="text" value={editSales.refInvoice} onChange={(e) => setEditSales((p) => ({ ...p, refInvoice: e.target.value }))} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-950" /></td>
                      <td className="px-2 py-1.5"><input type="number" step="any" value={editSales.salesRevenue} onChange={(e) => setEditSales((p) => ({ ...p, salesRevenue: e.target.value }))} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-right font-mono text-xs dark:border-slate-600 dark:bg-slate-950" /></td>
                      <td className="px-2 py-1.5"><input type="number" step="any" value={editSales.grossProfit} onChange={(e) => setEditSales((p) => ({ ...p, grossProfit: e.target.value }))} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-right font-mono text-xs dark:border-slate-600 dark:bg-slate-950" /></td>
                      <td className="px-2 py-1.5"><input type="text" value={editSales.note} onChange={(e) => setEditSales((p) => ({ ...p, note: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && saveSaleEdit()} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-950" /></td>
                      <td className="no-print px-2 py-1.5 text-right">
                        <div className="inline-flex gap-1">
                          <button type="button" onClick={saveSaleEdit} className="rounded p-1.5 text-emerald-600 hover:bg-emerald-50"><Check className="h-3.5 w-3.5" /></button>
                          <button type="button" onClick={() => setEditSalesId(null)} className="rounded p-1.5 text-slate-500 hover:bg-slate-100"><X className="h-3.5 w-3.5" /></button>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    <tr key={row.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                      <td className="px-3 py-2 font-mono tabular-nums">{formatDisplayDate(row.date)}</td>
                      <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-300">{row.refInvoice || '—'}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums font-medium">{fmt(row.salesRevenue)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">{fmt(row.grossProfit)}</td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{row.note || '—'}</td>
                      <td className="no-print px-2 py-1.5 text-right">
                        <div className="inline-flex gap-0.5">
                          <button type="button" onClick={() => { setEditSalesId(row.id); setEditSales({ date: row.date, refInvoice: row.refInvoice, salesRevenue: String(row.salesRevenue), grossProfit: String(row.grossProfit), note: row.note }); }} className="rounded p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"><Pencil className="h-3.5 w-3.5" /></button>
                          <button type="button" onClick={() => setDeleteInfo({ kind: 'sales', id: row.id, label: `${formatDisplayDate(row.date)} ${row.refInvoice}` })} className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"><Trash2 className="h-3.5 w-3.5" /></button>
                        </div>
                      </td>
                    </tr>
                  )
                )}
                <tr className="no-print border-t-2 border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/40">
                  <td className="px-2 py-2"><DatePickerCell compact inputRef={salesDateRef} value={salesDraft.date} onChange={(d) => setSalesDraft((p) => ({ ...p, date: d }))} /></td>
                  <td className="px-2 py-2"><input type="text" placeholder="INV-001" value={salesDraft.refInvoice} onChange={(e) => setSalesDraft((p) => ({ ...p, refInvoice: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && addSale()} className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900" /></td>
                  <td className="px-2 py-2"><input type="number" step="any" placeholder="0.00" value={salesDraft.salesRevenue} onChange={(e) => setSalesDraft((p) => ({ ...p, salesRevenue: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && addSale()} className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-right font-mono text-xs dark:border-slate-700 dark:bg-slate-900" /></td>
                  <td className="px-2 py-2"><input type="number" step="any" placeholder="0.00" value={salesDraft.grossProfit} onChange={(e) => setSalesDraft((p) => ({ ...p, grossProfit: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && addSale()} className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-right font-mono text-xs dark:border-slate-700 dark:bg-slate-900" /></td>
                  <td className="px-2 py-2"><input type="text" placeholder="Optional note" value={salesDraft.note} onChange={(e) => setSalesDraft((p) => ({ ...p, note: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && addSale()} className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900" /></td>
                  <td className="px-2 py-2 text-right">
                    <button type="button" onClick={addSale} disabled={saving} className="inline-flex items-center gap-1 rounded-md bg-teal-700 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800"><Plus className="h-3.5 w-3.5" />Add</button>
                  </td>
                </tr>
              </tbody>
              <tfoot className="border-t-2 border-slate-300 bg-slate-50 font-semibold dark:border-slate-700 dark:bg-slate-800/70">
                <tr>
                  <td className="px-3 py-2.5" colSpan={2}>Totals ({filteredSales.length} entries)</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums">{fmt(salesTotals.revenue)}</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">{fmt(salesTotals.grossProfit)}</td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3B: Operating Expense Log */}
      {activeSubTab === 'expenses' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 sm:min-w-[260px] dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total Operating Expenses</div>
              <div className="mt-1 font-mono text-base font-semibold tabular-nums text-red-600 dark:text-red-400">
                {fmt(expenseTotal)}
              </div>
            </div>
            <div className="no-print relative w-full max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Search entries"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="overflow-visible rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 print-expand">
            <div className="overflow-x-auto print-expand">
              <table className="print-table w-full min-w-[780px] border-collapse text-xs">
                <thead className="bg-slate-50 text-slate-600 dark:bg-slate-800/80 dark:text-slate-300">
                  <tr className="border-b border-slate-200 dark:border-slate-700">
                    <th className="w-36 px-3 py-2.5 text-left font-semibold">Date</th>
                    <th className="px-3 py-2.5 text-left font-semibold">Description</th>
                    <th className="w-72 px-3 py-2.5 text-left font-semibold">Expense Category</th>
                    <th className="w-36 px-3 py-2.5 text-right font-semibold">Amount</th>
                    <th className="no-print w-24 px-3 py-2.5 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {!loading && filteredExpenses.length === 0 && (
                    <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-400">No operating expenses logged yet.</td></tr>
                  )}
                  {filteredExpenses.map((row) =>
                    editExpId === row.id ? (
                      <tr key={row.id}>
                        <td className="px-2 py-1.5"><DatePickerCell compact value={editExp.date} onChange={(d) => setEditExp((p) => ({ ...p, date: d }))} /></td>
                        <td className="px-2 py-1.5"><input type="text" value={editExp.description} onChange={(e) => setEditExp((p) => ({ ...p, description: e.target.value }))} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-950" /></td>
                        <td className="px-2 py-1.5"><SearchableComboBox compact value={editExp.category} onChange={(val) => setEditExp((p) => ({ ...p, category: val }))} options={settings.expenseCategories} /></td>
                        <td className="px-2 py-1.5"><input type="number" step="any" value={editExp.amount} onChange={(e) => setEditExp((p) => ({ ...p, amount: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && saveExpenseEdit()} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-right font-mono text-xs dark:border-slate-600 dark:bg-slate-950" /></td>
                        <td className="no-print px-2 py-1.5 text-right">
                          <div className="inline-flex gap-1">
                            <button type="button" onClick={saveExpenseEdit} className="rounded p-1.5 text-emerald-600 hover:bg-emerald-50"><Check className="h-3.5 w-3.5" /></button>
                            <button type="button" onClick={() => setEditExpId(null)} className="rounded p-1.5 text-slate-500 hover:bg-slate-100"><X className="h-3.5 w-3.5" /></button>
                          </div>
                        </td>
                      </tr>
                    ) : (
                      <tr key={row.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                        <td className="px-3 py-2 font-mono tabular-nums">{formatDisplayDate(row.date)}</td>
                        <td className="px-3 py-2">{row.description || '—'}</td>
                        <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{row.category}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-red-600 dark:text-red-400">{fmt(row.amount)}</td>
                        <td className="no-print px-2 py-1.5 text-right">
                          <div className="inline-flex gap-0.5">
                            <button type="button" onClick={() => { setEditExpId(row.id); setEditExp({ date: row.date, description: row.description, category: row.category, amount: String(row.amount) }); }} className="rounded p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"><Pencil className="h-3.5 w-3.5" /></button>
                            <button type="button" onClick={() => setDeleteInfo({ kind: 'expense', id: row.id, label: row.category })} className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"><Trash2 className="h-3.5 w-3.5" /></button>
                          </div>
                        </td>
                      </tr>
                    )
                  )}
                  <tr className="no-print border-t-2 border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/40">
                    <td className="px-2 py-2"><DatePickerCell compact inputRef={expDateRef} value={expDraft.date} onChange={(d) => setExpDraft((p) => ({ ...p, date: d }))} /></td>
                    <td className="px-2 py-2"><input type="text" placeholder="Expense description..." value={expDraft.description} onChange={(e) => setExpDraft((p) => ({ ...p, description: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && addExpense()} className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900" /></td>
                    <td className="px-2 py-2">
                      <SearchableComboBox
                        compact
                        value={expDraft.category}
                        onChange={(val) => setExpDraft((p) => ({ ...p, category: val }))}
                        options={settings.expenseCategories}
                        placeholder="Type to search category..."
                      />
                    </td>
                    <td className="px-2 py-2"><input type="number" step="any" placeholder="0.00" value={expDraft.amount} onChange={(e) => setExpDraft((p) => ({ ...p, amount: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && addExpense()} className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-right font-mono text-xs dark:border-slate-700 dark:bg-slate-900" /></td>
                    <td className="px-2 py-2 text-right">
                      <button type="button" onClick={addExpense} disabled={saving} className="inline-flex items-center gap-1 rounded-md bg-teal-700 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800"><Plus className="h-3.5 w-3.5" />Add</button>
                    </td>
                  </tr>
                </tbody>
                <tfoot className="border-t-2 border-slate-300 bg-slate-50 font-semibold dark:border-slate-700 dark:bg-slate-800/70">
                  <tr>
                    <td className="px-3 py-2.5" colSpan={3}>Total Operating Expenses ({filteredExpenses.length} entries)</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-red-600 dark:text-red-400">{fmt(expenseTotal)}</td>
                    <td className="no-print" />
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3C: Payroll & Wages */}
      {activeSubTab === 'payroll' && (
        <div className="space-y-4">
          <div className="no-print flex flex-wrap items-center justify-between gap-3">
            <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 sm:min-w-[240px] dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total Payroll &amp; Wages</div>
              <div className="mt-1 font-mono text-base font-semibold tabular-nums text-red-600 dark:text-red-400">
                {fmt(payrollTotal)}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSalaryRecord((s) => !s)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0',
                  showSalaryRecord
                    ? 'border-teal-700 bg-teal-50 text-teal-800 dark:border-teal-500 dark:bg-teal-950/40 dark:text-teal-200'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                )}
              >
                <FileText className="h-3.5 w-3.5" />
                Salary Record
              </button>
              <button
                type="button"
                onClick={() => setShowEmployeeDir((s) => !s)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0',
                  showEmployeeDir
                    ? 'border-teal-700 bg-teal-50 text-teal-800 dark:border-teal-500 dark:bg-teal-950/40 dark:text-teal-200'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                )}
              >
                <Users className="h-3.5 w-3.5" />
                Employees ({employees.length})
              </button>
              <button
                type="button"
                onClick={() => setShowAddEmp((s) => !s)}
                className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3 py-2 text-xs font-medium text-white hover:bg-teal-800 whitespace-nowrap shrink-0"
              >
                <UserPlus className="h-3.5 w-3.5" />
                + Enlist Employee
              </button>
            </div>
          </div>

          {/* Enlisted Employees Directory */}
          {showEmployeeDir && (
            <div className="no-print rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="mb-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                Enlisted Employees ({employees.length})
              </h3>
              {employees.length === 0 ? (
                <p className="text-xs text-slate-400">No employees enlisted yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800">
                      <tr className="border-b border-slate-200 dark:border-slate-700">
                        <th className="px-2.5 py-2 text-left font-semibold">Name</th>
                        <th className="px-2.5 py-2 text-left font-semibold">Phone</th>
                        <th className="px-2.5 py-2 text-left font-semibold">Address</th>
                        <th className="px-2.5 py-2 text-left font-semibold">Role / Notes</th>
                        <th className="w-20 px-2.5 py-2 text-right font-semibold">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {employees.map((emp) =>
                        editingEmpId === emp.id ? (
                          <tr key={emp.id}>
                            <td className="px-2 py-1.5"><input type="text" value={editEmpForm.name} onChange={(e) => setEditEmpForm((p) => ({ ...p, name: e.target.value }))} className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-600 dark:bg-slate-950" /></td>
                            <td className="px-2 py-1.5"><input type="text" value={editEmpForm.phone} onChange={(e) => setEditEmpForm((p) => ({ ...p, phone: e.target.value }))} className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs dark:border-slate-600 dark:bg-slate-950" /></td>
                            <td className="px-2 py-1.5"><input type="text" value={editEmpForm.address} onChange={(e) => setEditEmpForm((p) => ({ ...p, address: e.target.value }))} className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-600 dark:bg-slate-950" /></td>
                            <td className="px-2 py-1.5"><input type="text" value={editEmpForm.roleNotes} onChange={(e) => setEditEmpForm((p) => ({ ...p, roleNotes: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && saveEmployeeEdit()} className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-600 dark:bg-slate-950" /></td>
                            <td className="px-2 py-1.5 text-right">
                              <div className="inline-flex gap-1">
                                <button type="button" onClick={saveEmployeeEdit} disabled={saving} className="rounded p-1 text-emerald-600 hover:bg-emerald-50"><Check className="h-3.5 w-3.5" /></button>
                                <button type="button" onClick={() => setEditingEmpId(null)} className="rounded p-1 text-slate-500 hover:bg-slate-100"><X className="h-3.5 w-3.5" /></button>
                              </div>
                            </td>
                          </tr>
                        ) : (
                          <tr key={emp.id}>
                            <td className="px-2.5 py-2 font-medium">{emp.name}</td>
                            <td className="px-2.5 py-2 font-mono text-slate-600 dark:text-slate-300">{emp.phone || '—'}</td>
                            <td className="px-2.5 py-2 text-slate-600 dark:text-slate-300">{emp.address || '—'}</td>
                            <td className="px-2.5 py-2 text-slate-600 dark:text-slate-300">{emp.roleNotes || '—'}</td>
                            <td className="px-2.5 py-2 text-right">
                              <div className="inline-flex gap-0.5">
                                <button type="button" onClick={() => { setEditingEmpId(emp.id); setEditEmpForm({ name: emp.name, phone: emp.phone, address: emp.address, roleNotes: emp.roleNotes }); }} className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"><Pencil className="h-3.5 w-3.5" /></button>
                                <button type="button" onClick={() => setDeleteInfo({ kind: 'employee', id: emp.id, label: `employee ${emp.name}` })} className="rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"><Trash2 className="h-3.5 w-3.5" /></button>
                              </div>
                            </td>
                          </tr>
                        )
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Add Employee Form */}
          {showAddEmp && (
            <form onSubmit={addEmployee} className="no-print rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Enlist New Employee</h3>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <input type="text" required placeholder="Employee Name *" value={empForm.name} onChange={(e) => setEmpForm((p) => ({ ...p, name: e.target.value }))} className="rounded-md border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
                <input type="text" placeholder="Phone Number" value={empForm.phone} onChange={(e) => setEmpForm((p) => ({ ...p, phone: e.target.value }))} className="rounded-md border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
                <input type="text" placeholder="Address" value={empForm.address} onChange={(e) => setEmpForm((p) => ({ ...p, address: e.target.value }))} className="rounded-md border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
                <input type="text" placeholder="Role / Notes" value={empForm.roleNotes} onChange={(e) => setEmpForm((p) => ({ ...p, roleNotes: e.target.value }))} className="rounded-md border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
              </div>
              <div className="mt-3 flex justify-end gap-2">
                <button type="button" onClick={() => setShowAddEmp(false)} className="rounded-md border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700">Cancel</button>
                <button type="submit" disabled={saving} className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800">Save Employee</button>
              </div>
            </form>
          )}

          {/* Salary Record Lookup Panel */}
          {showSalaryRecord && (
            <div className="rounded-lg border border-teal-700/30 bg-teal-50/30 p-4 dark:border-teal-700/40 dark:bg-teal-950/20">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div className="w-full max-w-sm">
                  <label className="mb-1 block text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Salary Record Lookup
                  </label>
                  <SearchableComboBox
                    value={salaryLookupName}
                    onChange={setSalaryLookupName}
                    options={employeeOptions}
                    allowCustom
                    placeholder="Select or type employee name"
                  />
                </div>
                {salaryLookupName.trim() && (
                  <div className="text-right">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Total Paid Salary</div>
                    <div className="font-mono text-lg font-semibold tabular-nums text-teal-800 dark:text-teal-300">
                      {fmt(salaryRecordTotal)}
                    </div>
                  </div>
                )}
              </div>
              {salaryLookupName.trim() && (
                <div className="mt-3 overflow-x-auto rounded-md border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
                  <table className="print-table w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800">
                      <tr className="border-b border-slate-200 dark:border-slate-700">
                        <th className="px-3 py-2 text-left font-semibold">Date</th>
                        <th className="px-3 py-2 text-left font-semibold">Employee</th>
                        <th className="px-3 py-2 text-left font-semibold">Description</th>
                        <th className="px-3 py-2 text-right font-semibold">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {salaryRecordRows.length === 0 ? (
                        <tr><td colSpan={4} className="px-3 py-4 text-center text-slate-400">No payments found for &quot;{salaryLookupName}&quot;.</td></tr>
                      ) : (
                        salaryRecordRows.map((r) => (
                          <tr key={r.id}>
                            <td className="px-3 py-2 font-mono">{formatDisplayDate(r.date)}</td>
                            <td className="px-3 py-2 font-medium">{r.employeeName}</td>
                            <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{r.description || '—'}</td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">{fmt(r.amount)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Main Payroll Table */}
          <div className="overflow-visible rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 print-expand">
            <div className="overflow-x-auto print-expand">
              <table className="print-table w-full min-w-[740px] border-collapse text-xs">
                <thead className="bg-slate-50 text-slate-600 dark:bg-slate-800/80 dark:text-slate-300">
                  <tr className="border-b border-slate-200 dark:border-slate-700">
                    <th className="w-36 px-3 py-2.5 text-left font-semibold">Date</th>
                    <th className="w-56 px-3 py-2.5 text-left font-semibold">Employee Name</th>
                    <th className="px-3 py-2.5 text-left font-semibold">Description</th>
                    <th className="w-36 px-3 py-2.5 text-right font-semibold">Amount</th>
                    <th className="no-print w-24 px-3 py-2.5 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {!loading && filteredPayroll.length === 0 && (
                    <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-400">No payroll payments logged yet.</td></tr>
                  )}
                  {filteredPayroll.map((row) =>
                    editPayId === row.id ? (
                      <tr key={row.id}>
                        <td className="px-2 py-1.5"><DatePickerCell compact value={editPay.date} onChange={(d) => setEditPay((p) => ({ ...p, date: d }))} /></td>
                        <td className="px-2 py-1.5"><SearchableComboBox compact allowCustom value={editPay.employeeName} onChange={(val) => setEditPay((p) => ({ ...p, employeeName: val }))} options={employeeOptions} /></td>
                        <td className="px-2 py-1.5"><input type="text" value={editPay.description} onChange={(e) => setEditPay((p) => ({ ...p, description: e.target.value }))} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-950" /></td>
                        <td className="px-2 py-1.5"><input type="number" step="any" value={editPay.amount} onChange={(e) => setEditPay((p) => ({ ...p, amount: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && savePayrollEdit()} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-right font-mono text-xs dark:border-slate-600 dark:bg-slate-950" /></td>
                        <td className="no-print px-2 py-1.5 text-right">
                          <div className="inline-flex gap-1">
                            <button type="button" onClick={savePayrollEdit} className="rounded p-1.5 text-emerald-600 hover:bg-emerald-50"><Check className="h-3.5 w-3.5" /></button>
                            <button type="button" onClick={() => setEditPayId(null)} className="rounded p-1.5 text-slate-500 hover:bg-slate-100"><X className="h-3.5 w-3.5" /></button>
                          </div>
                        </td>
                      </tr>
                    ) : (
                      <tr key={row.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                        <td className="px-3 py-2 font-mono tabular-nums">{formatDisplayDate(row.date)}</td>
                        <td className="px-3 py-2 font-medium">{row.employeeName}</td>
                        <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{row.description || '—'}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-red-600 dark:text-red-400">{fmt(row.amount)}</td>
                        <td className="no-print px-2 py-1.5 text-right">
                          <div className="inline-flex gap-0.5">
                            <button type="button" onClick={() => { setEditPayId(row.id); setEditPay({ date: row.date, employeeName: row.employeeName, description: row.description, amount: String(row.amount) }); }} className="rounded p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"><Pencil className="h-3.5 w-3.5" /></button>
                            <button type="button" onClick={() => setDeleteInfo({ kind: 'payroll', id: row.id, label: `${row.employeeName} ${formatDisplayDate(row.date)}` })} className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"><Trash2 className="h-3.5 w-3.5" /></button>
                          </div>
                        </td>
                      </tr>
                    )
                  )}
                  <tr className="no-print border-t-2 border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/40">
                    <td className="px-2 py-2"><DatePickerCell compact inputRef={payDateRef} value={payDraft.date} onChange={(d) => setPayDraft((p) => ({ ...p, date: d }))} /></td>
                    <td className="px-2 py-2">
                      <SearchableComboBox
                        compact
                        allowCustom
                        value={payDraft.employeeName}
                        onChange={(val) => setPayDraft((p) => ({ ...p, employeeName: val }))}
                        options={employeeOptions}
                        placeholder="Select employee..."
                      />
                    </td>
                    <td className="px-2 py-2"><input type="text" placeholder="Salary / advance / bonus..." value={payDraft.description} onChange={(e) => setPayDraft((p) => ({ ...p, description: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && addPayroll()} className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900" /></td>
                    <td className="px-2 py-2"><input type="number" step="any" placeholder="0.00" value={payDraft.amount} onChange={(e) => setPayDraft((p) => ({ ...p, amount: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && addPayroll()} className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-right font-mono text-xs dark:border-slate-700 dark:bg-slate-900" /></td>
                    <td className="px-2 py-2 text-right">
                      <button type="button" onClick={addPayroll} disabled={saving} className="inline-flex items-center gap-1 rounded-md bg-teal-700 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800"><Plus className="h-3.5 w-3.5" />Add</button>
                    </td>
                  </tr>
                </tbody>
                <tfoot className="border-t-2 border-slate-300 bg-slate-50 font-semibold dark:border-slate-700 dark:bg-slate-800/70">
                  <tr>
                    <td className="px-3 py-2.5" colSpan={3}>Total Payroll &amp; Wages ({filteredPayroll.length} entries)</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-red-600 dark:text-red-400">{fmt(payrollTotal)}</td>
                    <td className="no-print" />
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3D: P&L Statement Dashboard */}
      {activeSubTab === 'statement' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Profit &amp; Loss Statement
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {fromDate || toDate
                  ? `${fromDate ? formatDisplayDate(fromDate) : 'Beginning'} — ${toDate ? formatDisplayDate(toDate) : 'Today'}`
                  : 'All recorded dates'}
              </p>

              <div className="mt-4 divide-y divide-slate-100 text-sm dark:divide-slate-800">
                <div className="flex items-center justify-between py-2.5">
                  <span className="text-slate-600 dark:text-slate-400">Total Sales Revenue</span>
                  <span className="font-mono font-semibold tabular-nums">{fmt(statement.salesRevenue)}</span>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <span className="text-slate-600 dark:text-slate-400">
                    Gross Profit · <span className="font-mono text-xs">{statement.grossMarginPct.toFixed(1)}%</span> margin
                  </span>
                  <span className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {fmt(statement.grossProfit)}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <span className="text-slate-600 dark:text-slate-400">Less: Total Operating Expenses</span>
                  <span className="font-mono font-medium tabular-nums text-red-600 dark:text-red-400">
                    -{fmt(statement.operatingExpenses)}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <span className="text-slate-600 dark:text-slate-400">Less: Total Payroll &amp; Wages</span>
                  <span className="font-mono font-medium tabular-nums text-red-600 dark:text-red-400">
                    -{fmt(statement.payrollWages)}
                  </span>
                </div>
                <div className="flex items-center justify-between py-3 bg-slate-50/70 px-2 rounded dark:bg-slate-800/40">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">Net Profit</span>
                  <span
                    className={cn(
                      'font-mono text-base font-bold tabular-nums',
                      statement.netProfit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                    )}
                  >
                    {fmt(statement.netProfit)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <span className="text-slate-600 dark:text-slate-400">Less: Owner&apos;s Drawings</span>
                  <div className="no-print flex items-center gap-2">
                    <input
                      type="number"
                      step="any"
                      value={drawingsInput}
                      onChange={(e) => setDrawingsInput(e.target.value)}
                      className="w-32 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-right font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                    />
                    <button
                      type="button"
                      onClick={saveDrawingsToSettings}
                      disabled={saving}
                      className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                    >
                      Save
                    </button>
                  </div>
                  <span className="print-only font-mono tabular-nums text-red-600">
                    -{fmt(statement.ownersDrawings)}
                  </span>
                </div>
                <div className="flex items-center justify-between py-3 bg-teal-50/50 px-2 rounded dark:bg-teal-950/30">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    Net Profit After Owner&apos;s Drawings
                  </span>
                  <span
                    className={cn(
                      'font-mono text-base font-bold tabular-nums',
                      statement.netProfitAfterDrawings >= 0 ? 'text-teal-800 dark:text-teal-300' : 'text-red-600 dark:text-red-400'
                    )}
                  >
                    {fmt(statement.netProfitAfterDrawings)}
                  </span>
                </div>
              </div>
            </div>

            {/* Expense Breakdown */}
            <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Operating Expenses Breakdown by Category
              </h2>
              <div className="mt-3 overflow-x-auto">
                <table className="print-table w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800">
                    <tr className="border-b border-slate-200 dark:border-slate-700">
                      <th className="px-3 py-2 text-left font-semibold">Category</th>
                      <th className="px-3 py-2 text-right font-semibold">Share</th>
                      <th className="px-3 py-2 text-right font-semibold">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {statement.expenseBreakdown.length === 0 ? (
                      <tr><td colSpan={3} className="px-3 py-8 text-center text-slate-400">No operating expenses recorded in this range.</td></tr>
                    ) : (
                      statement.expenseBreakdown.map((item) => (
                        <tr key={item.category}>
                          <td className="px-3 py-2">{item.category}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-500">{item.pctOfExpenses.toFixed(1)}%</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums font-medium">{fmt(item.amount)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      <PrintSignatureFooter show={settings.printShowSignatures} />

      <ConfirmDialog
        open={Boolean(deleteInfo)}
        title="Delete Entry"
        description={`Delete "${deleteInfo?.label || 'this entry'}"? This action will be recorded in the Audit Log.`}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteInfo(null)}
        loading={saving}
      />
    </div>
  );
};
