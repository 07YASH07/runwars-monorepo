/**
 * Progression rules (Phase 8) in one place, so the owner can change them
 * without hunting through queries.
 *
 * Counting policy, following docs/PLATFORM_ARCHITECTURE_PLAN.md §2.2
 * ("only verified counts for rankings/XP"):
 *   - XP and the weekly / monthly / season rankings count activities whose
 *     server verification is 'verified'. Flagged or unverified activities
 *     start counting when an admin approves them; rejected ones never count.
 *   - Achievements and streaks also count activities recorded before
 *     verification existed (status NULL), so existing players keep what they
 *     already earned.
 *   - The original all-time leaderboard (GET /leaderboard) is unchanged.
 */
export const XP_RULES = {
  activityBase: 10, // per verified activity
  activityPerKm: 10,
  activityMax: 200,
  zoneClaimed: 25,
  battleWon: 50,
} as const;

/** SQL condition: the run counts for XP and competitive rankings. */
export const competitiveRun = (alias: string) => `${alias}.verification_status = 'verified'`;

/** SQL condition: the run counts for achievements and streaks. */
export const achievementRun = (alias: string) => `(${alias}.verification_status IS NULL OR ${alias}.verification_status = 'verified')`;

/** SQL condition: the player appears in public rankings. */
export const activePlayer = (alias: string) => `COALESCE(to_jsonb(${alias}) ->> 'status', 'active') = 'active'`;

export function activityXp(distanceMeters: number): number {
  const km = Math.max(0, Number(distanceMeters) || 0) / 1000;
  return Math.min(XP_RULES.activityMax, XP_RULES.activityBase + Math.round(km * XP_RULES.activityPerKm));
}

/** XP needed to reach a level: L1 0, L2 100, L3 300, L4 600, L5 1000 … (50·n·(n−1)). */
export function xpForLevel(level: number): number {
  return 50 * level * (level - 1);
}

export function levelFor(xp: number): number {
  const x = Math.max(0, xp);
  return Math.max(1, Math.floor((1 + Math.sqrt(1 + (8 * x) / 100)) / 2));
}

export const COUNTING_POLICY_TEXT =
  'XP and weekly, monthly and season rankings count verified activities only. Flagged activities count once our team approves them.';
