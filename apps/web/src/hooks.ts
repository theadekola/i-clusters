import { clusterId, clusterStorageKey } from './cluster-context';
import { isSoftwareUpdating } from './software-update-state';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
let interval = 30000;
export function configureRefresh(seconds: number) {
  interval = Math.max(15, Math.min(300, seconds || 30)) * 1000;
  window.dispatchEvent(new Event('iclusters-refresh'));
}

type Resource = {
  lastSuccess?: number;
  retry?: number;
  path: string;
  clusterProfile: string;
  scope: string;
  data: any;
  hasData: boolean;
  error: string;
  loading: boolean;
  updated: number;
  created: number;
  generation: number;
  listeners: Set<() => void>;
  pending?: Promise<void>;
  manualPending?: Promise<void>;
  forced?: boolean;
  controller?: AbortController;
};
const resources = new Map<string, Resource>();
let eventWindow: Window | undefined;
const identity = () => {
  const token =
    window.sessionStorage.getItem('iclusters_access_token') ||
    window.localStorage.getItem('iclusters_access_token') ||
    '';
  try {
    const claim = JSON.parse(window.atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (typeof claim.sub === 'string') return JSON.stringify([claim.sub, claim.role, claim.sid, claim.ver]);
  } catch {}
  return token;
};
const scope = () =>
  JSON.stringify([identity(), window.localStorage.getItem(clusterStorageKey('iclusters_docker_host')) || '']);
const emit = (entry: Resource) => entry.listeners.forEach(notify => notify());
function invalidate() {
  for (const entry of resources.values()) {
    entry.updated = 0;
    entry.generation++;
    entry.controller?.abort();
    entry.pending = undefined;
    entry.loading = false;
    emit(entry);
  }
  queueMicrotask(() => {
    for (const entry of resources.values())
      if (entry.listeners.size && entry.scope === scope()) void load(entry, true, true);
  });
}
function clear() {
  for (const entry of resources.values()) {
    entry.generation++;
    entry.controller?.abort();
    entry.hasData = false;
    entry.data = undefined;
    entry.error = '';
    entry.updated = 0;
    entry.pending = undefined;
    entry.loading = false;
    emit(entry);
  }
  resources.clear();
}
function refreshMatching(event: Event) {
  const detail = (event as CustomEvent).detail;
  if (!Array.isArray(detail?.prefixes)) return;
  for (const entry of resources.values())
    if (
      entry.listeners.size &&
      detail.prefixes.some(
        (p: string) => entry.path.split('?')[0] === p || entry.path.split('?')[0].startsWith(p + '/'),
      )
    )
      detail.requests.push(load(entry, true));
}
function refreshSettings() {
  invalidate();
  for (const entry of resources.values()) if (entry.listeners.size) void load(entry, true);
}
function listen() {
  if (eventWindow === window) return;
  if (eventWindow) {
    eventWindow.removeEventListener('iclusters-session-expired', clear);
    eventWindow.removeEventListener('iclusters-connection', clear);
    eventWindow.removeEventListener('iclusters-api-write', invalidate);
    eventWindow.removeEventListener('iclusters-settings', refreshSettings);
    eventWindow.removeEventListener('iclusters-resource-refresh', refreshMatching);
    clear();
  }
  eventWindow = window;
  window.addEventListener('iclusters-session-expired', clear);
  window.addEventListener('iclusters-connection', clear);
  window.addEventListener('iclusters-api-write', invalidate);
  window.addEventListener('iclusters-settings', refreshSettings);
  window.addEventListener('iclusters-resource-refresh', refreshMatching);
}
function resource(path: string, clusterProfile: string) {
  listen();
  const identity = scope(),
    key = JSON.stringify([identity, clusterProfile, path]);
  let entry = resources.get(key);
  if (!entry) {
    for (const [key, row] of resources)
      if (
        !row.listeners.size &&
        !row.pending &&
        (Date.now() - (row.updated || row.created) > 300000 || resources.size >= 100)
      )
        resources.delete(key);
    entry = {
      path,
      clusterProfile,
      scope: identity,
      data: undefined,
      hasData: false,
      error: '',
      loading: true,
      updated: 0,
      created: Date.now(),
      generation: 0,
      listeners: new Set(),
    };
    resources.set(key, entry);
  }
  return entry;
}
function load(entry: Resource, force = false, background = false): Promise<void> {
  if (entry.pending) {
    if (force && !background && !entry.forced) {
      if (!entry.manualPending) {
        const ticket = entry.generation;
        entry.manualPending = entry.pending.then(() => {
          entry.manualPending = undefined;
          if (ticket !== entry.generation || entry.scope !== scope() || !entry.listeners.size) return;
          return load(entry, true, false);
        });
      }
      return entry.manualPending;
    }
    return entry.pending;
  }
  if (!force && entry.hasData && Date.now() - entry.updated < 10000) return Promise.resolve();
  const controller = new AbortController(),
    ticket = ++entry.generation;
  let timedOut = false;
  const timeout = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 30000);
  entry.controller = controller;
  entry.forced = force && !background;
  entry.loading = true;
  const work = (async () => {
    try {
      let manual = force && !background;
      do {
        const result = await api(entry.path, {
          clusterProfile: entry.clusterProfile,
          signal: controller.signal,
          ...(manual ? { headers: { 'X-IClusters-Refresh': '1' } } : {}),
        });
        manual = false;
        if (ticket !== entry.generation || entry.scope !== scope() || controller.signal.aborted) break;
        entry.retry = 0;
        entry.data = result;
        entry.hasData = true;
        entry.lastSuccess = entry.updated = Date.now();
        entry.error = '';
        emit(entry);
        if (!force || background || !result?.refreshing) break;
        // A bounded provider scan may return partial data. Poll that scan without
        // forcing another one, and keep the manual refresh pending until it settles.
        await new Promise<void>(resolve => {
          const done = () => {
              clearTimeout(timer);
              controller.signal.removeEventListener('abort', done);
              resolve();
            },
            timer = setTimeout(done, 1000);
          controller.signal.addEventListener('abort', done, { once: true });
        });
      } while (!controller.signal.aborted);
      if (timedOut) throw Error('Refresh timed out');
    } catch (e: any) {
      if (ticket === entry.generation && (!controller.signal.aborted || timedOut)) {
        const transient = timedOut || e instanceof TypeError || [502, 503, 504].includes(e.status) || e.updating;
        entry.retry = transient ? Math.min(5, (entry.retry || 0) + 1) : 0;
        entry.error =
          e.updating || (timedOut && isSoftwareUpdating())
            ? ''
            : timedOut
              ? 'Report request timed out. Check the connection and use Refresh to retry.'
              : e.message;
        entry.updated = 0;
        if (e.status === 401 || e.status === 403) {
          entry.hasData = false;
          entry.data = undefined;
          entry.lastSuccess = undefined;
        }
      }
    } finally {
      window.clearTimeout(timeout);
      if (ticket === entry.generation) {
        entry.pending = undefined;
        entry.loading = false;
        emit(entry);
      }
    }
  })();
  entry.pending = work;
  emit(entry);
  return work;
}

export function useApi<T>(
  path: string | null,
  initial: T,
  refreshMs?: number | ((data: T) => number),
  clusterProfile = clusterId,
) {
  const entry = resource(path ?? '', clusterProfile),
    initialValue = useRef(initial),
    [, render] = useState(0);
  const { data: renderedData, loading: renderedLoading, error: renderedError } = entry;
  const refresh = useCallback(() => (path === null ? Promise.resolve() : load(entry, true)), [entry, path]);
  const setData = useCallback(
    (value: T | ((previous: T) => T)) => {
      entry.generation++;
      entry.controller?.abort();
      entry.pending = undefined;
      entry.loading = false;
      entry.data =
        typeof value === 'function'
          ? (value as (previous: T) => T)(entry.hasData ? entry.data : initialValue.current)
          : value;
      entry.hasData = true;
      entry.updated = Date.now();
      entry.error = '';
      emit(entry);
    },
    [entry],
  );
  useEffect(() => {
    if (path === null) return;
    let timer: number | undefined,
      active = true;
    const schedule = () => {
      window.clearTimeout(timer);
      if (!active) return;
      const configured = typeof refreshMs === 'function' ? refreshMs(entry.data) : refreshMs;
      const normal = entry.data?.refreshing ? 1000 : configured === 0 ? 0 : (configured ?? interval);
      const delay = normal && entry.retry ? Math.min(normal, 500 * 2 ** entry.retry) : normal;
      if (delay)
        timer = window.setTimeout(() => {
          if (document.hidden && !entry.data?.refreshing && typeof refreshMs !== 'function') {
            schedule();
            return;
          }
          void load(entry, true, true).then(schedule);
        }, delay);
    };
    const notify = () => {
      if (active) {
        render(v => v + 1);
        schedule();
      }
    };
    entry.listeners.add(notify);
    // Another consumer can finish the shared read between render and subscription.
    if (entry.data !== renderedData || entry.loading !== renderedLoading || entry.error !== renderedError)
      render(v => v + 1);
    void load(entry).then(schedule);
    schedule();
    const resume = () => {
      if (!document.hidden && Date.now() - entry.updated >= 10000) void load(entry).then(schedule);
    };
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('iclusters-refresh', schedule);
    return () => {
      active = false;
      entry.listeners.delete(notify);
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', resume);
      window.clearTimeout(timer);
      window.removeEventListener('iclusters-refresh', schedule);
      queueMicrotask(() => {
        if (!entry.listeners.size && entry.pending) {
          entry.generation++;
          entry.controller?.abort();
          entry.pending = undefined;
          entry.loading = false;
        }
      });
    };
  }, [entry, refreshMs, path]);
  return {
    lastSuccess: entry.lastSuccess,
    data: (path !== null && entry.hasData ? entry.data : initialValue.current) as T,
    setData,
    loading: path !== null && (entry.loading || (!entry.error && entry.data?.refreshing === true)),
    error: path === null ? '' : entry.error,
    refresh,
  };
}

export async function refreshResources(prefixes: string[]) {
  const detail = { prefixes, requests: [] as Promise<void>[] };
  window.dispatchEvent(new CustomEvent('iclusters-resource-refresh', { detail }));
  await Promise.all(detail.requests);
}

// Clears only in-memory API reads, preserving credentials and browser preferences.
export function clearApiCache() {
  clear();
}

/** Refresh every mounted report in a workspace and share repeated clicks. */
export function useResourceRefresh(prefixes: string[]) {
  const latest = useRef(prefixes),
    pending = useRef<Promise<void> | null>(null),
    mounted = useRef(true),
    [refreshing, setRefreshing] = useState(false);
  latest.current = prefixes;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const refresh = useCallback(() => {
    if (pending.current) return pending.current;
    setRefreshing(true);
    const work = refreshResources(latest.current).finally(() => {
      pending.current = null;
      if (mounted.current) setRefreshing(false);
    });
    pending.current = work;
    return work;
  }, []);
  return { refresh, refreshing };
}

/** Include locally managed reports (for example log panes) in page refreshes. */
export function useRefreshHandler(path: string, handler: () => Promise<unknown>) {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const refresh = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (
        Array.isArray(detail?.prefixes) &&
        Array.isArray(detail.requests) &&
        detail.prefixes.some((p: string) => path === p || path.startsWith(p + '/'))
      )
        detail.requests.push(Promise.resolve().then(() => latest.current()));
    };
    window.addEventListener('iclusters-resource-refresh', refresh);
    return () => window.removeEventListener('iclusters-resource-refresh', refresh);
  }, [path]);
}
