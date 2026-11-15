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
  followers: unknown[];
  following: unknown[];
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

// Render's free tier can take ~50 s to wake up, so allow a generous timeout.
const TIMEOUT_MS = 60_000;

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), TIMEOUT_MS);
  const onAbort = () => controller.abort(signal?.reason);
  signal?.addEventListener('abort', onAbort);
  try {
    let res: Response;
    try {
      res = await fetch(config.apiUrl + path, { signal: controller.signal, headers: { Accept: 'application/json' } });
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
        const body = await res.json();
        if (body && typeof body.error === 'string') message = body.error;
      } catch {
        /* non-JSON error body */
      }
      throw new ApiError(message, res.status);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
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
