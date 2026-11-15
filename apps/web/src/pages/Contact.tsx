import { Link } from 'react-router-dom';
import { Card, Grid, Notice, Section, buttonClass } from '@strideclash/ui';
import { config } from '../config';
import { usePageTitle } from '../components/Layout';

export default function Contact() {
  usePageTitle('Contact');
  const email = config.supportEmail;
  return (
    <Section
      level={1}
      eyebrow="Contact"
      title="Get in touch"
      lead="Questions, bug reports, beta access or feedback — we read every message."
    >
      {email ? (
        <Card className="contact-card">
          <h2 className="card-title">Email</h2>
          <p className="muted">We aim to reply within a few working days.</p>
          <a className={buttonClass('primary')} href={`mailto:${email}`}>
            {email}
          </a>
        </Card>
      ) : (
        <Notice tone="warning" title="Our support address is being set up">
          A public support email will be listed here soon. Beta testers can contact the team through the channel they
          were invited from.
        </Notice>
      )}
      <Grid min={260} className="download-info">
        <Card>
          <h2 className="card-title">Reporting a bug</h2>
          <p className="muted">
            Tell us your phone model, Android version, what you were doing and what happened. Screenshots help a lot.
          </p>
        </Card>
        <Card>
          <h2 className="card-title">Your data</h2>
          <p className="muted">
            To ask about the data we hold or to delete your account, see{' '}
            <Link to="/delete-account">account deletion</Link> and our <Link to="/privacy">privacy policy</Link>.
          </p>
        </Card>
      </Grid>
    </Section>
  );
}
