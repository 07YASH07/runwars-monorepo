import { useState } from 'react';
import type { FormEvent } from 'react';
import { ShieldAlert } from 'lucide-react';
import { Button, Notice } from '@strideclash/ui';
import { useAdminAuth } from '../context/AdminAuthContext';

/** Admin sign-in with the admin's own StrideClash account. */
export default function AuthModal() {
  const { login } = useAdminAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!email.trim() || !password) return setError('Enter your email and password.');
    setBusy(true);
    try {
      await login(email.trim(), password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="admin-login">
      <form className="sc-card admin-login__card" onSubmit={handleSubmit} noValidate>
        <div className="admin-login__brand">
          <ShieldAlert color="var(--sc-secondary)" aria-hidden="true" />
          <h1>
            StrideClash <span>Admin</span>
          </h1>
        </div>
        <p className="muted">Sign in with your own StrideClash account. Only accounts with an admin role can enter.</p>
        {error && (
          <div style={{ marginBottom: 16 }}>
            <Notice tone="error">{error}</Notice>
          </div>
        )}
        <div className="sc-field">
          <label className="sc-label" htmlFor="admin-email">
            Email
          </label>
          <input id="admin-email" className="sc-input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="sc-field">
          <label className="sc-label" htmlFor="admin-password">
            Password
          </label>
          <input
            id="admin-password"
            className="sc-input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <Button type="submit" size="lg" disabled={busy} style={{ width: '100%' }}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
        <p className="muted small" style={{ marginTop: 14 }}>
          Sessions last 30 minutes and renew while this tab is open, for up to 8 hours. Every action is recorded in the
          audit log.
        </p>
      </form>
    </div>
  );
}
