/**
 * In-memory fixed-window rate limiting (Phase 9).
 *
 * One process serves the API, so memory is enough; counters reset on
 * restart, which only ever loosens limits. Expired windows are pruned every
 * minute and the table is capped, so a flood of distinct keys cannot grow
 * memory without bound (the old auth throttle never removed entries).
 *
 * Keys are per account for signed-in writes (players behind one mobile
 * carrier share IP addresses) and per IP for anonymous traffic.
 */
import type express from 'express';

const MIN = 60_000;

export class RateLimiter {
  private windows = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly maxKeys = 200_000) {
    const t = setInterval(() => this.prune(), MIN);
    t.unref();
  }

  /** Counts one hit; returns whether the key is over its limit. */
  hit(key: string, max: number, windowMs: number): { limited: boolean; retryAfterSec: number; remaining: number } {
    const now = Date.now();
    let w = this.windows.get(key);
    if (!w || w.resetAt <= now) {
      if (!w && this.windows.size >= this.maxKeys) this.prune();
      if (!w && this.windows.size >= this.maxKeys) {
        // Still full of live windows: drop the oldest entries rather than grow.
        const drop = Math.ceil(this.maxKeys / 10);
        let i = 0;
        for (const k of this.windows.keys()) {
          if (i++ >= drop) break;
          this.windows.delete(k);
        }
      }
      w = { count: 0, resetAt: now + windowMs };
      this.windows.set(key, w);
    }
    w.count++;
    return {
      limited: w.count > max,
      retryAfterSec: Math.max(1, Math.ceil((w.resetAt - now) / 1000)),
      remaining: Math.max(0, max - w.count),
    };
  }

  prune() {
    const now = Date.now();
    for (const [k, w] of this.windows) if (w.resetAt <= now) this.windows.delete(k);
  }

  get size() {
    return this.windows.size;
  }
}

export interface LimitRule {
  name: string;
  method: string;
  pattern: RegExp;
  max: number;
  windowMs: number;
}

/**
 * Write limits per signed-in account. Generous for real use (an activity
 * takes minutes to record; the app may upload a backlog after being offline),
 * tight enough to stop scripted spam.
 */
export const WRITE_LIMITS: LimitRule[] = [
  { name: 'post', method: 'POST', pattern: /^\/api\/posts$/, max: 30, windowMs: 60 * MIN },
  { name: 'comment', method: 'POST', pattern: /^\/api\/posts\/[^/]+\/comments$/, max: 60, windowMs: 10 * MIN },
  { name: 'like', method: 'POST', pattern: /^\/api\/posts\/[^/]+\/like$/, max: 300, windowMs: 10 * MIN },
  { name: 'follow', method: 'POST', pattern: /^\/api\/followers\/(follow|unfollow)$/, max: 120, windowMs: 10 * MIN },
  { name: 'run', method: 'POST', pattern: /^\/api\/runs$/, max: 60, windowMs: 60 * MIN },
  { name: 'profile', method: 'POST', pattern: /^\/(api\/)?profile\/update$/, max: 60, windowMs: 10 * MIN },
  { name: 'shop', method: 'POST', pattern: /^\/api\/shop\//, max: 120, windowMs: 10 * MIN },
  { name: 'push-token', method: 'POST', pattern: /^\/api\/users\/push-token$/, max: 30, windowMs: 60 * MIN },
  { name: 'firebase-token', method: 'POST', pattern: /^\/api\/auth\/firebase-token$/, max: 60, windowMs: 60 * MIN },
  { name: 'google-signin', method: 'POST', pattern: /^\/api\/auth\/google$/, max: 30, windowMs: 15 * MIN },
  { name: 'boost', method: 'POST', pattern: /^\/api\/territory\/boost$/, max: 60, windowMs: 10 * MIN },
];

export function tooMany(res: express.Response, retryAfterSec: number, message = 'Too many requests. Please slow down and try again shortly.') {
  res.setHeader('Retry-After', String(retryAfterSec));
  return res.status(429).json({ error: message, code: 'RATE_LIMITED', retryAfterSec });
}

export interface RateLimitOptions {
  limiter: RateLimiter;
  /** Signed-in account id from a valid bearer token (no database lookup), or null. */
  identify: (req: express.Request) => string | null;
  /** Requests per minute per IP across the whole API (a flood backstop, not a quota). */
  perIpPerMinute: number;
  rules?: LimitRule[];
}

export function rateLimitMiddleware(opts: RateLimitOptions): express.RequestHandler {
  const rules = opts.rules || WRITE_LIMITS;
  return (req, res, next) => {
    if (req.method === 'OPTIONS') return next();
    const ip = req.ip || 'unknown';
    const g = opts.limiter.hit(`ip:${ip}`, opts.perIpPerMinute, MIN);
    if (g.limited) return tooMany(res, g.retryAfterSec);
    const rule = rules.find((r) => r.method === req.method && r.pattern.test(req.path));
    if (rule) {
      const who = opts.identify(req);
      const key = `${rule.name}:${who ? 'u:' + who : 'ip:' + ip}`;
      const r = opts.limiter.hit(key, rule.max, rule.windowMs);
      if (r.limited) return tooMany(res, r.retryAfterSec);
    }
    next();
  };
}
