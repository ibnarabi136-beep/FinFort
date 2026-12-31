import React, { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Wallet,
  Store,
  TrendingUp,
  ArrowUpRight,
  ArrowDownLeft,
  Users,
  Settings,
  History,
  Search,
  Sun,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  X,
  RefreshCw,
  LogOut,
} from 'lucide-react';
import { DEFAULT_SETTINGS } from '../lib/constants.ts';
import type { AppSettings, CurrencyCode } from '../lib/types.ts';
import { apiFetch, onUnauthorized, setAuthToken } from './lib/api.ts';
import { cn } from './lib/utils.ts';
import { MotherDashboard } from './modules/MotherDashboard.tsx';
import { StandardLedgerModule } from './modules/StandardLedgerModule.tsx';
import { PnlModule, type PnlSubTab } from './modules/PnlModule.tsx';
import { AccountsLedgerModule } from './modules/AccountsLedgerModule.tsx';
import { CrmModule } from './modules/CrmModule.tsx';
import { SettingsModule } from './modules/SettingsModule.tsx';
import { AuditLogModule } from './modules/AuditLogModule.tsx';
import { CommandPalette } from './components/CommandPalette.tsx';
import { ToastContainer, type ToastMessage } from './components/ToastContainer.tsx';
import { LoginScreen } from './components/LoginScreen.tsx';

type RouteKey =
  | 'dashboard'
  | 'cashbook'
  | 'shop'
  | 'pnl:sales'
  | 'pnl:expenses'
  | 'pnl:payroll'
  | 'pnl:statement'
  | 'payables:finance'
  | 'payables:supplier'
  | 'payables:accounts'
  | 'receivables'
  | 'crm:customers'
  | 'crm:cumilla'
  | 'audit'
  | 'settings';

export default function App() {
  const [route, setRoute] = useState<RouteKey>('dashboard');
  const [selectedAccountId, setSelectedAccountId] = useState<string | undefined>(undefined);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [currency, setCurrency] = useState<CurrencyCode>('BDT');
  const [darkMode, setDarkMode] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [syncingSheet, setSyncingSheet] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const [authChecking, setAuthChecking] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [authUser, setAuthUser] = useState('');
  const [authStatusError, setAuthStatusError] = useState('');

  const notify = useCallback((type: ToastMessage['type'], text: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const checkAuthStatus = useCallback(async () => {
    setAuthChecking(true);
    setAuthStatusError('');
    try {
      const status = await apiFetch<{
        configured: boolean;
        needsSetup: boolean;
        authenticated: boolean;
        loginId: string | null;
      }>('/api/auth/status');
      setNeedsSetup(status.needsSetup);
      setAuthenticated(status.authenticated);
      setAuthUser(status.loginId || '');
    } catch (err) {
      setAuthenticated(false);
      setAuthStatusError(err instanceof Error ? err.message : 'Could not check sign-in status.');
    } finally {
      setAuthChecking(false);
    }
  }, []);

  // Register global 401 handler so expired sessions return cleanly to LoginScreen
  useEffect(() => {
    onUnauthorized(() => {
      setAuthenticated(false);
      setAuthUser('');
      notify('info', 'Your session expired. Please sign in again.');
    });
    return () => onUnauthorized(null);
  }, [notify]);

  // Initial auth check
  useEffect(() => {
    checkAuthStatus();
  }, [checkAuthStatus]);

  // Load initial settings once authenticated
  useEffect(() => {
    if (!authenticated) return;
    const loadSettings = async () => {
      try {
        const res = await apiFetch<{ settings: AppSettings }>('/api/settings');
        setSettings(res.settings);
        setCurrency(res.settings.defaultCurrency);
      } catch {
        // Keep defaults
      }
    };
    loadSettings();
  }, [authenticated]);

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session regardless
    }
    setAuthToken(null);
    setAuthenticated(false);
    setAuthUser('');
    setRoute('dashboard');
    setSelectedAccountId(undefined);
  };

  // Sync dark mode class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [darkMode]);

  // Global Ctrl+K shortcut for Command Palette
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const handleNavigate = (target: string, accountId?: string) => {
    setRoute(target as RouteKey);
    setSelectedAccountId(accountId);
    setMobileMenuOpen(false);
  };

  const triggerRefresh = () => setRefreshTick((t) => t + 1);

  const handleSyncFromSheets = async () => {
    setSyncingSheet(true);
    try {
      const res = await apiFetch<{ ok: boolean; status: { connected: boolean; error?: string } }>(
        '/api/sheets/sync',
        { method: 'POST' }
      );
      const settingsRes = await apiFetch<{ settings: AppSettings }>('/api/settings');
      setSettings(settingsRes.settings);
      setCurrency(settingsRes.settings.defaultCurrency);
      triggerRefresh();
      if (res.status.connected) {
        notify('success', 'Synced latest data live from Google Sheets.');
      } else {
        notify('info', res.status.error || 'Refreshed server data.');
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to sync from Google Sheets');
    } finally {
      setSyncingSheet(false);
    }
  };

  const navGroups = [
    {
      heading: 'Overview',
      items: [
        { key: 'dashboard' as RouteKey, label: 'Mother Dashboard', icon: LayoutDashboard },
        { key: 'cashbook' as RouteKey, label: 'Cashbook Ledger', icon: Wallet },
        { key: 'shop' as RouteKey, label: 'The Shop', icon: Store },
      ],
    },
    {
      heading: 'P&L Management',
      items: [
        { key: 'pnl:sales' as RouteKey, label: 'Sales & COGS Log', icon: TrendingUp },
        { key: 'pnl:expenses' as RouteKey, label: 'Operating Expenses', icon: TrendingUp },
        { key: 'pnl:payroll' as RouteKey, label: 'Payroll & Wages', icon: TrendingUp },
        { key: 'pnl:statement' as RouteKey, label: 'P&L Statement', icon: TrendingUp },
      ],
    },
    {
      heading: 'Payables & Receivables',
      items: [
        { key: 'payables:finance' as RouteKey, label: 'Finance (Loans)', icon: ArrowUpRight },
        { key: 'payables:supplier' as RouteKey, label: 'Suppliers', icon: ArrowUpRight },
        { key: 'payables:accounts' as RouteKey, label: 'Accounts (Payable)', icon: ArrowUpRight },
        { key: 'receivables' as RouteKey, label: 'Receivables', icon: ArrowDownLeft },
      ],
    },
    {
      heading: 'CRM & Control',
      items: [
        { key: 'crm:customers' as RouteKey, label: 'Customers', icon: Users },
        { key: 'crm:cumilla' as RouteKey, label: 'Cumilla Customers', icon: Users },
        { key: 'audit' as RouteKey, label: 'Audit Log', icon: History },
        { key: 'settings' as RouteKey, label: 'Settings', icon: Settings },
      ],
    },
  ];

  const renderSidebarContent = (compact = false) => (
    <div className="flex h-full flex-col">
      {/* Brand Lockup inside Sidebar */}
      <div className="flex h-14 items-center justify-between border-b border-slate-200 px-4 dark:border-slate-800">
        {!compact && (
          <div className="min-w-0">
            <div className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100 truncate">
              {settings.appName}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {settings.companyName}
            </div>
          </div>
        )}
        <button
          type="button"
          onClick={() => setSidebarCollapsed((c) => !c)}
          className="hidden lg:inline-flex rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          aria-label="Toggle sidebar"
        >
          {compact ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
        </button>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          aria-label="Close navigation"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Nav Items */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
        {navGroups.map((group) => (
          <div key={group.heading}>
            {!compact && (
              <div className="mb-1 px-2.5 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                {group.heading}
              </div>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = route === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    title={compact ? item.label : undefined}
                    onClick={() => handleNavigate(item.key)}
                    className={cn(
                      'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs font-medium transition-colors whitespace-nowrap',
                      active
                        ? 'bg-teal-50 text-teal-800 dark:bg-teal-950/50 dark:text-teal-200'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-100',
                      compact && 'justify-center px-0'
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {!compact && <span className="truncate">{item.label}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>
    </div>
  );

  if (authChecking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-xs text-slate-500 dark:bg-slate-950 dark:text-slate-400">
        Loading FinFort...
      </div>
    );
  }

  if (!authenticated) {
    return (
      <LoginScreen
        needsSetup={needsSetup}
        statusError={authStatusError}
        onRetryStatus={checkAuthStatus}
        companyName={settings.companyName}
        appName={settings.appName}
        onAuthenticated={(id) => {
          setNeedsSetup(false);
          setAuthUser(id);
          setAuthenticated(true);
          notify('success', `Signed in as ${id}.`);
        }}
      />
    );
  }

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside
        className={cn(
          'no-print hidden lg:flex flex-col shrink-0 border-r border-slate-200 bg-white transition-all duration-150 dark:border-slate-800 dark:bg-slate-900 sticky top-0 h-screen',
          sidebarCollapsed ? 'w-16' : 'w-60'
        )}
      >
        {renderSidebarContent(sidebarCollapsed)}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div
          className="no-print fixed inset-0 z-50 flex lg:hidden bg-slate-950/50"
          onClick={() => setMobileMenuOpen(false)}
        >
          <aside
            className="w-64 bg-white dark:bg-slate-900 h-full border-r border-slate-200 dark:border-slate-800 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebarContent(false)}
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean Single-Row Top Bar */}
        <header className="no-print sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-xs lg:px-6 dark:border-slate-800 dark:bg-slate-900/95">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden rounded-md p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
              {settings.appName} <span className="font-normal text-slate-400">by</span> {settings.companyName}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Live Google Sheets Sync button */}
            <button
              type="button"
              onClick={handleSyncFromSheets}
              disabled={syncingSheet}
              title="Pull latest data directly from Google Sheets"
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:border-slate-300 hover:text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:text-slate-100 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', syncingSheet && 'animate-spin')} />
              <span className="hidden md:inline">{syncingSheet ? 'Syncing...' : 'Sync Sheet'}</span>
            </button>

            {/* Global Command Palette trigger */}
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              className="hidden sm:inline-flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-500 transition-colors hover:border-slate-300 hover:text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:text-slate-200 whitespace-nowrap shrink-0"
            >
              <Search className="h-3.5 w-3.5" />
              <span>Search</span>
              <span className="font-mono text-[10px] text-slate-400">Ctrl K</span>
            </button>

            {/* Google Sheets-style Currency Switcher */}
            <div
              className="flex items-center gap-0.5 rounded-md bg-slate-100 p-0.5 dark:bg-slate-800"
              role="group"
              aria-label="Currency format toggle"
            >
              {(['BDT', 'USD'] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => {
                    setCurrency(code);
                    notify(
                      'info',
                      code === 'BDT'
                        ? 'Formatting monetary values in BDT (৳)'
                        : settings.currencyMode === 'convert_rate'
                          ? `Converting monetary values to USD ($) at 1 USD = ${settings.usdToBdtRate} BDT`
                          : 'Formatting monetary values in USD ($) — Symbol only'
                    );
                  }}
                  className={cn(
                    'rounded px-2.5 py-1 font-mono text-xs font-semibold transition-colors whitespace-nowrap shrink-0',
                    currency === code
                      ? 'bg-white text-teal-800 shadow-xs dark:bg-slate-900 dark:text-teal-300'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  )}
                >
                  {code === 'BDT' ? '৳ BDT' : '$ USD'}
                </button>
              ))}
            </div>

            {/* Dark/Light Toggle */}
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label="Toggle color theme"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {/* Sign Out */}
            <button
              type="button"
              onClick={handleLogout}
              title={authUser ? `Sign out (${authUser})` : 'Sign out'}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100 whitespace-nowrap shrink-0"
              aria-label="Sign out"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Sign Out</span>
            </button>
          </div>
        </header>

        {/* Active Module Viewport */}
        <main className="flex-1 p-4 lg:p-6 print-expand">
          <div className="mx-auto max-w-[1440px] print-expand">
            {route === 'dashboard' && (
              <MotherDashboard
                currency={currency}
                settings={settings}
                onNavigate={handleNavigate}
                refreshTick={refreshTick}
              />
            )}

            {route === 'cashbook' && (
              <StandardLedgerModule
                title="Cashbook Ledger"
                subtitle="Daily cash receipts and disbursements"
                sheetTabName="Cashbook_Ledger"
                formulaNote="Running Balance = Prev + Debit − Credit"
                apiBase="/api/cashbook"
                debitLabel="Debit (Cash In)"
                creditLabel="Credit (Cash Out)"
                currency={currency}
                settings={settings}
                onNotify={notify}
                onDataChanged={triggerRefresh}
              />
            )}

            {route === 'shop' && (
              <StandardLedgerModule
                title="Janata Power Plus"
                subtitle="Warehouse stock dispatched & daily shop settlements"
                sheetTabName="Janata_Power_Plus"
                formulaNote="Running Balance = Prev − Debit + Credit"
                apiBase="/api/shop"
                debitLabel="Debit (Cash Settlement)"
                creditLabel="Credit (Stock Sent)"
                currency={currency}
                settings={settings}
                onNotify={notify}
                onDataChanged={triggerRefresh}
              />
            )}

            {route.startsWith('pnl:') && (
              <PnlModule
                activeSubTab={route.split(':')[1] as PnlSubTab}
                onSubTabChange={(tab) => setRoute(`pnl:${tab}` as RouteKey)}
                currency={currency}
                settings={settings}
                onSettingsUpdated={setSettings}
                onNotify={notify}
                onDataChanged={triggerRefresh}
              />
            )}

            {route === 'payables:finance' && (
              <AccountsLedgerModule
                mode="finance"
                initialAccountId={selectedAccountId}
                currency={currency}
                settings={settings}
                onNotify={notify}
                onDataChanged={triggerRefresh}
              />
            )}

            {route === 'payables:supplier' && (
              <AccountsLedgerModule
                mode="supplier"
                initialAccountId={selectedAccountId}
                currency={currency}
                settings={settings}
                onNotify={notify}
                onDataChanged={triggerRefresh}
              />
            )}

            {route === 'payables:accounts' && (
              <AccountsLedgerModule
                mode="accounts"
                initialAccountId={selectedAccountId}
                currency={currency}
                settings={settings}
                onNotify={notify}
                onDataChanged={triggerRefresh}
              />
            )}

            {route === 'receivables' && (
              <AccountsLedgerModule
                mode="receivable"
                initialAccountId={selectedAccountId}
                currency={currency}
                settings={settings}
                onNotify={notify}
                onDataChanged={triggerRefresh}
              />
            )}

            {(route === 'crm:customers' || route === 'crm:cumilla') && (
              <CrmModule
                activeList={route === 'crm:customers' ? 'customers' : 'cumilla'}
                onListChange={(list) => setRoute(list === 'customers' ? 'crm:customers' : 'crm:cumilla')}
                currency={currency}
                settings={settings}
                onNotify={notify}
              />
            )}

            {route === 'audit' && (
              <AuditLogModule
                currency={currency}
                settings={settings}
                refreshTick={refreshTick}
              />
            )}

            {route === 'settings' && (
              <SettingsModule
                settings={settings}
                onSettingsUpdated={(next) => {
                  setSettings(next);
                  setCurrency(next.defaultCurrency);
                  triggerRefresh();
                }}
                onNotify={notify}
              />
            )}
          </div>
        </main>
      </div>

      <CommandPalette
        open={commandOpen}
        onClose={() => setCommandOpen(false)}
        onNavigate={handleNavigate}
      />

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}
