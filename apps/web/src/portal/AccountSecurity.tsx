/**
 * Settings → Security: change password, sign out of every device, and
 * permanently delete the account. Every action is confirmed with the current
 * password; the server enforces the same checks.
 */
import { useState } from 'react';
import type { FormEvent } from 'react';
import { Button, Card, Notice } from '@strideclash/ui';
import { usePortal } from './auth';

const PASSWORD_MIN = 6;
const PASSWORD_MAX = 128;

const message = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

function ChangePassword() {
  const { api, auth } = usePortal();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setDone(null);
    if (!current) return setError('Enter your current password.');
    if (next.length < PASSWORD_MIN) return setError(`Your new password must be at least ${PASSWORD_MIN} characters.`);
    if (next.length > PASSWORD_MAX) return setError(`Your new password must be ${PASSWORD_MAX} characters or fewer.`);
    if (next !== confirm) return setError('The new passwords do not match.');
    if (next === current) return setError('Choose a password different from your current one.');
    setBusy(true);
    try {
      const r = await api.changePassword(current, next);
      auth.replaceToken(r.token);
      setCurrent('');
      setNext('');
      setConfirm('');
      setDone(
        r.otherSessionsSignedOut
          ? 'Password changed. You stay signed in here; every other device has been signed out.'
          : 'Password changed. Other devices stay signed in until their session ends.'
      );
    } catch (err) {
      setError(message(err, 'Could not change your password.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate aria-labelledby="pw-title">
      <h3 id="pw-title" className="portal__h3">
        Change password
      </h3>
      {error && (
        <div className="settings-msg">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
      {done && (
        <div className="settings-msg" role="status">
          <Notice title="Done">{done}</Notice>
        </div>
      )}
      <div className="sc-field">
        <label className="sc-label" htmlFor="pw-current">
          Current password
        </label>
        <input id="pw-current" className="sc-input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
      </div>
      <div className="sc-field">
        <label className="sc-label" htmlFor="pw-new">
          New password
        </label>
        <input
          id="pw-new"
          className="sc-input"
          type="password"
          autoComplete="new-password"
          maxLength={PASSWORD_MAX}
          value={next}
          onChange={(e) => setNext(e.target.value)}
          aria-describedby="pw-new-help"
        />
        <span id="pw-new-help" className="sc-hint">
          At least {PASSWORD_MIN} characters. Changing it signs out your other devices.
        </span>
      </div>
      <div className="sc-field">
        <label className="sc-label" htmlFor="pw-confirm">
          Confirm new password
        </label>
        <input id="pw-confirm" className="sc-input" type="password" autoComplete="new-password" maxLength={PASSWORD_MAX} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </div>
      <Button type="submit" disabled={busy}>
        {busy ? 'Changing…' : 'Change password'}
      </Button>
    </form>
  );
}

function SignOutEverywhere() {
  const { api, auth } = usePortal();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.logoutAll();
      auth.logout({ to: '/login', notice: 'You have been signed out on every device.' });
    } catch (err) {
      setError(message(err, 'Could not sign out your devices.'));
      setBusy(false);
    }
  };

  return (
    <div className="settings-block">
      <h3 className="portal__h3">Sign out everywhere</h3>
      <p className="muted small">Ends every session of your account — the app on your phone, this browser and any other browser. Use it if you lost a device or think someone else is signed in.</p>
      {error && (
        <div className="settings-msg">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
      {asking ? (
        <div className="cta-row">
          <Button className="btn-danger" onClick={run} disabled={busy}>
            {busy ? 'Signing out…' : 'Yes, sign out everywhere'}
          </Button>
          <Button variant="secondary" onClick={() => setAsking(false)} disabled={busy}>
            Cancel
          </Button>
        </div>
      ) : (
        <Button variant="secondary" onClick={() => setAsking(true)}>
          Sign out of all devices
        </Button>
      )}
    </div>
  );
}

function DeleteAccount() {
  const { api, auth } = usePortal();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (typed !== 'DELETE') return setError('Type DELETE in capital letters to confirm.');
    if (!password) return setError('Enter your password to confirm.');
    setBusy(true);
    try {
      await api.deleteAccount(password);
      auth.logout({ to: '/account-deleted' });
    } catch (err) {
      setError(message(err, 'Could not delete your account.'));
      setBusy(false);
    }
  };

  return (
    <div className="settings-block settings-block--danger">
      <h3 className="portal__h3">Delete account</h3>
      <p className="muted small">
        Permanently deletes your profile, activities and routes, zones, posts, comments, likes, follows, XP, achievements and notifications. This cannot be undone.
      </p>
      {!open ? (
        <Button className="btn-danger" onClick={() => setOpen(true)}>
          Delete my account…
        </Button>
      ) : (
        <form onSubmit={submit} noValidate aria-label="Delete account">
          {error && (
            <div className="settings-msg">
              <Notice tone="error">{error}</Notice>
            </div>
          )}
          <div className="sc-field">
            <label className="sc-label" htmlFor="del-password">
              Your password
            </label>
            <input id="del-password" className="sc-input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <div className="sc-field">
            <label className="sc-label" htmlFor="del-confirm">
              Type DELETE to confirm
            </label>
            <input id="del-confirm" className="sc-input" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />
          </div>
          <div className="cta-row">
            <Button type="submit" className="btn-danger" disabled={busy || typed !== 'DELETE' || !password}>
              {busy ? 'Deleting…' : 'Permanently delete my account'}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setOpen(false);
                setPassword('');
                setTyped('');
                setError(null);
              }}
              disabled={busy}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

export default function AccountSecurity() {
  return (
    <Card className="settings-card" data-section="security">
      <h2 className="portal__h2">Security</h2>
      <ChangePassword />
      <SignOutEverywhere />
      <DeleteAccount />
    </Card>
  );
}
