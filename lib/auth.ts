import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours
const MAX_FAILED_ATTEMPTS = 8;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

// Session signing secret: uses FINFORT_SESSION_SECRET from env when provided,
// otherwise a fresh cryptographically random in-memory secret per process.
const FALLBACK_SESSION_SECRET = crypto.randomBytes(32);

function getSigningKey(): Buffer {
  const envSecret = (process.env.FINFORT_SESSION_SECRET || '').trim();
  if (envSecret.length >= 16) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  return FALLBACK_SESSION_SECRET;
}

export interface StoredAuthCredential {
  loginId: string;
  passwordHash: string;
}

export interface AuthSessionPayload {
  sub: string;
  iat: number;
  exp: number;
  jti: string;
}

// Track revoked token IDs in memory on logout
const revokedTokens = new Map<string, number>();

// Track failed login attempts per IP address
const failedAttempts = new Map<string, { count: number; resetAt: number }>();

function cleanupExpired() {
  const nowSec = Math.floor(Date.now() / 1000);
  for (const [jti, exp] of revokedTokens) {
    if (exp <= nowSec) revokedTokens.delete(jti);
  }
  const nowMs = Date.now();
  for (const [ip, rec] of failedAttempts) {
    if (rec.resetAt <= nowMs) failedAttempts.delete(ip);
  }
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim().slice(0, 80);
  }
  return (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 80);
}

export function isRateLimited(ip: string): boolean {
  cleanupExpired();
  const rec = failedAttempts.get(ip);
  if (!rec) return false;
  if (rec.resetAt <= Date.now()) {
    failedAttempts.delete(ip);
    return false;
  }
  return rec.count >= MAX_FAILED_ATTEMPTS;
}

export function recordFailedAttempt(ip: string): void {
  const now = Date.now();
  const rec = failedAttempts.get(ip);
  if (!rec || rec.resetAt <= now) {
    failedAttempts.set(ip, { count: 1, resetAt: now + LOCKOUT_WINDOW_MS });
  } else {
    rec.count += 1;
  }
}

export function clearFailedAttempts(ip: string): void {
  failedAttempts.delete(ip);
}

function timingSafeEqualString(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPasswordHash(password: string, storedHash: string): boolean {
  if (!storedHash.startsWith('scrypt:')) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function getEnvAuthConfig(): { loginId: string; password: string; configured: boolean } {
  const loginId = (process.env.FINFORT_LOGIN_ID || '').trim();
  const password = process.env.FINFORT_LOGIN_PASSWORD || '';
  return {
    loginId,
    password,
    configured: Boolean(loginId && password),
  };
}

export function verifyCredentials(
  inputId: string,
  inputPassword: string,
  storedFallback: StoredAuthCredential | null
): { ok: boolean; normalizedId: string } {
  const trimmedId = inputId.trim();
  const envCfg = getEnvAuthConfig();

  // Configured environment variables always take precedence over any claimed hash
  if (envCfg.configured) {
    const idOk = timingSafeEqualString(trimmedId.toLowerCase(), envCfg.loginId.toLowerCase());
    const pwOk = timingSafeEqualString(inputPassword, envCfg.password);
    return { ok: idOk && pwOk, normalizedId: envCfg.loginId };
  }

  if (storedFallback && storedFallback.loginId && storedFallback.passwordHash) {
    const idOk = timingSafeEqualString(trimmedId.toLowerCase(), storedFallback.loginId.toLowerCase());
    const pwOk = verifyPasswordHash(inputPassword, storedFallback.passwordHash);
    return { ok: idOk && pwOk, normalizedId: storedFallback.loginId };
  }

  return { ok: false, normalizedId: '' };
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

export function createSessionToken(loginId: string): { token: string; expiresAt: number } {
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + SESSION_TTL_SECONDS;
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload: AuthSessionPayload = {
    sub: loginId,
    iat: nowSec,
    exp,
    jti: crypto.randomBytes(16).toString('hex'),
  };
  const body = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${header}.${body}`;
  const sig = crypto.createHmac('sha256', getSigningKey()).update(signingInput).digest('base64url');
  return {
    token: `${signingInput}.${sig}`,
    expiresAt: exp * 1000,
  };
}

export function verifySessionToken(token: string): AuthSessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  if (!header || !body || !sig) return null;

  const signingInput = `${header}.${body}`;
  const expectedSig = crypto.createHmac('sha256', getSigningKey()).update(signingInput).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(base64UrlDecode(body)) as AuthSessionPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.sub || !payload.jti || typeof payload.exp !== 'number' || payload.exp <= nowSec) {
      return null;
    }
    cleanupExpired();
    if (revokedTokens.has(payload.jti)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function revokeSessionToken(token: string): void {
  const payload = verifySessionToken(token);
  if (payload) {
    revokedTokens.set(payload.jti, payload.exp);
  }
}

export function extractBearerToken(req: Request): string {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== 'string') return '';
  if (!authHeader.startsWith('Bearer ')) return '';
  return authHeader.slice(7).trim();
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  (req as Request & { authUser?: string }).authUser = payload.sub;
  next();
}
