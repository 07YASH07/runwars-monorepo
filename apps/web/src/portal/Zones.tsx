import { Button, Card, Grid, Notice, Spinner, StatTile, colors } from '@strideclash/ui';
import { usePageTitle } from '../components/Layout';
import { ACTIVITY_LABEL, formatArea, formatCount, formatDate, safeColor } from '../format';
import { usePortal } from './auth';
import type { Zone, ZonePage } from './portalApi';
import { RouteSketch } from './RouteSketch';
import { usePaged } from './usePaged';

export default function Zones() {
  usePageTitle('My zones');
  const { api, user } = usePortal();
  const list = usePaged<Zone, ZonePage>((cursor, signal) => api.zones(cursor, 12, signal));
  const totals = list.first?.totals;

  return (
    <>
      <h1 className="portal__title">My zones</h1>
      <p className="muted measure">
        The ground you currently hold. If a rival takes a zone in a battle, it disappears from this list.
      </p>

      {totals && (
        <Grid min={180} className="portal__section">
          <StatTile label="Zones held" value={formatCount(totals.zones)} color={colors.primary} />
          <StatTile label="Total area" value={formatArea(totals.area_square_meters)} color={colors.gold} />
        </Grid>
      )}

      {list.error && list.items.length === 0 ? (
        <Notice tone="error" title="Could not load your zones" action={<Button variant="secondary" size="sm" onClick={list.retry}>Try again</Button>}>
          {list.error}
        </Notice>
      ) : list.loading && list.items.length === 0 ? (
        <Spinner label="Loading your zones…" />
      ) : list.items.length === 0 ? (
        <Notice title="You don’t hold any zones yet">
          Close a loop on your next run, walk or ride in the app to claim your first zone.
        </Notice>
      ) : (
        <Grid min={200}>
          {list.items.map((z) => {
            const c = safeColor(z.color, safeColor(user.color));
            return (
              <Card key={z.id} className="zone">
                <RouteSketch points={z.polygon} color={c} closed size={140} label={`Outline of a ${formatArea(z.area_square_meters)} zone`} />
                <div className="zone__area">{formatArea(z.area_square_meters)}</div>
                <div className="muted small">
                  {ACTIVITY_LABEL[z.activity_type] || z.activity_type} · claimed {formatDate(z.claimed_at)}
                </div>
              </Card>
            );
          })}
        </Grid>
      )}

      {list.items.length > 0 && (
        <div className="cta-row">
          {list.loading ? (
            <Spinner label="Loading more…" />
          ) : list.error ? (
            <Button variant="secondary" onClick={list.retry}>
              Couldn’t load more — try again
            </Button>
          ) : list.hasMore ? (
            <Button variant="secondary" onClick={list.loadMore}>
              Load more
            </Button>
          ) : null}
        </div>
      )}
    </>
  );
}
