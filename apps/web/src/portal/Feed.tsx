import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Avatar, Badge, Button, Card, Notice, Spinner } from '@strideclash/ui';
import type { FeedPost } from '../api';
import { safeImageUrl } from '../api';
import { usePageTitle } from '../components/Layout';
import { PlayerLink } from '../components/shared';
import { formatArea, formatCount, formatRelative, safeColor } from '../format';
import { usePortal } from './auth';
import type { Comment } from './portalApi';
import { ReportControl } from './ReportControl';

const PAGE_SIZE = 10;
const POST_MAX = 2000;
const COMMENT_MAX = 1000;

export default function Feed() {
  usePageTitle('Feed');
  const { api } = usePortal();
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);

  const loadPage = useCallback(
    async (offset: number, signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const page = await api.feed(PAGE_SIZE, offset, signal);
        if (signal?.aborted) return;
        setPosts((prev) => {
          if (offset === 0) return page;
          const seen = new Set(prev.map((p) => p.id));
          return [...prev, ...page.filter((p) => !seen.has(p.id))];
        });
        setHasMore(page.length === PAGE_SIZE);
      } catch (err) {
        if (!signal?.aborted) setError(err instanceof Error ? err.message : 'Could not load the feed.');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [api]
  );

  useEffect(() => {
    const c = new AbortController();
    loadPage(0, c.signal);
    return () => c.abort();
  }, [loadPage]);

  const update = (id: string, patch: Partial<FeedPost>) =>
    setPosts((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const remove = (id: string) => setPosts((prev) => prev.filter((p) => p.id !== id));

  return (
    <>
      <h1 className="portal__title">Feed</h1>
      <Composer onPosted={() => loadPage(0)} />

      {error && posts.length === 0 ? (
        <Notice tone="error" title="Could not load the feed" action={<Button variant="secondary" size="sm" onClick={() => loadPage(0)}>Try again</Button>}>
          {error}
        </Notice>
      ) : loading && posts.length === 0 ? (
        <Spinner label="Loading the feed…" />
      ) : posts.length === 0 ? (
        <Notice title="Nothing here yet">Be the first to post something.</Notice>
      ) : (
        <div className="feed">
          {posts.map((p) => (
            <InteractivePost key={p.id} post={p} onChange={(patch) => update(p.id, patch)} onDeleted={() => remove(p.id)} />
          ))}
        </div>
      )}

      {posts.length > 0 && (
        <div className="cta-row">
          {loading ? (
            <Spinner label="Loading more…" />
          ) : error ? (
            <Button variant="secondary" onClick={() => loadPage(posts.length)}>
              Couldn’t load more — try again
            </Button>
          ) : hasMore ? (
            <Button variant="secondary" onClick={() => loadPage(posts.length)}>
              Load more
            </Button>
          ) : (
            <span className="muted small">You’re all caught up.</span>
          )}
        </div>
      )}
    </>
  );
}

function Composer({ onPosted }: { onPosted: () => void }) {
  const { api } = usePortal();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const content = text.trim();
    if (!content) return setError('Write something first.');
    setBusy(true);
    setError(null);
    try {
      await api.createPost(content);
      setText('');
      onPosted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not publish your post.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="composer">
      <form onSubmit={submit}>
        <label className="sc-label" htmlFor="composer-text">
          Share an update
        </label>
        <textarea
          id="composer-text"
          className="sc-textarea"
          maxLength={POST_MAX}
          placeholder="How did your run go?"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-invalid={!!error}
          aria-describedby="composer-help"
        />
        <div className="composer__footer">
          <span id="composer-help" className="muted small">
            {error ? <span className="sc-field-error">{error}</span> : `${text.length}/${POST_MAX} · Photo posts are available in the app.`}
          </span>
          <Button type="submit" disabled={busy || !text.trim()}>
            {busy ? 'Posting…' : 'Post'}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function InteractivePost({
  post,
  onChange,
  onDeleted,
}: {
  post: FeedPost;
  onChange: (patch: Partial<FeedPost>) => void;
  onDeleted: () => void;
}) {
  const { api, user } = usePortal();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showComments, setShowComments] = useState(false);
  const isAnnouncement = post.post_type === 'announcement';
  const isMine = post.user_id === user.id;
  const name = post.display_name || 'Runner';
  const image = safeImageUrl(post.image_url);

  const like = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.toggleLike(post.id);
      onChange({ is_liked: r.liked, likes_count: r.likesCount });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update your like.');
    } finally {
      setBusy(false);
    }
  };

  const del = async () => {
    if (!window.confirm('Delete this post? Its likes and comments are deleted too.')) return;
    setBusy(true);
    setError(null);
    try {
      await api.deletePost(post.id);
      onDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the post.');
      setBusy(false);
    }
  };

  return (
    <Card className="post" data-post-id={post.id}>
      <div className="post__header">
        <Avatar name={name} size={40} ringColor={safeColor(post.color)} />
        <div className="post__meta">
          {isAnnouncement ? <strong>StrideClash team</strong> : <PlayerLink id={post.user_id} name={isMine ? `${name} (you)` : name} />}
          <span className="muted small">{formatRelative(post.created_at)}</span>
        </div>
        {isAnnouncement && <Badge tone="warning">Announcement</Badge>}
        {post.post_type === 'territory' && <Badge tone="success">Zone captured</Badge>}
      </div>
      {post.title && <h3 className="post__title">{post.title}</h3>}
      <p className="post__body">{post.content}</p>
      {post.territory_area ? <p className="muted small">Zone area: {formatArea(post.territory_area)}</p> : null}
      {image && <img className="post__image" src={image} alt={`Photo shared by ${name}`} loading="lazy" />}

      {!isAnnouncement && (
        <>
          <div className="post__actions">
            <Button variant="ghost" size="sm" onClick={like} disabled={busy} aria-pressed={!!post.is_liked}>
              {post.is_liked ? '♥' : '♡'} {formatCount(post.likes_count)} {post.likes_count === 1 ? 'like' : 'likes'}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setShowComments((s) => !s)} aria-expanded={showComments}>
              💬 {formatCount(post.comments_count)} {post.comments_count === 1 ? 'comment' : 'comments'}
            </Button>
            {isMine && (
              <Button variant="ghost" size="sm" onClick={del} disabled={busy} className="post__delete">
                Delete
              </Button>
            )}
          </div>
          {error && <p className="sc-field-error" role="alert">{error}</p>}
          <ReportControl targetType="post" targetId={post.id} ownerId={post.user_id} />
          {showComments && (
            <Comments
              postId={post.id}
              postOwnerId={post.user_id}
              onCountChange={(delta) => onChange({ comments_count: Math.max(0, post.comments_count + delta) })}
            />
          )}
        </>
      )}
    </Card>
  );
}

function Comments({
  postId,
  postOwnerId,
  onCountChange,
}: {
  postId: string;
  postOwnerId: string;
  onCountChange: (delta: number) => void;
}) {
  const { api, user } = usePortal();
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const c = new AbortController();
    api.comments(postId, c.signal).then(
      (list) => setComments(list),
      (err) => !c.signal.aborted && setError(err instanceof Error ? err.message : 'Could not load comments.')
    );
    return () => c.abort();
  }, [api, postId]);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const content = text.trim();
    if (!content) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api.addComment(postId, content);
      setComments((prev) => [...(prev || []), created]);
      setText('');
      onCountChange(1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add your comment.');
    } finally {
      setBusy(false);
    }
  };

  const del = async (id: number) => {
    setError(null);
    try {
      await api.deleteComment(id);
      setComments((prev) => (prev || []).filter((c) => c.id !== id));
      onCountChange(-1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the comment.');
    }
  };

  return (
    <div className="comments">
      {comments === null && !error && <Spinner label="Loading comments…" />}
      {comments && comments.length === 0 && <p className="muted small">No comments yet.</p>}
      {comments && comments.length > 0 && (
        <ul className="comments__list">
          {comments.map((c) => (
            <li key={c.id} className="comment">
              <div>
                <PlayerLink id={c.user_id} name={c.user_name} />{' '}
                <span className="muted small">{formatRelative(c.created_at)}</span>
                <p className="comment__body">{c.content}</p>
                <ReportControl targetType="comment" targetId={String(c.id)} ownerId={c.user_id} />
              </div>
              {(c.user_id === user.id || postOwnerId === user.id) && (
                <Button variant="ghost" size="sm" onClick={() => del(c.id)} aria-label="Delete comment">
                  Delete
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <p className="sc-field-error" role="alert">{error}</p>}
      <form onSubmit={add} className="comments__form">
        <label className="sc-visually-hidden" htmlFor={`comment-${postId}`}>
          Write a comment
        </label>
        <input
          id={`comment-${postId}`}
          className="sc-input"
          placeholder="Write a comment…"
          maxLength={COMMENT_MAX}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <Button type="submit" size="sm" disabled={busy || !text.trim()}>
          Reply
        </Button>
      </form>
    </div>
  );
}
