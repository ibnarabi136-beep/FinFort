export type CurrencyCode = 'BDT' | 'USD';
export type CurrencyMode = 'format_only' | 'convert_rate';
export type PaperSize = 'A4' | 'Letter' | 'Legal';
export type PrintOrientation = 'portrait' | 'landscape';

export interface LedgerEntry {
  id: string;
  date: string; // YYYY-MM-DD
  description: string;
  debit: number;
  credit: number;
  runningBalance: number;
}

export interface FinanceLedgerEntry extends LedgerEntry {
  voucher: string;
}

export interface SupplierLedgerEntry extends LedgerEntry {
  entryType: string; // e.g., RV#, SI#, SR#, JV#
  rate: number;
  qty: number;
  invoice: string;
  bankCash: string;
}

export interface SalesCogsEntry {
  id: string;
  date: string; // YYYY-MM-DD
  refInvoice: string;
  salesRevenue: number;
  grossProfit: number;
  note: string;
}

export interface OperatingExpenseEntry {
  id: string;
  date: string; // YYYY-MM-DD
  description: string;
  category: string;
  amount: number;
}

export interface EmployeeRecord {
  id: string;
  name: string;
  phone: string;
  address: string;
  roleNotes: string;
}

export interface PayrollEntry {
  id: string;
  date: string; // YYYY-MM-DD
  employeeName: string;
  description: string;
  amount: number;
}

export type PayableCategory = 'finance' | 'supplier' | 'accounts';

export interface AccountIndexEntry {
  id: string;
  name: string;
  sheetTab: string;
  category: PayableCategory | 'receivable';
  openingOrLoanAmount: number;
  contactOrDetails: string;
  createdAt: string;
  balance?: number;
  totalDebit?: number;
  totalCredit?: number;
  entryCount?: number;
}

export interface CustomerRecord {
  id: string;
  sl: number;
  shopName: string;
  customerName: string;
  contacts: string;
  scaleOfBusiness: string;
  lastDateOfPurchase: string; // YYYY-MM-DD or ''
  lastFollowUp: string; // YYYY-MM-DD or ''
  notes: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  module: string;
  action: 'Added' | 'Edited' | 'Deleted' | 'System';
  summary: string;
  previousValue: string;
  newValue: string;
}

export interface AppSettings {
  companyName: string;
  appName: string;
  address: string;
  phone: string;
  email: string;
  logoDataUrl: string;
  defaultCurrency: CurrencyCode;
  currencyMode: CurrencyMode;
  usdToBdtRate: number;
  ownersDrawings: number;
  bankCashOptions: string[];
  entryTypePrefixes: string[];
  expenseCategories: string[];
  printShowSignatures: boolean;
  printPaperSize: PaperSize;
  printOrientation: PrintOrientation;
}

export interface RecentActivityItem {
  id: string;
  module: string;
  moduleRoute: string;
  date: string;
  description: string;
  amount: number;
  direction: 'in' | 'out' | 'neutral';
}

export interface DashboardSummary {
  cashOnHand: number;
  shopBalance: number;
  totalReceivables: number;
  totalPayablesFinance: number;
  totalPayablesSupplier: number;
  totalPayablesAccounts: number;
  totalPayables: number;
  netWorkingPosition: number;
  pnl: {
    salesRevenue: number;
    grossProfit: number;
    grossMarginPct: number;
    operatingExpenses: number;
    payrollWages: number;
    netProfit: number;
    ownersDrawings: number;
    netProfitAfterDrawings: number;
  };
  monthlyTrend: Array<{
    month: string;
    revenue: number;
    expenses: number;
    netProfit: number;
  }>;
  topExpenseCategories: Array<{
    category: string;
    amount: number;
  }>;
  cashFlowTrend: Array<{
    month: string;
    inflow: number;
    outflow: number;
  }>;
  alerts: Array<{
    id: string;
    type: 'supplier' | 'finance' | 'receivable' | 'accounts';
    name: string;
    balance: number;
    reason: string;
    route: string;
  }>;
  recentActivity: RecentActivityItem[];
}

export interface SheetsHealthStatus {
  mode: 'google_sheets' | 'local_storage';
  connected: boolean;
  projectId: string;
  projectIdConfigured: boolean;
  sheetIdMasked: string;
  serviceAccountConfigured: boolean;
  privateKeyConfigured: boolean;
  sheetIdConfigured: boolean;
  existingTabs: string[];
  missingTabs: string[];
  lastChecked: string;
  error?: string;
}

export interface DatabaseSnapshot {
  cashbook: LedgerEntry[];
  shop: LedgerEntry[];
  salesCogs: SalesCogsEntry[];
  operatingExpenses: OperatingExpenseEntry[];
  employees: EmployeeRecord[];
  payroll: PayrollEntry[];
  financeIndex: AccountIndexEntry[];
  supplierIndex: AccountIndexEntry[];
  accountsIndex: AccountIndexEntry[];
  receivablesIndex: AccountIndexEntry[];
  financeLedgers: Record<string, FinanceLedgerEntry[]>;
  supplierLedgers: Record<string, SupplierLedgerEntry[]>;
  accountsLedgers: Record<string, LedgerEntry[]>;
  receivablesLedgers: Record<string, LedgerEntry[]>;
  customers: CustomerRecord[];
  cumillaCustomers: CustomerRecord[];
  auditLog: AuditLogEntry[];
  settings: AppSettings;
}
