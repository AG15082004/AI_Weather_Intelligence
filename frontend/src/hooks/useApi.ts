import { useCallback, useEffect, useRef, useState } from "react";

export interface UseApiOptions {
  enabled?: boolean;
  /** How long a response stays fresh in the client cache (ms). Default 60s. */
  cacheTtlMs?: number;
  /** Optional background polling interval in ms (e.g. 30000 = 30s) for real-time lakehouse auto-refresh. */
  pollIntervalMs?: number;
}

export interface UseApiResult<T> {
  data: T | null;
  /** True while any request is in flight (initial load or refetch). */
  loading: boolean;
  error: string | null;
  /** Re-run the request, bypassing the client cache. */
  refetch: (options?: { force?: boolean }) => Promise<void>;
}

const DEFAULT_TTL_MS = 60_000;

interface CacheEntry {
  data: unknown;
  storedAt: number;
}

// Responses keyed by API function identity, then by serialized params.
// Navigating between dashboards re-uses fresh data instantly instead of
// re-querying the backend on every mount.
const responseCache = new WeakMap<object, Map<string, CacheEntry>>();
// De-duplicates identical concurrent requests (e.g. two widgets, same data).
const inflight = new WeakMap<object, Map<string, Promise<unknown>>>();

function bucket<V>(store: WeakMap<object, Map<string, V>>, fn: object): Map<string, V> {
  let map = store.get(fn);
  if (!map) {
    map = new Map();
    store.set(fn, map);
  }
  return map;
}

function readCache<T>(fn: object, key: string, ttlMs: number): T | null {
  const entry = responseCache.get(fn)?.get(key);
  if (!entry || Date.now() - entry.storedAt > ttlMs) return null;
  return entry.data as T;
}

export function useApi<T, P = undefined>(
  apiFunction: (params?: P) => Promise<T>,
  params?: P,
  options?: UseApiOptions
): UseApiResult<T> {
  const enabled = options?.enabled ?? true;
  const ttlMs = options?.cacheTtlMs ?? DEFAULT_TTL_MS;
  const paramsKey = JSON.stringify(params ?? null);

  const [data, setData] = useState<T | null>(() =>
    enabled ? readCache<T>(apiFunction, paramsKey, ttlMs) : null
  );
  const [loading, setLoading] = useState<boolean>(
    () => enabled && readCache<T>(apiFunction, paramsKey, ttlMs) === null
  );
  const [error, setError] = useState<string | null>(null);

  const requestCounterRef = useRef(0);

  const run = useCallback(
    async (force: boolean) => {
      if (!enabled) {
        setLoading(false);
        return;
      }

      const requestId = ++requestCounterRef.current;

      if (!force) {
        const cached = readCache<T>(apiFunction, paramsKey, ttlMs);
        if (cached !== null) {
          setData(cached);
          setError(null);
          setLoading(false);
          return;
        }
      } else {
        // Evict from client cache when explicitly refetching / polling
        responseCache.get(apiFunction)?.delete(paramsKey);
      }

      // Keep showing the previous data while the new request runs.
      setLoading(true);
      setError(null);

      const pending = bucket(inflight, apiFunction);
      let promise = force ? undefined : (pending.get(paramsKey) as Promise<T> | undefined);
      if (!promise) {
        // Params are plain JSON-serializable filter objects; rebuild from the key
        // so the callback depends only on its serialized value.
        promise = apiFunction((JSON.parse(paramsKey) ?? undefined) as P | undefined);
        pending.set(paramsKey, promise);
      }

      try {
        const result = await promise;
        bucket(responseCache, apiFunction).set(paramsKey, {
          data: result,
          storedAt: Date.now(),
        });
        if (requestCounterRef.current === requestId) {
          setData(result);
        }
      } catch (err) {
        if (requestCounterRef.current === requestId) {
          setError(err instanceof Error ? err.message : "Failed to load data.");
        }
      } finally {
        if (pending.get(paramsKey) === promise) pending.delete(paramsKey);
        if (requestCounterRef.current === requestId) {
          setLoading(false);
        }
      }
    },
    [apiFunction, paramsKey, enabled, ttlMs]
  );

  useEffect(() => {
    void run(false);
  }, [run]);

  // Periodic background polling: ensures dashboard updates immediately when Lakehouse receives new 3-hour batches
  useEffect(() => {
    if (!enabled || !options?.pollIntervalMs || options.pollIntervalMs <= 0) return;
    const interval = setInterval(() => {
      void run(true);
    }, options.pollIntervalMs);
    return () => clearInterval(interval);
  }, [enabled, options?.pollIntervalMs, run]);

  // Re-fetch on tab focus/wake-up so returning users always see fresh lakehouse records
  useEffect(() => {
    if (!enabled) return;
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void run(true);
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [enabled, run]);

  const refetch = useCallback((_opts?: { force?: boolean }) => run(true), [run]);

  return { data, loading, error, refetch };
}
