import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Download,
  Plus,
  Trash2,
  Save,
  Upload,
  Pencil,
  Check,
  X,
} from 'lucide-react';
import { apiDownload, apiFetch, type SyncMeta } from '../lib/api.ts';
import type { AppSettings, SheetsHealthStatus } from '../../lib/types.ts';
import { cn } from '../lib/utils.ts';

interface SettingsModuleProps {
  settings: AppSettings;
  onSettingsUpdated: (next: AppSettings) => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

export const SettingsModule: React.FC<SettingsModuleProps> = ({
  settings,
  onSettingsUpdated,
  onNotify,
}) => {
  const [form, setForm] = useState<AppSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [health, setHealth] = useState<SheetsHealthStatus | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [repairing, setRepairing] = useState(false);

  const [newBank, setNewBank] = useState('');
  const [newPrefix, setNewPrefix] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [editingCategory, setEditingCategory] = useState<string | null>(null);
  const [editingCategoryValue, setEditingCategoryValue] = useState('');
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const checkHealth = async () => {
    setCheckingHealth(true);
    try {
      const data = await apiFetch<SheetsHealthStatus>('/api/health');
      setHealth(data);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to check Google Sheets status');
    } finally {
      setCheckingHealth(false);
    }
  };

  useEffect(() => {
    checkHealth();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await apiFetch<{ settings: AppSettings; sync: SyncMeta }>(
        '/api/settings',
        {
          method: 'PUT',
          body: JSON.stringify(form),
        }
      );
      onSettingsUpdated(res.settings);
      if (res.sync?.warning) {
        onNotify('error', `Settings saved locally, but Google Sheets sync failed: ${res.sync.warning}`);
      } else {
        onNotify(
          'success',
          res.sync?.syncedToSheets
            ? 'Settings saved and synced to Google Sheets.'
            : 'Settings saved successfully.'
        );
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const handleRepair = async () => {
    setRepairing(true);
    try {
      const res = await apiFetch<{ ok: boolean; createdTabs: string[]; existingTabs: string[] }>(
        '/api/sheets/repair',
        { method: 'POST' }
      );
      onNotify(
        'success',
        res.createdTabs.length > 0
          ? `Created missing tabs: ${res.createdTabs.join(', ')}`
          : 'All required Google Sheet tabs are present and healthy.'
      );
      await checkHealth();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Tab repair failed');
    } finally {
      setRepairing(false);
    }
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1_000_000) {
      onNotify('error', 'Logo image must be under 1 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setForm((p) => ({ ...p, logoDataUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRestoreBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setRestoring(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await apiFetch<{ ok: boolean; sync: { syncedToSheets?: boolean; warning?: string } }>(
        '/api/backup/restore',
        {
          method: 'POST',
          body: JSON.stringify(parsed),
        }
      );
      const refreshed = await apiFetch<{ settings: AppSettings }>('/api/settings');
      onSettingsUpdated(refreshed.settings);
      await checkHealth();
      if (res.sync?.warning) {
        onNotify('error', `Restored with warning: ${res.sync.warning}`);
      } else {
        onNotify(
          'success',
          res.sync?.syncedToSheets
            ? 'Backup restored and synced to Google Sheets.'
            : 'Backup restored successfully.'
        );
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Invalid backup JSON file');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Settings &amp; Control Center
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Company profile, currency engine, editable dropdown lists, Google Sheets health check, and backups
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              try {
                await apiDownload(
                  '/api/backup',
                  `finfort-backup-${new Date().toISOString().slice(0, 10)}.json`
                );
              } catch (err) {
                onNotify('error', err instanceof Error ? err.message : 'Failed to download backup');
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            Download Backup
          </button>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0">
            <Upload className="h-3.5 w-3.5" />
            {restoring ? 'Restoring...' : 'Restore Backup'}
            <input type="file" accept="application/json,.json" className="hidden" onChange={handleRestoreBackup} disabled={restoring} />
          </label>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </div>

      {/* Google Sheets Connection & Health Check */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Google Sheets Database Connection
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Service Account credentials stay strictly on the server via environment variables.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={checkHealth}
              disabled={checkingHealth}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', checkingHealth && 'animate-spin')} />
              Check Health
            </button>
            <button
              type="button"
              onClick={handleRepair}
              disabled={repairing}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-teal-700 dark:hover:bg-teal-600"
            >
              {repairing ? 'Verifying...' : 'Verify & Repair Tabs'}
            </button>
          </div>
        </div>

        {health && (
          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <div className="flex items-center gap-1.5 font-medium">
                {health.connected ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    <span className="text-emerald-700 dark:text-emerald-400">Connected to Google Sheets</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="h-4 w-4 text-amber-600" />
                    <span className="text-amber-700 dark:text-amber-400">
                      {health.mode === 'local_storage' ? 'Local Server Mode (Credentials Not Set)' : 'Connection Error'}
                    </span>
                  </>
                )}
              </div>
              {health.projectId && (
                <span className="font-mono text-slate-600 dark:text-slate-400">
                  Project ID: {health.projectId}
                </span>
              )}
              {health.sheetIdMasked && (
                <span className="font-mono text-slate-600 dark:text-slate-400">
                  Sheet ID: {health.sheetIdMasked}
                </span>
              )}
              <span className="text-slate-500 dark:text-slate-400">
                Existing tabs: {health.existingTabs.length} · Missing base tabs: {health.missingTabs.length}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4 text-xs">
              {[
                { key: 'GOOGLE_PROJECT_ID', ok: health.projectIdConfigured, note: health.projectId || 'Optional / recommended' },
                { key: 'GOOGLE_SERVICE_ACCOUNT_EMAIL', ok: health.serviceAccountConfigured, note: 'Client email' },
                { key: 'GOOGLE_PRIVATE_KEY', ok: health.privateKeyConfigured, note: 'PEM private key' },
                { key: 'GOOGLE_SHEET_ID', ok: health.sheetIdConfigured, note: health.sheetIdMasked || 'Spreadsheet ID' },
              ].map((item) => (
                <div
                  key={item.key}
                  className="flex items-start justify-between gap-2 rounded-md border border-slate-200 bg-slate-50/70 px-3 py-2 dark:border-slate-800 dark:bg-slate-950"
                >
                  <div className="min-w-0">
                    <div className="truncate font-mono text-[11px] font-medium text-slate-800 dark:text-slate-200">
                      {item.key}
                    </div>
                    <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {item.ok ? 'Detected' : 'Missing'} · {item.note}
                    </div>
                  </div>
                  {item.ok ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  )}
                </div>
              ))}
            </div>

            {health.error && (
              <div className="rounded-md border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                {health.error}
              </div>
            )}

            <div className="rounded-md border border-slate-100 bg-slate-50 p-3.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              <div className="font-semibold text-slate-800 dark:text-slate-200">Setup Checklist</div>
              <ol className="mt-1.5 list-decimal space-y-1 pl-4">
                <li>Enable the Google Sheets API in your Google Cloud project and create a Service Account key (JSON).</li>
                <li>Share your target Google Sheet with the service account&apos;s <span className="font-mono">client_email</span> as <strong>Editor</strong>.</li>
                <li>Set <span className="font-mono">GOOGLE_PROJECT_ID</span>, <span className="font-mono">GOOGLE_SERVICE_ACCOUNT_EMAIL</span>, <span className="font-mono">GOOGLE_PRIVATE_KEY</span>, and <span className="font-mono">GOOGLE_SHEET_ID</span> in your server environment.</li>
                <li>Click <strong>Verify &amp; Repair Tabs</strong> to automatically create all missing base tabs, headers, and currency cell formats.</li>
              </ol>
            </div>
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Company Profile */}
        <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Company Profile</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Company Name</label>
              <input type="text" value={form.companyName} onChange={(e) => setForm((p) => ({ ...p, companyName: e.target.value }))} className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">App Name</label>
              <input type="text" value={form.appName} onChange={(e) => setForm((p) => ({ ...p, appName: e.target.value }))} className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-500">Address</label>
            <input type="text" value={form.address} onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))} className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Phone</label>
              <input type="text" value={form.phone} onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))} className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Email</label>
              <input type="email" value={form.email} onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))} className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
            </div>
          </div>
          <div className="flex items-center gap-3 pt-1">
            {form.logoDataUrl && (
              <img src={form.logoDataUrl} alt="Company logo" className="h-10 w-10 rounded border border-slate-200 object-contain p-0.5" />
            )}
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">
              <Upload className="h-3.5 w-3.5" />
              Upload Logo (Print Header)
              <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleLogoUpload} />
            </label>
            {form.logoDataUrl && (
              <button type="button" onClick={() => setForm((p) => ({ ...p, logoDataUrl: '' }))} className="text-xs text-red-600 hover:underline">
                Remove
              </button>
            )}
          </div>
        </section>

        {/* Currency & Print Defaults */}
        <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Currency &amp; Print Defaults</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Default Currency</label>
              <select
                value={form.defaultCurrency}
                onChange={(e) => setForm((p) => ({ ...p, defaultCurrency: e.target.value as 'BDT' | 'USD' }))}
                className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="BDT">BDT (৳) — Bangladeshi Taka</option>
                <option value="USD">USD ($) — US Dollar</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Currency Switch Mode</label>
              <select
                value={form.currencyMode}
                onChange={(e) => setForm((p) => ({ ...p, currencyMode: e.target.value as 'format_only' | 'convert_rate' }))}
                className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="format_only">Format Symbol Only</option>
                <option value="convert_rate">Convert using USD/BDT Rate</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">USD_TO_BDT_RATE</label>
              <input
                type="number"
                step="0.01"
                value={form.usdToBdtRate}
                onChange={(e) => setForm((p) => ({ ...p, usdToBdtRate: Number(e.target.value) || 120 }))}
                className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Owner&apos;s Drawings (Default)</label>
              <input
                type="number"
                step="any"
                value={form.ownersDrawings}
                onChange={(e) => setForm((p) => ({ ...p, ownersDrawings: Number(e.target.value) || 0 }))}
                className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 sm:grid-cols-3 dark:border-slate-800">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Paper Size</label>
              <select
                value={form.printPaperSize}
                onChange={(e) => setForm((p) => ({ ...p, printPaperSize: e.target.value as 'A4' | 'Letter' | 'Legal' }))}
                className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="A4">A4</option>
                <option value="Letter">Letter</option>
                <option value="Legal">Legal</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Orientation</label>
              <select
                value={form.printOrientation}
                onChange={(e) => setForm((p) => ({ ...p, printOrientation: e.target.value as 'portrait' | 'landscape' }))}
                className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="portrait">Portrait</option>
                <option value="landscape">Landscape</option>
              </select>
            </div>
            <label className="flex items-center gap-2 pt-5 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={form.printShowSignatures}
                onChange={(e) => setForm((p) => ({ ...p, printShowSignatures: e.target.checked }))}
                className="h-4 w-4 rounded accent-teal-700"
              />
              Signature Lines
            </label>
          </div>
        </section>
      </div>

      {/* Master Lists */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Bank/Cash Options */}
        <section className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Bank / Cash Options</h3>
          <div className="mt-2 flex gap-1.5">
            <input type="text" placeholder="Add bank/cash..." value={newBank} onChange={(e) => setNewBank(e.target.value)} className="flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950" />
            <button
              type="button"
              onClick={() => {
                if (newBank.trim() && !form.bankCashOptions.includes(newBank.trim())) {
                  setForm((p) => ({ ...p, bankCashOptions: [...p.bankCashOptions, newBank.trim()] }));
                  setNewBank('');
                }
              }}
              className="rounded-md bg-teal-700 px-2.5 py-1.5 text-white hover:bg-teal-800"
              aria-label="Add bank option"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-2 max-h-48 overflow-y-auto divide-y divide-slate-100 text-xs dark:divide-slate-800">
            {form.bankCashOptions.map((opt) => (
              <div key={opt} className="flex items-center justify-between py-1.5">
                <span>{opt}</span>
                <button
                  type="button"
                  onClick={() =>
                    form.bankCashOptions.length > 1 &&
                    setForm((p) => ({ ...p, bankCashOptions: p.bankCashOptions.filter((x) => x !== opt) }))
                  }
                  className="text-slate-400 hover:text-red-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* Entry Type Prefixes */}
        <section className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Entry Type Prefixes</h3>
          <p className="text-[11px] text-slate-500">Auto-appends # in Supplier ledger</p>
          <div className="mt-2 flex gap-1.5">
            <input type="text" placeholder="e.g. OB" value={newPrefix} onChange={(e) => setNewPrefix(e.target.value.toUpperCase())} className="flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950" />
            <button
              type="button"
              onClick={() => {
                const val = newPrefix.trim().replace(/#$/, '').toUpperCase();
                if (val && !form.entryTypePrefixes.includes(val)) {
                  setForm((p) => ({ ...p, entryTypePrefixes: [...p.entryTypePrefixes, val] }));
                  setNewPrefix('');
                }
              }}
              className="rounded-md bg-teal-700 px-2.5 py-1.5 text-white hover:bg-teal-800"
              aria-label="Add entry type"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-2 max-h-48 overflow-y-auto divide-y divide-slate-100 text-xs dark:divide-slate-800">
            {form.entryTypePrefixes.map((opt) => (
              <div key={opt} className="flex items-center justify-between py-1.5">
                <span className="font-mono font-medium">{opt}#</span>
                <button
                  type="button"
                  onClick={() =>
                    form.entryTypePrefixes.length > 1 &&
                    setForm((p) => ({ ...p, entryTypePrefixes: p.entryTypePrefixes.filter((x) => x !== opt) }))
                  }
                  className="text-slate-400 hover:text-red-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* Expense Categories */}
        <section className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Expense Categories ({form.expenseCategories.length})
          </h3>
          <div className="mt-2 flex gap-1.5">
            <input type="text" placeholder="Add category..." value={newCategory} onChange={(e) => setNewCategory(e.target.value)} className="flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950" />
            <button
              type="button"
              onClick={() => {
                if (newCategory.trim() && !form.expenseCategories.includes(newCategory.trim())) {
                  setForm((p) => ({ ...p, expenseCategories: [...p.expenseCategories, newCategory.trim()] }));
                  setNewCategory('');
                }
              }}
              className="rounded-md bg-teal-700 px-2.5 py-1.5 text-white hover:bg-teal-800"
              aria-label="Add expense category"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-2 max-h-48 overflow-y-auto divide-y divide-slate-100 text-xs dark:divide-slate-800">
            {form.expenseCategories.map((cat) =>
              editingCategory === cat ? (
                <div key={cat} className="flex items-center gap-1 py-1">
                  <input
                    type="text"
                    value={editingCategoryValue}
                    onChange={(e) => setEditingCategoryValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const next = editingCategoryValue.trim();
                        if (next && (next === cat || !form.expenseCategories.includes(next))) {
                          setForm((p) => ({
                            ...p,
                            expenseCategories: p.expenseCategories.map((x) => (x === cat ? next : x)),
                          }));
                        }
                        setEditingCategory(null);
                      } else if (e.key === 'Escape') {
                        setEditingCategory(null);
                      }
                    }}
                    className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs focus:border-teal-600 focus:outline-none dark:border-slate-600 dark:bg-slate-950"
                    autoFocus
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const next = editingCategoryValue.trim();
                      if (next && (next === cat || !form.expenseCategories.includes(next))) {
                        setForm((p) => ({
                          ...p,
                          expenseCategories: p.expenseCategories.map((x) => (x === cat ? next : x)),
                        }));
                      }
                      setEditingCategory(null);
                    }}
                    className="p-1 text-emerald-600 hover:bg-emerald-50 rounded"
                    aria-label="Save category rename"
                  >
                    <Check className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingCategory(null)}
                    className="p-1 text-slate-400 hover:bg-slate-100 rounded"
                    aria-label="Cancel rename"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <div key={cat} className="flex items-center justify-between gap-2 py-1.5">
                  <span className="truncate">{cat}</span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCategory(cat);
                        setEditingCategoryValue(cat);
                      }}
                      className="text-slate-400 hover:text-teal-700"
                      aria-label={`Rename ${cat}`}
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        form.expenseCategories.length > 1 &&
                        setForm((p) => ({ ...p, expenseCategories: p.expenseCategories.filter((x) => x !== cat) }))
                      }
                      className="text-slate-400 hover:text-red-600"
                      aria-label={`Remove ${cat}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
