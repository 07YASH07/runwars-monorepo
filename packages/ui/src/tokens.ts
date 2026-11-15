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

/** Runner classes, matching CLASS_THEMES in the Android app. */
export const runnerClasses = {
  scout: { name: 'Scout', color: '#00FF88', emoji: '⚡' },
  warrior: { name: 'Warrior', color: '#FF2A55', emoji: '⚔️' },
  titan: { name: 'Titan', color: '#00BFFF', emoji: '🛡️' },
  ghost: { name: 'Ghost', color: '#9D00FF', emoji: '👻' },
} as const;

export type RunnerClass = keyof typeof runnerClasses;

export function runnerClass(type: string | null | undefined) {
  const key = (type || '').toLowerCase() as RunnerClass;
  return runnerClasses[key] ?? null;
}
