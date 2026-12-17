// @ts-nocheck -- known type errors; remove this line once the file type-checks.
import { connectorUpdateInfo } from './connector-release.js';
// Read-only connection inventory. Never return connector tokens, TLS material or raw configuration.
export function connectionHealth({
  snapshot = {},
  cluster = null,
  direct = null,
  nodes = [],
  refreshing = false,
  configurations = {},
  now = Date.now(),
} = {}) {
  const services = snapshot.services || [],
    rows = [];
  const current = value => {
    const at = Date.parse(value);
    return Number.isFinite(at) && at <= now + 60000 && now - at <= 180000;
  };
  const state = s =>
    !current(s?.sampledAt || snapshot.sampledAt)
      ? 'unverified'
      : s?.status === 'reachable'
        ? 'online'
        : s?.status === 'partial'
          ? 'attention'
          : s?.status === 'error'
            ? 'offline'
            : 'unverified';
  const issue = (code, title, detail) => ({ code, title, detail });
  const providerIssues = s =>
    s && ['error', 'partial'].includes(s.status)
      ? [
          issue(
            s.provider === 'docker' ? 'docker' : s.provider === 'proxmox' ? 'proxmox' : 'provider',
            s.status === 'partial' ? 'Incomplete measurements' : 'Connection check failed',
            s.error || 'Check the provider connection and permissions.',
          ),
        ]
      : [];
  if (cluster) {
    const s = services.find(s => s.provider === 'proxmox'),
      limitations = snapshot.proxmox?.guestInventory?.limitations || [];
    rows.push({
      id: 'proxmox',
      kind: 'proxmox',
      provider: 'proxmox',
      name: cluster.name || 'Proxmox API',
      method: 'Proxmox API',
      endpoint: `https://${cluster.host}:${cluster.port}`,
      status: state(s),
      checkedAt: s?.sampledAt || snapshot.sampledAt || null,
      source: cluster.source,
      manage: '/proxmox',
      summary: `${snapshot.proxmox?.nodes?.length ?? '—'} nodes · ${snapshot.proxmox?.vms?.length ?? '—'} VMs · ${snapshot.proxmox?.lxc?.length ?? '—'} CTs`,
      issues: [
        ...providerIssues(s),
        ...limitations
          .filter(detail => !/running in the background/i.test(detail))
          .map(detail =>
            issue(
              /HTTP (401|403)|permission check failed/i.test(detail) ? 'guest-permission' : 'guest-agent',
              'Guest discovery needs attention',
              detail,
            ),
          ),
      ],
    });
  }
  if (direct) {
    const s = services.find(
      s => s.id === 'docker' || (s.provider === 'docker' && !s.hostId && s.id !== 'docker-fleet'),
    );
    rows.push({
      id: 'direct',
      kind: 'docker',
      provider: 'docker',
      name: 'Direct Docker API',
      method: 'Advanced · Docker HTTPS API',
      endpoint: direct.url,
      status: state(s),
      checkedAt: s?.sampledAt || snapshot.sampledAt || null,
      source: direct.source,
      manage: '/docker',
      summary: 'Direct Engine connection',
      issues: providerIssues(s),
    });
  }
  for (const n of nodes) {
    const baseIssues = [];
    if (!n.online)
      baseIssues.push(
        issue('offline', 'Connector offline', 'Check the connector service and its HTTPS connection to i-Clusters.'),
      );
    const update = n.update || connectorUpdateInfo(n);
    if (update.available)
      baseIssues.push(
        issue(
          'connector-update',
          'Connector update available',
          `Update ${n.hostname || n.name} to the connector bundled with i-Clusters (protocol ${update.version}).`,
        ),
      );
    const own = n.hosts?.find(h => h.id === 'node'),
      isDocker = n.kind === 'docker',
      id = isDocker ? n.id + ':node' : n.id;
    rows.push({
      id,
      agentId: n.id,
      kind: isDocker ? 'docker' : 'proxmox',
      provider: isDocker ? 'docker' : 'proxmox',
      name: n.name,
      method: isDocker ? 'Paired Docker host' : 'Paired Proxmox node',
      endpoint: n.hostname || n.name,
      status: !n.online ? 'offline' : isDocker && !own?.online ? 'attention' : 'online',
      checkedAt: n.lastSeen,
      version: n.version,
      update,
      manage: '/docker',
      summary: `${(n.hosts || []).filter(h => h.online).length} available Docker hosts`,
      issues: [
        ...baseIssues,
        ...(isDocker && !own?.online
          ? [issue('docker', 'Docker is not ready', own?.error || 'The connector is online but Docker is unavailable.')]
          : []),
      ],
      verifyHost: isDocker && own?.online ? id : null,
    });
    for (const h of n.hosts || []) {
      if (h.id === 'node') continue;
      const hostId = n.id + ':' + h.id,
        s = snapshot.dockerFleet?.hosts?.find(s => s.id === hostId),
        online = n.online && h.online;
      rows.push({
        id: hostId,
        agentId: n.id,
        kind: 'docker',
        provider: 'docker',
        name: h.name,
        method: `Through paired node · ${n.name}`,
        endpoint: n.hostname || n.name,
        status: !n.online ? 'offline' : online ? (s ? state(s) : 'unverified') : 'attention',
        checkedAt: s?.sampledAt || n.lastSeen,
        version: n.version,
        update,
        manage: '/docker',
        summary: h.id,
        verifyHost: online ? hostId : null,
        setupAvailable:
          n.online && !h.online && (h.setup || h.status === 'guest_access_required' || h.id.startsWith('qemu/')),
        issues: [
          ...baseIssues,
          ...(!h.online
            ? [
                issue(
                  h.status === 'guest_access_required' ? 'guest-agent' : 'docker',
                  'Guest setup needs attention',
                  h.error || 'Check the guest power state, guest access and Docker service.',
                ),
              ]
            : []),
          ...(s && ['error', 'partial'].includes(s.status)
            ? [
                issue(
                  'docker',
                  s.status === 'partial' ? 'Statistics unavailable' : 'Docker inventory unavailable',
                  s.error || 'Check this Docker host.',
                ),
              ]
            : []),
        ],
      });
    }
  }
  for (const provider of ['truenas']) {
    const s = services.find(s => s.provider === provider && s.status !== 'not-configured');
    if (!s) continue;
    rows.push({
      id: provider,
      kind: 'other',
      provider,
      name: { truenas: 'TrueNAS' }[provider],
      method: configurations[provider]?.source === 'saved' ? 'Saved integration' : 'Server-configured integration',
      endpoint: configurations[provider]?.endpoint || 'Configured on i-Clusters server',
      status: state(s),
      checkedAt: s?.sampledAt || snapshot.sampledAt || null,
      source: configurations[provider]?.source || 'environment',
      manage: { truenas: '/storage' }[provider],
      summary: 'Read-only health from the monitoring scan',
      issues: providerIssues(s),
    });
  }
  const counts = {
    total: rows.length,
    online: rows.filter(r => r.status === 'online').length,
    offline: rows.filter(r => r.status === 'offline').length,
    unverified: rows.filter(r => r.status === 'unverified').length,
    attention: rows.filter(r => r.status === 'attention' || r.issues.length).length,
  };
  return {
    sampledAt: new Date().toISOString(),
    refreshing: refreshing || !!snapshot.refreshing,
    connections: rows,
    counts,
    writesPerformed: false,
  };
}
