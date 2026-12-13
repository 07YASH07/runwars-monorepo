import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Card, Notice, Spinner, runnerClasses } from '@strideclash/ui';
import type { RunnerClass } from '@strideclash/ui';
import { usePageTitle } from '../components/Layout';
import { usePortal } from './auth';
import type { FullProfileUser } from './portalApi';
import AccountSecurity from './AccountSecurity';

const NAME_MAX = 40;
const BIO_MAX = 160;
const CLASS_KEYS = Object.keys(runnerClasses) as RunnerClass[];

export default function Settings() {
  usePageTitle('Settings');
  const { api, user, auth } = usePortal();
  const navigate = useNavigate();
  const [profile, setProfile] = useState<FullProfileUser | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [bio, setBio] = useState('');
  const [cls, setCls] = useState('');
  const [color, setColor] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const c = new AbortController();
    api.profile(user.id, c.signal).then(
      ({ user: p }) => {
        setProfile(p);
        setName(p.display_name);
        setBio(p.bio || '');
        setCls(p.character_type);
        setColor(p.color);
      },
      (err) => !c.signal.aborted && setLoadError(err instanceof Error ? err.message : 'Could not load your profile.')
    );
    return () => c.abort();
  }, [api, user.id]);

  if (loadError) return <Notice tone="error" title="Could not load your settings">{loadError}</Notice>;
  if (!profile) return <Spinner label="Loading your settings…" />;

  // Colours you can switch to: your current colour plus any unlocked in the app's Arena Shop.
  const colorChoices = Array.from(
    new Map([profile.color, ...(profile.unlocked_colors || [])].filter((c) => /^#[0-9a-f]{3,8}$/i.test(c)).map((c) => [c.toLowerCase(), c])).values()
  );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaved(false);
    const n = name.trim();
    const b = bio.trim();
    if (n.length < 2 || n.length > NAME_MAX) return setError(`Display name must be 2–${NAME_MAX} characters.`);
    if (b.length > BIO_MAX) return setError(`Bio must be ${BIO_MAX} characters or fewer.`);
    const patch: { displayName?: string; bio?: string; characterType?: string; color?: string } = {};
    if (n !== profile.display_name) patch.displayName = n;
    if (b !== (profile.bio || '')) patch.bio = b;
    if (cls !== profile.character_type) patch.characterType = cls;
    if (color !== profile.color) patch.color = color;
    if (Object.keys(patch).length === 0) {
      setSaved(true);
      return;
    }
    setBusy(true);
    try {
      await api.updateProfile(patch);
      const next = { ...profile, display_name: n, bio: b, character_type: cls, color };
      setProfile(next);
      auth.patchUser({ display_name: n, character_type: cls, color });
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your changes.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h1 className="portal__title">Settings</h1>
      <Card className="settings-card">
        <form onSubmit={submit} noValidate>
          <h2 className="portal__h2">Profile</h2>
          {error && (
            <div style={{ marginBottom: 16 }}>
              <Notice tone="error">{error}</Notice>
            </div>
          )}
          {saved && !error && (
            <div style={{ marginBottom: 16 }} role="status">
              <Notice title="Saved">Your profile has been updated.</Notice>
            </div>
          )}
          <div className="sc-field">
            <label className="sc-label" htmlFor="set-name">
              Display name
            </label>
            <input id="set-name" className="sc-input" maxLength={NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="sc-field">
            <label className="sc-label" htmlFor="set-bio">
              Bio
            </label>
            <textarea id="set-bio" className="sc-textarea" maxLength={BIO_MAX} value={bio} onChange={(e) => setBio(e.target.value)} aria-describedby="set-bio-help" />
            <span id="set-bio-help" className="sc-hint">
              {bio.length}/{BIO_MAX} · Shown on your public profile.
            </span>
          </div>

          <fieldset className="sc-choice-group" role="radiogroup" aria-label="Runner class">
            <legend>Runner class</legend>
            {CLASS_KEYS.map((c) => (
              <Button key={c} variant="secondary" size="sm" role="radio" aria-checked={cls === c} onClick={() => setCls(c)}>
                <span aria-hidden="true">{runnerClasses[c].emoji}</span> {runnerClasses[c].name}
              </Button>
            ))}
          </fieldset>

          <fieldset className="sc-choice-group" role="radiogroup" aria-label="Zone colour">
            <legend>Zone colour</legend>
            {colorChoices.map((c) => (
              <button
                key={c}
                type="button"
                className="sc-swatch"
                role="radio"
                aria-checked={color.toLowerCase() === c.toLowerCase()}
                aria-label={`Colour ${c}`}
                style={{ background: c }}
                onClick={() => setColor(c)}
              />
            ))}
          </fieldset>
          <p className="sc-hint" style={{ marginTop: -8, marginBottom: 20 }}>
            Unlock more colours with Arena Coins in the app’s shop. Profile and cover photos can be changed in the app.
          </p>

          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save changes'}
          </Button>
        </form>
      </Card>

      <Card className="settings-card">
        <h2 className="portal__h2">Account</h2>
        <dl className="settings-dl">
          <dt>Email</dt>
          <dd>{user.email || 'Not set (Google sign-in)'}</dd>
        </dl>
        <p className="muted small">Your email is private and never shown to other players.</p>
        <div className="cta-row" style={{ marginTop: 12 }}>
          <Button
            variant="secondary"
            onClick={() => {
              auth.logout();
              navigate('/', { replace: true });
            }}
          >
            Log out
          </Button>
          <Link to="/app/reports">My reports</Link>
          <Link to="/delete-account">About account deletion</Link>
        </div>
      </Card>

      <AccountSecurity />
    </>
  );
}
