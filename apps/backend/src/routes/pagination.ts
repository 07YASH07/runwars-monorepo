/**
 * Keyset pagination helpers shared by list endpoints.
 *
 * Cursor = "<UTC timestamp with microseconds>|<id>", taken from a previous
 * response's nextCursor. Postgres formats the timestamp (JS Date keeps only
 * milliseconds, which would make keyset comparisons skip rows).
 */
export const MAX_LIMIT = 50;
export const DEFAULT_LIMIT = 20;

const CURSOR_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

/** SQL format string for to_char(... AT TIME ZONE 'UTC', CURSOR_SQL) AS cursor_at. */
export const CURSOR_SQL = `'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'`;

export function parseLimit(raw: unknown, max = MAX_LIMIT, fallback = DEFAULT_LIMIT): number {
  const n = parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(n, max);
}

export function parseCursor(raw: unknown, idPattern: RegExp): { at: string; id: string } | null | 'invalid' {
  if (raw === undefined || raw === '') return null;
  const s = String(raw);
  const i = s.lastIndexOf('|');
  if (i <= 0) return 'invalid';
  const at = s.slice(0, i);
  const id = s.slice(i + 1);
  if (!CURSOR_TS.test(at) || !idPattern.test(id)) return 'invalid';
  return { at, id };
}

/** Rows must be fetched with LIMIT limit + 1 and include cursor_at. */
export function nextCursor(rows: Array<{ cursor_at: string; id: string | number }>, limit: number): string | null {
  if (rows.length <= limit) return null;
  const last = rows[limit - 1];
  return `${last.cursor_at}|${last.id}`;
}
