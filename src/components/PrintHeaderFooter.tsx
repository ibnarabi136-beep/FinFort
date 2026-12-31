import React from 'react';
import { Download, FileSpreadsheet, Printer } from 'lucide-react';
import type { AppSettings, CurrencyCode } from '../../lib/types.ts';
import { CURRENCY_META } from '../../lib/currency.ts';

interface ExportToolbarProps {
  onPrint: () => void;
  onExportCsv: () => void;
  onExportExcel: () => void;
  disabled?: boolean;
}

export const ExportToolbar: React.FC<ExportToolbarProps> = ({
  onPrint,
  onExportCsv,
  onExportExcel,
  disabled = false,
}) => (
  <div className="no-print flex flex-wrap items-center gap-1.5">
    <button
      type="button"
      onClick={onExportCsv}
      disabled={disabled}
      className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
    >
      <Download className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
      Export CSV
    </button>
    <button
      type="button"
      onClick={onExportExcel}
      disabled={disabled}
      className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
    >
      <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
      Export Excel
    </button>
    <button
      type="button"
      onClick={onPrint}
      disabled={disabled}
      className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 dark:bg-teal-700 dark:hover:bg-teal-600 whitespace-nowrap shrink-0"
    >
      <Printer className="h-3.5 w-3.5" />
      Print / Save PDF
    </button>
  </div>
);

interface PrintBrandHeaderProps {
  settings: AppSettings;
  reportTitle: string;
  filterMeta?: string;
  currency: CurrencyCode;
}

export const PrintBrandHeader: React.FC<PrintBrandHeaderProps> = ({
  settings,
  reportTitle,
  filterMeta,
  currency,
}) => {
  const timestamp = new Date().toLocaleString('en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <div className="print-only mb-4 border-b-2 border-slate-900 pb-3">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          {settings.logoDataUrl && (
            <img
              src={settings.logoDataUrl}
              alt={settings.companyName}
              className="h-12 w-12 object-contain"
              referrerPolicy="no-referrer"
            />
          )}
          <div>
            <h1 className="text-lg font-bold tracking-tight text-slate-900">
              {settings.companyName}
            </h1>
            <p className="text-xs text-slate-600">
              {settings.appName} Financial ERP
              {settings.address ? ` · ${settings.address}` : ''}
            </p>
            {(settings.phone || settings.email) && (
              <p className="text-[11px] text-slate-500">
                {[settings.phone, settings.email].filter(Boolean).join(' · ')}
              </p>
            )}
          </div>
        </div>
        <div className="text-right text-[11px] text-slate-600">
          <div className="text-sm font-semibold text-slate-900">{reportTitle}</div>
          {filterMeta && <div className="mt-0.5">{filterMeta}</div>}
          <div className="mt-0.5 font-mono">
            Currency: {CURRENCY_META[currency].label} · Printed: {timestamp}
          </div>
        </div>
      </div>
    </div>
  );
};

export const PrintSignatureFooter: React.FC<{ show: boolean }> = ({ show }) => {
  if (!show) return null;
  return (
    <div className="print-only print-avoid-break mt-10 pt-6">
      <div className="grid grid-cols-3 gap-12 text-center text-xs text-slate-700">
        <div>
          <div className="border-t border-slate-500 pt-1.5 font-medium">Prepared By</div>
        </div>
        <div>
          <div className="border-t border-slate-500 pt-1.5 font-medium">Checked By</div>
        </div>
        <div>
          <div className="border-t border-slate-500 pt-1.5 font-medium">Authorized Signature</div>
        </div>
      </div>
    </div>
  );
};

export function triggerPrintWithPageSetup(settings: AppSettings) {
  const styleId = 'finfort-dynamic-page-style';
  let el = document.getElementById(styleId) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement('style');
    el.id = styleId;
    document.head.appendChild(el);
  }
  el.textContent = `@media print { @page { size: ${settings.printPaperSize} ${settings.printOrientation}; margin: 12mm 10mm; } }`;
  window.print();
}
