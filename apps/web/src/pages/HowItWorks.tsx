import { Link } from 'react-router-dom';
import { Card, Section, buttonClass } from '@strideclash/ui';
import { usePageTitle } from '../components/Layout';

export const STEPS = [
  {
    title: 'Create your runner',
    short: 'Install the Android app, sign up and pick a runner class and colour.',
    body: 'Install the StrideClash Android app and create an account with your email or Google. Choose a runner class (Scout, Warrior, Titan or Ghost) and the colour your zones will appear in on the map.',
  },
  {
    title: 'Run, walk or ride',
    short: 'Start an activity. GPS records your route as you move.',
    body: 'Start a run, walk or ride from the Run tab. The app records your GPS route while you move. When you finish, the route is sent to the server, which recalculates the distance itself rather than trusting the phone.',
  },
  {
    title: 'Claim your zone',
    short: 'The area your route encloses becomes your zone on the map.',
    body: 'The area enclosed by your route becomes a zone in your colour. If the route does not close a loop, a narrow corridor along your path is claimed instead. Bigger loops claim more ground.',
  },
  {
    title: 'Defend and take over',
    short: 'Overlap a rival’s zone and the stronger runner keeps it.',
    body: 'If your new zone overlaps a rival’s, the server compares the two runners’ total distance and the stronger runner keeps the ground. The player who loses a zone gets a notification so they can plan a comeback.',
  },
  {
    title: 'Climb the leaderboards',
    short: 'Rank by area, zones or distance — globally or among friends.',
    body: 'Leaderboards rank players by area held, number of zones or total distance, for all activities or just runs, walks or rides. Follow other runners to compare yourself with friends.',
  },
];

const FAIR_PLAY = [
  'Distance and zone size are calculated on the server from your GPS route, not reported by the app.',
  'Activities that are faster than humanly possible for the chosen type (for example a 15 km/h “walk”) do not claim zones.',
  'Each activity can only be submitted once, so retries never double-count.',
  'Your detailed route is private to you. Other players only see the zone it claims.',
];

export default function HowItWorks() {
  usePageTitle('How it works');
  return (
    <>
      <Section
        level={1}
        eyebrow="How it works"
        title="Every step you take paints the map"
        lead="StrideClash is a real-world territory game. Here is how a run becomes ground you own — and how you can lose it."
      >
        <ol className="steps">
          {STEPS.map((step, i) => (
            <li key={step.title} className="steps__item">
              <div className="step-number" aria-hidden="true">
                {i + 1}
              </div>
              <div>
                <h2 className="steps__title">{step.title}</h2>
                <p className="muted">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </Section>

      <Section eyebrow="Fair play" title="Rules that keep the game honest">
        <Card>
          <ul className="check-list">
            {FAIR_PLAY.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
        </Card>
        <div className="cta-row">
          <Link to="/download" className={buttonClass('primary')}>
            Get the app
          </Link>
          <Link to="/features" className={buttonClass('secondary')}>
            See all features
          </Link>
        </div>
      </Section>
    </>
  );
}
