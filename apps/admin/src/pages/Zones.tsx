import { useCallback, useEffect, useRef, useState } from 'react';
import { MapContainer, Polygon, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import type { LatLngBoundsExpression, Map as LeafletMap } from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Badge, Button, Notice, Spinner } from '@strideclash/ui';
import { useAdminAuth } from '../context/AdminAuthContext';
import { fmtArea } from '../analytics/shared';

interface Zone {
  id: string;
  owner_id: string;
  owner_name: string | null;
  color: string | null;
  area_square_meters: number;
  activity_type: string;
  claimed_at: string;
  run_id: number | null;
  min_lat: number;
  max_lat: number;
  min_lng: number;
  max_lng: number;
  outline: { latitude: number; longitude: number }[];
}

const MAX_SPAN = 2;
const safeColor = (c: string | null) => (c && /^#[0-9a-f]{3,8}$/i.test(c) ? c : '#38BDF8');

export default function Zones() {
  const { request } = useAdminAuth();
  const [zones, setZones] = useState<Zone[]>([]);
  const [state, setState] = useState<'idle' | 'loading' | 'zoom' | 'error'>('idle');
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Zone | null>(null);
  const [recent, setRecent] = useState<Zone[] | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const loadViewport = useCallback(
    async (map: LeafletMap) => {
      const b = map.getBounds();
      const w = Math.max(-180, b.getWest()), e = Math.min(180, b.getEast()), s = Math.max(-90, b.getSouth()), n = Math.min(90, b.getNorth());
      if (e - w > MAX_SPAN || n - s > MAX_SPAN) {
        setZones([]);
        setState('zoom');
        return;
      }
      abortRef.current?.abort();
      const c = new AbortController();
      abortRef.current = c;
      setState('loading');
      try {
        const r = await request<{ items: Zone[]; truncated: boolean }>('GET', `/api/admin/territories?bbox=${[w, s, e, n].map((x) => x.toFixed(5)).join(',')}`, { signal: c.signal });
        setZones(r.items);
        setTruncated(r.truncated);
        setState('idle');
      } catch (err) {
        if (c.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Could not load zones.');
        setState('error');
      }
    },
    [request]
  );

  // Recent zones (list mode) give a starting point and a way to jump around.
  useEffect(() => {
    request<{ items: Zone[] }>('GET', '/api/admin/territories?limit=10').then(
      (r) => setRecent(r.items),
      () => setRecent([])
    );
  }, [request]);

  const focus = (z: Zone) => {
    setSelected(z);
    mapRef.current?.fitBounds([[z.min_lat, z.min_lng], [z.max_lat, z.max_lng]] as LatLngBoundsExpression, { padding: [60, 60], maxZoom: 17 });
  };

  const removed = (id: string) => {
    setZones((prev) => prev.filter((z) => z.id !== id));
    setRecent((prev) => prev?.filter((z) => z.id !== id) ?? prev);
    setSelected(null);
  };

  const start = recent && recent[0];

  return (
    <div className="animate-fade-in">
      <div className="page-header">
        <div>
          <h1 className="admin-title">Zones</h1>
          <p className="muted">Zones load for the visible area only. Click a zone for its owner, history and battles.</p>
        </div>
        <div className="live-pill" aria-live="polite">
          {state === 'loading' ? 'Loading zones…' : state === 'zoom' ? 'Zoom in to load zones' : `${zones.length} zones in view${truncated ? ' (largest 500 shown)' : ''}`}
        </div>
      </div>
      {state === 'error' && <Notice tone="error" title="Could not load zones">{error}</Notice>}

      <div className="admin-split">
        <div className="admin-split__list">
          {recent === null ? (
            <Spinner label="Preparing map…" />
          ) : (
            <div className="zone-map" data-testid="zone-map">
              <MapContainer
                center={start ? [(start.min_lat + start.max_lat) / 2, (start.min_lng + start.max_lng) / 2] : [20, 0]}
                zoom={start ? 14 : 3}
                style={{ height: '100%', width: '100%' }}
                ref={mapRef}
              >
                <TileLayer
                  attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                  url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
                />
                <ViewportLoader onChange={loadViewport} />
                {zones.map((z) => (
                  <Polygon
                    key={z.id}
                    positions={z.outline.map((p) => [p.latitude, p.longitude] as [number, number])}
                    pathOptions={{ color: safeColor(z.color), weight: selected?.id === z.id ? 4 : 2, fillOpacity: 0.3 }}
                    eventHandlers={{ click: () => setSelected(z) }}
                  >
                    <Tooltip sticky>{`${z.owner_name || 'Runner'} · ${fmtArea(z.area_square_meters)}`}</Tooltip>
                  </Polygon>
                ))}
              </MapContainer>
            </div>
          )}
          {recent && recent.length > 0 && (
            <section className="dash-section" style={{ marginTop: 16 }}>
              <h2 className="section-title">Recently claimed</h2>
              <div className="sc-table-wrap">
                <table className="sc-table" data-table="recent-zones">
                  <caption className="sc-visually-hidden">Recently claimed zones</caption>
                  <thead>
                    <tr>
                      <th scope="col">Owner</th>
                      <th scope="col" className="sc-num">Area</th>
                      <th scope="col">Claimed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recent.map((z) => (
                      <tr key={z.id}>
                        <td>
                          <button type="button" className="link-button" onClick={() => focus(z)}>{z.owner_name || 'Runner'}</button>
                        </td>
                        <td className="sc-num">{fmtArea(z.area_square_meters)}</td>
                        <td className="small">{new Date(z.claimed_at).toLocaleString('en')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
        {selected && <ZonePanel key={selected.id} zone={selected} onClose={() => setSelected(null)} onRemoved={removed} />}
      </div>
    </div>
  );
}

/** Reloads zones whenever the map stops moving. */
function ViewportLoader({ onChange }: { onChange: (map: LeafletMap) => void }) {
  const map = useMap();
  useMapEvents({ moveend: () => onChange(map) });
  useEffect(() => {
    onChange(map);
  }, [map, onChange]);
  return null;
}

interface History {
  captures: { id: number; event: string; owner_name: string | null; actor_name: string | null; battle_id: number | null; run_id: number | null; area_square_meters: number | null; created_at: string }[];
  battles: { id: number; outcome: string; dispute_status: string; created_at: string }[];
}

const EVENT_LABEL: Record<string, string> = {
  claimed: 'Claimed',
  lost_in_battle: 'Lost in a battle',
  removed_by_admin: 'Removed by an admin',
  restored_by_admin: 'Restored by an admin',
};

function ZonePanel({ zone, onClose, onRemoved }: { zone: Zone; onClose: () => void; onRemoved: (id: string) => void }) {
  const { request } = useAdminAuth();
  const [h, setH] = useState<History | null>(null);
  const [hError, setHError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    request<History>('GET', `/api/admin/territories/${encodeURIComponent(zone.id)}/history`).then(setH, (err) =>
      setHError(err instanceof Error ? err.message : 'History unavailable.')
    );
  }, [request, zone.id]);

  const remove = async () => {
    if (reason.trim().length < 3) return setMsg('Give a reason of at least 3 characters.');
    if (!window.confirm('Remove this zone from the map? The owner keeps their activities.')) return;
    setBusy(true);
    try {
      await request('DELETE', `/api/admin/territory/${encodeURIComponent(zone.id)}`, { body: { reason: reason.trim() } });
      onRemoved(zone.id);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Could not remove the zone.');
      setBusy(false);
    }
  };

  return (
    <aside className="admin-split__panel" aria-label="Zone details">
      <div className="panel-head">
        <div>
          <h2 className="panel-title">{zone.owner_name || 'Runner'}’s zone</h2>
          <div className="panel-badges">
            <Badge>{fmtArea(zone.area_square_meters)}</Badge>
            <Badge>{zone.activity_type}</Badge>
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close zone">✕</Button>
      </div>
      <dl className="panel-dl">
        <dt>Claimed</dt>
        <dd>{new Date(zone.claimed_at).toLocaleString('en')}</dd>
        <dt>Activity</dt>
        <dd>{zone.run_id ? `#${zone.run_id}` : 'Not linked (claimed before history existed)'}</dd>
        <dt>Zone ID</dt>
        <dd><code>{zone.id}</code></dd>
      </dl>
      <section className="panel-section">
        <h3>History</h3>
        {hError ? (
          <p className="muted small">{hError}</p>
        ) : !h ? (
          <Spinner label="Loading history…" />
        ) : h.captures.length === 0 ? (
          <p className="muted small">No history recorded (zone predates history tracking).</p>
        ) : (
          <ul className="history" data-list="zone-history">
            {h.captures.map((c) => (
              <li key={c.id}>
                <strong>{EVENT_LABEL[c.event] || c.event}</strong> <span className="muted small">{new Date(c.created_at).toLocaleString('en')}</span>
                <div className="small">
                  {c.owner_name || 'Runner'}
                  {c.actor_name ? ` · by ${c.actor_name}` : ''}
                  {c.battle_id ? ` · battle #${c.battle_id}` : ''}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="panel-section panel-danger">
        <h3>Remove zone</h3>
        <div className="sc-field">
          <label className="sc-label" htmlFor="zone-reason">Reason <span className="muted small">(required, saved in the audit log)</span></label>
          <textarea id="zone-reason" className="sc-textarea" style={{ minHeight: 56 }} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        {msg && <p className="small" role="status">{msg}</p>}
        <Button size="sm" variant="secondary" className="btn-danger-outline" disabled={busy} onClick={remove}>Remove zone</Button>
      </section>
    </aside>
  );
}
