import { Link } from 'react-router-dom';
import { Card, Grid, Notice, Section, buttonClass } from '@strideclash/ui';
import { config } from '../config';
import { usePageTitle } from '../components/Layout';

const REQUIREMENTS = [
  'An Android phone with GPS and Google Play services.',
  'Location permission while you record an activity.',
  'An internet connection to sync activities and zones.',
];

export default function Download() {
  usePageTitle('Download');
  const url = config.androidDownloadUrl;
  return (
    <Section
      level={1}
      eyebrow="Download"
      title="Get StrideClash for Android"
      lead="StrideClash is in beta and available for Android. An iPhone version is not available yet."
    >
      {url ? (
        <Card className="download-card">
          <h2 className="card-title">Android beta</h2>
          <p className="muted">
            The beta is installed directly from our download link rather than the Play Store. Android will ask you to
            allow installs from your browser the first time.
          </p>
          <a className={buttonClass('primary', 'lg')} href={url} rel="noopener">
            Download for Android
          </a>
        </Card>
      ) : (
        <Notice tone="warning" title="The public download link is not published yet">
          The Android beta is currently shared directly with testers. If you would like to join, please{' '}
          <Link to="/contact">get in touch</Link>.
        </Notice>
      )}

      <Grid min={260} className="download-info">
        <Card>
          <h2 className="card-title">Requirements</h2>
          <ul className="check-list">
            {REQUIREMENTS.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </Card>
        <Card>
          <h2 className="card-title">Before you start</h2>
          <p className="muted">
            Read how zones and battles work, and how we handle your location data.
          </p>
          <p>
            <Link to="/how-it-works">How it works</Link> · <Link to="/privacy">Privacy policy</Link>
          </p>
        </Card>
      </Grid>
    </Section>
  );
}
