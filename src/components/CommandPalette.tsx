import React, { useEffect, useRef, useState } from 'react';
import {
  Search,
  LayoutDashboard,
  Wallet,
  Store,
  TrendingUp,
  ArrowDownLeft,
  ArrowUpRight,
  Users,
  Settings,
  History,
  CornerDownLeft,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (route: string, accountId?: string) => void;
}

const STATIC_COMMANDS = [
  { id: 'nav-dashboard', title: 'Mother Dashboard', subtitle: 'Command Center', route: 'dashboard', icon: LayoutDashboard },
  { id: 'nav-cashbook', title: 'Cashbook Ledger', subtitle: 'Cashbook_Ledger', route: 'cashbook', icon: Wallet },
  { id: 'nav-shop', title: 'Janata Power Plus', subtitle: 'The Shop · Janata_Power_Plus', route: 'shop', icon: Store },
  { id: 'nav-pnl-sales', title: 'Sales & COGS Log', subtitle: 'P&L Management', route: 'pnl:sales', icon: TrendingUp },
  { id: 'nav-pnl-exp', title: 'Operating Expense Log', subtitle: 'P&L Management', route: 'pnl:expenses', icon: TrendingUp },
  { id: 'nav-pnl-pay', title: 'Payroll & Wages', subtitle: 'P&L Management', route: 'pnl:payroll', icon: TrendingUp },
  { id: 'nav-pnl-stmt', title: 'P&L Statement Dashboard', subtitle: 'P&L Management', route: 'pnl:statement', icon: TrendingUp },
  { id: 'nav-pay-fin', title: 'Finance (Bank Loans)', subtitle: 'Payables', route: 'payables:finance', icon: ArrowUpRight },
  { id: 'nav-pay-sup', title: 'Suppliers', subtitle: 'Payables', route: 'payables:supplier', icon: ArrowUpRight },
  { id: 'nav-pay-acc', title: 'Accounts (Miscellaneous)', subtitle: 'Payables', route: 'payables:accounts', icon: ArrowUpRight },
  { id: 'nav-rec', title: 'Receivables', subtitle: 'Customer Ledgers', route: 'receivables', icon: ArrowDownLeft },
  { id: 'nav-crm-main', title: 'Customers', subtitle: 'Customer Database (CRM)', route: 'crm:customers', icon: Users },
  { id: 'nav-crm-cum', title: 'Cumilla Customers', subtitle: 'Customer Database (CRM)', route: 'crm:cumilla', icon: Users },
  { id: 'nav-audit', title: 'Audit Log', subtitle: 'Change History', route: 'audit', icon: History },
  { id: 'nav-settings', title: 'Settings & Control Center', subtitle: 'Currency, Lists & Google Sheets', route: 'settings', icon: Settings },
];

export const CommandPalette: React.FC<CommandPaletteProps> = ({ open, onClose, onNavigate }) => {
  const [query, setQuery] = useState('');
  const [remoteResults, setRemoteResults] = useState<
    Array<{ id: string; title: string; subtitle: string; route: string; accountId?: string }>
  >([]);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await apiFetch<{
          results: Array<{ id: string; title: string; subtitle: string; route: string; accountId?: string }>;
        }>(`/api/search?q=${encodeURIComponent(query)}`);
        setRemoteResults(res.results);
      } catch {
        setRemoteResults([]);
      } finally {
        setLoading(false);
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [open, query]);

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const navMatches = STATIC_COMMANDS.filter(
    (c) => !q || c.title.toLowerCase().includes(q) || c.subtitle.toLowerCase().includes(q)
  );

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-start justify-center bg-slate-950/50 px-4 pt-20 backdrop-blur-[1px]"
      onMouseDown={onClose}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to module, bank loan, supplier, customer, or search entries..."
            className="flex-1 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
          />
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-slate-200 px-1.5 py-0.5 font-mono text-[11px] text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            Esc
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-2">
          {navMatches.length > 0 && (
            <div className="mb-2">
              <div className="px-2.5 py-1.5 text-[11px] font-medium text-slate-400">
                Modules &amp; Navigation
              </div>
              {navMatches.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onNavigate(item.route);
                      onClose();
                    }}
                    className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Icon className="h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" />
                      <div className="truncate">
                        <span className="font-medium text-slate-900 dark:text-slate-100">{item.title}</span>
                        <span className="ml-2 text-slate-400">· {item.subtitle}</span>
                      </div>
                    </div>
                    <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-slate-300 dark:text-slate-600" />
                  </button>
                );
              })}
            </div>
          )}

          <div>
            <div className="flex items-center justify-between px-2.5 py-1.5 text-[11px] font-medium text-slate-400">
              <span>Accounts &amp; Ledger Records</span>
              {loading && <span>Searching...</span>}
            </div>
            {remoteResults.length === 0 ? (
              <div className="px-2.5 py-3 text-xs text-slate-500 dark:text-slate-400">
                {q ? 'No matching accounts or ledger entries.' : 'Type a name, phone, description, or invoice to search across all sheets.'}
              </div>
            ) : (
              remoteResults.map((res) => (
                <button
                  key={`${res.route}-${res.id}`}
                  type="button"
                  onClick={() => {
                    onNavigate(res.route, res.accountId);
                    onClose();
                  }}
                  className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <div className="min-w-0 truncate">
                    <div className="font-medium text-slate-900 dark:text-slate-100 truncate">{res.title}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{res.subtitle}</div>
                  </div>
                  <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-slate-300 dark:text-slate-600" />
                </button>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
