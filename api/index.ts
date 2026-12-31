import type { IncomingMessage, ServerResponse } from 'node:http';
import { app } from '../lib/app.ts';

/**
 * Vercel Serverless Function entrypoint for all /api/* requests.
 * Normalizes req.url when Vercel rewrites /api/(.*) -> /api/index?__pathname=$1
 * so every Express route in lib/app.ts matches identically in production.
 */
export default function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.url) {
    const parsed = new URL(req.url, 'http://localhost');
    const rewrittenPath = parsed.searchParams.get('__pathname');
    if (rewrittenPath !== null) {
      parsed.searchParams.delete('__pathname');
      const cleaned = rewrittenPath.replace(/^\/+/, '');
      if (
        !cleaned.includes('..') &&
        (parsed.pathname === '/api/index' ||
          parsed.pathname === '/api/index.ts' ||
          parsed.pathname === '/')
      ) {
        parsed.pathname = `/api/${cleaned}`;
      }
      req.url = `${parsed.pathname}${parsed.search}`;
    }
  }
  return app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
}
