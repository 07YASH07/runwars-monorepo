/**
 * Authenticated calls for the player portal. Every call reuses an existing
 * backend endpoint (see docs/PLATFORM_ARCHITECTURE_PLAN.md, Phase 3); the
 * server derives the acting user from the token, never from the request body.
 */
import { request } from '../api';
import type { FeedPost } from '../api';

export interface SessionUser {
  id: string;
  email: string | null;
  display_name: string;
  character_type: string;
  color: string;
  avatar_url: string;
}

export interface AuthResponse {
  user: SessionUser;
  token: string;
}

export interface RoutePoint {
  latitude: number;
  longitude: number;
  timestamp?: number;
}

export interface Activity {
  id: number;
  distance_meters: number;
  activity_type: string;
  created_at: string;
  duration_seconds: number;
  pace_seconds_per_km: number | null;
  avg_speed_kmh: number | null;
  route_points: RoutePoint[];
  /** Server verification (null for activities recorded before verification existed). */
  verification_status: 'verified' | 'unverified' | 'flagged' | 'rejected' | null;
  flags: { code: string; severity: string; detail: string }[];
}

export interface Battle {
  id: number;
  created_at: string;
  outcome: 'attacker_won' | 'defender_held';
  rule: string;
  dispute_status: 'none' | 'open' | 'upheld' | 'overturned';
  resolution_note: string | null;
  i_attacked: boolean;
  i_won: boolean;
  opponent_id: string;
  opponent_name: string | null;
  my_value: number;
  their_value: number;
  my_zone_area: number | null;
  can_dispute: boolean;
}

export type ReportTarget = 'post' | 'comment' | 'user';

export interface MyReport {
  id: number;
  target_type: ReportTarget;
  target_id: string;
  reason: string;
  status: 'open' | 'actioned' | 'dismissed';
  created_at: string;
  resolved_at: string | null;
  excerpt: string;
}

export interface ReportPage extends Page<MyReport> {
  available: boolean;
}

export interface Progress {
  available: boolean;
  policy: string;
  xp?: number;
  level?: number;
  levelFloor?: number;
  nextLevelAt?: number;
  streak?: { current: number; longest: number };
  week?: { rank: number | null; xp: number; rankedPlayers: number };
  season?: { id: number; name: string; endsAt: string; rank: number | null; xp: number } | null;
}

export interface AppNotification {
  id: number;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  read_at: string | null;
  created_at: string;
}

export interface NotificationPage extends Page<AppNotification> {
  available: boolean;
  unread: number;
}

export interface BattlePage extends Page<Battle> {
  available: boolean;
}

export interface Zone {
  id: string;
  area_square_meters: number;
  color: string | null;
  activity_type: string;
  claimed_at: string;
  polygon: RoutePoint[];
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface ZonePage extends Page<Zone> {
  totals: { zones: number; area_square_meters: number };
}

export interface Rank {
  metric: string;
  activity: string;
  value: number;
  position: number | null;
  rankedPlayers: number;
}

export interface Achievement {
  id: string;
  icon: string;
  title: string;
  description: string;
  progress: number;
  target: number;
  earned: boolean;
  /** Catalogue only (Phase 8): when it was unlocked and the XP it awards. */
  unlocked_at?: string | null;
  xp_reward?: number;
  category?: string;
}

interface CatalogueItem {
  code: string;
  title: string;
  description: string;
  icon: string;
  category: string;
  threshold: number;
  xp_reward: number;
  progress: number;
  earned: boolean;
  unlocked_at: string | null;
}

export interface Comment {
  id: number;
  user_id: string;
  user_name: string | null;
  content: string;
  created_at: string;
}

export interface FollowUser {
  id: string;
  display_name: string | null;
  avatar_url: string | null;
  character_type: string | null;
  color: string | null;
  bio: string | null;
}

export interface FullProfileUser extends SessionUser {
  bio: string;
  cover_image_url: string;
  coins: number;
  unlocked_colors: string[];
}

const q = (cursor: string | null, limit: number) =>
  `?limit=${limit}${cursor ? `&before=${encodeURIComponent(cursor)}` : ''}`;

export const authApi = {
  login: (email: string, password: string) =>
    request<AuthResponse>('POST', '/api/auth/login', { body: { email, password, client: 'web' } }),
  register: (body: { email: string; password: string; displayName: string; characterType: string; color: string }) =>
    request<AuthResponse>('POST', '/api/auth/register', { body: { ...body, client: 'web' } }),
  me: (token: string, signal?: AbortSignal) => request<{ user: SessionUser }>('GET', '/api/auth/me', { token, signal }),
};

export function portalApi(token: string) {
  return {
    runs: (cursor: string | null, limit = 10, signal?: AbortSignal) =>
      request<Page<Activity>>('GET', `/api/me/runs${q(cursor, limit)}`, { token, signal }),
    zones: (cursor: string | null, limit = 12, signal?: AbortSignal) =>
      request<ZonePage>('GET', `/api/me/territories${q(cursor, limit)}`, { token, signal }),
    rank: (metric: string, signal?: AbortSignal) =>
      request<Rank>('GET', `/api/me/rank?metric=${encodeURIComponent(metric)}`, { token, signal }),
    achievements: (userId: string, signal?: AbortSignal) =>
      request<Achievement[]>('GET', `/api/profile/${encodeURIComponent(userId)}/achievements`, { token, signal }),
    feed: (limit: number, offset: number, signal?: AbortSignal) =>
      request<FeedPost[]>('GET', `/api/feed?limit=${limit}&offset=${offset}`, { token, signal }),
    createPost: (content: string) => request<{ id: number }>('POST', '/api/posts', { token, body: { content } }),
    deletePost: (id: string) => request<unknown>('DELETE', `/api/posts/${encodeURIComponent(id)}`, { token }),
    toggleLike: (id: string) =>
      request<{ liked: boolean; likesCount: number }>('POST', `/api/posts/${encodeURIComponent(id)}/like`, { token }),
    comments: (id: string, signal?: AbortSignal) =>
      request<Comment[]>('GET', `/api/posts/${encodeURIComponent(id)}/comments`, { token, signal }),
    addComment: (id: string, content: string) =>
      request<Comment>('POST', `/api/posts/${encodeURIComponent(id)}/comments`, { token, body: { content } }),
    deleteComment: (id: number) => request<unknown>('DELETE', `/api/comments/${id}`, { token }),
    follows: (userId: string, signal?: AbortSignal) =>
      request<{ followers: FollowUser[]; following: FollowUser[] }>(
        'GET',
        `/api/followers/${encodeURIComponent(userId)}`,
        { token, signal }
      ),
    searchUsers: (q: string, signal?: AbortSignal) =>
      request<FollowUser[]>('GET', `/api/users/search?q=${encodeURIComponent(q)}`, { token, signal }),
    follow: (userId: string) => request<unknown>('POST', '/api/followers/follow', { token, body: { followingId: userId } }),
    unfollow: (userId: string) =>
      request<unknown>('POST', '/api/followers/unfollow', { token, body: { followingId: userId } }),
    profile: (userId: string, signal?: AbortSignal) =>
      request<{ user: FullProfileUser }>('GET', `/api/profile/${encodeURIComponent(userId)}`, { token, signal }),
    battles: (cursor: string | null, limit = 10, signal?: AbortSignal) =>
      request<BattlePage>('GET', `/api/me/battles${q(cursor, limit)}`, { token, signal }),
    dispute: (battleId: number, reason: string) =>
      request<{ dispute_status: string }>('POST', `/api/battles/${battleId}/dispute`, { token, body: { reason } }),
    report: (targetType: ReportTarget, targetId: string, reason: string, details: string) =>
      request<{ id: number; status: string }>('POST', '/api/reports', { token, body: { targetType, targetId, reason, details } }),
    myReports: (cursor: string | null, limit = 20, signal?: AbortSignal) =>
      request<ReportPage>('GET', `/api/me/reports${q(cursor, limit)}`, { token, signal }),
    notifications: (cursor: string | null, limit = 20, signal?: AbortSignal) =>
      request<NotificationPage>('GET', `/api/me/notifications${q(cursor, limit)}`, { token, signal }),
    unreadCount: (signal?: AbortSignal) =>
      request<{ available: boolean; unread: number }>('GET', '/api/me/notifications/unread-count', { token, signal }),
    markRead: (body: { ids?: number[]; all?: boolean }) =>
      request<{ updated: number }>('POST', '/api/me/notifications/read', { token, body }),
    progress: (signal?: AbortSignal) => request<Progress>('GET', '/api/me/progress', { token, signal }),
    /** Full achievement catalogue (Phase 8); falls back to the original 9 achievements before migrate-v10. */
    achievementCatalogue: async (userId: string, signal?: AbortSignal): Promise<Achievement[]> => {
      const c = await request<{ available: boolean; items: CatalogueItem[] }>('GET', '/api/me/achievements', { token, signal }).catch(() => null);
      if (c?.available) {
        return c.items.map((i) => ({
          id: i.code, icon: i.icon, title: i.title, description: i.description, progress: i.progress,
          target: i.threshold, earned: i.earned, unlocked_at: i.unlocked_at, xp_reward: i.xp_reward, category: i.category,
        }));
      }
      return request<Achievement[]>('GET', `/api/profile/${encodeURIComponent(userId)}/achievements`, { token, signal });
    },
    /** Returns a fresh token for this browser; other devices are signed out. */
    changePassword: (currentPassword: string, newPassword: string) =>
      request<{ token: string; otherSessionsSignedOut: boolean }>('POST', '/api/auth/change-password', {
        token,
        body: { currentPassword, newPassword, client: 'web' },
      }),
    logoutAll: () => request<{ success: boolean }>('POST', '/api/auth/logout-all', { token }),
    deleteAccount: (password: string) =>
      request<{ deleted: boolean }>('POST', '/api/me/delete-account', { token, body: { confirm: 'DELETE', password } }),
    updateProfile: (body: { displayName?: string; bio?: string; characterType?: string; color?: string }) =>
      request<{ success: boolean }>('POST', '/api/profile/update', { token, body }),
  };
}

export type PortalApi = ReturnType<typeof portalApi>;
