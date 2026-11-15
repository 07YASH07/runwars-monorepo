import { useCallback, useEffect, useRef, useState } from 'react';
import type { Page } from './portalApi';

/** Cursor-paginated list: first page on mount, more pages on demand. */
export function usePaged<T, P extends Page<T> = Page<T>>(load: (cursor: string | null, signal: AbortSignal) => Promise<P>) {
  const [items, setItems] = useState<T[]>([]);
  const [first, setFirst] = useState<P | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const loadRef = useRef(load);
  loadRef.current = load;
  const abortRef = useRef<AbortController | null>(null);

  const fetchPage = useCallback(async (from: string | null) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const page = await loadRef.current(from, controller.signal);
      if (controller.signal.aborted) return;
      setItems((prev) => (from ? [...prev, ...page.items] : page.items));
      if (!from) setFirst(page);
      setCursor(page.nextCursor);
      setDone(!page.nextCursor);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchPage(null);
    return () => abortRef.current?.abort();
  }, [fetchPage]);

  return {
    items,
    first,
    loading,
    error,
    hasMore: !done,
    loadMore: () => cursor && fetchPage(cursor),
    retry: () => fetchPage(items.length ? cursor : null),
    reload: () => fetchPage(null),
  };
}
