/**
 * HTTP hardening for the StrideClash API (Phase 9).
 *
 * - Security headers (helmet-equivalent, no extra dependency).
 * - CORS allow-list from CORS_ORIGINS. Requests without an Origin header
 *   (the Android app, curl, server-to-server) are never affected: CORS is a
 *   browser control. When CORS_ORIGINS is unset the API stays open to every
 *   origin, as before, so an existing deployment keeps working; set it when
 *   the website and admin hosts are known.
 * - Proxy trust (TRUST_PROXY, default 1 hop on Render) so rate limits and
 *   audit records see the real client address instead of the load balancer.
 * - JSON error handling that never leaks stack traces or database messages.
 */
import type express from 'express';
import cors from 'cors';

// ─── Proxy trust ──────────────────────────────────────────────────────────────

/**
 * Number of reverse proxies in front of the API. Never `true` (trust all):
 * that would let any client spoof X-Forwarded-For and dodge rate limits.
 */
export function trustProxyHops(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.TRUST_PROXY?.trim();
  if (raw) {
    const n = Number(raw);
    if (Number.isInteger(n) && n >= 0 && n <= 5) return n;
    console.warn(`[Security] Ignoring TRUST_PROXY=${raw}: use a hop count from 0 to 5.`);
    return 0;
  }
  return env.RENDER ? 1 : 0;
}

// ─── CORS ─────────────────────────────────────────────────────────────────────

export interface OriginPolicy {
  /** True when CORS_ORIGINS is set (strict mode). */
  configured: boolean;
  allowed: string[];
  /** Whether a browser request with this Origin may use the API. */
  isAllowed(origin: string | undefined, requestHost?: string): boolean;
}

function normalizeOrigin(o: string): string {
  return o.trim().replace(/\/+$/, '').toLowerCase();
}

export function createOriginPolicy(raw: string | undefined): OriginPolicy {
  const allowed = (raw || '')
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);
  const set = new Set(allowed);
  const configured = set.size > 0;
  return {
    configured,
    allowed,
    isAllowed(origin, requestHost) {
      if (!origin) return true; // not a cross-origin browser request
      if (!configured) return true;
      const o = normalizeOrigin(origin);
      if (set.has(o)) return true;
      // Same-origin pages (the admin console served by this API) are always allowed.
      // Compare hosts only: behind a TLS-terminating proxy the scheme seen here may differ.
      if (requestHost) {
        try {
          return new URL(o).host === requestHost.toLowerCase();
        } catch {
          return false;
        }
      }
      return false;
    },
  };
}

/** Express CORS: rejects disallowed browser origins outright, then applies CORS headers. */
export function corsMiddleware(policy: OriginPolicy): express.RequestHandler {
  const handler = cors({
    origin: policy.configured ? true : '*', // only allowed origins reach this point
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 600,
  });
  return (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && !policy.isAllowed(origin, req.get('host'))) {
      return res.status(403).json({ error: 'This website is not allowed to use the StrideClash API.', code: 'ORIGIN_NOT_ALLOWED' });
    }
    handler(req, res, next);
  };
}

// ─── Security headers ─────────────────────────────────────────────────────────

// API responses are JSON; the only HTML served outside /admin is the APK
// download fallback page, which uses inline style attributes and nothing else.
const DEFAULT_CSP = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

// The admin console (built React app served from /admin): own scripts only,
// Google Fonts, OpenStreetMap tiles, and API calls to its configured backend.
const ADMIN_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https: wss:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export function securityHeaders(): express.RequestHandler {
  return (req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    // req.secure honours X-Forwarded-Proto only through the trusted proxy hops.
    if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
    const isAdmin = req.path === '/admin' || req.path.startsWith('/admin/');
    res.setHeader('Content-Security-Policy', isAdmin ? ADMIN_CSP : DEFAULT_CSP);
    // Personal API data must never be stored by shared caches.
    if (req.path.startsWith('/api/') && !res.getHeader('Cache-Control')) res.setHeader('Cache-Control', 'no-store');
    next();
  };
}

// ─── Errors ───────────────────────────────────────────────────────────────────

export const GENERIC_ERROR = 'Something went wrong. Please try again.';

/** Logs the real error server-side and sends a generic 500 to the client. */
export function serverError(res: express.Response, err: unknown, where?: string) {
  const req = res.req;
  const label = where || (req ? `${req.method} ${req.path}` : 'request');
  console.error(`[API] ${label} failed:`, (err as any)?.message || err);
  if (!res.headersSent) res.status(500).json({ error: GENERIC_ERROR, code: 'INTERNAL' });
}

/** Unknown /api routes answer in JSON instead of Express's HTML page. */
export function apiNotFound(): express.RequestHandler {
  return (req, res, next) => {
    if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Not found.', code: 'NOT_FOUND' });
    next();
  };
}

/** Final error handler: body-parser failures become 400/413, everything else a generic 500. */
export function jsonErrorHandler(): express.ErrorRequestHandler {
  return (err, req, res, _next) => {
    if (res.headersSent) return;
    const type = err?.type;
    if (type === 'entity.parse.failed') return res.status(400).json({ error: 'The request body is not valid JSON.', code: 'BAD_JSON' });
    if (type === 'entity.too.large') return res.status(413).json({ error: 'The request is too large.', code: 'TOO_LARGE' });
    if (typeof err?.status === 'number' && err.status >= 400 && err.status < 500) {
      return res.status(err.status).json({ error: 'The request could not be processed.', code: 'BAD_REQUEST' });
    }
    serverError(res, err, `${req.method} ${req.path}`);
  };
}
