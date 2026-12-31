import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import {
  getStore,
  getHealthStatus,
  verifyAndRepairTabs,
  buildDashboardSummary,
  saveCashbook,
  saveShop,
  saveSalesCogs,
  saveOperatingExpenses,
  saveEmployees,
  savePayroll,
  createAccountWithTab,
  updateAccountWithTab,
  deleteAccountWithTab,
  restoreFromBackup,
  saveDynamicLedger,
  saveCrmList,
  saveSettings,
  enrichAccountIndex,
  makeId,
  getStoredAuthCredential,
  saveStoredAuthCredential,
} from './store.ts';
import {
  clearFailedAttempts,
  createSessionToken,
  extractBearerToken,
  getClientIp,
  getEnvAuthConfig,
  hashPassword,
  isRateLimited,
  recordFailedAttempt,
  requireAuth,
  revokeSessionToken,
  verifyCredentials,
  verifySessionToken,
} from './auth.ts';
import {
  recalculateFinanceLedger,
  recalculateSupplierLedger,
  recalculateCreditMinusDebit,
  computePnlStatement,
  normalizeEntryType,
} from './accounting.ts';
import type { AccountIndexEntry, PayableCategory, AppSettings } from './types.ts';

export const app = express();

app.set('trust proxy', 1);
app.use(express.json({ limit: '5mb' }));

// Security headers (iframe-friendly for AI Studio preview)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format').or(z.literal(''));
const numSchema = z.coerce.number().finite().min(-1e12).max(1e12);

const ledgerEntrySchema = z.object({
  date: z.string().min(1),
  description: z.string().max(500).default(''),
  debit: numSchema.default(0),
  credit: numSchema.default(0),
});

const financeEntrySchema = ledgerEntrySchema.extend({
  voucher: z.string().max(120).default(''),
});

const supplierEntrySchema = ledgerEntrySchema.extend({
  entryType: z.string().max(32).default(''),
  rate: numSchema.default(0),
  qty: numSchema.default(0),
  invoice: z.string().max(120).default(''),
  bankCash: z.string().max(120).default(''),
});

const salesCogsSchema = z.object({
  date: z.string().min(1),
  refInvoice: z.string().max(120).default(''),
  salesRevenue: numSchema.default(0),
  grossProfit: numSchema.default(0),
  note: z.string().max(500).default(''),
});

const expenseSchema = z.object({
  date: z.string().min(1),
  description: z.string().max(500).default(''),
  category: z.string().min(1).max(200),
  amount: numSchema.default(0),
});

const employeeSchema = z.object({
  name: z.string().trim().min(1, 'Employee name is required').max(150),
  phone: z.string().max(60).default(''),
  address: z.string().max(300).default(''),
  roleNotes: z.string().max(300).default(''),
});

const payrollSchema = z.object({
  date: z.string().min(1),
  employeeName: z.string().trim().min(1, 'Employee name is required').max(150),
  description: z.string().max(400).default(''),
  amount: numSchema.default(0),
});

const accountCreateSchema = z.object({
  name: z.string().trim().min(1, 'Account name is required').max(120),
  openingOrLoanAmount: numSchema.default(0),
  contactOrDetails: z.string().max(400).default(''),
});

const customerSchema = z.object({
  shopName: z.string().max(200).default(''),
  customerName: z.string().max(200).default(''),
  contacts: z.string().max(200).default(''),
  scaleOfBusiness: z.string().max(150).default(''),
  lastDateOfPurchase: dateSchema.default(''),
  lastFollowUp: dateSchema.default(''),
  notes: z.string().max(1000).default(''),
});

const settingsSchema = z.object({
  companyName: z.string().min(1).max(150),
  appName: z.string().min(1).max(80),
  address: z.string().max(300).default(''),
  phone: z.string().max(80).default(''),
  email: z.string().max(150).default(''),
  logoDataUrl: z
    .string()
    .max(2_000_000)
    .refine(
      (v) => v === '' || /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(v),
      'Logo must be a valid image data URL'
    )
    .default(''),
  defaultCurrency: z.enum(['BDT', 'USD']),
  currencyMode: z.enum(['format_only', 'convert_rate']),
  usdToBdtRate: z.coerce.number().finite().positive().max(10000),
  ownersDrawings: numSchema.default(0),
  bankCashOptions: z.array(z.string().min(1).max(100)).min(1),
  entryTypePrefixes: z.array(z.string().min(1).max(20)).min(1),
  expenseCategories: z.array(z.string().min(1).max(200)).min(1),
  printShowSignatures: z.boolean(),
  printPaperSize: z.enum(['A4', 'Letter', 'Legal']),
  printOrientation: z.enum(['portrait', 'landscape']),
});

function handleError(res: Response, err: unknown) {
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: err.issues[0]?.message || 'Invalid input' });
    return;
  }
  const message = err instanceof Error ? err.message : 'Internal server error';
  res.status(500).json({ error: message });
}

function getCategoryList(
  snap: Awaited<ReturnType<typeof getStore>>,
  category: PayableCategory | 'receivable'
): AccountIndexEntry[] {
  if (category === 'finance') return snap.financeIndex;
  if (category === 'supplier') return snap.supplierIndex;
  if (category === 'accounts') return snap.accountsIndex;
  return snap.receivablesIndex;
}

const loginSchema = z.object({
  loginId: z.string().trim().min(1, 'Login ID is required').max(120),
  password: z.string().min(1, 'Password is required').max(200),
});

const setupAuthSchema = z.object({
  loginId: z.string().trim().min(1, 'Login ID is required').max(120),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
});

// ---------------- AUTHENTICATION ----------------
app.get('/api/auth/status', async (req: Request, res: Response) => {
  try {
    const envCfg = getEnvAuthConfig();
    const stored = envCfg.configured ? null : await getStoredAuthCredential();
    const configured = envCfg.configured || Boolean(stored);
    const token = extractBearerToken(req);
    const payload = verifySessionToken(token);
    res.json({
      configured,
      needsSetup: !configured,
      source: envCfg.configured ? 'env' : stored ? 'claimed' : 'none',
      authenticated: Boolean(payload),
      loginId: payload?.sub || null,
    });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/auth/setup', async (req: Request, res: Response) => {
  try {
    const envCfg = getEnvAuthConfig();
    if (envCfg.configured) {
      res.status(409).json({ error: 'Login credentials are already configured via environment variables.' });
      return;
    }
    const existing = await getStoredAuthCredential();
    if (existing) {
      res.status(409).json({ error: 'Admin login has already been configured.' });
      return;
    }
    const data = setupAuthSchema.parse(req.body);
    const passwordHash = hashPassword(data.password);
    const sync = await saveStoredAuthCredential(data.loginId, passwordHash);
    const session = createSessionToken(data.loginId);
    res.json({
      ok: true,
      token: session.token,
      expiresAt: session.expiresAt,
      loginId: data.loginId,
      sync,
    });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/auth/login', async (req: Request, res: Response) => {
  try {
    const ip = getClientIp(req);
    if (isRateLimited(ip)) {
      res.status(429).json({ error: 'Too many failed login attempts. Please wait 15 minutes and try again.' });
      return;
    }
    const data = loginSchema.parse(req.body);
    const envCfg = getEnvAuthConfig();
    const stored = envCfg.configured ? null : await getStoredAuthCredential();
    if (!envCfg.configured && !stored) {
      res.status(400).json({ error: 'Admin login is not configured yet. Complete first-run setup first.' });
      return;
    }
    const result = verifyCredentials(data.loginId, data.password, stored);
    if (!result.ok) {
      recordFailedAttempt(ip);
      res.status(401).json({ error: 'Invalid ID or password.' });
      return;
    }
    clearFailedAttempts(ip);
    const session = createSessionToken(result.normalizedId);
    res.json({
      ok: true,
      token: session.token,
      expiresAt: session.expiresAt,
      loginId: result.normalizedId,
    });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/auth/logout', (req: Request, res: Response) => {
  const token = extractBearerToken(req);
  if (token) {
    revokeSessionToken(token);
  }
  res.json({ ok: true });
});

// Protect every subsequent /api/* endpoint with server-side Bearer authentication
app.use('/api', (req: Request, res: Response, next) => {
  if (
    req.path === '/auth/status' ||
    req.path === '/auth/setup' ||
    req.path === '/auth/login' ||
    req.path === '/auth/logout'
  ) {
    next();
    return;
  }
  requireAuth(req, res, next);
});

// Health & Repair
app.get('/api/health', async (_req: Request, res: Response) => {
  try {
    const status = await getHealthStatus();
    res.json(status);
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/sheets/repair', async (_req: Request, res: Response) => {
  try {
    const snap = await getStore();
    const health = await getHealthStatus();
    if (health.mode !== 'google_sheets' || !health.serviceAccountConfigured || !health.sheetIdConfigured) {
      res.status(400).json({
        error:
          'Google Sheets credentials are not set. Add GOOGLE_PROJECT_ID, GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_PRIVATE_KEY, and GOOGLE_SHEET_ID to your environment variables first.',
      });
      return;
    }
    const result = await verifyAndRepairTabs(snap.settings.defaultCurrency);
    res.json({ ok: true, ...result });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/sheets/sync', async (_req: Request, res: Response) => {
  try {
    await getStore(true);
    const status = await getHealthStatus();
    res.json({ ok: true, status });
  } catch (err) {
    handleError(res, err);
  }
});

// Dashboard Summary
app.get('/api/dashboard', async (req: Request, res: Response) => {
  try {
    const fromDate = typeof req.query.from === 'string' ? req.query.from : undefined;
    const toDate = typeof req.query.to === 'string' ? req.query.to : undefined;
    const snap = await getStore();
    const summary = buildDashboardSummary(snap, fromDate, toDate);
    res.json(summary);
  } catch (err) {
    handleError(res, err);
  }
});

// Full Backup Download & Restore
app.get('/api/backup', async (_req: Request, res: Response) => {
  try {
    const snap = await getStore();
    res.setHeader('Content-Type', 'application/json');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="finfort-backup-${new Date().toISOString().slice(0, 10)}.json"`
    );
    res.send(JSON.stringify(snap, null, 2));
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/backup/restore', async (req: Request, res: Response) => {
  try {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({ error: 'Invalid backup JSON object.' });
      return;
    }
    const sync = await restoreFromBackup(body);
    res.json({ ok: true, sync });
  } catch (err) {
    handleError(res, err);
  }
});

// Global Search (Command Palette)
app.get('/api/search', async (req: Request, res: Response) => {
  try {
    const q = (typeof req.query.q === 'string' ? req.query.q : '').trim().toLowerCase();
    const snap = await getStore();
    const results: Array<{ id: string; title: string; subtitle: string; route: string; accountId?: string }> = [];

    const match = (s: string) => !q || s.toLowerCase().includes(q);

    for (const acc of snap.financeIndex) {
      if (match(`${acc.name} ${acc.contactOrDetails}`)) {
        results.push({ id: acc.id, title: acc.name, subtitle: 'Payables · Finance (Bank Loan)', route: 'payables:finance', accountId: acc.id });
      }
    }
    for (const acc of snap.supplierIndex) {
      if (match(`${acc.name} ${acc.contactOrDetails}`)) {
        results.push({ id: acc.id, title: acc.name, subtitle: 'Payables · Supplier', route: 'payables:supplier', accountId: acc.id });
      }
    }
    for (const acc of snap.accountsIndex) {
      if (match(`${acc.name} ${acc.contactOrDetails}`)) {
        results.push({ id: acc.id, title: acc.name, subtitle: 'Payables · Accounts', route: 'payables:accounts', accountId: acc.id });
      }
    }
    for (const acc of snap.receivablesIndex) {
      if (match(`${acc.name} ${acc.contactOrDetails}`)) {
        results.push({ id: acc.id, title: acc.name, subtitle: 'Receivables · Customer Ledger', route: 'receivables', accountId: acc.id });
      }
    }
    if (q) {
      for (const r of snap.cashbook) {
        if (match(`${r.date} ${r.description} ${r.debit} ${r.credit}`)) {
          results.push({ id: r.id, title: r.description || 'Cashbook entry', subtitle: `Cashbook · ${r.date}`, route: 'cashbook' });
        }
      }
      for (const r of snap.shop) {
        if (match(`${r.date} ${r.description} ${r.debit} ${r.credit}`)) {
          results.push({ id: r.id, title: r.description || 'Shop entry', subtitle: `Janata Power Plus · ${r.date}`, route: 'shop' });
        }
      }
      for (const c of snap.customers) {
        if (match(`${c.shopName} ${c.customerName} ${c.contacts} ${c.notes}`)) {
          results.push({ id: c.id, title: c.shopName || c.customerName, subtitle: `CRM · Customers · ${c.contacts}`, route: 'crm:customers' });
        }
      }
      for (const c of snap.cumillaCustomers) {
        if (match(`${c.shopName} ${c.customerName} ${c.contacts} ${c.notes}`)) {
          results.push({ id: c.id, title: c.shopName || c.customerName, subtitle: `CRM · Cumilla Customers · ${c.contacts}`, route: 'crm:cumilla' });
        }
      }
    }
    res.json({ results: results.slice(0, 30) });
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------- CASHBOOK ----------------
app.get('/api/cashbook', async (_req: Request, res: Response) => {
  try {
    const snap = await getStore();
    res.json({ entries: snap.cashbook });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/cashbook', async (req: Request, res: Response) => {
  try {
    const data = ledgerEntrySchema.parse(req.body);
    const snap = await getStore();
    const entry = { id: makeId('cb'), ...data, runningBalance: 0 };
    const sync = await saveCashbook(snap, [...snap.cashbook, entry], 'Added', `${data.date} · ${data.description || 'Cashbook entry'}`, null, entry);
    res.json({ entries: snap.cashbook, sync });
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/cashbook/:id', async (req: Request, res: Response) => {
  try {
    const data = ledgerEntrySchema.parse(req.body);
    const snap = await getStore();
    const idx = snap.cashbook.findIndex((r) => r.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Entry not found' });
    const prev = snap.cashbook[idx];
    const updated = [...snap.cashbook];
    updated[idx] = { ...prev, ...data };
    const sync = await saveCashbook(snap, updated, 'Edited', `${data.date} · ${data.description || 'Cashbook entry'}`, prev, updated[idx]);
    res.json({ entries: snap.cashbook, sync });
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/cashbook/:id', async (req: Request, res: Response) => {
  try {
    const snap = await getStore();
    const prev = snap.cashbook.find((r) => r.id === req.params.id);
    if (!prev) return res.status(404).json({ error: 'Entry not found' });
    const updated = snap.cashbook.filter((r) => r.id !== req.params.id);
    const sync = await saveCashbook(snap, updated, 'Deleted', `${prev.date} · ${prev.description || 'Cashbook entry'}`, prev, null);
    res.json({ entries: snap.cashbook, sync });
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------- THE SHOP (Janata Power Plus) ----------------
app.get('/api/shop', async (_req: Request, res: Response) => {
  try {
    const snap = await getStore();
    res.json({ entries: snap.shop });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/shop', async (req: Request, res: Response) => {
  try {
    const data = ledgerEntrySchema.parse(req.body);
    const snap = await getStore();
    const entry = { id: makeId('sh'), ...data, runningBalance: 0 };
    const sync = await saveShop(snap, [...snap.shop, entry], 'Added', `${data.date} · ${data.description || 'Shop entry'}`, null, entry);
    res.json({ entries: snap.shop, sync });
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/shop/:id', async (req: Request, res: Response) => {
  try {
    const data = ledgerEntrySchema.parse(req.body);
    const snap = await getStore();
    const idx = snap.shop.findIndex((r) => r.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Entry not found' });
    const prev = snap.shop[idx];
    const updated = [...snap.shop];
    updated[idx] = { ...prev, ...data };
    const sync = await saveShop(snap, updated, 'Edited', `${data.date} · ${data.description || 'Shop entry'}`, prev, updated[idx]);
    res.json({ entries: snap.shop, sync });
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/shop/:id', async (req: Request, res: Response) => {
  try {
    const snap = await getStore();
    const prev = snap.shop.find((r) => r.id === req.params.id);
    if (!prev) return res.status(404).json({ error: 'Entry not found' });
    const updated = snap.shop.filter((r) => r.id !== req.params.id);
    const sync = await saveShop(snap, updated, 'Deleted', `${prev.date} · ${prev.description || 'Shop entry'}`, prev, null);
    res.json({ entries: snap.shop, sync });
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------- P&L: SALES & COGS ----------------
app.get('/api/pnl/sales', async (_req: Request, res: Response) => {
  try {
    const snap = await getStore();
    res.json({ entries: snap.salesCogs });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/pnl/sales', async (req: Request, res: Response) => {
  try {
    const data = salesCogsSchema.parse(req.body);
    const snap = await getStore();
    const entry = { id: makeId('sc'), ...data };
    const sync = await saveSalesCogs(snap, [...snap.salesCogs, entry], 'Added', `${data.date} · ${data.refInvoice || 'Sales/COGS'}`, null, entry);
    res.json({ entries: snap.salesCogs, sync });
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/pnl/sales/:id', async (req: Request, res: Response) => {
  try {
    const data = salesCogsSchema.parse(req.body);
    const snap = await getStore();
    const idx = snap.salesCogs.findIndex((r) => r.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Entry not found' });
    const prev = snap.salesCogs[idx];
    const updated = [...snap.salesCogs];
    updated[idx] = { ...prev, ...data };
    const sync = await saveSalesCogs(snap, updated, 'Edited', `${data.date} · ${data.refInvoice || 'Sales/COGS'}`, prev, updated[idx]);
    res.json({ entries: snap.salesCogs, sync });
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/pnl/sales/:id', async (req: Request, res: Response) => {
  try {
    const snap = await getStore();
    const prev = snap.salesCogs.find((r) => r.id === req.params.id);
    if (!prev) return res.status(404).json({ error: 'Entry not found' });
    const updated = snap.salesCogs.filter((r) => r.id !== req.params.id);
    const sync = await saveSalesCogs(snap, updated, 'Deleted', `${prev.date} · ${prev.refInvoice || 'Sales/COGS'}`, prev, null);
    res.json({ entries: snap.salesCogs, sync });
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------- P&L: OPERATING EXPENSES ----------------
app.get('/api/pnl/expenses', async (_req: Request, res: Response) => {
  try {
    const snap = await getStore();
    res.json({ entries: snap.operatingExpenses });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/pnl/expenses', async (req: Request, res: Response) => {
  try {
    const data = expenseSchema.parse(req.body);
    const snap = await getStore();
    const entry = { id: makeId('oe'), ...data };
    const sync = await saveOperatingExpenses(snap, [...snap.operatingExpenses, entry], 'Added', `${data.date} · ${data.category}`, null, entry);
    res.json({ entries: snap.operatingExpenses, sync });
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/pnl/expenses/:id', async (req: Request, res: Response) => {
  try {
    const data = expenseSchema.parse(req.body);
    const snap = await getStore();
    const idx = snap.operatingExpenses.findIndex((r) => r.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Entry not found' });
    const prev = snap.operatingExpenses[idx];
    const updated = [...snap.operatingExpenses];
    updated[idx] = { ...prev, ...data };
    const sync = await saveOperatingExpenses(snap, updated, 'Edited', `${data.date} · ${data.category}`, prev, updated[idx]);
    res.json({ entries: snap.operatingExpenses, sync });
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/pnl/expenses/:id', async (req: Request, res: Response) => {
  try {
    const snap = await getStore();
    const prev = snap.operatingExpenses.find((r) => r.id === req.params.id);
    if (!prev) return res.status(404).json({ error: 'Entry not found' });
    const updated = snap.operatingExpenses.filter((r) => r.id !== req.params.id);
    const sync = await saveOperatingExpenses(snap, updated, 'Deleted', `${prev.date} · ${prev.category}`, prev, null);
    res.json({ entries: snap.operatingExpenses, sync });
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------- P&L: EMPLOYEES & PAYROLL ----------------
app.get('/api/pnl/employees', async (_req: Request, res: Response) => {
  try {
    const snap = await getStore();
    res.json({ employees: snap.employees });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/pnl/employees', async (req: Request, res: Response) => {
  try {
    const data = employeeSchema.parse(req.body);
    const snap = await getStore();
    const emp = { id: makeId('emp'), ...data };
    const sync = await saveEmployees(snap, [...snap.employees, emp], 'Added', `Enlisted employee "${data.name}"`, null, emp);
    res.json({ employees: snap.employees, employee: emp, sync });
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/pnl/employees/:id', async (req: Request, res: Response) => {
  try {
    const data = employeeSchema.parse(req.body);
    const snap = await getStore();
    const idx = snap.employees.findIndex((e) => e.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Employee not found' });
    const prev = snap.employees[idx];
    const updated = [...snap.employees];
    updated[idx] = { ...prev, ...data };
    const sync = await saveEmployees(snap, updated, 'Edited', `Updated employee "${data.name}"`, prev, updated[idx]);
    res.json({ employees: snap.employees, employee: updated[idx], sync });
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/pnl/employees/:id', async (req: Request, res: Response) => {
  try {
    const snap = await getStore();
    const prev = snap.employees.find((e) => e.id === req.params.id);
    if (!prev) return res.status(404).json({ error: 'Employee not found' });
    const updated = snap.employees.filter((e) => e.id !== req.params.id);
    const sync = await saveEmployees(snap, updated, 'Deleted', `Removed employee "${prev.name}"`, prev, null);
    res.json({ employees: snap.employees, sync });
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/pnl/payroll', async (_req: Request, res: Response) => {
  try {
    const snap = await getStore();
    res.json({ entries: snap.payroll, employees: snap.employees });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/pnl/payroll', async (req: Request, res: Response) => {
  try {
    const data = payrollSchema.parse(req.body);
    const snap = await getStore();
    const entry = { id: makeId('pr'), ...data };
    const sync = await savePayroll(snap, [...snap.payroll, entry], 'Added', `${data.date} · ${data.employeeName}`, null, entry);
    res.json({ entries: snap.payroll, sync });
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/pnl/payroll/:id', async (req: Request, res: Response) => {
  try {
    const data = payrollSchema.parse(req.body);
    const snap = await getStore();
    const idx = snap.payroll.findIndex((r) => r.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Entry not found' });
    const prev = snap.payroll[idx];
    const updated = [...snap.payroll];
    updated[idx] = { ...prev, ...data };
    const sync = await savePayroll(snap, updated, 'Edited', `${data.date} · ${data.employeeName}`, prev, updated[idx]);
    res.json({ entries: snap.payroll, sync });
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/pnl/payroll/:id', async (req: Request, res: Response) => {
  try {
    const snap = await getStore();
    const prev = snap.payroll.find((r) => r.id === req.params.id);
    if (!prev) return res.status(404).json({ error: 'Entry not found' });
    const updated = snap.payroll.filter((r) => r.id !== req.params.id);
    const sync = await savePayroll(snap, updated, 'Deleted', `${prev.date} · ${prev.employeeName}`, prev, null);
    res.json({ entries: snap.payroll, sync });
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------- P&L: STATEMENT ----------------
app.get('/api/pnl/statement', async (req: Request, res: Response) => {
  try {
    const fromDate = typeof req.query.from === 'string' ? req.query.from : undefined;
    const toDate = typeof req.query.to === 'string' ? req.query.to : undefined;
    const drawingsOverride =
      typeof req.query.drawings === 'string' && req.query.drawings !== ''
        ? Number(req.query.drawings)
        : undefined;
    const snap = await getStore();
    const drawings =
      typeof drawingsOverride === 'number' && Number.isFinite(drawingsOverride)
        ? drawingsOverride
        : snap.settings.ownersDrawings;
    const statement = computePnlStatement(
      snap.salesCogs,
      snap.operatingExpenses,
      snap.payroll,
      drawings,
      fromDate,
      toDate
    );
    res.json(statement);
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------- PAYABLES & RECEIVABLES ACCOUNTS ----------------
const validCategories = ['finance', 'supplier', 'accounts', 'receivable'] as const;

app.get('/api/accounts/:category', async (req: Request, res: Response) => {
  try {
    const category = z.enum(validCategories).parse(req.params.category);
    const snap = await getStore();
    const map =
      category === 'finance'
        ? snap.financeLedgers
        : category === 'supplier'
          ? snap.supplierLedgers
          : category === 'accounts'
            ? snap.accountsLedgers
            : snap.receivablesLedgers;
    res.json({ accounts: enrichAccountIndex(getCategoryList(snap, category), map) });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/accounts/:category', async (req: Request, res: Response) => {
  try {
    const category = z.enum(validCategories).parse(req.params.category);
    const data = accountCreateSchema.parse(req.body);
    const snap = await getStore();
    const result = await createAccountWithTab(snap, category, data);
    const map =
      category === 'finance'
        ? snap.financeLedgers
        : category === 'supplier'
          ? snap.supplierLedgers
          : category === 'accounts'
            ? snap.accountsLedgers
            : snap.receivablesLedgers;
    res.json({
      account: result.account,
      accounts: enrichAccountIndex(getCategoryList(snap, category), map),
      sync: { syncedToSheets: result.syncedToSheets, warning: result.warning },
    });
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/accounts/:category/:accountId', async (req: Request, res: Response) => {
  try {
    const category = z.enum(validCategories).parse(req.params.category);
    const data = z.object({
      name: z.string().trim().min(1, 'Account name is required').max(120),
      contactOrDetails: z.string().max(400).default(''),
    }).parse(req.body);
    const snap = await getStore();
    const result = await updateAccountWithTab(snap, category, String(req.params.accountId), data);
    const map =
      category === 'finance'
        ? snap.financeLedgers
        : category === 'supplier'
          ? snap.supplierLedgers
          : category === 'accounts'
            ? snap.accountsLedgers
            : snap.receivablesLedgers;
    res.json({
      account: result.account,
      accounts: enrichAccountIndex(getCategoryList(snap, category), map),
      sync: { syncedToSheets: result.syncedToSheets, warning: result.warning },
    });
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/accounts/:category/:accountId', async (req: Request, res: Response) => {
  try {
    const category = z.enum(validCategories).parse(req.params.category);
    const snap = await getStore();
    const result = await deleteAccountWithTab(snap, category, String(req.params.accountId));
    const map =
      category === 'finance'
        ? snap.financeLedgers
        : category === 'supplier'
          ? snap.supplierLedgers
          : category === 'accounts'
            ? snap.accountsLedgers
            : snap.receivablesLedgers;
    res.json({
      accounts: enrichAccountIndex(getCategoryList(snap, category), map),
      sync: { syncedToSheets: result.syncedToSheets, warning: result.warning },
    });
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/accounts/:category/:accountId/entries', async (req: Request, res: Response) => {
  try {
    const category = z.enum(validCategories).parse(req.params.category);
    const snap = await getStore();
    const acc = getCategoryList(snap, category).find((a) => a.id === req.params.accountId);
    if (!acc) return res.status(404).json({ error: 'Account not found' });
    const entries =
      category === 'finance'
        ? snap.financeLedgers[acc.id] || []
        : category === 'supplier'
          ? snap.supplierLedgers[acc.id] || []
          : category === 'accounts'
            ? snap.accountsLedgers[acc.id] || []
            : snap.receivablesLedgers[acc.id] || [];
    res.json({ account: acc, entries });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/accounts/:category/:accountId/entries', async (req: Request, res: Response) => {
  try {
    const category = z.enum(validCategories).parse(req.params.category);
    const snap = await getStore();
    const acc = getCategoryList(snap, category).find((a) => a.id === req.params.accountId);
    if (!acc) return res.status(404).json({ error: 'Account not found' });

    if (category === 'finance') {
      const data = financeEntrySchema.parse(req.body);
      const entry = { id: makeId('fin'), ...data, runningBalance: 0 };
      const next = recalculateFinanceLedger([...(snap.financeLedgers[acc.id] || []), entry]);
      snap.financeLedgers[acc.id] = next;
      const sync = await saveDynamicLedger(snap, category, acc, 'Added', `${data.date} · ${data.description || acc.name}`, null, entry);
      res.json({ entries: next, sync });
    } else if (category === 'supplier') {
      const data = supplierEntrySchema.parse(req.body);
      const entry = {
        id: makeId('sup'),
        ...data,
        entryType: normalizeEntryType(data.entryType),
        runningBalance: 0,
      };
      const next = recalculateSupplierLedger([...(snap.supplierLedgers[acc.id] || []), entry]);
      snap.supplierLedgers[acc.id] = next;
      const sync = await saveDynamicLedger(snap, category, acc, 'Added', `${data.date} · ${entry.entryType} ${data.description || acc.name}`, null, entry);
      res.json({ entries: next, sync });
    } else {
      const data = ledgerEntrySchema.parse(req.body);
      const storeMap = category === 'accounts' ? snap.accountsLedgers : snap.receivablesLedgers;
      const entry = { id: makeId(category.slice(0, 3)), ...data, runningBalance: 0 };
      const next = recalculateCreditMinusDebit([...(storeMap[acc.id] || []), entry]);
      storeMap[acc.id] = next;
      const sync = await saveDynamicLedger(snap, category, acc, 'Added', `${data.date} · ${data.description || acc.name}`, null, entry);
      res.json({ entries: next, sync });
    }
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/accounts/:category/:accountId/entries/:entryId', async (req: Request, res: Response) => {
  try {
    const category = z.enum(validCategories).parse(req.params.category);
    const snap = await getStore();
    const acc = getCategoryList(snap, category).find((a) => a.id === req.params.accountId);
    if (!acc) return res.status(404).json({ error: 'Account not found' });

    if (category === 'finance') {
      const data = financeEntrySchema.parse(req.body);
      const list = [...(snap.financeLedgers[acc.id] || [])];
      const idx = list.findIndex((r) => r.id === req.params.entryId);
      if (idx === -1) return res.status(404).json({ error: 'Entry not found' });
      const prev = list[idx];
      list[idx] = { ...prev, ...data };
      const next = recalculateFinanceLedger(list);
      snap.financeLedgers[acc.id] = next;
      const sync = await saveDynamicLedger(snap, category, acc, 'Edited', `${data.date} · ${data.description || acc.name}`, prev, next[idx]);
      res.json({ entries: next, sync });
    } else if (category === 'supplier') {
      const data = supplierEntrySchema.parse(req.body);
      const list = [...(snap.supplierLedgers[acc.id] || [])];
      const idx = list.findIndex((r) => r.id === req.params.entryId);
      if (idx === -1) return res.status(404).json({ error: 'Entry not found' });
      const prev = list[idx];
      list[idx] = { ...prev, ...data, entryType: normalizeEntryType(data.entryType) };
      const next = recalculateSupplierLedger(list);
      snap.supplierLedgers[acc.id] = next;
      const sync = await saveDynamicLedger(snap, category, acc, 'Edited', `${data.date} · ${next[idx].entryType} ${data.description || acc.name}`, prev, next[idx]);
      res.json({ entries: next, sync });
    } else {
      const data = ledgerEntrySchema.parse(req.body);
      const storeMap = category === 'accounts' ? snap.accountsLedgers : snap.receivablesLedgers;
      const list = [...(storeMap[acc.id] || [])];
      const idx = list.findIndex((r) => r.id === req.params.entryId);
      if (idx === -1) return res.status(404).json({ error: 'Entry not found' });
      const prev = list[idx];
      list[idx] = { ...prev, ...data };
      const next = recalculateCreditMinusDebit(list);
      storeMap[acc.id] = next;
      const sync = await saveDynamicLedger(snap, category, acc, 'Edited', `${data.date} · ${data.description || acc.name}`, prev, next[idx]);
      res.json({ entries: next, sync });
    }
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/accounts/:category/:accountId/entries/:entryId', async (req: Request, res: Response) => {
  try {
    const category = z.enum(validCategories).parse(req.params.category);
    const snap = await getStore();
    const acc = getCategoryList(snap, category).find((a) => a.id === req.params.accountId);
    if (!acc) return res.status(404).json({ error: 'Account not found' });

    if (category === 'finance') {
      const list = snap.financeLedgers[acc.id] || [];
      const prev = list.find((r) => r.id === req.params.entryId);
      if (!prev) return res.status(404).json({ error: 'Entry not found' });
      const next = recalculateFinanceLedger(list.filter((r) => r.id !== req.params.entryId));
      snap.financeLedgers[acc.id] = next;
      const sync = await saveDynamicLedger(snap, category, acc, 'Deleted', `${prev.date} · ${prev.description || acc.name}`, prev, null);
      res.json({ entries: next, sync });
    } else if (category === 'supplier') {
      const list = snap.supplierLedgers[acc.id] || [];
      const prev = list.find((r) => r.id === req.params.entryId);
      if (!prev) return res.status(404).json({ error: 'Entry not found' });
      const next = recalculateSupplierLedger(list.filter((r) => r.id !== req.params.entryId));
      snap.supplierLedgers[acc.id] = next;
      const sync = await saveDynamicLedger(snap, category, acc, 'Deleted', `${prev.date} · ${prev.description || acc.name}`, prev, null);
      res.json({ entries: next, sync });
    } else {
      const storeMap = category === 'accounts' ? snap.accountsLedgers : snap.receivablesLedgers;
      const list = storeMap[acc.id] || [];
      const prev = list.find((r) => r.id === req.params.entryId);
      if (!prev) return res.status(404).json({ error: 'Entry not found' });
      const next = recalculateCreditMinusDebit(list.filter((r) => r.id !== req.params.entryId));
      storeMap[acc.id] = next;
      const sync = await saveDynamicLedger(snap, category, acc, 'Deleted', `${prev.date} · ${prev.description || acc.name}`, prev, null);
      res.json({ entries: next, sync });
    }
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------- CUSTOMER DATABASE (CRM) ----------------
const crmTypeSchema = z.enum(['customers', 'cumilla']);

app.get('/api/crm/:type', async (req: Request, res: Response) => {
  try {
    const type = crmTypeSchema.parse(req.params.type);
    const snap = await getStore();
    res.json({ records: type === 'customers' ? snap.customers : snap.cumillaCustomers });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/crm/:type', async (req: Request, res: Response) => {
  try {
    const type = crmTypeSchema.parse(req.params.type);
    const data = customerSchema.parse(req.body);
    const snap = await getStore();
    const list = type === 'customers' ? snap.customers : snap.cumillaCustomers;
    const record = { id: makeId('crm'), sl: list.length + 1, ...data };
    const sync = await saveCrmList(snap, type, [...list, record], 'Added', `${data.shopName || data.customerName || 'Customer'}`, null, record);
    res.json({ records: type === 'customers' ? snap.customers : snap.cumillaCustomers, sync });
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/crm/:type/:id', async (req: Request, res: Response) => {
  try {
    const type = crmTypeSchema.parse(req.params.type);
    const data = customerSchema.parse(req.body);
    const snap = await getStore();
    const list = [...(type === 'customers' ? snap.customers : snap.cumillaCustomers)];
    const idx = list.findIndex((c) => c.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Customer not found' });
    const prev = list[idx];
    list[idx] = { ...prev, ...data };
    const sync = await saveCrmList(snap, type, list, 'Edited', `${data.shopName || data.customerName || 'Customer'}`, prev, list[idx]);
    res.json({ records: type === 'customers' ? snap.customers : snap.cumillaCustomers, sync });
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/crm/:type/:id', async (req: Request, res: Response) => {
  try {
    const type = crmTypeSchema.parse(req.params.type);
    const snap = await getStore();
    const list = type === 'customers' ? snap.customers : snap.cumillaCustomers;
    const prev = list.find((c) => c.id === req.params.id);
    if (!prev) return res.status(404).json({ error: 'Customer not found' });
    const sync = await saveCrmList(snap, type, list.filter((c) => c.id !== req.params.id), 'Deleted', `${prev.shopName || prev.customerName || 'Customer'}`, prev, null);
    res.json({ records: type === 'customers' ? snap.customers : snap.cumillaCustomers, sync });
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------- SETTINGS ----------------
app.get('/api/settings', async (_req: Request, res: Response) => {
  try {
    const snap = await getStore();
    res.json({ settings: snap.settings });
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/settings', async (req: Request, res: Response) => {
  try {
    const next = settingsSchema.parse(req.body) as AppSettings;
    const snap = await getStore();
    const sync = await saveSettings(snap, next);
    res.json({ settings: snap.settings, sync });
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------- AUDIT LOG ----------------
app.get('/api/audit', async (_req: Request, res: Response) => {
  try {
    const snap = await getStore();
    res.json({ entries: [...snap.auditLog].reverse() });
  } catch (err) {
    handleError(res, err);
  }
});

// Consistent JSON 404 for unknown API routes (never return HTML to API callers)
app.use('/api', (req: Request, res: Response) => {
  res.status(404).json({ error: `API route not found: ${req.method} ${req.originalUrl}` });
});

export default app;
