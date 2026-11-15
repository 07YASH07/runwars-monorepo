/**
 * Read-only client for the existing StrideClash backend. The website uses
 * only public endpoints; it never sends credentials.
 */
import { config } from './config';

export interface PublicStats {
  players: number;
  runs: number;
  distanceMeters: number;
  territories: number;
  territoryAreaSqm: number;
  posts: number;
  generatedAt: string;
}

export type Activity = 'all' | 'run' | 'walk' | 'cycle';
export type Metric = 'territory' | 'zones' | 'distance';

export interface LeaderboardRow {
  id: string;
  display_name: string | null;
  character_type: string | null;
  color: string | null;
  total_territory: number;
  total_zones: number;
  total_runs: number;
  total_distance: number;
}

export interface FeedPost {
  id: string;
  user_id: string;
  display_name: string | null;
  character_type: string | null;
  color: string | null;
  title: string | null;
  content: string;
  image_url: string | null;
  post_type: string;
  created_at: string;
  likes_count: number;
  comments_count: number;
  is_liked?: boolean;
  territory_area: number | null;
}

export interface Announcement {
  id: number;
  title: string;
  body: string;
  created_at: string;
}

export interface ProfileUser {
  id: string;
  display_name: string;
  character_type: string;
  color: string;
  bio: string;
  avatar_url: string;
  cover_image_url: string;
}

export interface ProfilePost {
  id: number | string;
  content: string;
  image_url: string | null;
  post_type: string;
  created_at: string;
  likes_count: number;
  comments_count: number;
}

export interface PlayerProfile {
  user: ProfileUser;
  stats: { total_distance: number; total_runs: number; total_zones: number; total_territory: number };
  posts: ProfilePost[];
  followers: { id: string }[];
  following: { id: string }[];
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

// Render's free tier can take ~50 s to wake up, so allow a generous timeout.
const TIMEOUT_MS = 60_000;

export interface RequestOptions {
  signal?: AbortSignal;
  /** Session token; sent as a bearer token, never stored in cookies. */
  token?: string | null;
  body?: unknown;
}

/** Fired when the server rejects the session token (expired or invalid). */
export const UNAUTHORIZED_EVENT = 'strideclash:unauthorized';

export async function request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
  const { signal, token, body } = opts;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), TIMEOUT_MS);
  const onAbort = () => controller.abort(signal?.reason);
  signal?.addEventListener('abort', onAbort);
  try {
    let res: Response;
    try {
      res = await fetch(config.apiUrl + path, {
        method,
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      throw new ApiError(
        controller.signal.aborted
          ? 'The StrideClash server took too long to respond. It may be starting up — try again in a minute.'
          : 'Could not reach the StrideClash server. Check your connection and try again.',
        0
      );
    }
    if (!res.ok) {
      let message = `Request failed (${res.status})`;
      try {
        const data = await res.json();
        if (data && typeof data.error === 'string') message = data.error;
      } catch {
        /* non-JSON error body */
      }
      if (res.status === 401 && token) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
      throw new ApiError(message, res.status);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  return request<T>('GET', path, { signal });
}

export type RankPeriod = 'week' | 'month' | 'season';
export type RankMetric = 'xp' | 'distance' | 'activities' | 'zones';

export interface RankingRow {
  rank: number;
  id: string;
  display_name: string | null;
  color: string | null;
  character_type: string | null;
  value: number;
}

export interface Rankings {
  available: boolean;
  policy: string;
  total?: number;
  items: RankingRow[];
  window?: { from: string; to: string };
  season?: { id: number; name: string; state: string } | null;
}

export const api = {
  publicStats: (signal?: AbortSignal) => getJson<PublicStats>('/api/public/stats', signal),
  leaderboard: (activity: Activity, metric: Metric, signal?: AbortSignal) =>
    getJson<LeaderboardRow[]>(
      `/leaderboard?activity=${encodeURIComponent(activity)}&metric=${encodeURIComponent(metric)}`,
      signal
    ),
  feed: (limit: number, offset: number, signal?: AbortSignal) =>
    getJson<FeedPost[]>(`/api/feed?limit=${limit}&offset=${offset}`, signal),
  rankings: (period: RankPeriod, metric: RankMetric, offset: number, signal?: AbortSignal) =>
    getJson<Rankings>(`/api/rankings?period=${period}&metric=${metric}&limit=20&offset=${offset}`, signal),
  announcements: (signal?: AbortSignal) => getJson<Announcement[]>('/api/announcements', signal),
  profile: (userId: string, signal?: AbortSignal) =>
    getJson<PlayerProfile>(`/api/profile/${encodeURIComponent(userId)}`, signal),
};

/** Only http(s) image URLs and inline image data are rendered; anything else is ignored. */
export function safeImageUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (/^https:\/\//i.test(url)) return url;
  if (/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(url)) return url;
  return null;
}
