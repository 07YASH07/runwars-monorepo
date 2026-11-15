/**
 * StrideClash design tokens for the web and admin apps.
 *
 * Mirrors the Android app's palette (apps/mobile/src/theme/tokens.ts) so the
 * website, player portal, admin panel and app look like one product. The same
 * values are exposed as CSS custom properties in styles.css; keep them in sync.
 */
export const colors = {
  bgCanvas: '#0B1220',
  bgSurface: '#101B2D',
  bgCard: '#162238',
  bgElevated: '#1D2B42',
  border: '#29384F',
  borderStrong: '#3A4B66',

  primary: '#22C55E', // start / claim / success
  secondary: '#38BDF8', // routes / GPS / links
  accent: '#A78BFA', // rare / boosts
  gold: '#F59E0B', // coins / 1st place
  silver: '#CBD5E1', // 2nd place
  bronze: '#D97706', // 3rd place
  danger: '#EF4444',
  warning: '#F59E0B',

  textPrimary: '#F8FAFC',
  textSecondary: '#94A3B8',
  textMuted: '#64748B',
  textInverse: '#0B1220',
} as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 28, hero: 36 } as const;
export const radii = { sm: 8, md: 14, lg: 20, pill: 999 } as const;
export const breakpoints = { sm: 640, md: 900, lg: 1200 } as const;

export const fontStack =
  "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

/**
 * Runner classes, matching CHARACTER_EMOJI in packages/shared/src/types.ts.
 * New accounts choose from SIGNUP_CLASSES (the Android sign-up screen's list);
 * titan and ghost exist on older accounts.
 */
export const runnerClasses = {
  warrior: { name: 'Warrior', color: '#EF4444', emoji: '⚔️' },
  ninja: { name: 'Ninja', color: '#8A2BE2', emoji: '🥷' },
  mage: { name: 'Mage', color: '#38BDF8', emoji: '🧙' },
  scout: { name: 'Scout', color: '#22C55E', emoji: '⚡' },
  titan: { name: 'Titan', color: '#00BFFF', emoji: '🛡️' },
  ghost: { name: 'Ghost', color: '#9D00FF', emoji: '👻' },
} as const;

export const SIGNUP_CLASSES = ['warrior', 'ninja', 'mage', 'scout'] as const;

/** Territory colours offered at sign-up (TERRITORY_COLORS in packages/shared). */
export const territoryColors = [
  '#FF4D4D', '#FF8C00', '#FFD700', '#ADFF2F', '#00FA9A', '#00CED1', '#1E90FF', '#7B68EE', '#DA70D6', '#FF69B4',
  '#FF6347', '#40E0D0', '#9ACD32', '#6495ED', '#DC143C', '#00BFFF', '#32CD32', '#FF1493', '#8A2BE2', '#20B2AA',
] as const;

export type RunnerClass = keyof typeof runnerClasses;

export function runnerClass(type: string | null | undefined) {
  const key = (type || '').toLowerCase() as RunnerClass;
  return runnerClasses[key] ?? null;
}
