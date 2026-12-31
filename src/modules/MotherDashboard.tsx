import React, { useEffect, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
} from 'recharts';
import { Plus, ArrowRight, AlertCircle } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { formatMoney, convertDisplayAmount } from '../../lib/currency.ts';
import { formatDisplayDate } from '../../lib/accounting.ts';
import type { AppSettings, CurrencyCode, DashboardSummary } from '../../lib/types.ts';
import { cn, getRangePreset } from '../lib/utils.ts';
import { DatePickerCell } from '../components/DatePickerCell.tsx';
import {
  ExportToolbar,
  PrintBrandHeader,
  PrintSignatureFooter,
  triggerPrintWithPageSetup,
} from '../components/PrintHeaderFooter.tsx';
import { exportRowsToCsv, exportRowsToExcel } from '../lib/export.ts';

interface MotherDashboardProps {
  currency: CurrencyCode;
  settings: AppSettings;
  onNavigate: (route: string, accountId?: string) => void;
  refreshTick: number;
}

const CHART_COLORS = ['#0f766e', '#0284c7', '#d97706', '#dc2626', '#475569', '#059669'];

export const MotherDashboard: React.FC<MotherDashboardProps> = ({
  currency,
  settings,
  onNavigate,
  refreshTick,
}) => {
  const [preset, setPreset] = useState<'today' | 'week' | 'month' | 'all' | 'custom'>('month');
  const [fromDate, setFromDate] = useState(() => getRangePreset('month').from);
  const [toDate, setToDate] = useState(() => getRangePreset('month').to);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const handlePreset = (next: 'today' | 'week' | 'month' | 'all') => {
    setPreset(next);
    const range = getRangePreset(next);
    setFromDate(range.from);
    setToDate(range.to);
  };

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError('');
      try {
        const params = new URLSearchParams();
        if (fromDate) params.set('from', fromDate);
        if (toDate) params.set('to', toDate);
        const data = await apiFetch<DashboardSummary>(`/api/dashboard?${params.toString()}`);
        if (active) setSummary(data);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load dashboard');
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [fromDate, toDate, refreshTick]);

  const fmt = (val: number, compact = false) =>
    formatMoney(val, currency, settings.currencyMode, settings.usdToBdtRate, { compact });

  const toChartVal = (val: number) =>
    Number(convertDisplayAmount(val, currency, settings.currencyMode, settings.usdToBdtRate).toFixed(2));

  const exportDashboardData = (type: 'csv' | 'excel') => {
    if (!summary) return;
    const headers = ['Metric', `Amount (${currency})`];
    const rows: Array<Array<string | number>> = [
      ['Cash on Hand', summary.cashOnHand],
      ['Shop Balance (Janata Power Plus)', summary.shopBalance],
      ['Total Receivables', summary.totalReceivables],
      ['Payables — Finance (Bank Loans)', summary.totalPayablesFinance],
      ['Payables — Suppliers', summary.totalPayablesSupplier],
      ['Payables — Accounts', summary.totalPayablesAccounts],
      ['Total Payables', summary.totalPayables],
      ['Net Working Position', summary.netWorkingPosition],
      ['Sales Revenue', summary.pnl.salesRevenue],
      ['Gross Profit', summary.pnl.grossProfit],
      ['Operating Expenses', summary.pnl.operatingExpenses],
      ['Payroll & Wages', summary.pnl.payrollWages],
      ['Net Profit', summary.pnl.netProfit],
      ["Owner's Drawings", summary.pnl.ownersDrawings],
      ["Net Profit After Owner's Drawings", summary.pnl.netProfitAfterDrawings],
    ];
    if (type === 'csv') exportRowsToCsv('FinFort_Mother_Dashboard', headers, rows);
    else exportRowsToExcel('FinFort_Mother_Dashboard', headers, rows);
  };

  const kpis = summary
    ? [
        { label: 'Cash on Hand', value: summary.cashOnHand, sub: 'Cashbook Ledger', route: 'cashbook' },
        { label: 'Shop Balance', value: summary.shopBalance, sub: 'Janata Power Plus', route: 'shop' },
        { label: 'Total Receivables', value: summary.totalReceivables, sub: 'Across customer tabs', route: 'receivables' },
        { label: 'Total Payables', value: summary.totalPayables, sub: 'Finance · Suppliers · Accounts', route: 'payables:supplier' },
        {
          label: 'Net Working Position',
          value: summary.netWorkingPosition,
          sub: 'Cash + Shop + Rec - Pay',
          route: 'pnl:statement',
          highlight: true,
        },
      ]
    : [];

  return (
    <div className="print-expand space-y-6">
      <PrintBrandHeader
        settings={settings}
        reportTitle="Mother Dashboard — Executive Financial Snapshot"
        filterMeta={fromDate || toDate ? `Period: ${fromDate ? formatDisplayDate(fromDate) : 'Start'} to ${toDate ? formatDisplayDate(toDate) : 'Today'}` : 'All Time'}
        currency={currency}
      />

      {/* Page Heading & Toolbar */}
      <div className="no-print flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Mother Dashboard
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {settings.companyName} · Live liquidity, P&amp;L snapshot, and ledger position
          </p>
        </div>
        <ExportToolbar
          onPrint={() => triggerPrintWithPageSetup(settings)}
          onExportCsv={() => exportDashboardData('csv')}
          onExportExcel={() => exportDashboardData('excel')}
          disabled={!summary}
        />
      </div>

      {/* Quick-Add Action Bar */}
      <div className="no-print flex flex-wrap items-center gap-2 border-y border-slate-200 py-3 dark:border-slate-800">
        <span className="mr-1 text-xs font-medium text-slate-500 dark:text-slate-400">Quick Add:</span>
        {[
          { label: 'Cashbook Entry', route: 'cashbook' },
          { label: 'Shop Entry', route: 'shop' },
          { label: 'Sale / COGS Log', route: 'pnl:sales' },
          { label: 'Expense', route: 'pnl:expenses' },
          { label: 'Payroll Payment', route: 'pnl:payroll' },
          { label: 'New Customer', route: 'crm:customers' },
        ].map((btn) => (
          <button
            key={btn.label}
            type="button"
            onClick={() => onNavigate(btn.route)}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-teal-600/50 hover:text-teal-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-teal-500/60 dark:hover:text-teal-300 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            {btn.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Live Liquidity & Position KPI Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {loading && !summary
          ? Array.from({ length: 5 }).map((_, i) => (
              <div
                key={i}
                className="h-24 animate-pulse rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
              />
            ))
          : kpis.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => onNavigate(item.route)}
                className={cn(
                  'group flex flex-col justify-between rounded-lg border p-4 text-left transition-colors',
                  item.highlight
                    ? 'border-teal-700/40 bg-teal-50/40 hover:border-teal-700 dark:border-teal-700/50 dark:bg-teal-950/20 dark:hover:border-teal-500'
                    : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700'
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    {item.label}
                  </span>
                  <ArrowRight className="no-print h-3.5 w-3.5 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-teal-700 dark:text-slate-600 dark:group-hover:text-teal-400" />
                </div>
                <div
                  className={cn(
                    'mt-2 font-mono text-lg font-semibold tracking-tight tabular-nums',
                    item.value < 0
                      ? 'text-red-600 dark:text-red-400'
                      : item.highlight
                        ? 'text-teal-800 dark:text-teal-300'
                        : 'text-slate-900 dark:text-slate-100'
                  )}
                >
                  {fmt(item.value)}
                </div>
                <span className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{item.sub}</span>
              </button>
            ))}
      </div>

      {/* P&L Snapshot Card */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 dark:border-slate-800 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              P&amp;L Snapshot
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Calculated live from Sales &amp; COGS, Operating Expenses, Payroll, and Owner&apos;s Drawings
            </p>
          </div>
          <div className="no-print flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-800">
              {(['today', 'week', 'month', 'all'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => handlePreset(p)}
                  className={cn(
                    'rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0',
                    preset === p
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  )}
                >
                  {p === 'today' ? 'Today' : p === 'week' ? 'This Week' : p === 'month' ? 'This Month' : 'All Time'}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              <div className="w-32">
                <DatePickerCell
                  compact
                  value={fromDate}
                  onChange={(d) => {
                    setPreset('custom');
                    setFromDate(d);
                  }}
                  placeholder="From date"
                  allowClear
                />
              </div>
              <span className="text-xs text-slate-400">to</span>
              <div className="w-32">
                <DatePickerCell
                  compact
                  value={toDate}
                  onChange={(d) => {
                    setPreset('custom');
                    setToDate(d);
                  }}
                  placeholder="To date"
                  allowClear
                />
              </div>
            </div>
          </div>
        </div>

        {summary && (
          <div className="mt-4 grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Sales Revenue</div>
              <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {fmt(summary.pnl.salesRevenue)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Gross Profit · {summary.pnl.grossMarginPct.toFixed(1)}%
              </div>
              <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                {fmt(summary.pnl.grossProfit)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Operating Expenses</div>
              <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-red-600 dark:text-red-400">
                {fmt(summary.pnl.operatingExpenses)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Payroll &amp; Wages</div>
              <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-red-600 dark:text-red-400">
                {fmt(summary.pnl.payrollWages)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Net Profit</div>
              <div
                className={cn(
                  'mt-1 font-mono text-sm font-semibold tabular-nums',
                  summary.pnl.netProfit >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'
                )}
              >
                {fmt(summary.pnl.netProfit)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">After Owner&apos;s Drawings</div>
              <div
                className={cn(
                  'mt-1 font-mono text-sm font-semibold tabular-nums',
                  summary.pnl.netProfitAfterDrawings >= 0
                    ? 'text-teal-800 dark:text-teal-300'
                    : 'text-red-600 dark:text-red-400'
                )}
              >
                {fmt(summary.pnl.netProfitAfterDrawings)}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Visual Analytics Charts */}
      {summary && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          {/* Revenue vs Expenses vs Net Profit */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 xl:col-span-2 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Revenue vs. Operating Expenses vs. Net Profit
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Monthly performance trend ({currency})
            </p>
            <div className="mt-4 h-64">
              {summary.monthlyTrend.length === 0 ? (
                <div className="flex h-full items-center justify-center text-xs text-slate-400">
                  Add entries in Sales &amp; COGS, Expenses, or Payroll to render monthly trends.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={summary.monthlyTrend.map((m) => ({
                      month: m.month,
                      Revenue: toChartVal(m.revenue),
                      Expenses: toChartVal(m.expenses),
                      'Net Profit': toChartVal(m.netProfit),
                    }))}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                    <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        border: 'none',
                        borderRadius: '8px',
                        color: '#f8fafc',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="Revenue" fill="#0f766e" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="Expenses" fill="#dc2626" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="Net Profit" fill="#0284c7" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          {/* Top Expense Categories Donut */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Top Expense Categories
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Breakdown for selected period
            </p>
            <div className="mt-4 h-64">
              {summary.topExpenseCategories.length === 0 ? (
                <div className="flex h-full items-center justify-center text-center text-xs text-slate-400">
                  No expenses logged for this range.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={summary.topExpenseCategories.map((c) => ({
                        name: c.category,
                        value: toChartVal(c.amount),
                      }))}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={52}
                      outerRadius={82}
                      paddingAngle={2}
                    >
                      {summary.topExpenseCategories.map((c, idx) => (
                        <Cell key={c.category} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        border: 'none',
                        borderRadius: '8px',
                        color: '#f8fafc',
                        fontSize: '12px',
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </div>
            {summary.topExpenseCategories.length > 0 && (
              <div className="mt-2 space-y-1">
                {summary.topExpenseCategories.slice(0, 4).map((c, idx) => (
                  <div key={c.category} className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate text-slate-600 dark:text-slate-400">
                      <span
                        className="mr-1.5 inline-block h-2 w-2 rounded-xs"
                        style={{ backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }}
                      />
                      {c.category}
                    </span>
                    <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {fmt(c.amount, true)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Cash Flow Trend + Action Alerts + Recent Activity */}
      {summary && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          {/* Cash Inflow vs Outflow */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Cash Inflow vs. Outflow
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Cashbook Ledger monthly movement
            </p>
            <div className="mt-4 h-52">
              {summary.cashFlowTrend.length === 0 ? (
                <div className="flex h-full items-center justify-center text-xs text-slate-400">
                  No Cashbook entries logged yet.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={summary.cashFlowTrend.map((c) => ({
                      month: c.month,
                      Inflow: toChartVal(c.inflow),
                      Outflow: toChartVal(c.outflow),
                    }))}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                    <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        border: 'none',
                        borderRadius: '8px',
                        color: '#f8fafc',
                        fontSize: '12px',
                      }}
                    />
                    <Line type="monotone" dataKey="Inflow" stroke="#16a34a" strokeWidth={2} dot={{ r: 3 }} />
                    <Line type="monotone" dataKey="Outflow" stroke="#dc2626" strokeWidth={2} dot={{ r: 3 }} />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          {/* High-Balance Alerts */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              High-Balance Alerts
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Suppliers, customers, or loans above threshold
            </p>
            <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
              {summary.alerts.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  No overdue or high-balance accounts right now.
                </div>
              ) : (
                summary.alerts.map((al) => (
                  <button
                    key={al.id}
                    type="button"
                    onClick={() => onNavigate(al.route, al.id)}
                    className="flex w-full items-center justify-between gap-2 py-2.5 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50"
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-slate-100 truncate">{al.name}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">{al.reason}</div>
                      </div>
                    </div>
                    <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 shrink-0">
                      {fmt(al.balance)}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>

          {/* Recent Activity Feed */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Recent Activity
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Last 10 recorded entries across FinFort
            </p>
            <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
              {summary.recentActivity.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  Start recording entries in Cashbook, Shop, or P&amp;L to see activity here.
                </div>
              ) : (
                summary.recentActivity.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onNavigate(item.moduleRoute)}
                    className="flex w-full items-center justify-between gap-2 py-2 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-slate-900 dark:text-slate-100">
                        {item.description}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {item.module} · {formatDisplayDate(item.date)}
                      </div>
                    </div>
                    <span
                      className={cn(
                        'font-mono font-medium tabular-nums shrink-0',
                        item.direction === 'in'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : item.direction === 'out'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-slate-700 dark:text-slate-300'
                      )}
                    >
                      {fmt(item.amount)}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <PrintSignatureFooter show={settings.printShowSignatures} />
    </div>
  );
};
