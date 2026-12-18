import { useEffect, useRef } from 'react';
import { useApi, refreshResources } from '../hooks';
import { api, sessionIdentity } from '../api';
import { getAccessToken, clearTokens } from '../session';
import { overviewData } from '../overview-data';
import { summaryValue } from '../report-value';
import { canAccessPage } from '../permissions';
import { clusterBase, clusterId } from '../cluster-context';
import { loadAppearance } from '../appearance';

type NativeWindow = Window & { ReactNativeWebView?: { postMessage: (message: string) => void } };
const bridge = () => (window as NativeWindow).ReactNativeWebView;
export const hasMobileBridge = () => typeof bridge()?.postMessage === 'function';
const send = (value: object) => {
  try {
    bridge()?.postMessage(JSON.stringify(value));
  } catch {
    /* Native host may have closed. */
  }
};
const clear = () => send({ type: 'iclusters.mobile.clear', version: 1 });
const routes = [
  '/',
  '/proxmox',
  '/docker',
  '/storage',
  '/network',
  '/backups',
  '/monitoring',
  '/alerts',
  '/users',
  '/settings',
  '/account',
  '/tools/shell',
  '/tools/sftp',
];
const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);
const hex = (value: string) => (/^#[0-9a-f]{6}$/i.test(value.trim()) ? value.trim() : null);
export default function MobileBridge() {
  const session = useApi<any>('/auth/me', null);
  const role = session.data?.user?.role;
  const signedIn = !!role && role !== 'none' && !session.error;
  const unavailable = useRef(false),
    checking = useRef(false),
    logout = useRef(false),
    generation = useRef(0);
  const publishedSession = useRef('');
  const dashboard = useApi<any>(signedIn ? '/dashboard' : null, null, 30000);
  const backups = useApi<any>(signedIn ? '/backups' : null, null, 60000);
  const temperature = useApi<any>(signedIn ? '/monitoring/temperatures?period=day' : null, null, 60000);
  const alerts = useApi<any>(signedIn ? '/header-notifications' : null, null, 30000);
  const publish = () => {
    const identity = sessionIdentity(getAccessToken());
    if (!signedIn || !identity || unavailable.current || logout.current || document.visibilityState === 'hidden') {
      clear();
      return;
    }
    if (publishedSession.current && publishedSession.current !== identity) {
      unavailable.current = true;
      clear();
      return;
    }
    publishedSession.current = identity;
    const fresh = summaryValue('current', dashboard) === 'current' && !dashboard.data?.refreshing;
    const d = fresh ? dashboard.data : null;
    const o = d ? overviewData(d, backups.error ? null : backups.data, '', '') : null;
    const bFresh = summaryValue('current', backups) === 'current' && !backups.data?.refreshing;
    const t = temperature.error ? null : temperature.data;
    const host = t?.hosts?.find((h: any) => h.id === t.host);
    const hottest = (kind: string) => {
      if (!t?.enabled || !host?.online || host.registeredOnly || host.paired === false) return null;
      const values = (t.sensors || [])
        .filter(
          (s: any) =>
            s.kind === kind &&
            typeof s.latest === 'number' &&
            Number.isFinite(s.latest) &&
            Math.abs(Date.now() - s.lastSeen) <= 180000,
        )
        .map((s: any) => s.latest);
      return values.length ? Math.max(...values) : null;
    };
    const a = loadAppearance(),
      root = document.documentElement,
      styles = getComputedStyle(root);
    const finite = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const sensors =
      host?.online && !host.registeredOnly && host.paired !== false && t?.enabled
        ? (t.sensors || [])
            .filter((s: any) => ['system', 'drive'].includes(s.kind))
            .slice(0, 32)
            .map((s: any) => ({
              id: String(s.id).slice(0, 128),
              label: String(s.label).slice(0, 128),
              kind: s.kind,
              lastSeen: s.lastSeen,
              latest: Math.abs(Date.now() - s.lastSeen) <= 180000 ? finite(s.latest) : null,
              minimum: finite(s.minimum),
              maximum: finite(s.maximum),
            }))
        : [];
    const series = (t?.series || [])
      .filter((s: any) => sensors.some((v: any) => v.id === s.id))
      .slice(0, 2)
      .map((s: any) => ({
        id: String(s.id),
        points: (s.points || []).slice(-48).map((p: any) => ({ time: p.time, value: finite(p.value) })),
      }));
    const history = (d?.metrics || [])
      .slice(-48)
      .map((r: any) => ({ time: Date.parse(r.time), cpu: finite(r.cpu), memory: finite(r.memory) }))
      .filter((r: any) => Number.isFinite(r.time));
    const palette = Object.fromEntries(
      ['--theme-surface', '--theme-text', '--theme-muted', '--theme-input', '--theme-icon'].map(key => [
        key,
        styles.getPropertyValue(key).trim(),
      ]),
    );
    send({
      type: 'iclusters.mobile.snapshot',
      version: 1,
      at: Date.now(),
      clusterBase,
      clusterId,
      theme: {
        mode: root.dataset.theme === 'light' ? 'light' : 'dark',
        preset: a.preset,
        accent: hex(a.accent),
        radius: a.borderRadius,
        density: a.density,
        motion: a.animations && !a.reduceMotion && a.smoothTransitions,
        palette,
      },
      routes: routes.filter(path => canAccessPage(path, role)),
      pushProtocol: 1,
      sessionControls: 1,
      history,
      sensors,
      series,
      locale: document.documentElement.lang,
      sampleAt: d?.sampledAt || null,
      values: {
        nodes: o?.inventoryKnown ? o.nodes.length : null,
        online: o?.inventoryKnown ? o.nodes.filter((n: any) => n.status === 'online').length : null,
        vms: o?.inventoryKnown ? o.guests.filter((g: any) => g.type === 'qemu').length : null,
        lxc: o?.inventoryKnown ? o.guests.filter((g: any) => g.type === 'lxc').length : null,
        docker: o?.dockerKnown ? number(o.dockerCount) : null,
        alerts: alerts.error || !alerts.data ? null : number(alerts.data.attentionCount),
        backups: bFresh && o?.backupKnown ? number(o.backupCount) : null,
        cpu: number(o?.cpu),
        memory: number(o?.memory),
        disk: number(o?.disk),
        system: hottest('system'),
        drive: hottest('drive'),
      },
      temperatureHost: host?.name || null,
    });
  };
  useEffect(() => {
    publish();
    const expired = () => {
      generation.current++;
      unavailable.current = true;
      publishedSession.current = '';
      clear();
    };
    const interrupted = () => {
      generation.current++;
      unavailable.current = true;
      clear();
    };
    const theme = () => publish();
    const visible = () => {
      if (document.visibilityState === 'hidden') clear();
      else publish();
    };
    window.addEventListener('iclusters-session-expired', expired);
    window.addEventListener('iclusters-session-unavailable', interrupted);
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('iclusters-appearance', theme);
    const timer = window.setInterval(publish, 15000);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('iclusters-session-expired', expired);
      window.removeEventListener('iclusters-session-unavailable', interrupted);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('iclusters-appearance', theme);
    };
  });
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    const request = async (event: Event) => {
      const d = (event as CustomEvent).detail;
      if (
        unavailable.current ||
        logout.current ||
        !getAccessToken() ||
        !d ||
        typeof d.id !== 'string' ||
        !/^[a-zA-Z0-9-]{1,80}$/.test(d.id) ||
        typeof d.token !== 'string' ||
        !/^(?:Expo|Exponent)PushToken\[[A-Za-z0-9_-]{8,200}\]$/.test(d.token) ||
        !['enable', 'disable', 'test'].includes(d.action)
      )
        return;
      try {
        const result = await api('/mobile/push', {
          method: 'POST',
          body: JSON.stringify({
            token: d.token,
            action: d.action,
            severity: d.severity === 'critical' ? 'critical' : 'warning',
          }),
        });
        if (live)
          send({
            type: 'iclusters.mobile.push.result',
            version: 1,
            id: d.id,
            ok: true,
            enabled: result.enabled === true,
            accepted: result.accepted === true,
          });
      } catch {
        if (live) send({ type: 'iclusters.mobile.push.result', version: 1, id: d.id, ok: false });
      }
    };
    window.addEventListener('iclusters-mobile-push', request);
    return () => {
      live = false;
      window.removeEventListener('iclusters-mobile-push', request);
    };
  }, [signedIn, role]);
  useEffect(() => {
    let mounted = true;
    const reconnect = async () => {
      if (checking.current || logout.current || document.visibilityState === 'hidden') return;
      unavailable.current = true;
      clear();
      const identity = sessionIdentity(getAccessToken()),
        ticket = ++generation.current;
      if (!identity) return;
      checking.current = true;
      try {
        const verified = await api('/auth/me');
        if (
          !mounted ||
          ticket !== generation.current ||
          sessionIdentity(getAccessToken()) !== identity ||
          !verified?.user?.role ||
          verified.user.role === 'none'
        )
          return;
        // Refresh mounted reads only; never resubmit a management action.
        await refreshResources([
          '/auth/me',
          '/dashboard',
          '/backups',
          '/monitoring/temperatures',
          '/header-notifications',
        ]);
        if (mounted && ticket === generation.current && sessionIdentity(getAccessToken()) === identity) {
          publishedSession.current = identity;
          unavailable.current = false;
        }
      } catch {
        /* Remain fail-closed until a verified read succeeds. */
      } finally {
        checking.current = false;
      }
    };
    const requestLogout = async (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (
        logout.current ||
        !detail ||
        typeof detail.id !== 'string' ||
        !/^[a-zA-Z0-9-]{1,80}$/.test(detail.id) ||
        !getAccessToken()
      )
        return;
      logout.current = true;
      generation.current++;
      unavailable.current = true;
      try {
        await api('/account/logout', { method: 'POST', body: '{}' });
        if (detail.forget === true) {
          try {
            localStorage.clear();
            sessionStorage.clear();
          } catch {
            /* The server session is already revoked. */
          }
        }
        // Acknowledgement precedes local token clearing, which unmounts this bridge.
        send({ type: 'iclusters.mobile.logout.result', version: 1, id: detail.id, ok: true });
        clearTokens();
        window.location.assign('/');
      } catch {
        if (mounted) send({ type: 'iclusters.mobile.logout.result', version: 1, id: detail.id, ok: false });
        logout.current = false;
        void reconnect();
      }
    };
    const resume = () => {
      if (unavailable.current) void reconnect();
    };
    const timer = window.setInterval(resume, 15000);
    window.addEventListener('iclusters-mobile-reconnect', reconnect);
    window.addEventListener('online', reconnect);
    window.addEventListener('iclusters-mobile-logout', requestLogout);
    document.addEventListener('visibilitychange', resume);
    return () => {
      mounted = false;
      generation.current++;
      window.clearInterval(timer);
      window.removeEventListener('iclusters-mobile-reconnect', reconnect);
      window.removeEventListener('online', reconnect);
      window.removeEventListener('iclusters-mobile-logout', requestLogout);
      document.removeEventListener('visibilitychange', resume);
    };
  }, []);
  useEffect(() => () => clear(), []);
  return null;
}
