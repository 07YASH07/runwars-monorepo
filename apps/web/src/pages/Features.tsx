import { Link } from 'react-router-dom';
import { Card, Grid, Section, buttonClass } from '@strideclash/ui';
import { usePageTitle } from '../components/Layout';

// Only features that exist in the current Android app and backend are listed.
const FEATURES = [
  {
    icon: '🗺️',
    title: 'Territory capture',
    body: 'The loop you run, walk or ride becomes a zone in your colour on the shared map.',
  },
  {
    icon: '⚔️',
    title: 'Zone battles',
    body: 'Overlap a rival’s zone and the server decides who holds it. Lose a zone and you are notified.',
  },
  {
    icon: '🏃',
    title: 'Runs, walks and rides',
    body: 'Three activity types, each with its own speed limits so a bike ride can’t pass as a run.',
  },
  {
    icon: '🏆',
    title: 'Leaderboards',
    body: 'Rank by area, zones or distance — across all players or just the runners you follow.',
  },
  {
    icon: '💬',
    title: 'Community feed',
    body: 'Share posts and photos, like and comment, follow runners and discover people nearby.',
  },
  {
    icon: '🎖️',
    title: 'Achievements and rewards',
    body: 'Earn badges for milestones like your first zone, 10 km and 100 km totals, and unlock avatars as your distance grows.',
  },
  {
    icon: '🪙',
    title: 'Arena coins',
    body: 'Earn coins by playing and spend them in the in-app shop on zone colours and runner avatars. No real money involved.',
  },
  {
    icon: '🔒',
    title: 'Private routes',
    body: 'Your exact GPS route is visible only to you. Other players see the zone, not where you live or run.',
  },
];

export default function Features() {
  usePageTitle('Features');
  return (
    <Section
      level={1}
      eyebrow="Features"
      title="Everything in the StrideClash app today"
      lead="StrideClash is in beta on Android. These are the features you can use right now."
    >
      <Grid min={240}>
        {FEATURES.map((f) => (
          <Card key={f.title}>
            <div className="feature-icon" aria-hidden="true">
              {f.icon}
            </div>
            <h2 className="card-title">{f.title}</h2>
            <p className="muted">{f.body}</p>
          </Card>
        ))}
      </Grid>
      <div className="cta-row">
        <Link to="/download" className={buttonClass('primary')}>
          Get the app
        </Link>
        <Link to="/how-it-works" className={buttonClass('secondary')}>
          How it works
        </Link>
      </div>
    </Section>
  );
}
