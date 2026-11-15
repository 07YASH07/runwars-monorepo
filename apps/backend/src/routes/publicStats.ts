/**
 * GET /api/public/stats — read-only, cached headline numbers for the public
 * website. Every figure is counted from the authoritative Postgres database;
 * when it is unreachable the endpoint returns 503 instead of guessing.
 */
import type { Express } from 'express';
import type { Pool } from 'pg';

export interface PublicStats {
  players: number;
  runs: number;
  distanceMeters: number;
  territories: number;
  territoryAreaSqm: number;
  posts: number;
  generatedAt: string;
}

const CACHE_MS = 60_000;

export function registerPublicStatsRoute(app: Express, deps: { pool: Pool; isDbConnected: () => boolean }) {
  let cached: { at: number; body: PublicStats } | null = null;
  let inFlight: Promise<PublicStats> | null = null;

  async function load(): Promise<PublicStats> {
    const { rows } = await deps.pool.query(`
      SELECT
        (SELECT COUNT(*) FROM users)::int AS players,
        (SELECT COUNT(*) FROM runs)::int AS runs,
        (SELECT COALESCE(SUM(distance_meters), 0) FROM runs)::float AS distance_meters,
        (SELECT COUNT(*) FROM territories)::int AS territories,
        (SELECT COALESCE(SUM(area_square_meters), 0) FROM territories)::float AS territory_area_sqm,
        (SELECT COUNT(*) FROM posts)::int AS posts
    `);
    const r = rows[0];
    return {
      players: r.players,
      runs: r.runs,
      distanceMeters: Math.round(r.distance_meters),
      territories: r.territories,
      territoryAreaSqm: Math.round(r.territory_area_sqm),
      posts: r.posts,
      generatedAt: new Date().toISOString(),
    };
  }

  app.get('/api/public/stats', async (_req, res) => {
    const now = Date.now();
    if (cached && now - cached.at < CACHE_MS) {
      res.set('Cache-Control', 'public, max-age=60');
      return res.json(cached.body);
    }
    if (!deps.isDbConnected()) {
      return res.status(503).json({ error: 'Live statistics are temporarily unavailable.' });
    }
    try {
      // Concurrent requests share one query instead of each hitting the database.
      if (!inFlight) {
        inFlight = load().finally(() => {
          inFlight = null;
        });
      }
      const body = await inFlight;
      cached = { at: Date.now(), body };
      res.set('Cache-Control', 'public, max-age=60');
      return res.json(body);
    } catch (err: any) {
      console.warn('[PublicStats] query failed:', err?.message);
      return res.status(503).json({ error: 'Live statistics are temporarily unavailable.' });
    }
  });
}
