import { useEffect } from 'react';
import { api } from './api';
const owners = new Map<string, { count: number; timer?: ReturnType<typeof setTimeout> }>();
async function disconnect(id: string, retry = true) {
  try {
    await api(`/ssh/session/${id}`, { method: 'DELETE', keepalive: true });
  } catch (error: any) {
    if (error.status !== 404) {
      if (retry && (!error.status || error.status >= 500))
        setTimeout(() => {
          if (!owners.has(id)) void disconnect(id, false);
        }, 1000);
      return;
    }
  }
  window.dispatchEvent(new window.Event('iclusters-session-closed'));
}
// Normal unmount effects may never run on refresh or browser exit. Keep
// sessions alive when the browser caches a page for back/forward navigation.
function leavePage(event: PageTransitionEvent) {
  if (event.persisted) return;
  for (const [id, entry] of owners) {
    clearTimeout(entry.timer);
    void disconnect(id, false);
  }
  owners.clear();
  window.removeEventListener('pagehide', leavePage);
}
// Defer final release so React's development effect replay can retain the session.
export function retainSSHSession(id: string) {
  if (!owners.size) window.addEventListener('pagehide', leavePage);
  let entry = owners.get(id);
  if (!entry) {
    entry = { count: 0 };
    owners.set(id, entry);
  }
  clearTimeout(entry.timer);
  entry.count++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--entry!.count === 0)
      entry!.timer = setTimeout(() => {
        if (entry!.count === 0 && owners.get(id) === entry) {
          owners.delete(id);
          if (!owners.size) window.removeEventListener('pagehide', leavePage);
          void disconnect(id);
        }
      }, 0);
  };
}
export function useSSHSession(id: string) {
  useEffect(() => (id ? retainSSHSession(id) : undefined), [id]);
}

// Browser suspension is separate from user inactivity. Requests use keepalive so
// a visibility change can reach the server while mobile browsers freeze the page.
export function useShellPresence(id: string) {
  useEffect(() => {
    if (!id) return;
    let lastSent = 0;
    const send = (presence: string) => {
      lastSent = Date.now();
      void api(`/ssh/session/${id}`, { method: 'POST', body: JSON.stringify({ presence }), keepalive: true }).catch(
        () => {},
      );
    };
    const activity = () => {
      if (!document.hidden && Date.now() - lastSent > 1000) send('active');
    };
    const visibility = () => send(document.hidden ? 'hidden' : 'visible');
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
    events.forEach(event => window.addEventListener(event, activity, { passive: true }));
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pageshow', visibility);
    visibility();
    return () => {
      events.forEach(event => window.removeEventListener(event, activity));
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pageshow', visibility);
    };
  }, [id]);
}
