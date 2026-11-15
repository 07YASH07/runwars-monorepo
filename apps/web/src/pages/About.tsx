import { Link } from 'react-router-dom';
import { Card, Grid, Section, buttonClass } from '@strideclash/ui';
import { usePageTitle } from '../components/Layout';

const VALUES = [
  {
    title: 'Movement first',
    body: 'The game only rewards real activity. You can’t buy ground — you have to run, walk or ride for it.',
  },
  {
    title: 'Fair competition',
    body: 'Distances, zones and battle results are decided by the server from your GPS route, with speed checks for each activity type.',
  },
  {
    title: 'Privacy by default',
    body: 'Your detailed routes stay private. Other players see the zones you claim, not the path you took to claim them.',
  },
];

export default function About() {
  usePageTitle('About');
  return (
    <>
      <Section
        level={1}
        eyebrow="About StrideClash"
        title="A city-wide game you play on foot"
        lead="StrideClash started from a simple idea: workouts are more fun when they mean something. Every run, walk or ride you record claims real ground on a shared map that other players can see — and take from you."
      >
        <p className="muted measure">
          The app is in beta on Android. We are building it in the open with our first players, adding features in
          small steps and fixing problems as they are reported. Leaderboards, the community feed and every statistic on
          this website come live from the same server the app uses.
        </p>
      </Section>
      <Section eyebrow="What we care about" title="Our principles">
        <Grid min={240}>
          {VALUES.map((v) => (
            <Card key={v.title}>
              <h3>{v.title}</h3>
              <p className="muted">{v.body}</p>
            </Card>
          ))}
        </Grid>
        <div className="cta-row">
          <Link to="/download" className={buttonClass('primary')}>
            Get the app
          </Link>
          <Link to="/contact" className={buttonClass('secondary')}>
            Contact us
          </Link>
        </div>
      </Section>
    </>
  );
}
