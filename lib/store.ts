import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  DEFAULT_SETTINGS,
  BASE_SHEET_TABS,
  sanitizeSheetTabName,
} from './constants.ts';
import {
  recalculateCashbook,
  recalculateFinanceLedger,
  recalculateShopLedger,
  recalculateCreditMinusDebit,
  recalculateSupplierLedger,
  summarizeLedger,
  computePnlStatement,
} from './accounting.ts';
import {
  getSheetsEnvConfig,
  getRows,
  replaceTabRows,
  createSheetTab,
  renameSheetTab,
  deleteSheetTab,
  formatCurrencyColumn,
  getCurrencyColsForBaseTab,
  verifyAndRepairTabs,
  getHealthStatus,
} from './sheets.ts';
import type {
  AccountIndexEntry,
  AppSettings,
  AuditLogEntry,
  CurrencyCode,
  CustomerRecord,
  DashboardSummary,
  DatabaseSnapshot,
  EmployeeRecord,
  FinanceLedgerEntry,
  LedgerEntry,
  OperatingExpenseEntry,
  PayableCategory,
  PayrollEntry,
  RecentActivityItem,
  SalesCogsEntry,
  SupplierLedgerEntry,
} from './types.ts';

const LOCAL_STORE_PATH = process.env.VERCEL
  ? path.join(os.tmpdir(), '.finfort-store.json')
  : path.resolve(process.cwd(), '.finfort-store.json');

function createEmptySnapshot(): DatabaseSnapshot {
  return {
    cashbook: [],
    shop: [],
    salesCogs: [],
    operatingExpenses: [],
    employees: [],
    payroll: [],
    financeIndex: [],
    supplierIndex: [],
    accountsIndex: [],
    receivablesIndex: [],
    financeLedgers: {},
    supplierLedgers: {},
    accountsLedgers: {},
    receivablesLedgers: {},
    customers: [],
    cumillaCustomers: [],
    auditLog: [],
    settings: { ...DEFAULT_SETTINGS },
  };
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
}

function toNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function loadLocalSnapshot(): DatabaseSnapshot {
  try {
    if (!fs.existsSync(LOCAL_STORE_PATH)) {
      return createEmptySnapshot();
    }
    const raw = fs.readFileSync(LOCAL_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<DatabaseSnapshot>;
    const empty = createEmptySnapshot();
    return {
      ...empty,
      ...parsed,
      settings: {
        ...DEFAULT_SETTINGS,
        ...(parsed.settings || {}),
      },
    };
  } catch {
    return createEmptySnapshot();
  }
}

function saveLocalSnapshot(snap: DatabaseSnapshot): void {
  const dir = path.dirname(LOCAL_STORE_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmp = `${LOCAL_STORE_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(snap, null, 2), 'utf8');
  fs.renameSync(tmp, LOCAL_STORE_PATH);
}

const AUTH_LOGIN_ID_KEY = '__auth_login_id';
const AUTH_PASSWORD_HASH_KEY = '__auth_password_hash';

let inMemoryCache: DatabaseSnapshot | null = null;
let loadedFromSheets = false;
let cachedAuthCredential: { loginId: string; passwordHash: string } | null = null;

async function syncFromGoogleSheets(): Promise<DatabaseSnapshot> {
  const snap = createEmptySnapshot();
  await verifyAndRepairTabs('BDT');

  const safeGet = async (tab: string): Promise<string[][]> => {
    try {
      const rows = await getRows(tab);
      return rows.length > 1 ? rows.slice(1) : [];
    } catch {
      return [];
    }
  };

  // Settings (strip internal __auth_* rows so they never leak into API responses or backups)
  const settingsRows = await safeGet('Settings');
  if (settingsRows.length > 0) {
    const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    let authLoginId = '';
    let authPasswordHash = '';
    for (const r of settingsRows) {
      const k = r[0];
      const v = r[1];
      if (!k) continue;
      if (k === AUTH_LOGIN_ID_KEY) {
        try {
          authLoginId = String(JSON.parse(v) || '');
        } catch {
          authLoginId = String(v || '');
        }
        continue;
      }
      if (k === AUTH_PASSWORD_HASH_KEY) {
        try {
          authPasswordHash = String(JSON.parse(v) || '');
        } catch {
          authPasswordHash = String(v || '');
        }
        continue;
      }
      try {
        merged[k] = JSON.parse(v);
      } catch {
        merged[k] = v;
      }
    }
    cachedAuthCredential =
      authLoginId && authPasswordHash ? { loginId: authLoginId, passwordHash: authPasswordHash } : null;
    snap.settings = { ...DEFAULT_SETTINGS, ...(merged as Partial<AppSettings>) };
  }

  // Cashbook
  snap.cashbook = recalculateCashbook(
    (await safeGet('Cashbook_Ledger')).map((r) => ({
      id: r[0] || makeId('cb'),
      date: r[1] || '',
      description: r[2] || '',
      debit: toNum(r[3]),
      credit: toNum(r[4]),
      runningBalance: toNum(r[5]),
    }))
  );

  // Shop
  snap.shop = recalculateShopLedger(
    (await safeGet('Janata_Power_Plus')).map((r) => ({
      id: r[0] || makeId('sh'),
      date: r[1] || '',
      description: r[2] || '',
      debit: toNum(r[3]),
      credit: toNum(r[4]),
      runningBalance: toNum(r[5]),
    }))
  );

  // Sales & COGS
  snap.salesCogs = (await safeGet('Sales_COGS_Log')).map((r) => ({
    id: r[0] || makeId('sc'),
    date: r[1] || '',
    refInvoice: r[2] || '',
    salesRevenue: toNum(r[3]),
    grossProfit: toNum(r[4]),
    note: r[5] || '',
  }));

  // Operating Expenses
  snap.operatingExpenses = (await safeGet('Operating_Expense_Log')).map((r) => ({
    id: r[0] || makeId('oe'),
    date: r[1] || '',
    description: r[2] || '',
    category: r[3] || 'Miscellaneous / Petty Cash',
    amount: toNum(r[4]),
  }));

  // Employees
  snap.employees = (await safeGet('Employees')).map((r) => ({
    id: r[0] || makeId('emp'),
    name: r[1] || '',
    phone: r[2] || '',
    address: r[3] || '',
    roleNotes: r[4] || '',
  }));

  // Payroll
  snap.payroll = (await safeGet('Payroll_Wages')).map((r) => ({
    id: r[0] || makeId('pr'),
    date: r[1] || '',
    employeeName: r[2] || '',
    description: r[3] || '',
    amount: toNum(r[4]),
  }));

  const parseIndex = async (
    tab: string,
    category: PayableCategory | 'receivable'
  ): Promise<AccountIndexEntry[]> => {
    const rows = await safeGet(tab);
    return rows.map((r) => ({
      id: r[0] || makeId(category.slice(0, 3)),
      name: r[1] || '',
      sheetTab: r[2] || sanitizeSheetTabName(r[1] || 'Account'),
      category,
      openingOrLoanAmount: toNum(r[4]),
      contactOrDetails: r[5] || '',
      createdAt: r[6] || new Date().toISOString(),
    }));
  };

  snap.financeIndex = await parseIndex('Payables_Finance_Index', 'finance');
  snap.supplierIndex = await parseIndex('Payables_Supplier_Index', 'supplier');
  snap.accountsIndex = await parseIndex('Payables_Accounts_Index', 'accounts');
  snap.receivablesIndex = await parseIndex('Receivables_Index', 'receivable');

  // Dynamic Finance Ledgers
  for (const acc of snap.financeIndex) {
    const rows = await safeGet(acc.sheetTab);
    snap.financeLedgers[acc.id] = recalculateFinanceLedger(
      rows.map((r) => ({
        id: r[0] || makeId('fin'),
        date: r[1] || '',
        description: r[2] || '',
        voucher: r[3] || '',
        debit: toNum(r[4]),
        credit: toNum(r[5]),
        runningBalance: toNum(r[6]),
      }))
    );
  }

  // Dynamic Supplier Ledgers
  for (const acc of snap.supplierIndex) {
    const rows = await safeGet(acc.sheetTab);
    snap.supplierLedgers[acc.id] = recalculateSupplierLedger(
      rows.map((r) => ({
        id: r[0] || makeId('sup'),
        date: r[1] || '',
        entryType: r[2] || '',
        description: r[3] || '',
        rate: toNum(r[4]),
        qty: toNum(r[5]),
        invoice: r[6] || '',
        bankCash: r[7] || '',
        debit: toNum(r[8]),
        credit: toNum(r[9]),
        runningBalance: toNum(r[10]),
      }))
    );
  }

  // Dynamic Accounts Ledgers
  for (const acc of snap.accountsIndex) {
    const rows = await safeGet(acc.sheetTab);
    snap.accountsLedgers[acc.id] = recalculateCreditMinusDebit(
      rows.map((r) => ({
        id: r[0] || makeId('acc'),
        date: r[1] || '',
        description: r[2] || '',
        debit: toNum(r[3]),
        credit: toNum(r[4]),
        runningBalance: toNum(r[5]),
      }))
    );
  }

  // Dynamic Receivables Ledgers
  for (const acc of snap.receivablesIndex) {
    const rows = await safeGet(acc.sheetTab);
    snap.receivablesLedgers[acc.id] = recalculateCreditMinusDebit(
      rows.map((r) => ({
        id: r[0] || makeId('rec'),
        date: r[1] || '',
        description: r[2] || '',
        debit: toNum(r[3]),
        credit: toNum(r[4]),
        runningBalance: toNum(r[5]),
      }))
    );
  }

  // CRM
  const parseCrm = async (tab: string): Promise<CustomerRecord[]> => {
    const rows = await safeGet(tab);
    return rows.map((r, i) => ({
      id: r[0] || makeId('crm'),
      sl: toNum(r[1]) || i + 1,
      shopName: r[2] || '',
      customerName: r[3] || '',
      contacts: r[4] || '',
      scaleOfBusiness: r[5] || '',
      lastDateOfPurchase: r[6] || '',
      lastFollowUp: r[7] || '',
      notes: r[8] || '',
    }));
  };
  snap.customers = await parseCrm('Customers');
  snap.cumillaCustomers = await parseCrm('Cumilla_Customers');

  // Audit log
  snap.auditLog = (await safeGet('Audit_Log')).map((r) => ({
    id: r[0] || makeId('aud'),
    timestamp: r[1] || '',
    module: r[2] || '',
    action: (r[3] as AuditLogEntry['action']) || 'System',
    summary: r[4] || '',
    previousValue: r[5] || '',
    newValue: r[6] || '',
  }));

  loadedFromSheets = true;
  return snap;
}

let activeSyncPromise: Promise<DatabaseSnapshot> | null = null;

export async function getStore(forceRefresh = false): Promise<DatabaseSnapshot> {
  const cfg = getSheetsEnvConfig();
  if (cfg.configured) {
    if (!inMemoryCache || !loadedFromSheets || forceRefresh) {
      if (!activeSyncPromise) {
        activeSyncPromise = syncFromGoogleSheets()
          .then((snap) => {
            inMemoryCache = snap;
            return snap;
          })
          .finally(() => {
            activeSyncPromise = null;
          });
      }
      return activeSyncPromise;
    }
    return inMemoryCache;
  }
  if (!inMemoryCache || forceRefresh) {
    inMemoryCache = loadLocalSnapshot();
  }
  return inMemoryCache;
}

async function persistLocalOrSheet(
  snap: DatabaseSnapshot,
  syncAction?: () => Promise<void>
): Promise<{ syncedToSheets: boolean; warning?: string }> {
  inMemoryCache = snap;
  const cfg = getSheetsEnvConfig();
  if (!cfg.configured || !syncAction) {
    try {
      saveLocalSnapshot(snap);
    } catch {
      // Ignore disk write errors on read-only serverless environments
    }
    return { syncedToSheets: false };
  }
  try {
    await syncAction();
    return { syncedToSheets: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Google Sheets sync failed';
    return { syncedToSheets: false, warning: msg };
  }
}

export async function logAudit(
  snap: DatabaseSnapshot,
  module: string,
  action: AuditLogEntry['action'],
  summary: string,
  previousValue: unknown,
  newValue: unknown
): Promise<void> {
  const entry: AuditLogEntry = {
    id: makeId('aud'),
    timestamp: new Date().toISOString(),
    module,
    action,
    summary,
    previousValue:
      previousValue === undefined || previousValue === null
        ? ''
        : typeof previousValue === 'string'
          ? previousValue
          : JSON.stringify(previousValue),
    newValue:
      newValue === undefined || newValue === null
        ? ''
        : typeof newValue === 'string'
          ? newValue
          : JSON.stringify(newValue),
  };
  snap.auditLog.push(entry);
  if (snap.auditLog.length > 1000) {
    snap.auditLog = snap.auditLog.slice(-1000);
  }
  const cfg = getSheetsEnvConfig();
  if (cfg.configured) {
    try {
      await replaceTabRows(
        'Audit_Log',
        BASE_SHEET_TABS.Audit_Log,
        snap.auditLog.map((a) => [
          a.id,
          a.timestamp,
          a.module,
          a.action,
          a.summary,
          a.previousValue,
          a.newValue,
        ])
      );
    } catch {
      // Keep audit entry locally even if sheet sync temporarily fails
    }
  }
}

export function getLedgerHeadersForCategory(category: PayableCategory | 'receivable'): {
  headers: string[];
  currencyCols: number[];
} {
  if (category === 'finance') {
    return {
      headers: ['ID', 'Date', 'Description', 'Voucher', 'Debit', 'Credit', 'Running Balance'],
      currencyCols: [4, 5, 6],
    };
  }
  if (category === 'supplier') {
    return {
      headers: [
        'ID',
        'Date',
        'Entry Type',
        'Description',
        'Rate',
        'Qty',
        'Invoice',
        'Bank/Cash',
        'Debit',
        'Credit',
        'Running Balance',
      ],
      currencyCols: [4, 8, 9, 10],
    };
  }
  return {
    headers: ['ID', 'Date', 'Description', 'Debit', 'Credit', 'Running Balance'],
    currencyCols: [3, 4, 5],
  };
}

export function enrichAccountIndex(
  accounts: AccountIndexEntry[],
  ledgers: Record<string, LedgerEntry[]>
): AccountIndexEntry[] {
  return accounts.map((acc) => {
    const entries = ledgers[acc.id] || [];
    const s = summarizeLedger(entries);
    return {
      ...acc,
      balance: s.closingBalance,
      totalDebit: s.totalDebit,
      totalCredit: s.totalCredit,
      entryCount: entries.length,
    };
  });
}

export function buildDashboardSummary(
  snap: DatabaseSnapshot,
  fromDate?: string,
  toDate?: string
): DashboardSummary {
  const cashOnHand = snap.cashbook.length > 0 ? snap.cashbook[snap.cashbook.length - 1].runningBalance : 0;
  const shopBalance = snap.shop.length > 0 ? snap.shop[snap.shop.length - 1].runningBalance : 0;

  const recEnriched = enrichAccountIndex(snap.receivablesIndex, snap.receivablesLedgers);
  const finEnriched = enrichAccountIndex(snap.financeIndex, snap.financeLedgers);
  const supEnriched = enrichAccountIndex(snap.supplierIndex, snap.supplierLedgers);
  const accEnriched = enrichAccountIndex(snap.accountsIndex, snap.accountsLedgers);

  const totalReceivables = recEnriched.reduce((s, a) => s + (a.balance || 0), 0);
  const totalPayablesFinance = finEnriched.reduce((s, a) => s + (a.balance || 0), 0);
  const totalPayablesSupplier = supEnriched.reduce((s, a) => s + (a.balance || 0), 0);
  const totalPayablesAccounts = accEnriched.reduce((s, a) => s + (a.balance || 0), 0);
  const totalPayables = totalPayablesFinance + totalPayablesSupplier + totalPayablesAccounts;
  const netWorkingPosition = cashOnHand + shopBalance + totalReceivables - totalPayables;

  const pnlFull = computePnlStatement(
    snap.salesCogs,
    snap.operatingExpenses,
    snap.payroll,
    snap.settings.ownersDrawings,
    fromDate,
    toDate
  );

  // Monthly P&L & Cashflow trends
  const monthKeys = new Set<string>();
  const addMonth = (d: string) => {
    if (d && d.length >= 7) monthKeys.add(d.slice(0, 7));
  };
  snap.salesCogs.forEach((r) => addMonth(r.date));
  snap.operatingExpenses.forEach((r) => addMonth(r.date));
  snap.payroll.forEach((r) => addMonth(r.date));
  snap.cashbook.forEach((r) => addMonth(r.date));

  const sortedMonths = Array.from(monthKeys).sort().slice(-6);
  const monthlyTrend = sortedMonths.map((m) => {
    const rev = snap.salesCogs
      .filter((r) => r.date.startsWith(m))
      .reduce((s, r) => s + r.salesRevenue, 0);
    const gp = snap.salesCogs
      .filter((r) => r.date.startsWith(m))
      .reduce((s, r) => s + r.grossProfit, 0);
    const exp = snap.operatingExpenses
      .filter((r) => r.date.startsWith(m))
      .reduce((s, r) => s + r.amount, 0);
    const pay = snap.payroll
      .filter((r) => r.date.startsWith(m))
      .reduce((s, r) => s + r.amount, 0);
    return {
      month: m,
      revenue: Math.round(rev * 100) / 100,
      expenses: Math.round((exp + pay) * 100) / 100,
      netProfit: Math.round((gp - exp - pay) * 100) / 100,
    };
  });

  const cashFlowTrend = sortedMonths.map((m) => {
    const inflow = snap.cashbook
      .filter((r) => r.date.startsWith(m))
      .reduce((s, r) => s + r.debit, 0);
    const outflow = snap.cashbook
      .filter((r) => r.date.startsWith(m))
      .reduce((s, r) => s + r.credit, 0);
    return {
      month: m,
      inflow: Math.round(inflow * 100) / 100,
      outflow: Math.round(outflow * 100) / 100,
    };
  });

  const alerts: DashboardSummary['alerts'] = [];
  for (const a of [...supEnriched, ...finEnriched, ...accEnriched]) {
    if ((a.balance || 0) >= 50000) {
      alerts.push({
        id: a.id,
        type: a.category,
        name: a.name,
        balance: a.balance || 0,
        reason: a.category === 'finance' ? 'Active loan balance' : 'High payable balance',
        route: `payables:${a.category}`,
      });
    }
  }
  for (const a of recEnriched) {
    if ((a.balance || 0) >= 50000) {
      alerts.push({
        id: a.id,
        type: 'receivable',
        name: a.name,
        balance: a.balance || 0,
        reason: 'High receivable balance',
        route: 'receivables',
      });
    }
  }
  alerts.sort((a, b) => b.balance - a.balance);

  const activity: RecentActivityItem[] = [];
  snap.cashbook.slice(-10).forEach((r) => {
    activity.push({
      id: r.id,
      module: 'Cashbook',
      moduleRoute: 'cashbook',
      date: r.date,
      description: r.description || 'Cashbook entry',
      amount: r.debit > 0 ? r.debit : r.credit,
      direction: r.debit > 0 ? 'in' : r.credit > 0 ? 'out' : 'neutral',
    });
  });
  snap.shop.slice(-10).forEach((r) => {
    activity.push({
      id: r.id,
      module: 'Janata Power Plus',
      moduleRoute: 'shop',
      date: r.date,
      description: r.description || 'Shop entry',
      amount: r.debit > 0 ? r.debit : r.credit,
      direction: r.debit > 0 ? 'in' : r.credit > 0 ? 'out' : 'neutral',
    });
  });
  snap.salesCogs.slice(-10).forEach((r) => {
    activity.push({
      id: r.id,
      module: 'Sales & COGS',
      moduleRoute: 'pnl:sales',
      date: r.date,
      description: r.refInvoice ? `Invoice ${r.refInvoice}` : r.note || 'Daily sales entry',
      amount: r.salesRevenue,
      direction: 'in',
    });
  });
  snap.operatingExpenses.slice(-10).forEach((r) => {
    activity.push({
      id: r.id,
      module: 'Expense',
      moduleRoute: 'pnl:expenses',
      date: r.date,
      description: `${r.description || r.category}`,
      amount: r.amount,
      direction: 'out',
    });
  });
  snap.payroll.slice(-10).forEach((r) => {
    activity.push({
      id: r.id,
      module: 'Payroll',
      moduleRoute: 'pnl:payroll',
      date: r.date,
      description: `${r.employeeName}${r.description ? ` — ${r.description}` : ''}`,
      amount: r.amount,
      direction: 'out',
    });
  });
  activity.sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  return {
    cashOnHand,
    shopBalance,
    totalReceivables,
    totalPayablesFinance,
    totalPayablesSupplier,
    totalPayablesAccounts,
    totalPayables,
    netWorkingPosition,
    pnl: {
      salesRevenue: pnlFull.salesRevenue,
      grossProfit: pnlFull.grossProfit,
      grossMarginPct: pnlFull.grossMarginPct,
      operatingExpenses: pnlFull.operatingExpenses,
      payrollWages: pnlFull.payrollWages,
      netProfit: pnlFull.netProfit,
      ownersDrawings: pnlFull.ownersDrawings,
      netProfitAfterDrawings: pnlFull.netProfitAfterDrawings,
    },
    monthlyTrend,
    topExpenseCategories: pnlFull.expenseBreakdown.slice(0, 6).map((c) => ({
      category: c.category,
      amount: c.amount,
    })),
    cashFlowTrend,
    alerts: alerts.slice(0, 8),
    recentActivity: activity.slice(0, 10),
  };
}

export async function saveCashbook(
  snap: DatabaseSnapshot,
  entries: LedgerEntry[],
  auditAction: AuditLogEntry['action'],
  auditSummary: string,
  prevVal: unknown,
  newVal: unknown
) {
  snap.cashbook = recalculateCashbook(entries);
  await logAudit(snap, 'Cashbook_Ledger', auditAction, auditSummary, prevVal, newVal);
  return persistLocalOrSheet(snap, () =>
    replaceTabRows(
      'Cashbook_Ledger',
      BASE_SHEET_TABS.Cashbook_Ledger,
      snap.cashbook.map((r) => [r.id, r.date, r.description, r.debit, r.credit, r.runningBalance]),
      getCurrencyColsForBaseTab('Cashbook_Ledger'),
      snap.settings.defaultCurrency
    )
  );
}

export async function saveShop(
  snap: DatabaseSnapshot,
  entries: LedgerEntry[],
  auditAction: AuditLogEntry['action'],
  auditSummary: string,
  prevVal: unknown,
  newVal: unknown
) {
  snap.shop = recalculateShopLedger(entries);
  await logAudit(snap, 'Janata_Power_Plus', auditAction, auditSummary, prevVal, newVal);
  return persistLocalOrSheet(snap, () =>
    replaceTabRows(
      'Janata_Power_Plus',
      BASE_SHEET_TABS.Janata_Power_Plus,
      snap.shop.map((r) => [r.id, r.date, r.description, r.debit, r.credit, r.runningBalance]),
      getCurrencyColsForBaseTab('Janata_Power_Plus'),
      snap.settings.defaultCurrency
    )
  );
}

export async function saveSalesCogs(
  snap: DatabaseSnapshot,
  entries: SalesCogsEntry[],
  auditAction: AuditLogEntry['action'],
  auditSummary: string,
  prevVal: unknown,
  newVal: unknown
) {
  snap.salesCogs = entries;
  await logAudit(snap, 'Sales_COGS_Log', auditAction, auditSummary, prevVal, newVal);
  return persistLocalOrSheet(snap, () =>
    replaceTabRows(
      'Sales_COGS_Log',
      BASE_SHEET_TABS.Sales_COGS_Log,
      snap.salesCogs.map((r) => [r.id, r.date, r.refInvoice, r.salesRevenue, r.grossProfit, r.note]),
      getCurrencyColsForBaseTab('Sales_COGS_Log'),
      snap.settings.defaultCurrency
    )
  );
}

export async function saveOperatingExpenses(
  snap: DatabaseSnapshot,
  entries: OperatingExpenseEntry[],
  auditAction: AuditLogEntry['action'],
  auditSummary: string,
  prevVal: unknown,
  newVal: unknown
) {
  snap.operatingExpenses = entries;
  await logAudit(snap, 'Operating_Expense_Log', auditAction, auditSummary, prevVal, newVal);
  return persistLocalOrSheet(snap, () =>
    replaceTabRows(
      'Operating_Expense_Log',
      BASE_SHEET_TABS.Operating_Expense_Log,
      snap.operatingExpenses.map((r) => [r.id, r.date, r.description, r.category, r.amount]),
      getCurrencyColsForBaseTab('Operating_Expense_Log'),
      snap.settings.defaultCurrency
    )
  );
}

export async function saveEmployees(
  snap: DatabaseSnapshot,
  entries: EmployeeRecord[],
  auditAction: AuditLogEntry['action'],
  auditSummary: string,
  prevVal: unknown,
  newVal: unknown
) {
  snap.employees = entries;
  await logAudit(snap, 'Employees', auditAction, auditSummary, prevVal, newVal);
  return persistLocalOrSheet(snap, () =>
    replaceTabRows(
      'Employees',
      BASE_SHEET_TABS.Employees,
      snap.employees.map((e) => [e.id, e.name, e.phone, e.address, e.roleNotes])
    )
  );
}

export async function savePayroll(
  snap: DatabaseSnapshot,
  entries: PayrollEntry[],
  auditAction: AuditLogEntry['action'],
  auditSummary: string,
  prevVal: unknown,
  newVal: unknown
) {
  snap.payroll = entries;
  await logAudit(snap, 'Payroll_Wages', auditAction, auditSummary, prevVal, newVal);
  return persistLocalOrSheet(snap, () =>
    replaceTabRows(
      'Payroll_Wages',
      BASE_SHEET_TABS.Payroll_Wages,
      snap.payroll.map((p) => [p.id, p.date, p.employeeName, p.description, p.amount]),
      getCurrencyColsForBaseTab('Payroll_Wages'),
      snap.settings.defaultCurrency
    )
  );
}

export async function createAccountWithTab(
  snap: DatabaseSnapshot,
  category: PayableCategory | 'receivable',
  payload: { name: string; openingOrLoanAmount: number; contactOrDetails: string }
): Promise<{ account: AccountIndexEntry; syncedToSheets: boolean; warning?: string }> {
  const indexTab =
    category === 'finance'
      ? 'Payables_Finance_Index'
      : category === 'supplier'
        ? 'Payables_Supplier_Index'
        : category === 'accounts'
          ? 'Payables_Accounts_Index'
          : 'Receivables_Index';

  const indexArr =
    category === 'finance'
      ? snap.financeIndex
      : category === 'supplier'
        ? snap.supplierIndex
        : category === 'accounts'
          ? snap.accountsIndex
          : snap.receivablesIndex;

  // Ensure unique tab name
  const baseTabName = sanitizeSheetTabName(payload.name);
  const existingNames = new Set(
    [
      ...snap.financeIndex,
      ...snap.supplierIndex,
      ...snap.accountsIndex,
      ...snap.receivablesIndex,
    ].map((a) => a.sheetTab.toLowerCase())
  );
  let sheetTab = baseTabName;
  let counter = 2;
  while (existingNames.has(sheetTab.toLowerCase()) || BASE_SHEET_TABS[sheetTab]) {
    sheetTab = sanitizeSheetTabName(`${baseTabName} ${counter}`);
    counter += 1;
  }

  const account: AccountIndexEntry = {
    id: makeId(category.slice(0, 3)),
    name: payload.name.trim(),
    sheetTab,
    category,
    openingOrLoanAmount: Number(payload.openingOrLoanAmount) || 0,
    contactOrDetails: (payload.contactOrDetails || '').trim(),
    createdAt: new Date().toISOString(),
  };

  indexArr.push(account);
  const today = new Date().toISOString().slice(0, 10);

  // Initialize dedicated ledger map (and optional opening balance entry if > 0)
  if (category === 'finance') {
    const initial: FinanceLedgerEntry[] =
      account.openingOrLoanAmount > 0
        ? recalculateFinanceLedger([
            {
              id: makeId('fin'),
              date: today,
              description: 'Opening Loan Balance',
              voucher: '',
              debit: 0,
              credit: account.openingOrLoanAmount,
              runningBalance: account.openingOrLoanAmount,
            },
          ])
        : [];
    snap.financeLedgers[account.id] = initial;
  } else if (category === 'supplier') {
    const initial: SupplierLedgerEntry[] =
      account.openingOrLoanAmount > 0
        ? recalculateSupplierLedger([
            {
              id: makeId('sup'),
              date: today,
              entryType: 'OB',
              description: 'Opening Balance',
              rate: 0,
              qty: 0,
              invoice: '',
              bankCash: '',
              debit: 0,
              credit: account.openingOrLoanAmount,
              runningBalance: account.openingOrLoanAmount,
            },
          ])
        : [];
    snap.supplierLedgers[account.id] = initial;
  } else if (category === 'accounts') {
    const initial: LedgerEntry[] =
      account.openingOrLoanAmount > 0
        ? recalculateCreditMinusDebit([
            {
              id: makeId('acc'),
              date: today,
              description: 'Opening Balance',
              debit: 0,
              credit: account.openingOrLoanAmount,
              runningBalance: account.openingOrLoanAmount,
            },
          ])
        : [];
    snap.accountsLedgers[account.id] = initial;
  } else {
    const initial: LedgerEntry[] =
      account.openingOrLoanAmount > 0
        ? recalculateCreditMinusDebit([
            {
              id: makeId('rec'),
              date: today,
              description: 'Opening Balance',
              debit: 0,
              credit: account.openingOrLoanAmount,
              runningBalance: account.openingOrLoanAmount,
            },
          ])
        : [];
    snap.receivablesLedgers[account.id] = initial;
  }

  await logAudit(snap, indexTab, 'Added', `Created ${category} account "${account.name}" (tab: ${sheetTab})`, null, account);

  const { headers, currencyCols } = getLedgerHeadersForCategory(category);
  const res = await persistLocalOrSheet(snap, async () => {
    await createSheetTab(sheetTab, headers, currencyCols, snap.settings.defaultCurrency);
    await replaceTabRows(
      indexTab,
      BASE_SHEET_TABS[indexTab],
      indexArr.map((a) => [
        a.id,
        a.name,
        a.sheetTab,
        a.category,
        a.openingOrLoanAmount,
        a.contactOrDetails,
        a.createdAt,
      ])
    );
    if (account.openingOrLoanAmount > 0) {
      await syncDynamicAccountLedger(snap, category, account);
    }
  });

  return { account, ...res };
}

export async function syncDynamicAccountLedger(
  snap: DatabaseSnapshot,
  category: PayableCategory | 'receivable',
  account: AccountIndexEntry
) {
  const { headers, currencyCols } = getLedgerHeadersForCategory(category);
  if (category === 'finance') {
    const rows = snap.financeLedgers[account.id] || [];
    await replaceTabRows(
      account.sheetTab,
      headers,
      rows.map((r) => [r.id, r.date, r.description, r.voucher, r.debit, r.credit, r.runningBalance]),
      currencyCols,
      snap.settings.defaultCurrency
    );
  } else if (category === 'supplier') {
    const rows = snap.supplierLedgers[account.id] || [];
    await replaceTabRows(
      account.sheetTab,
      headers,
      rows.map((r) => [
        r.id,
        r.date,
        r.entryType,
        r.description,
        r.rate,
        r.qty,
        r.invoice,
        r.bankCash,
        r.debit,
        r.credit,
        r.runningBalance,
      ]),
      currencyCols,
      snap.settings.defaultCurrency
    );
  } else if (category === 'accounts') {
    const rows = snap.accountsLedgers[account.id] || [];
    await replaceTabRows(
      account.sheetTab,
      headers,
      rows.map((r) => [r.id, r.date, r.description, r.debit, r.credit, r.runningBalance]),
      currencyCols,
      snap.settings.defaultCurrency
    );
  } else {
    const rows = snap.receivablesLedgers[account.id] || [];
    await replaceTabRows(
      account.sheetTab,
      headers,
      rows.map((r) => [r.id, r.date, r.description, r.debit, r.credit, r.runningBalance]),
      currencyCols,
      snap.settings.defaultCurrency
    );
  }
}

export async function saveDynamicLedger(
  snap: DatabaseSnapshot,
  category: PayableCategory | 'receivable',
  account: AccountIndexEntry,
  auditAction: AuditLogEntry['action'],
  summary: string,
  prevVal: unknown,
  newVal: unknown
) {
  await logAudit(snap, account.sheetTab, auditAction, summary, prevVal, newVal);
  return persistLocalOrSheet(snap, () => syncDynamicAccountLedger(snap, category, account));
}

export async function saveCrmList(
  snap: DatabaseSnapshot,
  type: 'customers' | 'cumilla',
  records: CustomerRecord[],
  auditAction: AuditLogEntry['action'],
  summary: string,
  prevVal: unknown,
  newVal: unknown
) {
  const reindexed = records.map((c, idx) => ({ ...c, sl: idx + 1 }));
  const tabName = type === 'customers' ? 'Customers' : 'Cumilla_Customers';
  if (type === 'customers') snap.customers = reindexed;
  else snap.cumillaCustomers = reindexed;

  await logAudit(snap, tabName, auditAction, summary, prevVal, newVal);
  return persistLocalOrSheet(snap, () =>
    replaceTabRows(
      tabName,
      BASE_SHEET_TABS[tabName],
      reindexed.map((c) => [
        c.id,
        c.sl,
        c.shopName,
        c.customerName,
        c.contacts,
        c.scaleOfBusiness,
        c.lastDateOfPurchase,
        c.lastFollowUp,
        c.notes,
      ])
    )
  );
}

export async function getStoredAuthCredential(): Promise<{ loginId: string; passwordHash: string } | null> {
  if (cachedAuthCredential) {
    return cachedAuthCredential;
  }
  const cfg = getSheetsEnvConfig();
  if (cfg.configured) {
    try {
      const settingsRows = await getRows('Settings');
      let authLoginId = '';
      let authPasswordHash = '';
      for (const r of settingsRows) {
        const k = r[0];
        const v = r[1];
        if (k === AUTH_LOGIN_ID_KEY) {
          try {
            authLoginId = String(JSON.parse(v) || '');
          } catch {
            authLoginId = String(v || '');
          }
        } else if (k === AUTH_PASSWORD_HASH_KEY) {
          try {
            authPasswordHash = String(JSON.parse(v) || '');
          } catch {
            authPasswordHash = String(v || '');
          }
        }
      }
      cachedAuthCredential =
        authLoginId && authPasswordHash ? { loginId: authLoginId, passwordHash: authPasswordHash } : null;
      return cachedAuthCredential;
    } catch {
      return cachedAuthCredential;
    }
  }
  return cachedAuthCredential;
}

export async function saveStoredAuthCredential(
  loginId: string,
  passwordHash: string
): Promise<{ syncedToSheets: boolean; warning?: string }> {
  cachedAuthCredential = { loginId, passwordHash };
  const snap = await getStore();
  return persistLocalOrSheet(snap, async () => {
    const entries = Object.entries(snap.settings).map(([k, v]) => [k, JSON.stringify(v)]);
    entries.push([AUTH_LOGIN_ID_KEY, JSON.stringify(loginId)]);
    entries.push([AUTH_PASSWORD_HASH_KEY, JSON.stringify(passwordHash)]);
    await replaceTabRows('Settings', BASE_SHEET_TABS.Settings, entries);
  });
}

export async function saveSettings(snap: DatabaseSnapshot, nextSettings: AppSettings) {
  const prev = snap.settings;
  const currencyChanged = prev.defaultCurrency !== nextSettings.defaultCurrency;
  snap.settings = nextSettings;
  await logAudit(snap, 'Settings', 'Edited', 'Updated application settings', prev.defaultCurrency, nextSettings.defaultCurrency);

  return persistLocalOrSheet(snap, async () => {
    const entries = Object.entries(nextSettings).map(([k, v]) => [k, JSON.stringify(v)]);
    if (cachedAuthCredential) {
      entries.push([AUTH_LOGIN_ID_KEY, JSON.stringify(cachedAuthCredential.loginId)]);
      entries.push([AUTH_PASSWORD_HASH_KEY, JSON.stringify(cachedAuthCredential.passwordHash)]);
    }
    await replaceTabRows('Settings', BASE_SHEET_TABS.Settings, entries);
    if (currencyChanged) {
      await applyCurrencyFormatToAllTabs(snap, nextSettings.defaultCurrency);
    }
  });
}

export async function applyCurrencyFormatToAllTabs(snap: DatabaseSnapshot, currency: CurrencyCode) {
  const cfg = getSheetsEnvConfig();
  if (!cfg.configured) return;
  for (const tab of Object.keys(BASE_SHEET_TABS)) {
    const cols = getCurrencyColsForBaseTab(tab);
    if (cols.length > 0) {
      await formatCurrencyColumn(tab, cols, currency);
    }
  }
  for (const acc of snap.financeIndex) {
    await formatCurrencyColumn(acc.sheetTab, getLedgerHeadersForCategory('finance').currencyCols, currency);
  }
  for (const acc of snap.supplierIndex) {
    await formatCurrencyColumn(acc.sheetTab, getLedgerHeadersForCategory('supplier').currencyCols, currency);
  }
  for (const acc of [...snap.accountsIndex, ...snap.receivablesIndex]) {
    await formatCurrencyColumn(acc.sheetTab, getLedgerHeadersForCategory('accounts').currencyCols, currency);
  }
}

export async function updateAccountWithTab(
  snap: DatabaseSnapshot,
  category: PayableCategory | 'receivable',
  accountId: string,
  payload: { name: string; contactOrDetails: string }
): Promise<{ account: AccountIndexEntry; syncedToSheets: boolean; warning?: string }> {
  const indexTab =
    category === 'finance'
      ? 'Payables_Finance_Index'
      : category === 'supplier'
        ? 'Payables_Supplier_Index'
        : category === 'accounts'
          ? 'Payables_Accounts_Index'
          : 'Receivables_Index';
  const indexArr =
    category === 'finance'
      ? snap.financeIndex
      : category === 'supplier'
        ? snap.supplierIndex
        : category === 'accounts'
          ? snap.accountsIndex
          : snap.receivablesIndex;

  const idx = indexArr.findIndex((a) => a.id === accountId);
  if (idx === -1) throw new Error('Account not found');
  const prev = { ...indexArr[idx] };
  const nextName = payload.name.trim();
  const baseTabName = sanitizeSheetTabName(nextName);
  const existingNames = new Set(
    [...snap.financeIndex, ...snap.supplierIndex, ...snap.accountsIndex, ...snap.receivablesIndex]
      .filter((a) => a.id !== accountId)
      .map((a) => a.sheetTab.toLowerCase())
  );
  let nextSheetTab = baseTabName;
  let counter = 2;
  while (existingNames.has(nextSheetTab.toLowerCase()) || BASE_SHEET_TABS[nextSheetTab]) {
    nextSheetTab = sanitizeSheetTabName(`${baseTabName} ${counter}`);
    counter += 1;
  }

  const updated: AccountIndexEntry = {
    ...prev,
    name: nextName,
    sheetTab: nextSheetTab,
    contactOrDetails: (payload.contactOrDetails || '').trim(),
  };
  indexArr[idx] = updated;

  await logAudit(
    snap,
    indexTab,
    'Edited',
    `Renamed ${category} account "${prev.name}" → "${updated.name}"`,
    prev,
    updated
  );

  const res = await persistLocalOrSheet(snap, async () => {
    if (prev.sheetTab !== updated.sheetTab) {
      await renameSheetTab(prev.sheetTab, updated.sheetTab);
    }
    await replaceTabRows(
      indexTab,
      BASE_SHEET_TABS[indexTab],
      indexArr.map((a) => [
        a.id,
        a.name,
        a.sheetTab,
        a.category,
        a.openingOrLoanAmount,
        a.contactOrDetails,
        a.createdAt,
      ])
    );
  });
  return { account: updated, ...res };
}

export async function deleteAccountWithTab(
  snap: DatabaseSnapshot,
  category: PayableCategory | 'receivable',
  accountId: string
): Promise<{ syncedToSheets: boolean; warning?: string }> {
  const indexTab =
    category === 'finance'
      ? 'Payables_Finance_Index'
      : category === 'supplier'
        ? 'Payables_Supplier_Index'
        : category === 'accounts'
          ? 'Payables_Accounts_Index'
          : 'Receivables_Index';
  const indexArr =
    category === 'finance'
      ? snap.financeIndex
      : category === 'supplier'
        ? snap.supplierIndex
        : category === 'accounts'
          ? snap.accountsIndex
          : snap.receivablesIndex;

  const idx = indexArr.findIndex((a) => a.id === accountId);
  if (idx === -1) throw new Error('Account not found');
  const [removed] = indexArr.splice(idx, 1);

  if (category === 'finance') delete snap.financeLedgers[accountId];
  else if (category === 'supplier') delete snap.supplierLedgers[accountId];
  else if (category === 'accounts') delete snap.accountsLedgers[accountId];
  else delete snap.receivablesLedgers[accountId];

  await logAudit(
    snap,
    indexTab,
    'Deleted',
    `Deleted ${category} account "${removed.name}" (tab: ${removed.sheetTab})`,
    removed,
    null
  );

  return persistLocalOrSheet(snap, async () => {
    await replaceTabRows(
      indexTab,
      BASE_SHEET_TABS[indexTab],
      indexArr.map((a) => [
        a.id,
        a.name,
        a.sheetTab,
        a.category,
        a.openingOrLoanAmount,
        a.contactOrDetails,
        a.createdAt,
      ])
    );
    await deleteSheetTab(removed.sheetTab);
  });
}

export async function restoreFromBackup(
  backup: Partial<DatabaseSnapshot>
): Promise<{ syncedToSheets: boolean; warning?: string }> {
  const empty = createEmptySnapshot();
  const snap: DatabaseSnapshot = {
    ...empty,
    ...backup,
    settings: { ...DEFAULT_SETTINGS, ...(backup.settings || {}) },
  };
  await logAudit(snap, 'Settings', 'System', 'Restored full database backup from JSON', null, {
    cashbook: snap.cashbook.length,
    shop: snap.shop.length,
    salesCogs: snap.salesCogs.length,
    operatingExpenses: snap.operatingExpenses.length,
    payroll: snap.payroll.length,
    customers: snap.customers.length,
  });

  return persistLocalOrSheet(snap, async () => {
    await verifyAndRepairTabs(snap.settings.defaultCurrency);
    await replaceTabRows(
      'Settings',
      BASE_SHEET_TABS.Settings,
      [
        ...Object.entries(snap.settings).map(([k, v]) => [k, JSON.stringify(v)]),
        ...(cachedAuthCredential
          ? [
              [AUTH_LOGIN_ID_KEY, JSON.stringify(cachedAuthCredential.loginId)],
              [AUTH_PASSWORD_HASH_KEY, JSON.stringify(cachedAuthCredential.passwordHash)],
            ]
          : []),
      ]
    );
    await replaceTabRows(
      'Cashbook_Ledger',
      BASE_SHEET_TABS.Cashbook_Ledger,
      recalculateCashbook(snap.cashbook).map((r) => [r.id, r.date, r.description, r.debit, r.credit, r.runningBalance]),
      getCurrencyColsForBaseTab('Cashbook_Ledger'),
      snap.settings.defaultCurrency
    );
    await replaceTabRows(
      'Janata_Power_Plus',
      BASE_SHEET_TABS.Janata_Power_Plus,
      recalculateShopLedger(snap.shop).map((r) => [r.id, r.date, r.description, r.debit, r.credit, r.runningBalance]),
      getCurrencyColsForBaseTab('Janata_Power_Plus'),
      snap.settings.defaultCurrency
    );
    await replaceTabRows(
      'Sales_COGS_Log',
      BASE_SHEET_TABS.Sales_COGS_Log,
      snap.salesCogs.map((r) => [r.id, r.date, r.refInvoice, r.salesRevenue, r.grossProfit, r.note]),
      getCurrencyColsForBaseTab('Sales_COGS_Log'),
      snap.settings.defaultCurrency
    );
    await replaceTabRows(
      'Operating_Expense_Log',
      BASE_SHEET_TABS.Operating_Expense_Log,
      snap.operatingExpenses.map((r) => [r.id, r.date, r.description, r.category, r.amount]),
      getCurrencyColsForBaseTab('Operating_Expense_Log'),
      snap.settings.defaultCurrency
    );
    await replaceTabRows(
      'Employees',
      BASE_SHEET_TABS.Employees,
      snap.employees.map((e) => [e.id, e.name, e.phone, e.address, e.roleNotes])
    );
    await replaceTabRows(
      'Payroll_Wages',
      BASE_SHEET_TABS.Payroll_Wages,
      snap.payroll.map((p) => [p.id, p.date, p.employeeName, p.description, p.amount]),
      getCurrencyColsForBaseTab('Payroll_Wages'),
      snap.settings.defaultCurrency
    );
    const syncIdx = async (tab: string, arr: AccountIndexEntry[], cat: PayableCategory | 'receivable') => {
      await replaceTabRows(
        tab,
        BASE_SHEET_TABS[tab],
        arr.map((a) => [a.id, a.name, a.sheetTab, a.category, a.openingOrLoanAmount, a.contactOrDetails, a.createdAt])
      );
      for (const acc of arr) {
        await syncDynamicAccountLedger(snap, cat, acc);
      }
    };
    await syncIdx('Payables_Finance_Index', snap.financeIndex, 'finance');
    await syncIdx('Payables_Supplier_Index', snap.supplierIndex, 'supplier');
    await syncIdx('Payables_Accounts_Index', snap.accountsIndex, 'accounts');
    await syncIdx('Receivables_Index', snap.receivablesIndex, 'receivable');
    await replaceTabRows(
      'Customers',
      BASE_SHEET_TABS.Customers,
      snap.customers.map((c, idx) => [c.id, idx + 1, c.shopName, c.customerName, c.contacts, c.scaleOfBusiness, c.lastDateOfPurchase, c.lastFollowUp, c.notes])
    );
    await replaceTabRows(
      'Cumilla_Customers',
      BASE_SHEET_TABS.Cumilla_Customers,
      snap.cumillaCustomers.map((c, idx) => [c.id, idx + 1, c.shopName, c.customerName, c.contacts, c.scaleOfBusiness, c.lastDateOfPurchase, c.lastFollowUp, c.notes])
    );
  });
}

export { makeId, getHealthStatus, verifyAndRepairTabs };
