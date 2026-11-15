import { useCallback, useEffect, useState } from 'react';
import { ApiError } from './api';

export type ApiState<T> =
  | { status: 'loading'; data: T | null; error: null; errorStatus: null }
  | { status: 'ready'; data: T; error: null; errorStatus: null }
  | { status: 'error'; data: T | null; error: string; errorStatus: number };

/**
 * Loads data from the API, cancelling the request when the inputs change or
 * the component unmounts. `deps` must list every value `load` depends on.
 */
export function useApi<T>(load: (signal: AbortSignal) => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<ApiState<T>>({ status: 'loading', data: null, error: null, errorStatus: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState((prev) => ({ status: 'loading', data: prev.data, error: null, errorStatus: null }));
    load(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setState({ status: 'ready', data, error: null, errorStatus: null });
      },
      (err: unknown) => {
        if (controller.signal.aborted) return;
        const message = err instanceof Error ? err.message : 'Something went wrong.';
        const errorStatus = err instanceof ApiError ? err.status : 0;
        setState((prev) => ({ status: 'error', data: prev.data, error: message, errorStatus }));
      }
    );
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, retry };
}
