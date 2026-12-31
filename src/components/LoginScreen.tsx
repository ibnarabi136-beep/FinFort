import React, { useState } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api.ts';

interface LoginScreenProps {
  needsSetup: boolean;
  onAuthenticated: (loginId: string) => void;
  companyName?: string;
  appName?: string;
  statusError?: string;
  onRetryStatus?: () => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  needsSetup,
  onAuthenticated,
  companyName = 'JP International',
  appName = 'FinFort',
  statusError,
  onRetryStatus,
}) => {
  const [setupMode, setSetupMode] = useState(needsSetup);
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  React.useEffect(() => {
    setSetupMode(needsSetup);
  }, [needsSetup]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const trimmedId = loginId.trim();
    if (!trimmedId) {
      setError('Please enter your Login ID.');
      return;
    }
    if (!password) {
      setError('Please enter your password.');
      return;
    }
    if (setupMode) {
      if (password.length < 8) {
        setError('Password must be at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const endpoint = setupMode ? '/api/auth/setup' : '/api/auth/login';
      const res = await apiFetch<{ ok: boolean; token: string; loginId: string }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ loginId: trimmedId, password }),
      });
      setAuthToken(res.token);
      setPassword('');
      setConfirmPassword('');
      onAuthenticated(res.loginId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sign in. Please try again.';
      if (!setupMode && msg.toLowerCase().includes('not configured yet')) {
        setSetupMode(true);
        setConfirmPassword('');
        setError('No admin login is saved yet. Confirm your password below to finish one-time setup.');
      } else {
        setError(msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-8 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-teal-700 text-white">
            {setupMode ? <ShieldCheck className="h-5 w-5" /> : <Lock className="h-5 w-5" />}
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {appName}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {companyName} · Financial ERP &amp; CRM
            </p>
          </div>
        </div>

        <div className="mb-5">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {setupMode ? 'Set up admin access' : 'Sign in to continue'}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            {setupMode
              ? 'Create your admin Login ID and password once to lock access to all financial ledgers and reports. Setting FINFORT_LOGIN_ID and FINFORT_LOGIN_PASSWORD in server secrets will override this.'
              : 'Enter your authorized Login ID and password to access financial ledgers, P&L reports, and Google Sheets sync.'}
          </p>
        </div>

        {statusError && (
          <div className="mb-4 flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
            <span>{statusError}</span>
            {onRetryStatus && (
              <button
                type="button"
                onClick={onRetryStatus}
                className="shrink-0 font-semibold underline hover:no-underline"
              >
                Retry
              </button>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="finfort-login-id"
              className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Login ID
            </label>
            <input
              id="finfort-login-id"
              type="text"
              autoComplete="username"
              autoFocus
              required
              value={loginId}
              onChange={(e) => setLoginId(e.target.value)}
              placeholder="Enter Login ID"
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="finfort-password"
              className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Password
            </label>
            <div className="relative">
              <input
                id="finfort-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete={setupMode ? 'new-password' : 'current-password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={setupMode ? 'At least 8 characters' : 'Enter password'}
                className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pl-3 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {setupMode && (
            <div>
              <label
                htmlFor="finfort-confirm-password"
                className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Confirm Password
              </label>
              <input
                id="finfort-confirm-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-teal-800 disabled:opacity-60"
          >
            {submitting
              ? setupMode
                ? 'Saving credentials...'
                : 'Signing in...'
              : setupMode
                ? 'Save Admin Login & Enter'
                : 'Sign In'}
          </button>
        </form>
      </div>
    </div>
  );
};
