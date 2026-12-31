import crypto from 'node:crypto';
import { google, type sheets_v4 } from 'googleapis';
import { BASE_SHEET_TABS, sanitizeSheetTabName } from './constants.ts';
import { buildSheetCurrencyFormatRequest } from './currency.ts';
import type { CurrencyCode, SheetsHealthStatus } from './types.ts';

export interface SheetsConfig {
  projectId: string;
  email: string;
  privateKey: string;
  sheetId: string;
  configured: boolean;
}

function normalizePrivateKey(rawInput: string): string {
  let key = (rawInput || '').trim();
  if (!key) return '';

  // Remove accidental trailing comma from copying directly from JSON key file
  if (key.endsWith(',')) {
    key = key.slice(0, -1).trim();
  }

  // If the entire service account JSON was pasted, extract private_key safely
  if (key.startsWith('{') && key.includes('"private_key"')) {
    try {
      const parsed = JSON.parse(key) as { private_key?: string };
      if (typeof parsed.private_key === 'string') {
        key = parsed.private_key.trim();
      }
    } catch {
      // Continue with raw normalization
    }
  }

  // Strip surrounding matching quotes (single or double, possibly repeated)
  while (
    (key.startsWith('"') && key.endsWith('"')) ||
    (key.startsWith("'") && key.endsWith("'"))
  ) {
    key = key.slice(1, -1).trim();
  }

  // Remove accidental trailing comma left after stripping quotes
  if (key.endsWith(',')) {
    key = key.slice(0, -1).trim();
  }

  // Convert literal escaped newlines (\\n, \n, \r\n) into actual newlines
  key = key
    .replace(/\\\\r\\\\n/g, '\n')
    .replace(/\\\\n/g, '\n')
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\n')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  // If the PEM key ended up flattened onto a single line (spaces instead of newlines),
  // rebuild valid PKCS#8 / RSA PEM line wrapping.
  const pemMatch = key.match(
    /(-----BEGIN (?:RSA )?PRIVATE KEY-----)([\s\S]*?)(-----END (?:RSA )?PRIVATE KEY-----)/
  );
  if (pemMatch) {
    const [, header, body, footer] = pemMatch;
    const cleanBody = body.replace(/\s+/g, '');
    const wrapped = cleanBody.match(/.{1,64}/g)?.join('\n') || cleanBody;
    return `${header}\n${wrapped}\n${footer}\n`;
  }

  return key;
}

export function getSheetsEnvConfig(): SheetsConfig {
  const projectId = (process.env.GOOGLE_PROJECT_ID || '').trim();
  const email = (process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '').trim();
  const privateKey = normalizePrivateKey(process.env.GOOGLE_PRIVATE_KEY || '');
  const sheetId = (process.env.GOOGLE_SHEET_ID || '').trim();
  return {
    projectId,
    email,
    privateKey,
    sheetId,
    configured: Boolean(email && privateKey && sheetId),
  };
}

function maskSheetId(id: string): string {
  if (!id) return '';
  if (id.length <= 10) return '••••••••';
  return `${id.slice(0, 6)}••••••${id.slice(-4)}`;
}

let cachedClient: { key: string; sheets: sheets_v4.Sheets } | null = null;

function getSheetsClient(): { sheets: sheets_v4.Sheets; sheetId: string } {
  const cfg = getSheetsEnvConfig();
  if (!cfg.configured) {
    throw new Error(
      'Google Sheets credentials are not configured. Set GOOGLE_PROJECT_ID, GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_PRIVATE_KEY, and GOOGLE_SHEET_ID.'
    );
  }
  if (
    !cfg.privateKey.includes('-----BEGIN ') ||
    !cfg.privateKey.includes('-----END ')
  ) {
    throw new Error(
      'GOOGLE_PRIVATE_KEY is missing the full PEM block (-----BEGIN PRIVATE KEY----- ... -----END PRIVATE KEY-----). Paste the entire "private_key" value from your Google Cloud Service Account JSON file.'
    );
  }
  const keyHash = crypto.createHash('sha256').update(cfg.privateKey).digest('hex').slice(0, 12);
  const cacheKey = `${cfg.projectId}:${cfg.email}:${cfg.sheetId}:${keyHash}`;
  if (!cachedClient || cachedClient.key !== cacheKey) {
    const auth = new google.auth.GoogleAuth({
      projectId: cfg.projectId || undefined,
      credentials: {
        project_id: cfg.projectId || undefined,
        client_email: cfg.email,
        private_key: cfg.privateKey,
      },
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    });
    cachedClient = {
      key: cacheKey,
      sheets: google.sheets({ version: 'v4', auth }),
    };
  }
  return { sheets: cachedClient.sheets, sheetId: cfg.sheetId };
}

function quoteTab(tabName: string): string {
  return `'${tabName.replace(/'/g, "''")}'`;
}

export async function getSpreadsheetMeta(): Promise<Map<string, number>> {
  const { sheets, sheetId } = getSheetsClient();
  const res = await sheets.spreadsheets.get({
    spreadsheetId: sheetId,
    fields: 'sheets.properties(sheetId,title)',
  });
  const map = new Map<string, number>();
  for (const s of res.data.sheets || []) {
    const title = s.properties?.title;
    const numericId = s.properties?.sheetId;
    if (title && typeof numericId === 'number') {
      map.set(title, numericId);
    }
  }
  return map;
}

export async function getRows(tabName: string): Promise<string[][]> {
  const { sheets, sheetId } = getSheetsClient();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: `${quoteTab(tabName)}!A:Z`,
    valueRenderOption: 'UNFORMATTED_VALUE',
    dateTimeRenderOption: 'FORMATTED_STRING',
  });
  const values = res.data.values || [];
  return values.map((row) => row.map((cell) => (cell === undefined || cell === null ? '' : String(cell))));
}

export async function appendRow(tabName: string, values: Array<string | number>): Promise<void> {
  const { sheets, sheetId } = getSheetsClient();
  await sheets.spreadsheets.values.append({
    spreadsheetId: sheetId,
    range: `${quoteTab(tabName)}!A1`,
    valueInputOption: 'RAW',
    insertDataOption: 'INSERT_ROWS',
    requestBody: {
      values: [values],
    },
  });
}

export async function updateRow(
  tabName: string,
  rowNumber1Based: number,
  values: Array<string | number>
): Promise<void> {
  const { sheets, sheetId } = getSheetsClient();
  const endCol = String.fromCharCode(64 + Math.max(1, values.length));
  await sheets.spreadsheets.values.update({
    spreadsheetId: sheetId,
    range: `${quoteTab(tabName)}!A${rowNumber1Based}:${endCol}${rowNumber1Based}`,
    valueInputOption: 'RAW',
    requestBody: {
      values: [values],
    },
  });
}

export async function deleteRow(tabName: string, rowNumber1Based: number): Promise<void> {
  const { sheets, sheetId } = getSheetsClient();
  const meta = await getSpreadsheetMeta();
  const numericSheetId = meta.get(tabName);
  if (typeof numericSheetId !== 'number') {
    throw new Error(`Sheet tab "${tabName}" not found`);
  }
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: sheetId,
    requestBody: {
      requests: [
        {
          deleteDimension: {
            range: {
              sheetId: numericSheetId,
              dimension: 'ROWS',
              startIndex: rowNumber1Based - 1,
              endIndex: rowNumber1Based,
            },
          },
        },
      ],
    },
  });
}

export async function replaceTabRows(
  tabName: string,
  headers: string[],
  rows: Array<Array<string | number>>,
  currencyColumns: number[] = [],
  currency: CurrencyCode = 'BDT'
): Promise<void> {
  const { sheets, sheetId } = getSheetsClient();
  const meta = await getSpreadsheetMeta();
  let numericSheetId = meta.get(tabName);
  if (typeof numericSheetId !== 'number') {
    numericSheetId = await createSheetTab(tabName, headers, currencyColumns, currency);
  }

  await sheets.spreadsheets.values.clear({
    spreadsheetId: sheetId,
    range: `${quoteTab(tabName)}!A:Z`,
  });

  const allValues = [headers, ...rows];
  await sheets.spreadsheets.values.update({
    spreadsheetId: sheetId,
    range: `${quoteTab(tabName)}!A1`,
    valueInputOption: 'RAW',
    requestBody: {
      values: allValues,
    },
  });

  if (currencyColumns.length > 0 && rows.length > 0) {
    const requests = currencyColumns.map((colIdx) =>
      buildSheetCurrencyFormatRequest(numericSheetId!, 1, rows.length + 1, colIdx, colIdx + 1, currency)
    );
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: sheetId,
      requestBody: { requests },
    });
  }
}

export async function createSheetTab(
  rawTabName: string,
  headers: string[],
  currencyColumns: number[] = [],
  currency: CurrencyCode = 'BDT'
): Promise<number> {
  const { sheets, sheetId } = getSheetsClient();
  const tabName = sanitizeSheetTabName(rawTabName);
  const meta = await getSpreadsheetMeta();
  const existing = meta.get(tabName);
  if (typeof existing === 'number') {
    return existing;
  }

  const addRes = await sheets.spreadsheets.batchUpdate({
    spreadsheetId: sheetId,
    requestBody: {
      requests: [
        {
          addSheet: {
            properties: {
              title: tabName,
              gridProperties: {
                frozenRowCount: 1,
                rowCount: 1000,
                columnCount: Math.max(12, headers.length + 2),
              },
            },
          },
        },
      ],
    },
  });

  const newSheetId = addRes.data.replies?.[0]?.addSheet?.properties?.sheetId;
  if (typeof newSheetId !== 'number') {
    throw new Error(`Failed to create sheet tab "${tabName}"`);
  }

  // Write headers
  await sheets.spreadsheets.values.update({
    spreadsheetId: sheetId,
    range: `${quoteTab(tabName)}!A1`,
    valueInputOption: 'RAW',
    requestBody: {
      values: [headers],
    },
  });

  // Format header row + optional currency columns
  const requests: sheets_v4.Schema$Request[] = [
    {
      repeatCell: {
        range: {
          sheetId: newSheetId,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: headers.length,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.06, green: 0.09, blue: 0.16 },
            textFormat: {
              foregroundColor: { red: 1, green: 1, blue: 1 },
              bold: true,
            },
          },
        },
        fields: 'userEnteredFormat(backgroundColor,textFormat)',
      },
    },
  ];

  for (const colIdx of currencyColumns) {
    requests.push(buildSheetCurrencyFormatRequest(newSheetId, 1, 1000, colIdx, colIdx + 1, currency));
  }

  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: sheetId,
    requestBody: { requests },
  });

  return newSheetId;
}

export async function formatCurrencyColumn(
  tabName: string,
  colIndices: number[],
  currency: CurrencyCode
): Promise<void> {
  const { sheets, sheetId } = getSheetsClient();
  const meta = await getSpreadsheetMeta();
  const numericSheetId = meta.get(tabName);
  if (typeof numericSheetId !== 'number' || colIndices.length === 0) return;

  const requests = colIndices.map((colIdx) =>
    buildSheetCurrencyFormatRequest(numericSheetId, 1, 1000, colIdx, colIdx + 1, currency)
  );
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: sheetId,
    requestBody: { requests },
  });
}

export function getCurrencyColsForBaseTab(tabName: string): number[] {
  switch (tabName) {
    case 'Cashbook_Ledger':
    case 'Janata_Power_Plus':
      return [3, 4, 5]; // Debit, Credit, Running Balance
    case 'Sales_COGS_Log':
      return [3, 4]; // Sales Revenue, Gross Profit
    case 'Operating_Expense_Log':
    case 'Payroll_Wages':
      return [4]; // Amount
    default:
      return [];
  }
}

export async function getHealthStatus(): Promise<SheetsHealthStatus> {
  const cfg = getSheetsEnvConfig();
  const requiredTabs = Object.keys(BASE_SHEET_TABS);
  const lastChecked = new Date().toISOString();

  if (!cfg.configured) {
    const missingEnvVars: string[] = [];
    if (!cfg.email) missingEnvVars.push('GOOGLE_SERVICE_ACCOUNT_EMAIL');
    if (!cfg.privateKey) missingEnvVars.push('GOOGLE_PRIVATE_KEY');
    if (!cfg.sheetId) missingEnvVars.push('GOOGLE_SHEET_ID');
    const optionalNote = !cfg.projectId ? ' (GOOGLE_PROJECT_ID is also not set yet)' : '';
    return {
      mode: 'local_storage',
      connected: false,
      projectId: cfg.projectId,
      projectIdConfigured: Boolean(cfg.projectId),
      sheetIdMasked: maskSheetId(cfg.sheetId),
      serviceAccountConfigured: Boolean(cfg.email),
      privateKeyConfigured: Boolean(cfg.privateKey),
      sheetIdConfigured: Boolean(cfg.sheetId),
      existingTabs: [],
      missingTabs: requiredTabs,
      lastChecked,
      error: `Missing required environment variable${missingEnvVars.length > 1 ? 's' : ''}: ${missingEnvVars.join(', ')}${optionalNote}. Changes are safely saved locally until configured.`,
    };
  }

  try {
    const meta = await getSpreadsheetMeta();
    const existingTabs = Array.from(meta.keys());
    const missingTabs = requiredTabs.filter((t) => !meta.has(t));
    return {
      mode: 'google_sheets',
      connected: true,
      projectId: cfg.projectId,
      projectIdConfigured: Boolean(cfg.projectId),
      sheetIdMasked: maskSheetId(cfg.sheetId),
      serviceAccountConfigured: true,
      privateKeyConfigured: true,
      sheetIdConfigured: true,
      existingTabs,
      missingTabs,
      lastChecked,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Unable to connect to Google Sheets API';
    const message = rawMsg.includes('DECODER routines::unsupported')
      ? 'Invalid GOOGLE_PRIVATE_KEY format (OpenSSL DECODER error). Paste the full "private_key" value from your Google Cloud Service Account JSON file (including -----BEGIN PRIVATE KEY----- and -----END PRIVATE KEY-----) without extra quotes or truncation.'
      : rawMsg;
    return {
      mode: 'google_sheets',
      connected: false,
      projectId: cfg.projectId,
      projectIdConfigured: Boolean(cfg.projectId),
      sheetIdMasked: maskSheetId(cfg.sheetId),
      serviceAccountConfigured: true,
      privateKeyConfigured: true,
      sheetIdConfigured: true,
      existingTabs: [],
      missingTabs: requiredTabs,
      lastChecked,
      error: message,
    };
  }
}

export async function renameSheetTab(oldTitle: string, newTitleRaw: string): Promise<string> {
  const { sheets, sheetId } = getSheetsClient();
  const newTitle = sanitizeSheetTabName(newTitleRaw);
  if (oldTitle === newTitle) return newTitle;
  const meta = await getSpreadsheetMeta();
  const numericSheetId = meta.get(oldTitle);
  if (typeof numericSheetId !== 'number') {
    return oldTitle;
  }
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: sheetId,
    requestBody: {
      requests: [
        {
          updateSheetProperties: {
            properties: {
              sheetId: numericSheetId,
              title: newTitle,
            },
            fields: 'title',
          },
        },
      ],
    },
  });
  return newTitle;
}

export async function deleteSheetTab(tabName: string): Promise<boolean> {
  const { sheets, sheetId } = getSheetsClient();
  const meta = await getSpreadsheetMeta();
  const numericSheetId = meta.get(tabName);
  if (typeof numericSheetId !== 'number') return false;
  if (meta.size <= 1) {
    throw new Error('Cannot delete the only remaining tab in the spreadsheet.');
  }
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: sheetId,
    requestBody: {
      requests: [
        {
          deleteSheet: {
            sheetId: numericSheetId,
          },
        },
      ],
    },
  });
  return true;
}

let activeRepairPromise: Promise<{ createdTabs: string[]; existingTabs: string[] }> | null = null;

export async function verifyAndRepairTabs(currency: CurrencyCode = 'BDT'): Promise<{
  createdTabs: string[];
  existingTabs: string[];
}> {
  if (activeRepairPromise) {
    return activeRepairPromise;
  }
  activeRepairPromise = (async () => {
    const meta = await getSpreadsheetMeta();
    const createdTabs: string[] = [];
    for (const [tabName, headers] of Object.entries(BASE_SHEET_TABS)) {
      if (!meta.has(tabName)) {
        const currencyCols = getCurrencyColsForBaseTab(tabName);
        await createSheetTab(tabName, headers, currencyCols, currency);
        createdTabs.push(tabName);
      }
    }
    const updatedMeta = await getSpreadsheetMeta();
    return {
      createdTabs,
      existingTabs: Array.from(updatedMeta.keys()),
    };
  })().finally(() => {
    activeRepairPromise = null;
  });
  return activeRepairPromise;
}
