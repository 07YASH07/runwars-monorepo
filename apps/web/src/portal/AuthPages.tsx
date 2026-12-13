import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Card, Notice, SIGNUP_CLASSES, Section, runnerClasses, territoryColors } from '@strideclash/ui';
import { usePageTitle } from '../components/Layout';
import { clearSignOutIntent, readSignOutIntent, safeNext, useAuth } from './auth';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function AuthCard({ title, lead, children }: { title: string; lead: string; children: ReactNode }) {
  return (
    <Section level={1} title={title} lead={lead}>
      <Card className="auth-card">{children}</Card>
    </Section>
  );
}

export function LoginPage() {
  usePageTitle('Log in');
  const { status, login } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  // Set by the app itself when it signs the user out (e.g. "sign out everywhere"), never from the URL.
  const [notice] = useState(() => readSignOutIntent()?.notice ?? null);
  useEffect(() => clearSignOutIntent(), []);
  const next = safeNext(params.get('next'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (status === 'signed-in') return <Navigate to={next} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!EMAIL_RE.test(email.trim())) return setError('Enter a valid email address.');
    if (!password) return setError('Enter your password.');
    setBusy(true);
    try {
      await login(email.trim(), password);
      navigate(next, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard title="Log in" lead="Use the same email and password as the StrideClash app.">
      <form onSubmit={submit} noValidate>
        {notice && !error && (
          <div style={{ marginBottom: 16 }} role="status">
            <Notice>{notice}</Notice>
          </div>
        )}
        {error && (
          <div style={{ marginBottom: 16 }}>
            <Notice tone="error">{error}</Notice>
          </div>
        )}
        <div className="sc-field">
          <label className="sc-label" htmlFor="login-email">
            Email
          </label>
          <input
            id="login-email"
            className="sc-input"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>
        <div className="sc-field">
          <label className="sc-label" htmlFor="login-password">
            Password
          </label>
          <input
            id="login-password"
            className="sc-input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        <Button type="submit" size="lg" disabled={busy} style={{ width: '100%' }}>
          {busy ? 'Logging in…' : 'Log in'}
        </Button>
        <p className="muted small" style={{ marginTop: 16 }}>
          Signed up with Google in the app? Google sign-in on the website is coming soon — keep using the app for
          now.
        </p>
        <p className="small">
          New to StrideClash? <Link to={`/register?next=${encodeURIComponent(next)}`}>Create an account</Link>
        </p>
      </form>
    </AuthCard>
  );
}

export function RegisterPage() {
  usePageTitle('Create account');
  const { status, register } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const next = safeNext(params.get('next'));
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [characterType, setCharacterType] = useState<string>('scout');
  const [color, setColor] = useState<string>(territoryColors[15]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (status === 'signed-in') return <Navigate to={next} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const name = displayName.trim();
    if (name.length < 2 || name.length > 40) return setError('Display name must be 2–40 characters.');
    if (!EMAIL_RE.test(email.trim())) return setError('Enter a valid email address.');
    if (password.length < 6) return setError('Password must be at least 6 characters.');
    setBusy(true);
    try {
      await register({ email: email.trim(), password, displayName: name, characterType, color });
      navigate(next, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create your account.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard title="Create your account" lead="Your account works in both the app and on the website.">
      <form onSubmit={submit} noValidate>
        {error && (
          <div style={{ marginBottom: 16 }}>
            <Notice tone="error">{error}</Notice>
          </div>
        )}
        <div className="sc-field">
          <label className="sc-label" htmlFor="reg-name">
            Display name
          </label>
          <input
            id="reg-name"
            className="sc-input"
            autoComplete="nickname"
            maxLength={40}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            required
          />
          <span className="sc-hint">Shown on leaderboards and your public profile.</span>
        </div>
        <div className="sc-field">
          <label className="sc-label" htmlFor="reg-email">
            Email
          </label>
          <input
            id="reg-email"
            className="sc-input"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <span className="sc-hint">Never shown to other players.</span>
        </div>
        <div className="sc-field">
          <label className="sc-label" htmlFor="reg-password">
            Password
          </label>
          <input
            id="reg-password"
            className="sc-input"
            type="password"
            autoComplete="new-password"
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <span className="sc-hint">At least 6 characters.</span>
        </div>

        <fieldset className="sc-choice-group" role="radiogroup" aria-label="Runner class">
          <legend>Runner class</legend>
          {SIGNUP_CLASSES.map((c) => (
            <Button
              key={c}
              variant="secondary"
              size="sm"
              role="radio"
              aria-checked={characterType === c}
              onClick={() => setCharacterType(c)}
            >
              <span aria-hidden="true">{runnerClasses[c].emoji}</span> {runnerClasses[c].name}
            </Button>
          ))}
        </fieldset>

        <fieldset className="sc-choice-group" role="radiogroup" aria-label="Zone colour">
          <legend>Zone colour</legend>
          {territoryColors.map((c) => (
            <button
              key={c}
              type="button"
              className="sc-swatch"
              role="radio"
              aria-checked={color === c}
              aria-label={`Colour ${c}`}
              style={{ background: c }}
              onClick={() => setColor(c)}
            />
          ))}
        </fieldset>

        <p className="muted small">
          By creating an account you agree to our <Link to="/terms">terms</Link> and{' '}
          <Link to="/privacy">privacy policy</Link>.
        </p>
        <Button type="submit" size="lg" disabled={busy} style={{ width: '100%' }}>
          {busy ? 'Creating account…' : 'Create account'}
        </Button>
        <p className="small" style={{ marginTop: 16 }}>
          Already have an account? <Link to={`/login?next=${encodeURIComponent(next)}`}>Log in</Link>
        </p>
      </form>
    </AuthCard>
  );
}
