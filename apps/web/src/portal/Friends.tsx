import { useEffect, useState } from 'react';
import { Avatar, Button, Card, Notice, Spinner } from '@strideclash/ui';
import { safeImageUrl } from '../api';
import { usePageTitle } from '../components/Layout';
import { ClassBadge, PlayerLink } from '../components/shared';
import { safeColor } from '../format';
import { usePortal } from './auth';
import type { FollowUser } from './portalApi';

type Tab = 'following' | 'followers' | 'find';

export default function Friends() {
  usePageTitle('Friends');
  const { api, user } = usePortal();
  const [tab, setTab] = useState<Tab>('following');
  const [lists, setLists] = useState<{ followers: FollowUser[]; following: FollowUser[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const c = new AbortController();
    setError(null);
    api.follows(user.id, c.signal).then(
      (r) => setLists(r),
      (err) => !c.signal.aborted && setError(err instanceof Error ? err.message : 'Could not load your friends.')
    );
    return () => c.abort();
  }, [api, user.id, attempt]);

  const followingIds = new Set((lists?.following || []).map((u) => u.id));

  const setFollowing = async (target: FollowUser, follow: boolean) => {
    if (follow) await api.follow(target.id);
    else await api.unfollow(target.id);
    setLists((prev) =>
      prev
        ? {
            ...prev,
            following: follow
              ? [...prev.following.filter((u) => u.id !== target.id), target]
              : prev.following.filter((u) => u.id !== target.id),
          }
        : prev
    );
  };

  const TABS: { id: Tab; label: string }[] = [
    { id: 'following', label: `Following${lists ? ` (${lists.following.length})` : ''}` },
    { id: 'followers', label: `Followers${lists ? ` (${lists.followers.length})` : ''}` },
    { id: 'find', label: 'Find runners' },
  ];

  return (
    <>
      <h1 className="portal__title">Friends</h1>
      <div className="filter-group" role="tablist" aria-label="Friends" style={{ marginBottom: 20 }}>
        {TABS.map((t) => (
          <Button
            key={t.id}
            variant="secondary"
            size="sm"
            role="tab"
            aria-selected={tab === t.id}
            aria-pressed={tab === t.id}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </Button>
        ))}
      </div>

      {error && !lists ? (
        <Notice tone="error" title="Could not load your friends" action={<Button variant="secondary" size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}>
          {error}
        </Notice>
      ) : !lists ? (
        <Spinner label="Loading…" />
      ) : tab === 'find' ? (
        <FindRunners selfId={user.id} followingIds={followingIds} onToggle={setFollowing} />
      ) : (
        <PeopleList
          people={tab === 'following' ? lists.following : lists.followers}
          empty={
            tab === 'following'
              ? 'You aren’t following anyone yet. Use “Find runners” to look people up.'
              : 'No followers yet.'
          }
          followingIds={followingIds}
          selfId={user.id}
          onToggle={setFollowing}
        />
      )}
    </>
  );
}

function PeopleList({
  people,
  empty,
  followingIds,
  selfId,
  onToggle,
}: {
  people: FollowUser[];
  empty: string;
  followingIds: Set<string>;
  selfId: string;
  onToggle: (u: FollowUser, follow: boolean) => Promise<void>;
}) {
  if (people.length === 0) return <p className="muted">{empty}</p>;
  return (
    <ul className="people">
      {people.map((p) => (
        <PersonRow key={p.id} person={p} following={followingIds.has(p.id)} isSelf={p.id === selfId} onToggle={onToggle} />
      ))}
    </ul>
  );
}

function PersonRow({
  person,
  following,
  isSelf,
  onToggle,
}: {
  person: FollowUser;
  following: boolean;
  isSelf: boolean;
  onToggle: (u: FollowUser, follow: boolean) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = person.display_name || 'Runner';
  const toggle = async () => {
    setBusy(true);
    setError(null);
    try {
      await onToggle(person, !following);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <li>
      <Card className="person">
        <Avatar name={name} src={safeImageUrl(person.avatar_url)} size={44} ringColor={safeColor(person.color)} />
        <div className="person__info">
          <PlayerLink id={person.id} name={name} />
          <div className="person__meta">
            <ClassBadge type={person.character_type} />
            {person.bio && <span className="muted small person__bio">{person.bio}</span>}
          </div>
          {error && <span className="sc-field-error">{error}</span>}
        </div>
        {!isSelf && (
          <Button variant={following ? 'secondary' : 'primary'} size="sm" onClick={toggle} disabled={busy}>
            {following ? 'Unfollow' : 'Follow'}
          </Button>
        )}
      </Card>
    </li>
  );
}

function FindRunners({
  selfId,
  followingIds,
  onToggle,
}: {
  selfId: string;
  followingIds: Set<string>;
  onToggle: (u: FollowUser, follow: boolean) => Promise<void>;
}) {
  const { api } = usePortal();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<FollowUser[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Debounced search; the server requires at least 2 characters.
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setResults(null);
      return;
    }
    const c = new AbortController();
    const t = setTimeout(() => {
      api.searchUsers(term, c.signal).then(
        (r) => setResults(r),
        (err) => !c.signal.aborted && setError(err instanceof Error ? err.message : 'Search failed.')
      );
    }, 300);
    return () => {
      clearTimeout(t);
      c.abort();
    };
  }, [api, q]);

  return (
    <>
      <div className="sc-field" style={{ maxWidth: 420 }}>
        <label className="sc-label" htmlFor="find-runners">
          Search by display name
        </label>
        <input
          id="find-runners"
          className="sc-input"
          type="search"
          value={q}
          onChange={(e) => {
            setError(null);
            setQ(e.target.value);
          }}
          placeholder="At least 2 characters"
        />
      </div>
      {error && <p className="sc-field-error">{error}</p>}
      {results && (
        <PeopleList
          people={results}
          empty="No runners match that name."
          followingIds={followingIds}
          selfId={selfId}
          onToggle={onToggle}
        />
      )}
    </>
  );
}
