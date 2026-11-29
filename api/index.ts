import type { Request, Response } from 'express';
import { createKaamnoteApp } from '../src/server/expressApp';

const app = createKaamnoteApp();

/**
 * Normalizes Vercel rewritten `/api/index?__path=...` URLs back to original
 * `/api/<subpath>` paths so Express routing matches identically in both local/Docker
 * servers and Vercel Serverless Functions.
 */
export function normalizeVercelApiUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl || '/', 'http://localhost');
  const rewrittenSubpath = parsed.searchParams.get('__path');
  if (rewrittenSubpath !== null) {
    parsed.searchParams.delete('__path');
    const cleanSubpath = rewrittenSubpath.replace(/^\/+/, '');
    const qs = parsed.searchParams.toString();
    if (parsed.pathname === '/api/index' || parsed.pathname === '/api') {
      return `/api/${cleanSubpath}${qs ? `?${qs}` : ''}`;
    }
    return `${parsed.pathname}${qs ? `?${qs}` : ''}`;
  }
  return rawUrl || '/';
}

export default function handler(req: Request, res: Response) {
  req.url = normalizeVercelApiUrl(req.url || '/');
  return app(req, res);
}
