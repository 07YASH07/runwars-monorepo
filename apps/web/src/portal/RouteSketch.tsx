import type { RoutePoint } from './portalApi';

/**
 * Draws a GPS route or zone outline as an SVG shape. Uses a simple local
 * projection (longitude scaled by cos(latitude)), which is accurate at the
 * scale of a single activity. No map tiles or third-party services.
 */
export function RouteSketch({
  points,
  color,
  closed = false,
  size = 120,
  label,
}: {
  points: RoutePoint[];
  color: string;
  closed?: boolean;
  size?: number;
  label: string;
}) {
  const valid = points.filter(
    (p) => p && Number.isFinite(p.latitude) && Number.isFinite(p.longitude) && Math.abs(p.latitude) <= 90
  );
  if (valid.length < 2) {
    return (
      <div className="route-sketch route-sketch--empty" style={{ width: size, height: size }} role="img" aria-label={`${label}: no route recorded`}>
        <span className="muted small">No route</span>
      </div>
    );
  }
  const lat0 = valid.reduce((s, p) => s + p.latitude, 0) / valid.length;
  const k = Math.cos((lat0 * Math.PI) / 180);
  const xy = valid.map((p) => [p.longitude * k, -p.latitude] as const);
  const xs = xy.map((p) => p[0]);
  const ys = xy.map((p) => p[1]);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const span = Math.max(Math.max(...xs) - minX, Math.max(...ys) - minY) || 1e-9;
  const pad = 8;
  const scale = (size - pad * 2) / span;
  const offX = (size - (Math.max(...xs) - minX) * scale) / 2;
  const offY = (size - (Math.max(...ys) - minY) * scale) / 2;
  const pts = xy.map(([x, y]) => `${((x - minX) * scale + offX).toFixed(1)},${((y - minY) * scale + offY).toFixed(1)}`).join(' ');
  const [sx, sy] = pts.split(' ')[0].split(',');

  return (
    <svg className="route-sketch" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label}>
      {closed ? (
        <polygon points={pts} fill={color} fillOpacity={0.28} stroke={color} strokeWidth={2} strokeLinejoin="round" />
      ) : (
        <>
          <polyline points={pts} fill="none" stroke={color} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={sx} cy={sy} r={4} fill={color} />
        </>
      )}
    </svg>
  );
}
