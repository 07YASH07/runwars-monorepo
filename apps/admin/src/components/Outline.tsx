/** Draws a route or zone outline as SVG (local projection; no map service). */
export function Outline({
  points,
  color = '#38BDF8',
  closed = false,
  size = 160,
  label,
}: {
  points: { latitude: number; longitude: number }[];
  color?: string;
  closed?: boolean;
  size?: number;
  label: string;
}) {
  const pts = points.filter((p) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude));
  if (pts.length < 2) {
    return (
      <div className="outline outline--empty" style={{ width: size, height: size }} role="img" aria-label={`${label}: no outline`}>
        <span className="muted small">No outline</span>
      </div>
    );
  }
  const lat0 = pts.reduce((s, p) => s + p.latitude, 0) / pts.length;
  const k = Math.cos((lat0 * Math.PI) / 180);
  const xy = pts.map((p) => [p.longitude * k, -p.latitude] as const);
  const xs = xy.map((p) => p[0]);
  const ys = xy.map((p) => p[1]);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const w = Math.max(...xs) - minX;
  const h = Math.max(...ys) - minY;
  const span = Math.max(w, h) || 1e-9;
  const pad = 10;
  const scale = (size - pad * 2) / span;
  const ox = (size - w * scale) / 2;
  const oy = (size - h * scale) / 2;
  const d = xy.map(([x, y]) => `${((x - minX) * scale + ox).toFixed(1)},${((y - minY) * scale + oy).toFixed(1)}`).join(' ');
  const [sx, sy] = d.split(' ')[0].split(',');
  return (
    <svg className="outline" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label}>
      {closed ? (
        <polygon points={d} fill={color} fillOpacity={0.25} stroke={color} strokeWidth={2} strokeLinejoin="round" />
      ) : (
        <>
          <polyline points={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={sx} cy={sy} r={4} fill={color} />
        </>
      )}
    </svg>
  );
}
