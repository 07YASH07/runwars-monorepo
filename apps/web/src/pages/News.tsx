import { Card, Section } from '@strideclash/ui';
import { api } from '../api';
import { useApi } from '../useApi';
import { usePageTitle } from '../components/Layout';
import { LoadState } from '../components/shared';
import { formatDate } from '../format';

export default function News() {
  usePageTitle('News');
  const news = useApi((s) => api.announcements(s), []);
  return (
    <Section level={1} eyebrow="News" title="Announcements" lead="Updates from the StrideClash team.">
      <LoadState status={news.status} error={news.error} retry={news.retry} hasData={!!news.data}>
        {news.data && news.data.length > 0 ? (
          <div className="feed">
            {news.data.map((a) => (
              <Card key={a.id} className="post">
                <article>
                  <time className="muted small" dateTime={a.created_at}>
                    {formatDate(a.created_at)}
                  </time>
                  <h2 className="card-title">{a.title}</h2>
                  <p className="post__body">{a.body}</p>
                </article>
              </Card>
            ))}
          </div>
        ) : (
          <p className="muted">No announcements yet.</p>
        )}
      </LoadState>
    </Section>
  );
}
