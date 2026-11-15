const intFmt = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });
const oneDp = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const twoDp = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });

export function formatCount(n: number | null | undefined): string {
  return intFmt.format(Number(n) || 0);
}

export function formatKm(meters: number | null | undefined): string {
  const km = (Number(meters) || 0) / 1000;
  return `${km >= 100 ? intFmt.format(km) : oneDp.format(km)} km`;
}

/** Areas below 0.1 km² read better in m². */
export function formatArea(sqm: number | null | undefined): string {
  const v = Number(sqm) || 0;
  if (v >= 100_000) return `${twoDp.format(v / 1_000_000)} km²`;
  return `${intFmt.format(v)} m²`;
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' });
}

export function formatRelative(iso: string | null | undefined): string {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} d ago`;
  return formatDate(iso);
}

/** Only accept CSS hex colours from the API; fall back otherwise. */
export function safeColor(c: string | null | undefined, fallback = '#38BDF8'): string {
  return c && /^#[0-9a-f]{3,8}$/i.test(c) ? c : fallback;
}

export function formatDuration(seconds: number | null | undefined): string {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h) return `${h} h ${m} min`;
  if (m) return `${m} min ${sec.toString().padStart(2, '0')} s`;
  return `${sec} s`;
}

/** Pace in min:sec per km. */
export function formatPace(secondsPerKm: number | null | undefined): string {
  if (!secondsPerKm || !Number.isFinite(secondsPerKm)) return '—';
  const total = Math.round(secondsPerKm);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')} /km`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export const ACTIVITY_LABEL: Record<string, string> = { run: 'Run', walk: 'Walk', cycle: 'Ride' };
