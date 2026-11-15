import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Section, buttonClass } from '@strideclash/ui';
import { api } from '../api';
import type { FeedPost } from '../api';
import { useApi } from '../useApi';
import { usePageTitle } from '../components/Layout';
import { LoadState, PostCard } from '../components/shared';

const PAGE_SIZE = 10;

export default function Community() {
  usePageTitle('Community');
  const [offset, setOffset] = useState(0);
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const page = useApi((s) => api.feed(PAGE_SIZE, offset, s), [offset]);

  useEffect(() => {
    if (page.status !== 'ready') return;
    setPosts((prev) => {
      const seen = new Set(prev.map((p) => p.id));
      return offset === 0 ? page.data : [...prev, ...page.data.filter((p) => !seen.has(p.id))];
    });
  }, [page.status, page.data, offset]);

  const hasMore = page.status === 'ready' && page.data.length === PAGE_SIZE;

  return (
    <Section
      level={1}
      eyebrow="Community"
      title="What runners are sharing"
      lead="Posts, photos and captured zones from the StrideClash community. To post, like or comment, use the app."
    >
      <LoadState status={page.status} error={page.error} retry={page.retry} hasData={posts.length > 0}>
        {posts.length > 0 ? (
          <div className="feed">
            {posts.map((p) => (
              <PostCard key={p.id} post={p} />
            ))}
          </div>
        ) : (
          <p className="muted">No posts yet.</p>
        )}
      </LoadState>

      <div className="cta-row">
        {hasMore && (
          <Button variant="secondary" onClick={() => setOffset((o) => o + PAGE_SIZE)}>
            Load more
          </Button>
        )}
        {page.status === 'loading' && posts.length > 0 && <span className="muted">Loading…</span>}
        {page.status === 'error' && posts.length > 0 && (
          <Button variant="secondary" onClick={page.retry}>
            Couldn’t load more — try again
          </Button>
        )}
        <Link to="/download" className={buttonClass('primary')}>
          Join in the app
        </Link>
      </div>
    </Section>
  );
}
