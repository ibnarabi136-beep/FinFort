import * as XLSX from 'xlsx';

function sanitizeFilename(name: string): string {
  return name
    .replace(/[^a-zA-Z0-9_\-\s]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 80) || 'FinFort_Export';
}

export function exportRowsToCsv(
  title: string,
  headers: string[],
  rows: Array<Array<string | number>>,
  footerRow?: Array<string | number>
) {
  const allRows = [headers, ...rows, ...(footerRow ? [footerRow] : [])];
  const escapeCsv = (val: string | number) => {
    const s = String(val ?? '');
    if (/[",\n\r]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const csv = allRows.map((r) => r.map(escapeCsv).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${sanitizeFilename(title)}_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportRowsToExcel(
  title: string,
  headers: string[],
  rows: Array<Array<string | number>>,
  footerRow?: Array<string | number>
) {
  const allRows = [headers, ...rows, ...(footerRow ? [footerRow] : [])];
  const worksheet = XLSX.utils.aoa_to_sheet(allRows);
  worksheet['!cols'] = headers.map((h) => ({ wch: Math.max(14, Math.min(36, h.length + 6)) }));
  const workbook = XLSX.utils.book_new();
  const sheetName = sanitizeFilename(title).slice(0, 31) || 'Ledger';
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
  XLSX.writeFile(
    workbook,
    `${sanitizeFilename(title)}_${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}
