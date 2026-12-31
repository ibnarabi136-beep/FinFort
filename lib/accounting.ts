import type {
  FinanceLedgerEntry,
  LedgerEntry,
  OperatingExpenseEntry,
  PayrollEntry,
  SalesCogsEntry,
  SupplierLedgerEntry,
} from './types.ts';

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

/**
 * Ensures entry type always ends with '#' when non-empty (e.g., RV -> RV#, SI# -> SI#).
 */
export function normalizeEntryType(raw: string): string {
  const trimmed = (raw || '').trim().toUpperCase();
  if (!trimmed) return '';
  return trimmed.endsWith('#') ? trimmed : `${trimmed}#`;
}

/**
 * Formats raw numeric Qty with 'pcs' suffix for display.
 */
export function formatQtyPcs(qty: number): string {
  const safe = Number.isFinite(qty) ? qty : 0;
  if (safe === 0) return '—';
  return `${safe} pcs`;
}

/**
 * Formula Rule — Cashbook_Ledger:
 * Running Balance = Previous Running Balance + Debit - Credit
 */
export function recalculateCashbook(entries: LedgerEntry[]): LedgerEntry[] {
  let balance = 0;
  return entries.map((row) => {
    const debit = round2(Number(row.debit) || 0);
    const credit = round2(Number(row.credit) || 0);
    balance = round2(balance + debit - credit);
    return {
      ...row,
      debit,
      credit,
      runningBalance: balance,
    };
  });
}

/**
 * Formula Rule — Janata_Power_Plus (The Shop):
 * Running Balance = Previous Running Balance - Debit + Credit
 */
export function recalculateShopLedger(entries: LedgerEntry[]): LedgerEntry[] {
  let balance = 0;
  return entries.map((row) => {
    const debit = round2(Number(row.debit) || 0);
    const credit = round2(Number(row.credit) || 0);
    balance = round2(balance - debit + credit);
    return {
      ...row,
      debit,
      credit,
      runningBalance: balance,
    };
  });
}

/**
 * Formula Rule — Payables (Finance, Supplier, Accounts) & Receivables:
 * Running Balance = Previous Running Balance + Credit - Debit
 */
export function recalculateCreditMinusDebit<T extends LedgerEntry>(entries: T[]): T[] {
  let balance = 0;
  return entries.map((row) => {
    const debit = round2(Number(row.debit) || 0);
    const credit = round2(Number(row.credit) || 0);
    balance = round2(balance + credit - debit);
    return {
      ...row,
      debit,
      credit,
      runningBalance: balance,
    };
  });
}

export function recalculateFinanceLedger(entries: FinanceLedgerEntry[]): FinanceLedgerEntry[] {
  return recalculateCreditMinusDebit(entries);
}

export function recalculateSupplierLedger(entries: SupplierLedgerEntry[]): SupplierLedgerEntry[] {
  return recalculateCreditMinusDebit(entries).map((row) => ({
    ...row,
    entryType: normalizeEntryType(row.entryType),
    rate: round2(Number(row.rate) || 0),
    qty: Number(row.qty) || 0,
  }));
}

export function summarizeLedger(entries: LedgerEntry[]) {
  const totalDebit = round2(entries.reduce((sum, r) => sum + (Number(r.debit) || 0), 0));
  const totalCredit = round2(entries.reduce((sum, r) => sum + (Number(r.credit) || 0), 0));
  const closingBalance = entries.length > 0 ? entries[entries.length - 1].runningBalance : 0;
  return { totalDebit, totalCredit, closingBalance };
}

export function isDateInRange(date: string, fromDate?: string, toDate?: string): boolean {
  if (!date) return false;
  if (fromDate && date < fromDate) return false;
  if (toDate && date > toDate) return false;
  return true;
}

export function formatDisplayDate(isoDate: string): string {
  if (!isoDate) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function computePnlStatement(
  salesCogs: SalesCogsEntry[],
  expenses: OperatingExpenseEntry[],
  payroll: PayrollEntry[],
  ownersDrawings: number,
  fromDate?: string,
  toDate?: string
) {
  const filteredSales = salesCogs.filter((r) => isDateInRange(r.date, fromDate, toDate));
  const filteredExp = expenses.filter((r) => isDateInRange(r.date, fromDate, toDate));
  const filteredPayroll = payroll.filter((r) => isDateInRange(r.date, fromDate, toDate));

  const salesRevenue = round2(filteredSales.reduce((s, r) => s + (Number(r.salesRevenue) || 0), 0));
  const grossProfit = round2(filteredSales.reduce((s, r) => s + (Number(r.grossProfit) || 0), 0));
  const grossMarginPct = salesRevenue > 0 ? round2((grossProfit / salesRevenue) * 100) : 0;
  const operatingExpenses = round2(filteredExp.reduce((s, r) => s + (Number(r.amount) || 0), 0));
  const payrollWages = round2(filteredPayroll.reduce((s, r) => s + (Number(r.amount) || 0), 0));
  const netProfit = round2(grossProfit - operatingExpenses - payrollWages);
  const drawings = round2(Number(ownersDrawings) || 0);
  const netProfitAfterDrawings = round2(netProfit - drawings);

  const byCategoryMap = new Map<string, number>();
  for (const exp of filteredExp) {
    const key = exp.category || 'Miscellaneous / Petty Cash';
    byCategoryMap.set(key, round2((byCategoryMap.get(key) || 0) + (Number(exp.amount) || 0)));
  }

  const expenseBreakdown = Array.from(byCategoryMap.entries())
    .map(([category, amount]) => ({
      category,
      amount,
      pctOfExpenses: operatingExpenses > 0 ? round2((amount / operatingExpenses) * 100) : 0,
    }))
    .sort((a, b) => b.amount - a.amount);

  return {
    salesRevenue,
    grossProfit,
    grossMarginPct,
    operatingExpenses,
    payrollWages,
    netProfit,
    ownersDrawings: drawings,
    netProfitAfterDrawings,
    expenseBreakdown,
    salesCount: filteredSales.length,
    expenseCount: filteredExp.length,
    payrollCount: filteredPayroll.length,
  };
}
