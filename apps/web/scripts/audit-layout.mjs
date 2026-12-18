import { mkdirSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createHash, X509Certificate } from 'node:crypto';
/** Read-only browser audit using fixture APIs. Install Playwright + Chromium to run:
 * node scripts/audit-layout.mjs
 * PLAYWRIGHT_MODULE and CHROMIUM_EXECUTABLE may point to an existing test runtime.
 */
import assert from 'node:assert/strict';
import { createServer, preview } from 'vite';
const auditLocale = process.env.LAYOUT_LOCALE || 'en-GB',
  code = auditLocale.split('-')[0],
  pack =
    code === 'en'
      ? {}
      : JSON.parse(readFileSync(new URL('../src/i18n/packs/' + code + '.json', import.meta.url), 'utf8')),
  copy = value => pack[value] || value;
const languageChoices = [
  ['fr-FR', 'FR', 'Français', 'i-Clusters Tableau de bord'],
  ['es-ES', 'ES', 'Español', 'i-Clusters Panel'],
  ['de-DE', 'DE', 'Deutsch', 'i-Clusters Dashboard'],
  ['pt-PT', 'PT', 'Português', 'i-Clusters Painel'],
  ['en-GB', 'EN', 'English', 'i-Clusters Dashboard'],
];
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
const browserTools = process.env.ICLUSTERS_BROWSER_TOOLS;
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE ||
    (browserTools ? pathToFileURL(path.join(browserTools, 'playwright-core/index.mjs')).href : 'playwright')
);
const browserExecutable =
  process.env.CHROMIUM_EXECUTABLE ||
  (browserTools
    ? await (
        await import(pathToFileURL(path.join(browserTools, '@sparticuz/chromium/build/index.js')).href)
      ).default.executablePath()
    : undefined);
const root = fileURLToPath(new URL('../', import.meta.url));
const now = new Date().toISOString();
const guests = Array.from({ length: 8 }, (_, i) => ({
  id: 100 + i,
  vmid: 100 + i,
  name: ['Control-VM', 'HomeCloud', 'Mssql-Server', 'my-app-App'][i % 4],
  node: 'node01',
  type: i === 7 ? 'lxc' : 'qemu',
  status: 'running',
  cpu: i + 1,
  memory: 1024 ** 3,
  memoryMax: 4 * 1024 ** 3,
  disk: 10 * 1024 ** 3,
  diskMax: 32 * 1024 ** 3,
  memoryPercent: 25,
  diskPercent: i === 0 ? null : 31,
  uptime: 50000,
}));
const nodes = [
  {
    id: 'node01',
    name: 'node01',
    node: 'node01',
    status: 'online',
    cpu: 5,
    memoryPercent: 71,
    uptime: 100000,
    ip: '192.0.2.10',
  },
];
const sample = {
  sampledAt: now,
  nodes,
  hosts: nodes,
  guests,
  vms: guests.filter(g => g.type === 'qemu'),
  lxc: guests.filter(g => g.type === 'lxc'),
  host: { hostname: 'control-vm', version: '27.0.0', memory: 4 * 1024 ** 3 },
  cluster: { name: 'Homelab', url: 'https://192.0.2.10:8006' },
  storage: [{ id: 'local', name: 'local', node: 'node01', status: 'online', usage: 28 }],
  resources: guests,
  services: [
    { name: 'Proxmox', provider: 'proxmox', status: 'reachable' },
    { name: 'Docker', provider: 'docker', status: 'reachable' },
  ],
  metrics: Array.from({ length: 24 }, (_, i) => ({
    time: new Date(Date.now() - (23 - i) * 3600000).toISOString(),
    cpu: 5 + (i % 4),
    memory: 71,
    nodes: [{ name: 'node01', cpu: 5 + (i % 4), memory: 71 }],
  })),
  containers: [
    {
      id: 'c1',
      name: 'zabbix-postgres',
      image: 'postgres:16',
      status: 'running',
      cpu: 2,
      memory: 128 * 1024 ** 2,
      ports: [],
      networks: [],
    },
  ],
  images: [{ id: 'image1', tags: ['postgres:16'], size: 1024 ** 3 }],
  ...Object.fromEntries(
    [
      'errors',
      'alerts',
      'networks',
      'volumes',
      'pools',
      'datasets',
      'disks',
      'shares',
      'interfaces',
      'devices',
      'routes',
      'dns',
      'rules',
      'history',
      'jobs',
      'points',
      'tasks',
      'logs',
      'users',
      'connections',
      'notifications',
      'destinations',
      'schedules',
      'policies',
    ].map(k => [k, []]),
  ),
};
const popupPools = ['node01', 'node02'].map((node, index) => ({
  id: node + '/backup-ssd',
  name: 'backup-ssd',
  provider: 'proxmox',
  node,
  type: 'dir',
  status: 'online',
  applicable: true,
  capacity: (index + 1) * 1024 ** 4,
  used: 100 * 1024 ** 3,
  available: (index + 1) * 1024 ** 4 - 100 * 1024 ** 3,
  usage: 10,
  path: '/mnt/pve/backup-ssd',
  content: ['backup'],
}));
const popupVolumes = [
  {
    id: 'vm-volume',
    resourceId: 'local-lvm:vm-103-disk-0',
    name: 'local-lvm:vm-103-disk-0',
    node: 'node01',
    vmid: 103,
    provider: 'proxmox',
    type: 'VM Volume',
    pool: 'local-lvm',
    size: 150 * 1024 ** 3,
    editable: true,
  },
  {
    id: 'dataset',
    resourceId: 'tank/data',
    name: 'tank/data',
    provider: 'truenas',
    type: 'Dataset',
    pool: 'tank',
    mountpoint: '/mnt/tank/data',
    editable: true,
  },
];
function fixture(path) {
  if (process.env.LAYOUT_STORAGE_POPUPS) {
    if (path === '/storage')
      return {
        ...sample,
        pools: popupPools,
        summary: {
          pools: 2,
          online: 2,
          capacity: 3 * 1024 ** 4,
          distribution: popupPools.map(row => ({ ...row, key: row.provider + ':' + row.id })),
        },
      };
    if (path === '/storage/disks')
      return {
        ...sample,
        resources: ['node01', 'node02'].map((node, index) => ({
          id: node + '/sda',
          name: '/dev/sda',
          node,
          provider: 'proxmox',
          type: 'ssd',
          size: 1024 ** 4,
          health: 'PASSED',
          model: 'Fixture disk ' + node,
          serial: 'serial-' + node,
          wearout: 87,
          gpt: true,
        })),
      };
    if (path.includes('/smart'))
      return {
        report: { health: 'PASSED', attributes: [], text: 'Read-only fixture S.M.A.R.T. report' },
        sampledAt: now,
      };
    if (path === '/storage/datasets') return { ...sample, resources: popupVolumes, truenasEnabled: true };
  }

  if (path === '/tasks')
    return {
      truenas: [],
      proxmox: [
        {
          upid: 'fixture',
          node: 'node01',
          type: 'qmstart',
          id: 101,
          starttime: Math.floor(Date.now() / 1000),
          status: 'OK',
        },
      ],
      providerInventory: { proxmox: { complete: true }, truenas: { configured: false } },
    };
  if (path === '/monitoring/temperatures/alerts') return { enabled: false, system: 85, drive: 65, overrides: [] };
  if (path === '/monitoring/temperatures' || path === '/operations/power') {
    const time = Date.parse(now);
    const series = (path === '/operations/power' ? ['power'] : ['system', 'drive']).map((kind, index) => ({
      kind,
      id: kind,
      label: index ? 'SSD 1' : 'CPU package',
      latest: 42 + index,
      minimum: 40,
      maximum: 45,
      lastSeen: time,
      points: [
        { time: time - 180000, value: 41, minimum: 40, maximum: 42 },
        { time: time - 120000, value: null, minimum: null, maximum: null },
        { time: time - 60000, value: 42 + index, minimum: 41, maximum: 45 },
      ],
    }));
    return {
      enabled: true,
      host: 'thermal-node',
      hosts: [{ id: 'thermal-node', name: 'Fixture host', online: true, version: 11 }],
      sensors: [
        ...series,
        ...Array.from({ length: 32 }, (_, i) => ({
          id: String(i).padStart(64, '0'),
          kind: 'system',
          label: 'Core ' + i,
          latest: null,
        })),
      ],
      series,
      generatedAt: now,
    };
  }
  if (path === '/monitoring/performance')
    return {
      sources: [{ id: 'cluster', type: 'cluster', name: 'Cluster overview' }],
      selected: { id: 'cluster', type: 'cluster', name: 'Cluster overview' },
      series:
        process.env.LAYOUT_CHART_HISTORY === 'empty'
          ? []
          : sample.metrics.map(m => ({ time: Date.parse(m.time), cpu: m.cpu, memoryPercent: m.memory })),
      pools: [],
    };
  if (path === '/dashboard' && process.env.LAYOUT_CHART_HISTORY)
    return { ...sample, metrics: process.env.LAYOUT_CHART_HISTORY === 'empty' ? [] : sample.metrics.slice(-1) };
  if (process.env.LAYOUT_HOST_CARDS && path === '/connections/health')
    return {
      connections: [
        {
          id: 'proxmox',
          kind: 'proxmox',
          provider: 'proxmox',
          name: 'Fixture cluster',
          method: 'Proxmox API',
          endpoint: 'https://192.0.2.10:8006',
          source: 'saved',
          status: 'online',
          checkedAt: now,
        },
        ...['engine', 'build', 'services'].map(id => ({
          id: id + ':node',
          agentId: id,
          kind: 'docker',
          provider: 'docker',
          name: id,
          method: 'Paired Docker host',
          endpoint: id,
          status: 'online',
          checkedAt: now,
        })),
      ],
    };
  if (process.env.LAYOUT_HOST_CARDS && path === '/connections/proxmox/guests')
    return {
      guests: [
        { id: '100', node: 'node01', name: 'Fixture guest with a long name', status: 'connected', detail: 'Debian' },
        {
          id: '200',
          node: 'node02',
          name: 'Guest requiring setup',
          status: 'disabled',
          detail: 'Guest-agent access is disabled in this VM’s Proxmox options.',
        },
      ],
    };
  if (path === '/auth/setup') return { registrationOpen: false };
  if (process.env.LAYOUT_PROXMOX_SAVE && path === '/connections/proxmox') return { cluster: null };
  if (path === '/account/profile-picture/owner')
    return {
      image:
        'data:image/png;base64,' +
        readFileSync(pathToFileURL(root + 'public/assets/iclusters-192.png')).toString('base64'),
    };
  if (path === '/auth/me')
    return {
      user: {
        ...(process.env.LAYOUT_CHECK_LANGUAGES ? { profile: { pictureVersion: 'fixture' } } : {}),
        id: 'owner',
        name: 'Layout Review',
        role: process.env.LAYOUT_ROLE || 'owner',
      },
    };
  if (path === '/header-notifications')
    return {
      attentionCount: 1,
      updateCount: 1,
      criticalCount: 0,
      attention: [
        {
          id: 'update',
          kind: 'update',
          title: 'Docker image update available',
          message: 'control-vm / zabbix-postgres · postgres:16 has a new registry image',
          severity: 'info',
          link: '/docker?tab=Updates',
        },
      ],
    };
  if (path === '/proxmox/tasks')
    return {
      tasks: [
        {
          upid: 'UPID:node01:00000001:00000001:00000001:aptupdate::root@pam:',
          node: 'node01',
          type: 'aptupdate',
          status: 'OK',
          starttime: Math.floor(Date.now() / 1000) - 80,
          endtime: Math.floor(Date.now() / 1000) - 72,
        },
      ],
    };
  if (path === '/docker/updates') return { rows: [], settings: { enabled: true, intervalHours: 6 } };
  if (path === '/audit')
    return {
      ...sample,
      logins: [],
      summary: Object.fromEntries(
        ['total', 'signin', 'security', 'infrastructure'].map(key => [key, { current: 0, previous: 0 }]),
      ),
    };
  if (path === '/users/owner/permissions') {
    const keys = ['cluster', 'vm', 'containers', 'network', 'backups', 'users', 'audit', 'settings'].flatMap(area =>
      ['view', 'create', 'edit', 'delete', 'manage'].map(action => area + '.' + action),
    );
    return {
      role: 'owner',
      keys,
      ceiling: keys,
      scopeCeiling: keys,
      templateCeiling: keys,
      editable: false,
      revision: 0,
      templates: [],
      changes: [],
      next: null,
    };
  }
  if (path === '/account/sessions') return { sessions: [] };
  if (path === '/account/security') return { mfaEnabled: false, recoveryCodesRemaining: 0 };
  if (path === '/security')
    return {
      password: { minimumCharacters: 12, maximumBytes: 72 },
      roles: ['owner', 'admin', 'operator', 'viewer'],
      twoFactor: true,
    };
  if (path === '/storage/shares')
    return {
      ...sample,
      resources: [
        {
          id: 'share-1',
          resourceId: '1',
          name: 'Backups',
          protocol: 'SMB',
          provider: 'truenas',
          path: '/mnt/pool/backups',
          enabled: true,
        },
      ],
    };
  if (path === '/storage/disks')
    return {
      ...sample,
      resources: [
        {
          id: 'disk-1',
          name: '/dev/sda',
          provider: 'proxmox',
          node: 'node01',
          type: 'ssd',
          size: 100 * 1024 ** 3,
          health: 'PASSED',
        },
      ],
    };
  if (path === '/storage/performance')
    return { ...sample, sources: [], series: [], pools: [], datasetIO: [], shareThroughput: [] };
  if (path === '/updates')
    return process.env.LAYOUT_UPDATE_NOTICE || process.env.LAYOUT_CLUSTER_SWITCH
      ? {
          configured: true,
          enabled: process.env.LAYOUT_UPDATE_NOTICE !== 'stale',
          available: true,
          current: 'fixture-old-release',
          latest: 'fixture-new-release',
          changes: ['Fix SSH popup layout'],
          state: process.env.LAYOUT_UPDATE_NOTICE === 'stale' ? 'unavailable' : 'ready',
          message:
            process.env.LAYOUT_UPDATE_NOTICE === 'stale'
              ? 'The updater has not reported a recent check.'
              : 'A new update is available.',
        }
      : { enabled: false, available: false };
  if (process.env.LAYOUT_STORAGE_CLEANUP && path === '/storage')
    return {
      ...sample,
      pools: [
        { id: 'node01/local', name: 'local', node: 'node01', provider: 'proxmox', status: 'online', applicable: true },
        {
          id: 'node01/media-storage',
          name: 'media-storage',
          node: 'node01',
          provider: 'proxmox',
          status: 'not-assigned',
          applicable: false,
        },
      ],
      summary: { pools: 1 },
      providerInventory: { truenas: { configured: false } },
    };
  if (
    (process.env.LAYOUT_STORAGE_CLEANUP || process.env.LAYOUT_CONNECTION_CHOICES) &&
    path === '/configuration/truenas'
  )
    return {
      id: 'truenas',
      name: 'TrueNAS',
      fields: [
        { key: 'TRUENAS_URL', label: 'HTTPS endpoint', type: 'url', required: true, value: '', hasValue: false },
        { key: 'TRUENAS_API_KEY', label: 'API key', type: 'password', required: true, value: '', hasValue: false },
      ],
    };
  if (path === '/settings')
    return {
      settings: { refresh: 30, siteName: 'i-Clusters' },
      system: {},
      security: {},
      notifications: {},
      connections: [],
    };
  // Storage inventory reports node names; task and cluster inventories report node objects.
  if (path === '/proxmox/storage')
    return {
      ...sample,
      nodes: nodes.map(node => node.node),
      resources: [],
      coverage: {
        complete: true,
        expectedNodes: nodes.map(node => node.node),
        readNodes: nodes.map(node => node.node),
      },
    };
  if (path === '/backups') return { ...sample, archiveInventory: { configured: true, complete: true } };
  if (path === '/proxmox/storage/configuration')
    return {
      resources: [
        { id: 'local', type: 'dir', enabled: true, shared: false, path: '/var/lib/vz', content: ['iso', 'vztmpl'] },
        {
          id: 'local-lvm',
          type: 'lvmthin',
          enabled: true,
          shared: null,
          vgname: 'pve',
          thinpool: 'data',
          content: ['images', 'rootdir'],
        },
        {
          id: 'backup-ssd',
          type: 'dir',
          enabled: true,
          shared: true,
          path: '/mnt/pve/backup-ssd',
          content: ['backup'],
          nodes: ['node01'],
        },
      ],
      sampledAt: new Date().toISOString(),
    };
  if (path === '/docker/hosts') return { hosts: [{ id: 'docker-fixture', name: 'control-vm', online: true }] };
  if (path === '/users')
    return {
      users: [{ id: 'owner', name: 'Layout Review', email: 'review@example.test', role: 'owner', status: 'active' }],
    };
  if (path === '/ssh/connections')
    return process.env.LAYOUT_REMOTE_PANELS
      ? { 'vm:node01:100': { host: '192.0.2.100', port: 22, username: 'fixture', hasPassword: true } }
      : {};
  if (path === '/ssh/fingerprint') return { host: '192.0.2.100', fingerprint: 'SHA256:' + 'a'.repeat(43) };
  return sample;
}
const checkActionRows = process.env.LAYOUT_CHECK_ACTION_ROWS === '1' || process.env.LAYOUT_CHECK_TYPOGRAPHY === '1';
function actionLayoutIssues(root) {
  const issues = new Set(),
    rows = '[class$="-actions"],[class*="-actions "],.action-row,.schedule-quick,.vm-create-footer,.ssh-dialog-footer';
  const visible = e =>
    e.getClientRects().length &&
    e.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true }) &&
    !e.closest('details:not([open])');
  const sameLine = (controls, name) => {
    const boxes = controls.filter(visible).map(el => el.getBoundingClientRect());
    if (boxes.length > 1 && Math.max(...boxes.map(r => r.top)) >= Math.min(...boxes.map(r => r.bottom)) - 1)
      issues.add(
        'Split controls: ' +
          name +
          ' / ' +
          controls
            .filter(visible)
            .map(e => e.getAttribute('aria-label') || e.textContent.trim())
            .join(', '),
      );
  };
  for (const cell of root.querySelectorAll('tbody td'))
    sameLine(
      [...cell.querySelectorAll('button,a.btn')].filter(e => e.closest('td') === cell),
      cell.closest('table').className + ' cell',
    );
  for (const group of root.querySelectorAll(rows)) {
    if (group.matches('.top-actions')) continue;
    const controls = [...group.querySelectorAll('button,a.btn,select')].filter(
      e =>
        e.closest(rows) === group &&
        !e.closest('[role="menu"]') &&
        (!e.closest('[role="dialog"]') || e.closest('[role="dialog"]') === root),
    );
    if (group.matches('.general-settings-grid .system-maintenance-actions')) {
      // Maintenance is deliberately a vertical list inside a settings card.
      const boxes = controls.filter(visible).map(el => el.getBoundingClientRect()),
        bounds = group.getBoundingClientRect();
      if (group.scrollWidth > group.clientWidth + 1) issues.add('Maintenance controls overflow their card');
      for (let index = 0; index < boxes.length; index++) {
        const box = boxes[index],
          previous = boxes[index - 1];
        if (
          box.left < bounds.left - 1 ||
          box.right > bounds.right + 1 ||
          box.top < bounds.top - 1 ||
          box.bottom > bounds.bottom + 1
        )
          issues.add('Maintenance control leaves its group');
        if (
          previous &&
          (box.top < previous.bottom ||
            Math.abs(box.left - previous.left) > 1 ||
            Math.abs(box.width - previous.width) > 1)
        )
          issues.add('Maintenance controls must form an aligned vertical list');
      }
    } else sameLine(controls, group.className);
  }
  const dockerBar = root.querySelector('.docker-command-bar');
  if (dockerBar) {
    const controls = [...dockerBar.querySelectorAll('select,button,a.btn,label.event-live')];
    sameLine(controls, 'Docker host and tab actions');
    const visibleRefresh = [...root.querySelectorAll('button.refresh-button')]
      .filter(visible)
      .filter(b => /^refresh(?: docker)?$/i.test(b.textContent.trim()));
    if (visibleRefresh.length > 1) issues.add('Duplicate Docker refresh controls');
    if (dockerBar.scrollWidth > dockerBar.clientWidth + 1 && getComputedStyle(dockerBar).overflowX !== 'auto')
      issues.add('Docker commands cannot scroll');
  }
  for (const badge of root.querySelectorAll('.badge')) {
    if (!visible(badge)) continue;
    const range = document.createRange();
    range.selectNodeContents(badge);
    if (
      new Set([...range.getClientRects()].filter(r => r.width && r.height).map(r => Math.round(r.top))).size > 1 &&
      badge.children.length === 0
    )
      issues.add('Wrapped badge: ' + badge.textContent);
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode,
      parent = node.parentElement;
    if (
      !parent ||
      !visible(parent) ||
      parent.closest('svg,script,style,pre,code,textarea,select,[translate="no"],[aria-hidden="true"]')
    )
      continue;
    for (const match of node.textContent.matchAll(/(?:^|\s)(\p{L}{2,28})(?=[\s.,:;!?)]|$)/gu)) {
      const start = match.index + match[0].length - match[1].length;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + match[1].length);
      if (new Set([...range.getClientRects()].filter(r => r.width && r.height).map(r => Math.round(r.top))).size > 1)
        issues.add(
          'Split word ' +
            match[1] +
            ' in ' +
            parent.tagName +
            ' ' +
            [
              parent,
              parent.parentElement,
              parent.parentElement?.parentElement,
              parent.parentElement?.parentElement?.parentElement,
            ]
              .map(e => e?.className)
              .join('/'),
        );
    }
  }
  return [...issues];
}

const routes = [
  '/',
  '/account',
  '/proxmox',
  '/docker',
  '/storage',
  '/network',
  '/backups',
  '/monitoring',
  '/alerts',
  '/users',
  '/settings',
  '/tools/sftp',
  '/tools/shell',
];
for (const [page, tabs] of Object.entries({
  proxmox: ['Overview', 'Nodes', 'Virtual Machines', 'LXC Containers', 'Storage', 'Networks', 'Tasks & Logs'],
  docker: ['Images', 'Volumes', 'Compose Stacks', 'Events', 'Updates'],
  storage: ['Configuration', 'Disks', 'Datasets / Volumes', 'Snapshots', 'Shares'],
  network: ['Interfaces', 'Devices', 'Routing', 'DNS', 'Docker Networks'],
  backups: ['Backup Archives', 'Restore Points', 'Schedules', 'Retention Policies', 'Destinations', 'Reports'],
  monitoring: ['Performance Reports', 'Network Traffic', 'Backup Trends', 'Temperatures'],
  alerts: ['Alert History', 'Alert Rules'],
  users: ['Audit Logs'],
  settings: ['General', 'Connections', 'Integrations', 'Appearance', 'About'],
}))
  for (const tab of tabs) routes.push(`/${page}?tab=${encodeURIComponent(tab)}`);
for (const section of ['Security', 'Roles & Permissions', 'Activity'])
  routes.push('/account?section=' + encodeURIComponent(section));
routes.push('/settings?tab=System#provider-compatibility');
for (const section of ['connected', 'setup', 'notifications', 'remote'])
  routes.push(`/settings?tab=Connections&section=${section}`);
const selectedRoutes = process.env.LAYOUT_ROUTES?.split(',') || routes;
const widths = (process.env.LAYOUT_WIDTHS || '1280,768,390').split(',').map(Number);
const checkRefresh = process.env.LAYOUT_CHECK_REFRESH === '1';
let readCount = 0,
  refreshControls = 0;
const tls = process.env.LAYOUT_HTTPS_CERT
  ? { https: { key: readFileSync(process.env.LAYOUT_HTTPS_KEY), cert: readFileSync(process.env.LAYOUT_HTTPS_CERT) } }
  : {};
// Chromium fetches the service worker in a separate request. Trust only the fixture key.
const certArgs = tls.https
  ? [
      '--ignore-certificate-errors-spki-list=' +
        createHash('sha256')
          .update(new X509Certificate(tls.https.cert).publicKey.export({ type: 'spki', format: 'der' }))
          .digest('base64'),
    ]
  : [];
const listen = { host: '127.0.0.1', port: 0, ...tls };
const failures = [],
  server = await (process.env.LAYOUT_PRODUCTION === '1'
    ? preview({ root, preview: listen })
    : createServer({ root, server: listen }));
let restartPower = 'running',
  restartVerified = false,
  restartRecord = null,
  allowRestartCompletion = false,
  restartWrites = [];
const officeId = 'aaaa0000-0000-4000-8000-000000000001';
let updateWrites = 0;
let deliveryPrefs = {
  enabled: true,
  minimumSeverity: 'info',
  channels: { discord: true, telegram: true, email: true },
  notifyResolved: true,
};
let browser,
  clusterSaves = 0,
  clusterTests = 0;
try {
  if (server.listen) await server.listen();
  const base = server.resolvedUrls.local[0];
  browser = await chromium.launch({
    headless: true,
    ...(browserExecutable ? { executablePath: browserExecutable } : {}),
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      ...certArgs,
      ...(browserTools ? ['--no-zygote', '--single-process'] : []),
    ],
  });
  const context = await browser.newContext({ ignoreHTTPSErrors: !!process.env.LAYOUT_HTTPS_CERT });
  const page = await context.newPage();
  await page.addInitScript(locale => {
    if (!localStorage.getItem('iclusters_language')) localStorage.setItem('iclusters_language', locale);
    if (!sessionStorage.getItem('language-login-audit'))
      localStorage.setItem('iclusters_access_token', 'layout-fixture');
    localStorage.setItem('iclusters_last_activity', String(Date.now()));
  }, auditLocale);
  await page.addInitScript(
    ({ theme, preset }) => {
      if (theme) localStorage.setItem('iclusters_appearance', JSON.stringify({ theme, preset }));
    },
    { theme: process.env.LAYOUT_THEME || '', preset: process.env.LAYOUT_PRESET || 'midnight-cyan' },
  );
  let guestKey;
  await page.context().route('**/api/**', async route => {
    readCount++;
    if (checkRefresh) await new Promise(resolve => setTimeout(resolve, 150));
    const path = new URL(route.request().url()).pathname.replace('/api', '');
    if (process.env.LAYOUT_CLUSTER_SWITCH) {
      if (path === '/cluster-profiles')
        return route.fulfill({
          json: {
            clusters: [
              { id: 'default', name: 'Homelab', configured: true, status: 'online', endpoint: 'home.example:8006' },
              {
                id: officeId,
                name: 'Office Cluster',
                configured: true,
                status: 'offline',
                endpoint: 'office.example:8006',
              },
            ],
          },
        });
      if (path.startsWith('/cluster-profiles/' + officeId + '/api/')) {
        const local = path.slice(('/cluster-profiles/' + officeId + '/api').length);
        assert.equal(route.request().method(), 'GET', 'Switching clusters only reads the selected environment');
        assert.ok(!['/users', '/auth/me', '/cluster-profiles'].includes(local), 'Account routes stay global');
        const result = fixture(local);
        return route.fulfill({
          json:
            local === '/proxmox'
              ? { ...result, cluster: { name: 'Office Cluster', url: 'https://office.example:8006' } }
              : result,
        });
      }
    }
    if (process.env.LAYOUT_GUEST_RESTART) {
      if (path === '/connections/proxmox/guests')
        return route.fulfill({
          json: {
            guests: [
              { id: '100', node: 'node01', name: 'Control-VM', status: restartVerified ? 'connected' : 'disabled' },
            ],
          },
        });
      if (path === '/node-agents/guest/agent')
        return route.fulfill({
          json: {
            result: {
              requiresPowerCycle: true,
              agentVerified: false,
              message: 'Setup installed. Shutdown and start required.',
            },
          },
        });
      if (path === '/proxmox/vm/node01/100/details') {
        const view = new URL(route.request().url()).searchParams.get('view');
        return route.fulfill({
          json: view === 'agent' ? { os: { result: { name: 'Debian' } } } : { status: { status: restartPower } },
        });
      }
      if (path === '/maintenance/restarts')
        return route.fulfill({ json: { cluster: 'fixture-cluster', restarts: restartRecord ? [restartRecord] : [] } });
      if (restartRecord && path === '/maintenance/restarts/' + restartRecord.id) {
        if (allowRestartCompletion && restartRecord.phase === 'monitoring') {
          restartRecord = {
            ...restartRecord,
            phase: 'complete',
            power: 'running',
            updated_at: new Date().toISOString(),
          };
          restartPower = 'running';
          restartVerified = true;
        }
        return route.fulfill({ json: restartRecord });
      }
      if (restartRecord && path === '/maintenance/restarts/' + restartRecord.id + '/history')
        return route.fulfill({
          json: {
            restart: restartRecord,
            tasks: [],
            nodes: [{ node: 'node01' }],
            errors: [],
            truncated: [],
            coverage: { complete: true },
          },
        });
      if (path.startsWith('/tasks/node01/'))
        return route.fulfill({
          json: path.endsWith('/log')
            ? { logs: [{ n: 1, t: 'fixture restart log' }] }
            : { status: 'stopped', exitstatus: 'OK' },
        });
      if (path.startsWith('/actions/proxmox/')) {
        const operation = path.split('/').at(-1),
          m = route.request().postDataJSON().maintenance;
        if (!route.request().headers()['x-iclusters-ssh-grant'])
          return route.fulfill({
            status: operation === 'start' ? 428 : 409,
            json: { confirmationPhrase: 'CONFIRM FIXTURE RESTART', sshTarget: 'node:node01' },
          });
        if (operation === 'start') {
          assert.equal(m.previousTask, restartRecord.task);
          assert.equal(restartRecord.phase, 'recoverable');
        } else assert.equal(operation, 'reboot');
        restartWrites.push(operation);
        restartPower = 'stopped';
        restartRecord = {
          id: m.id,
          node: 'node01',
          kind: path.split('/')[3],
          guest: path.split('/')[4],
          name: m.name,
          reason: m.reason,
          phase: 'monitoring',
          power: 'stopped',
          operation,
          task: operation + '-fixture-task',
          started_at: restartRecord?.started_at || new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        return route.fulfill({ json: { result: { task: restartRecord.task, restart: restartRecord } } });
      }
      if (path === '/ssh/connect') return route.fulfill({ json: { token: 'fixture-approval' } });
    }
    if (process.env.LAYOUT_UPDATE_NOTICE && path === '/updates' && route.request().method() === 'POST') {
      updateWrites++;
      return route.fulfill({ json: { ok: true, state: 'queued' } });
    }
    if (process.env.LAYOUT_CONNECTION_CHOICES) {
      if (path === '/ssh/keys') {
        if (route.request().method() === 'GET') return route.fulfill({ json: { keys: guestKey ? [guestKey] : [] } });
        const input = route.request().postDataJSON();
        assert.equal(input.action, 'prepare');
        guestKey = {
          ...input,
          createdAt: now,
          status: 'pending',
          revision: 'test',
          publicKey: 'ssh-ed25519 ' + 'A'.repeat(70) + ' iclusters-fixture',
          keyFingerprint: 'SHA256:' + 'b'.repeat(43),
        };
        return route.fulfill({ json: guestKey });
      }
      if (path === '/notifications')
        return route.fulfill({
          json: {
            channels: ['discord'],
            history: [{ id: 'sample', channel: 'discord', event: 'test', sentAt: now, createdAt: now }],
            preferences: deliveryPrefs,
          },
        });
      if (path === '/notifications/preferences' && route.request().method() === 'PUT') {
        deliveryPrefs = route.request().postDataJSON();
        return route.fulfill({ json: { result: deliveryPrefs } });
      }
      if (path === '/node-agents/pairing-targets') {
        const kind = new URL(route.request().url()).searchParams.get('kind');
        return route.fulfill({
          json: {
            targets:
              kind === 'docker'
                ? [
                    { id: 'node01:qemu/100', name: 'Control-VM', label: 'Control-VM · VM 100 · node01' },
                    { id: 'node01:lxc/131', name: 'Fixture', label: 'Fixture · CT 131 · node01', paired: true },
                  ]
                : [{ id: 'node:node01', name: 'node01', label: 'node01 · Proxmox node' }],
          },
        });
      }
      if (path === '/node-agents/automatic-docker-pairing' && route.request().method() === 'POST') {
        const input = route.request().postDataJSON();
        assert.equal(input.privateKey, 'fixture key');
        assert.equal(input.password, undefined);
        assert.equal(input.verified, true);
        return route.fulfill({
          json: { job: { id: 'failed-ssh', state: 'failed', message: 'Fixture SSH server rejected the key.' } },
        });
      }
      if (path.endsWith('/automatic-pairing/target') || path.endsWith('/automatic-docker-pairing/target'))
        return route.fulfill({
          json: { host: '192.0.2.100', connectionId: 'fixture-only', controller: 'https://controller.test' },
        });
    }
    if (process.env.LAYOUT_PROXMOX_SAVE) {
      assert.ok(!path.includes('power-permissions'), 'Saving must not open or call the removed power setup flow');
      if (
        (path === '/connections/proxmox' && route.request().method() === 'PUT') ||
        (path === '/connections/proxmox/test' && route.request().method() === 'POST')
      ) {
        const body = route.request().postDataJSON();
        assert.equal(body.management, true);
        assert.equal(body.verifyTls, false);
        if (route.request().method() === 'PUT') clusterSaves++;
        else clusterTests++;
        return route.fulfill({
          json: {
            ok: true,
            nodes: [{ name: 'node01', status: 'online' }],
            management: { verified: true, power: true, configuration: true },
          },
        });
      }
    }
    if (process.env.LAYOUT_STORAGE_POPUPS && path === '/storage/datasets/edit' && route.request().method() === 'GET') {
      const resourceId = new URL(route.request().url()).searchParams.get('resourceId'),
        resource = popupVolumes.find(row => row.resourceId === resourceId);
      assert.ok(resource);
      return route.fulfill({
        json: {
          ...resource,
          revision: 'fixture-revision',
          connectionScope: 'fixture-scope',
          disk: 'scsi0',
          quota: 0,
          compression: 'LZ4',
          readonly: 'OFF',
        },
      });
    }
    if (path === '/product/visit' && route.request().method() === 'POST') {
      const visit = route.request().postDataJSON();
      if (Object.keys(visit ?? {}).length !== 1 || typeof visit?.feature !== 'string' || !visit.feature.trim())
        failures.push('Invalid product visit payload');
      return route.fulfill({ status: 204 });
    }
    if (
      process.env.LAYOUT_REMOTE_PANELS &&
      path === '/proxmox/vm/node01/100/details' &&
      new URL(route.request().url()).searchParams.get('view') === 'ssh'
    ) {
      return route.fulfill({ json: { host: '192.0.2.100', addresses: ['192.0.2.100'], runtime: true } });
    }
    if (process.env.LAYOUT_REMOTE_PANELS && path === '/ssh/connect') {
      assert.deepEqual(route.request().postDataJSON(), { mode: 'shell', target: 'vm:node01:100', saved: true });
      return route.fulfill({ json: { id: 'layout-terminal' } });
    }
    if (process.env.LAYOUT_REMOTE_PANELS && path === '/ssh/session/layout-terminal/os')
      return route.fulfill({ json: { id: 'ubuntu' } });
    if (process.env.LAYOUT_REMOTE_PANELS && path.startsWith('/ssh/session/layout-terminal')) {
      if (route.request().method() === 'GET')
        return route.fulfill({
          contentType: 'application/x-ndjson',
          body: JSON.stringify({ output: 'Fixture terminal output\r\nfixture$ ', closed: true }) + '\n',
        });
      return route.fulfill({ json: { ok: true } });
    }
    // The audit must never reach an actual provider or perform a management write.
    if (
      route.request().method() !== 'GET' &&
      path !== '/ssh/fingerprint' &&
      !(checkRefresh && path === '/docker/updates/check')
    )
      failures.push(`Unexpected write: ${path}`);
    return route.fulfill({ json: fixture(path) });
  });
  let errors = [];
  page.on('pageerror', e => errors.push(e.stack || e.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  // Run once on the cold production entry, before any other route warms this browser context.
  if (
    process.env.LAYOUT_COLD_START === '1' ||
    (process.env.LAYOUT_PRODUCTION === '1' && process.env.LAYOUT_CHECK_TYPOGRAPHY === '1')
  ) {
    assert.equal(process.env.LAYOUT_PRODUCTION, '1', 'Cold startup requires the production build');
    const dist = path.join(root, 'dist');
    const shell = readFileSync(path.join(dist, 'index.html'), 'utf8');
    const entryAssets = new Set(
      [...shell.matchAll(/(?:src|href)="(\/assets\/[^"?]+\.(?:js|css))"/g)].map(match => match[1]),
    );
    assert.ok(
      [...entryAssets].some(asset => asset.endsWith('.js')) && [...entryAssets].some(asset => asset.endsWith('.css')),
      'Missing production entry assets',
    );
    const entryBytes = [...entryAssets].reduce(
      (total, asset) => total + gzipSync(readFileSync(path.join(dist, asset))).length,
      0,
    );
    assert.ok(
      entryBytes <= 300 * 1024,
      `Preloaded scripts and styles exceed the 300 KiB gzip budget (${entryBytes} bytes)`,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    const client = await context.newCDPSession(page);
    await client.send('Network.enable');
    await client.send('Network.setCacheDisabled', { cacheDisabled: true });
    await client.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 100,
      downloadThroughput: 500000,
      uploadThroughput: 125000,
    });
    await client.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    try {
      await page.goto(base, { waitUntil: 'commit' });
      await page.locator('.overview-sample').waitFor({ timeout: 20000 });
      await page.getByRole('button', { name: copy('Docker Containers'), exact: true }).waitFor({ timeout: 5000 });
      const usableMs = Math.round(await page.evaluate(() => performance.now()));
      console.log(`Cold mobile dashboard: ${entryBytes} gzip entry bytes, ${usableMs} ms to data and actions.`);
      assert.ok(
        usableMs <= 15000,
        `Cold mobile dashboard exceeded the 15 second usable-screen budget (${usableMs} ms)`,
      );
    } finally {
      await client.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      await client.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
      });
      await client.send('Network.setCacheDisabled', { cacheDisabled: false });
      await client.detach();
    }
  }
  for (const width of widths) {
    console.log('Checking ' + auditLocale + ' at ' + width + 'px.');
    await page.setViewportSize({ width, height: 1000 });
    if (process.env.LAYOUT_SHARED_SEARCH) {
      await page.goto(base);
      await page.evaluate(() => {
        sessionStorage.setItem('language-login-audit', '1');
        localStorage.removeItem('iclusters_access_token');
      });
      await page.reload();
      const card = page.locator('form.login-card');
      await card.waitFor({ timeout: 8000 });
      const box = await card.boundingBox();
      assert.ok(
        Math.abs(box.x + box.width / 2 - width / 2) < 2 && Math.abs(box.y + box.height / 2 - 500) < 2,
        'Centered login card',
      );
      assert.equal(await page.locator('.login-page').evaluate(el => getComputedStyle(el).backgroundSize), 'cover');
      await page.evaluate(() => sessionStorage.removeItem('language-login-audit'));
    }
    for (const route of selectedRoutes) {
      console.log('  ' + width + 'px ' + route);
      errors = [];
      await page.goto(base.replace(/\/$/, '') + route);
      await page
        .locator('.content h1,.content h2')
        .first()
        .waitFor({ timeout: 15000 })
        .catch(async () => {
          throw Error(
            `Page did not render: ${route}; ${errors.join('; ')}; ${(await page.locator('body').innerText()).slice(0, 300)}`,
          );
        });
      await page.waitForTimeout(350);
      if (process.env.LAYOUT_SHARED_SEARCH) {
        const field = page.locator('.topbar .global-refresh + #workspace-search:has(+ .top-actions) input');
        assert.ok(await field.isVisible());
        assert.equal(
          await page.locator('.content input[aria-label^="Search "],.content input[type="search"]').count(),
          0,
        );
        await page.keyboard.press('Control+k');
        assert.ok(await field.evaluate(el => el === document.activeElement));
        await field.fill('node01');
        await page.locator('.dash-search a[href*="node01"]').first().waitFor({ timeout: 5000 });
        await field.press('Escape');
        assert.equal(await field.inputValue(), '');
        if (route.startsWith('/settings')) {
          const offset = await page
            .locator('.settings-overview-heading')
            .first()
            .evaluate(el => el.querySelector('p').getBoundingClientRect().left - el.getBoundingClientRect().left);
          assert.ok(Math.abs(offset) < 2, 'Settings description starts at the left edge');
        }
        if (route === '/' && width >= 960) {
          const link = page.locator('.dash-health a').first();
          await link.hover();
          assert.equal(await link.evaluate(el => getComputedStyle(el).textDecorationLine), 'none');
        }
        if (route === '/proxmox' && width >= 960) {
          const section = page.locator('.pve-grid .pve-wide').first();
          const fill = () => section.evaluate(el => getComputedStyle(el).backgroundColor);
          const before = await fill();
          await section.hover({ position: { x: 20, y: 12 } });
          await page.waitForTimeout(250);
          assert.equal(await fill(), before, 'Whole section stays still on hover');
        }
        if (route === '/docker?tab=Volumes')
          assert.equal(await page.getByRole('button', { name: 'Create Volume' }).count(), 0);
      }
      if (route === '/settings' || /^\/settings\?tab=(General|System)(?:&|#|$)/.test(route)) {
        const grid = page.locator('.general-settings-grid');
        await grid.locator('#backup-restore').waitFor();
        const columns = await grid.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length);
        assert.equal(columns, width >= 1024 ? 3 : width > 700 ? 2 : 1, route + ' settings columns at ' + width);
        const expected = [
          'Site Information',
          'System Information',
          'Regional Settings',
          'Dashboard Layout',
          'Network Security',
          'Backup & Restore',
          'System Maintenance',
        ];
        if (!process.env.LAYOUT_ROLE || process.env.LAYOUT_ROLE === 'owner')
          expected.push('Provider Compatibility Checks');
        const cards = await grid.evaluate(el =>
          [...el.children].map(child => {
            const card = child.matches('.card') ? child : child.querySelector(':scope > .card'),
              rect = card.getBoundingClientRect();
            return {
              title: card.querySelector('h2')?.textContent,
              x: rect.x,
              y: rect.y,
              width: rect.width,
              height: rect.height,
            };
          }),
        );
        assert.deepEqual(
          cards.map(card => card.title),
          expected.map(copy),
          'General card reading order',
        );
        for (let index = 0; index < cards.length; index++) {
          const rowStart = cards[index - (index % columns)],
            card = cards[index];
          assert.ok(Math.abs(card.width - cards[0].width) < 1, 'Settings card widths match: ' + JSON.stringify(cards));
          assert.ok(
            Math.abs(card.y - rowStart.y) < 1 && Math.abs(card.height - rowStart.height) < 1,
            'Settings card heights match within each row: ' + JSON.stringify(cards),
          );
        }
        const maintenance = grid.locator('.system-maintenance-actions');
        assert.ok(
          await maintenance.evaluate(el => el.scrollWidth <= el.clientWidth + 1),
          'Maintenance actions do not require horizontal scrolling',
        );
        const controls = await maintenance.locator('button').evaluateAll(items =>
          items.map(el => {
            const r = el.getBoundingClientRect();
            return { x: r.x, y: r.y, width: r.width, height: r.height, overflow: el.scrollWidth > el.clientWidth + 1 };
          }),
        );
        assert.ok(
          controls.length >= 2 &&
            controls.every(
              (control, index) =>
                !control.overflow && (!index || control.y >= controls[index - 1].y + controls[index - 1].height),
            ),
          'Maintenance buttons stack without clipping',
        );
        assert.equal(await grid.getByText('Browser Certificate Setup', { exact: true }).count(), 0);
        assert.equal(
          await page.locator('.settings-overview-tabs').getByRole('button', { name: 'System', exact: true }).count(),
          0,
        );
        if (route.includes('tab=System')) {
          assert.equal(new URL(page.url()).searchParams.get('tab'), 'General');
          const anchor = new URL(route, base).hash;
          if (anchor) assert.equal(new URL(page.url()).hash, anchor);
        }
      }
      const guestInventoryRoute = /^\/proxmox\?tab=(Virtual%20Machines|LXC%20Containers)$/.test(route);
      const nodeInventoryRoute = ['/proxmox', '/proxmox?tab=Overview', '/proxmox?tab=Nodes'].includes(route);
      if (guestInventoryRoute || nodeInventoryRoute) {
        const card = page.locator('.pve-resource-card').first();
        await card.waitFor();
        assert.equal(await page.getByRole('dialog').count(), 0);
        assert.equal(await card.locator('.pve-resource-reading').count(), 3);
        const overview = route === '/proxmox' || route === '/proxmox?tab=Overview';
        const trigger = overview
          ? card.locator('button.pve-resource-name')
          : card.getByRole('button', { name: copy('Details'), exact: true });
        if (overview) assert.equal(await card.locator('footer').count(), 0);
        else assert.ok(await card.getByRole('button', { name: copy('Shell'), exact: true }).isVisible());
        await trigger.click();
        const dialog = page.getByRole('dialog');
        await dialog.locator(guestInventoryRoute ? '.vm-detail-head' : '.nodes-detail-head').waitFor();
        assert.ok(
          await dialog.evaluate(el => el.contains(document.activeElement) && el.scrollWidth <= el.clientWidth + 1),
        );
        if (process.env.LAYOUT_SCREENSHOTS) {
          mkdirSync(process.env.LAYOUT_SCREENSHOTS, { recursive: true });
          await dialog.screenshot({
            path: `${process.env.LAYOUT_SCREENSHOTS}/${width}-${route.replace(/[^a-z0-9]/gi, '_')}-details.png`,
          });
        }
        if (nodeInventoryRoute) {
          await page.keyboard.press('Escape');
          await dialog.waitFor({ state: 'detached' });
          // React restores focus during effect cleanup, which can follow DOM removal.
          await page.waitForFunction(el => el === document.activeElement, await trigger.elementHandle(), {
            timeout: 1500,
          });
        }
      }
      if (guestInventoryRoute) {
        const actions = page.locator('.vm-detail-actions'),
          resources = page.locator('.vm-resource-cards');
        await actions.waitFor();
        const rowPositions = elements => elements.map(el => Math.round(el.getBoundingClientRect().top));
        const actionRows = await actions.getByRole('button').evaluateAll(rowPositions);
        assert.equal(actionRows.length, 7);
        assert.equal(new Set(actionRows).size, 1, 'All seven guest actions stay on one row');
        const cardRows = await resources.locator(':scope > div').evaluateAll(rowPositions);
        assert.equal(cardRows.length, 4);
        assert.equal(new Set(cardRows).size, 1);
        assert.ok(
          await actions.evaluate(
            el => el.scrollWidth <= el.clientWidth + 1 || getComputedStyle(el).overflowX === 'auto',
          ),
        );
        assert.ok(
          await resources.evaluate(el => el.scrollWidth <= el.clientWidth + 1),
          route + ' resources overflow at ' + width,
        );
        await page.keyboard.press('Escape');
        await page.getByRole('dialog').waitFor({ state: 'detached' });
        await page.getByRole('button', { name: copy('List view'), exact: true }).click();
        const listDetails = page
          .locator(width <= 700 ? '.mobile-guest-row' : '.vm-table tbody tr')
          .first()
          .getByRole('button', { name: copy('Details'), exact: true });
        await listDetails.click();
        await page.getByRole('dialog').locator('.vm-detail-head').waitFor();
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: copy('Grid view'), exact: true }).click();
      }
      if (route.startsWith('/monitoring')) {
        const summary = page.locator('.monitor-stats,.performance-stats,.network-traffic .metric-grid').first();
        if (await summary.count()) {
          const cards = await summary.boundingBox();
          const tabs = await page.getByRole('navigation', { name: copy('Monitoring'), exact: true }).boundingBox();
          assert.ok(
            cards && tabs && cards.y + cards.height <= tabs.y + 1,
            'Monitoring summary should be above the tabs',
          );
        }
      }
      if (process.env.LAYOUT_HOST_CARDS) {
        if (route === '/proxmox' && width > 1000) {
          const tile = page.locator('.pve-stats .pve-stat').first();
          const appearance = () =>
            tile.evaluate(el => {
              const style = getComputedStyle(el);
              return {
                fill: style.backgroundColor,
                shadow: style.boxShadow,
                width: el.offsetWidth,
                height: el.offsetHeight,
              };
            });
          await page.mouse.move(0, 0);
          await tile.waitFor();
          await page.waitForTimeout(220);
          const rest = await appearance();
          await tile.hover();
          await page.waitForTimeout(220);
          const hover = await appearance();
          assert.notEqual(hover.fill, rest.fill, 'Summary card gets a hover tint');
          assert.notEqual(hover.shadow, rest.shadow, 'Summary card gains elevation');
          assert.equal(hover.width, rest.width);
          assert.equal(hover.height, rest.height);
          await page.mouse.move(0, 0);
        }
        const checkCards = async () => {
          const issues = await page.evaluate(() => {
            const issues = [];
            for (const el of document.querySelectorAll(
              '.metric-grid,.connection-row-actions,.shell-view-switch,.shell-host',
            )) {
              if (el.clientWidth && el.scrollWidth > el.clientWidth + 1)
                issues.push(el.className + ' ' + el.scrollWidth + '/' + el.clientWidth);
            }
            for (const grid of document.querySelectorAll('.metric-grid')) {
              const cards = [...grid.children].filter(el => el.getBoundingClientRect().width);
              if (innerWidth > 800 && new Set(cards.map(el => Math.round(el.getBoundingClientRect().top))).size > 1)
                issues.push('Split summary row: ' + grid.className);
            }
            for (const table of document.querySelectorAll('.summary-table')) {
              if (!table.querySelector('thead')?.offsetHeight) issues.push('Missing shared table header');
              for (const row of table.querySelectorAll('tbody tr')) {
                if (new Set([...row.cells].map(td => td.offsetTop)).size > 1)
                  issues.push('Split record: ' + table.getAttribute('aria-label'));
              }
              if (innerWidth > 800 && table.scrollWidth > table.clientWidth + 1)
                issues.push(
                  'Desktop table overflow: ' +
                    table.getAttribute('aria-label') +
                    ' ' +
                    table.scrollWidth +
                    '/' +
                    table.clientWidth,
                );
              if (table.scrollWidth > table.clientWidth + 1) {
                table.scrollLeft = table.scrollWidth;
                if (table.scrollLeft + table.clientWidth < table.scrollWidth - 1)
                  issues.push('Final column unreachable');
                table.scrollLeft = 0;
              }
            }
            for (const group of document.querySelectorAll(
              '.host-identity,.shell-view-switch,.connection-method-time,.connection-inventory .connection-row-actions',
            )) {
              if (!group.clientWidth) continue;
              const children = [...group.children],
                rects = children.map(el => el.getBoundingClientRect());
              if (Math.max(...rects.map(r => r.top)) >= Math.min(...rects.map(r => r.bottom)))
                issues.push(
                  'Misaligned ' +
                    group.className +
                    ' (' +
                    group.clientWidth +
                    'px): ' +
                    children
                      .map(el => el.textContent.trim() + ' ' + Math.round(el.getBoundingClientRect().width) + 'px')
                      .join(', '),
                );
              if (group.matches('.host-identity') && !children[1]?.title) issues.push('Missing full guest name');
            }
            for (const info of document.querySelectorAll('.connection-guest-info')) {
              const name = info.querySelector('h4'),
                status = info.querySelector('.badge'),
                identity = info.querySelector('small'),
                detail = info.querySelector('p');
              if (!name || !status || !identity || !detail) continue;
              const a = name.getBoundingClientRect(),
                b = status.getBoundingClientRect();
              if (
                name.scrollWidth > name.clientWidth + 1 ||
                (Math.min(a.right, b.right) > Math.max(a.left, b.left) + 1 &&
                  Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top) + 1)
              )
                issues.push('Clipped or overlapping guest name: ' + name.textContent);
              if (
                identity.getBoundingClientRect().top + 1 < Math.max(a.bottom, b.bottom) ||
                detail.getBoundingClientRect().top + 1 < identity.getBoundingClientRect().bottom
              )
                issues.push('Overlapping guest details: ' + name.textContent);
            }
            for (const grid of document.querySelectorAll('.connection-inventory.grid')) {
              if (grid.querySelector('code')) issues.push('Repeated endpoint in connection inventory');
              if (
                innerWidth > 800 &&
                grid.children.length === 4 &&
                new Set([...grid.children].map(card => card.offsetTop)).size !== 1
              )
                issues.push('Four connected sources should share a row');
            }
            for (const btn of document.querySelectorAll(
              '.btn.text-action,.quick-grid .btn,.pve-quick button,.storage-quick .btn.secondary',
            )) {
              if (btn.clientWidth && getComputedStyle(btn).backgroundColor !== 'rgba(0, 0, 0, 0)')
                issues.push('Painted ' + btn.textContent);
            }
            return issues;
          });
          assert.deepEqual(issues, [], width + 'px ' + route);
        };
        if (route.startsWith('/tools/')) {
          const picker = page.locator('.shell-page:visible');
          assert.equal(await picker.getByRole('button', { name: 'Grid view' }).getAttribute('aria-pressed'), 'true');
          await picker.locator('.host-connect').first().waitFor();
          assert.ok((await picker.locator('.host-identity b').allTextContents()).every(s => !/^(VM|CT) \d+ ·/.test(s)));
          await checkCards();
          await picker.getByRole('button', { name: 'List view' }).click();
          await checkCards();
        }
        if (route.includes('Connections')) {
          const tabs = page.getByRole('navigation', { name: 'Connection sections' });
          await page.locator('[data-vm-id="100"] .guest-title-line').waitFor();
          await checkCards();
          await tabs.getByRole('button', { name: 'Needs Setup', exact: true }).click();
          await page.locator('[data-vm-id="200"]').getByRole('button', { name: 'Set Up Guest Agent' }).waitFor();
          await checkCards();
          await tabs.getByRole('button', { name: 'Connected', exact: true }).click();
          await page.locator('[data-vm-id="100"] .guest-title-line').waitFor();
        }
        await checkCards();
        if (width > 800) {
          await page.locator('.nav-toggle').click();
          await page.waitForTimeout(300);
          await checkCards();
          await page.locator('.nav-toggle').click();
        }
      }
      if (process.env.LAYOUT_CHECK_IMAGES === '1') {
        const images = page.locator('.page-image-icon img,.brand-mark img');
        assert.ok((await images.count()) > 0, route + ': original page or brand images are rendered');
        const failures = await images.evaluateAll(async elements => {
          await Promise.all(elements.map(image => image.decode().catch(() => {})));
          return elements
            .filter(
              image =>
                !image.complete ||
                !image.naturalWidth ||
                !(
                  image.getAttribute('src').startsWith('data:image/png;base64,') ||
                  (new URL(image.src).origin === location.origin &&
                    new URL(image.src).pathname.match(/^\/assets\/[\w-]+\.png$/))
                ),
            )
            .map(image => image.closest('[data-page-icon],[data-brand]')?.outerHTML.slice(0, 160));
        });
        assert.deepEqual(failures, [], route + ': every original bundled image loads');
      }
      if (route === '/tools/shell' || route === '/tools/sftp') {
        const icons = page.locator('.shell-view-switch .icon-btn,.shell-saved,.shell-host-icon');
        await icons.first().waitFor();
        assert.deepEqual(
          await icons.evaluateAll(items =>
            items
              .filter(el => {
                const style = getComputedStyle(el),
                  transparent = 'rgba(0, 0, 0, 0)';
                return (
                  style.backgroundColor !== transparent ||
                  style.backgroundImage !== 'none' ||
                  style.boxShadow !== 'none' ||
                  ['Top', 'Right', 'Bottom', 'Left'].some(
                    side =>
                      parseFloat(style['border' + side + 'Width']) > 0 &&
                      style['border' + side + 'Color'] !== transparent,
                  )
                );
              })
              .map(el => el.className),
          ),
          [],
          route + ' icons should be clear',
        );
      }
      if (process.env.LAYOUT_CHECK_ICON_SURFACES === '1') {
        await page.mouse.move(0, 0);
        const painted = await page.evaluate(() => {
          const clear = color =>
            color === 'transparent' || color === 'rgba(0, 0, 0, 0)' || /rgba\([^)]*,\s*0\)$/.test(color);
          const findings = new Set();
          for (const icon of document.querySelectorAll('svg,.page-image-icon img,.brand-mark img')) {
            // Summary glyphs share the intentional Overview icon tint on every page.
            if (icon.closest('.recharts-wrapper')) continue;
            const tile = icon.closest(
              '.dash-stat > i,.metric-grid [class$="-stat-icon"],.metric-grid .stat-icon,.pve-stat > i,.metric-grid > * > svg,.metric-grid > * > span:has(>svg),.metric-grid > .card > button > span:has(>svg)',
            );
            if (tile) {
              const bounds = tile.getBoundingClientRect();
              if (bounds.width && bounds.height && clear(getComputedStyle(tile).backgroundColor))
                findings.add('missing summary tint on ' + tile.tagName);
              continue;
            }
            let element = icon;
            for (let depth = 0; element && depth < 4; depth++, element = element.parentElement) {
              if (
                element.matches('td,th,tr,.theme-switch-track') ||
                (element instanceof SVGElement && element.tagName.toLowerCase() !== 'svg')
              )
                break;
              if (
                element.matches('button,a.btn') &&
                getComputedStyle(element).getPropertyValue('--filled-action').trim() === '1'
              )
                break;
              const box = element.getBoundingClientRect();
              if (
                box.width > 120 ||
                box.height > 120 ||
                !box.width ||
                !box.height ||
                (element.textContent.trim() && !element.matches('.icon-btn'))
              )
                break;
              const style = getComputedStyle(element);
              if (!clear(style.backgroundColor) || style.backgroundImage !== 'none')
                findings.add(
                  element.tagName.toLowerCase() +
                    '.' +
                    (element.getAttribute('class') || '') +
                    ' background=' +
                    style.backgroundColor +
                    ' image=' +
                    style.backgroundImage,
                );
            }
          }
          return [...findings];
        });
        failures.push(...painted.map(issue => `${width}px ${route}: painted icon surface ${issue}`));
      }
      if (route === '/ai') {
        await page.getByRole('heading', { name: 'i-Clusters ' + copy('Dashboard'), exact: true }).waitFor();
        assert.equal(new URL(page.url()).pathname, '/');
        assert.equal(await page.locator('.assistant-workspace').count(), 0);
        assert.equal(await page.getByRole('link', { name: copy('AI Assistant'), exact: true }).count(), 0);
        assert.equal(await page.getByRole('button', { name: copy('AI Health Check'), exact: true }).count(), 0);
      }
      if (process.env.LAYOUT_REMOTE_PANELS && route === '/account') {
        const zone = page.getByLabel('Time zone', { exact: true });
        await zone.waitFor();
        assert.equal(await zone.evaluate(element => element.tagName), 'SELECT');
        await page.getByRole('button', { name: 'Edit profile', exact: true }).click();
        await zone.selectOption('UTC');
        assert.equal(await zone.inputValue(), 'UTC');
      }
      if (process.env.LAYOUT_REMOTE_PANELS && route === '/tools/shell') {
        await page.getByRole('button', { name: 'Connect to Control-VM', exact: true }).first().click();
        await page.locator('.ssh-terminal .xterm-screen').waitFor();
        await page.locator('.shell-update-label [data-brand="ubuntu"] img').waitFor();
        await page.waitForTimeout(300);
        assert.equal(await page.locator('.shell-clipboard-help').count(), 0);
        const box = await page.locator('.shell-active-view>.card').boundingBox();
        const terminal = await page.locator('.ssh-terminal').boundingBox();
        assert.ok(terminal.width >= box.width - 20, 'Terminal fills panel width: ' + JSON.stringify({ box, terminal }));
        assert.ok(
          terminal.height > 200 && terminal.y + terminal.height <= box.y + box.height + 1,
          'Terminal fits panel height: ' + JSON.stringify({ box, terminal }),
        );
        assert.ok(
          box.y + box.height - terminal.y - terminal.height < 16,
          'No unused space below terminal: ' + JSON.stringify({ box, terminal }),
        );
        const toolbar = page.locator('.shell-session-toolbar');
        assert.equal(await toolbar.getByRole('button', { name: 'Copy selected text', exact: true }).count(), 1);
        assert.equal(await toolbar.getByRole('button', { name: 'Fullscreen terminal', exact: true }).count(), 1);
      }
      if (process.env.LAYOUT_CHECK_CHARTS === '1' && route === '/monitoring?tab=Temperatures') {
        const reports = page.locator('.thermal-reports').first();
        await reports.getByText('CPU package', { exact: true }).first().waitFor({ state: 'attached' });
        assert.equal(await reports.locator('.performance-charts:not(.thermal-summary) .card').count(), 2);
        await reports.locator('.recharts-area circle').first().waitFor({ state: 'attached' });
        for (const name of ['Temperature alerts', 'Hardware & Diagnostics', 'Proxmox Tasks']) {
          const action = page.getByRole('button', { name: copy(name), exact: true });
          await action.click({ timeout: 5000 });
          const popup = page.getByRole('dialog', { name: copy(name), exact: true });
          await popup.waitFor({ timeout: 5000 });
          assert.ok(
            await popup.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.offsetHeight <= innerHeight),
            name,
          );
          if (name === 'Temperature alerts')
            assert.ok(await popup.locator('.temperature-limits').evaluate(el => el.scrollHeight > el.clientHeight));
          await page.keyboard.press('Escape');
          await popup.waitFor({ state: 'detached', timeout: 3000 });
        }
        const downloadWait = page.waitForEvent('download');
        await reports.getByRole('button', { name: copy('Export CSV') }).click();
        const file = await downloadWait;
        const csv = readFileSync(await file.path(), 'utf8');
        assert.match(csv, /CPU package/);
        assert.match(csv, /SSD 1/);
        assert.match(csv, /Average °C/);
        assert.equal(csv.trim().split(/\r?\n/).length, 5);
      }
      if (process.env.LAYOUT_CHECK_CHARTS === '1' && route === '/') {
        assert.equal(await page.locator('.overview-history').count(), 0);
        await page.getByRole('link', { name: copy('Performance Reports'), exact: true }).click();
        const history = page.locator('.performance-charts');
        await history.waitFor();
        if (process.env.LAYOUT_CHART_HISTORY === 'empty') {
          await history.locator('.performance-empty').first().waitFor();
        } else {
          await history.locator('.recharts-area-curve,.recharts-area-dot').first().waitFor();
          const shapes = await history
            .locator('.recharts-area-curve,.recharts-area-dot')
            .evaluateAll(els => els.map(e => e.getAttribute('d') || e.getAttribute('cx')));
          assert.doesNotMatch(JSON.stringify(shapes), /NaN|undefined/);
        }
        await page.goto(base);
        await page.locator('.overview-toolbar').waitFor();
      }
      if (process.env.LAYOUT_CHECK_TYPOGRAPHY === '1') {
        const findings = await page.evaluate(() => {
          const issues = [],
            visible = el => !!el.getBoundingClientRect().width,
            root = parseFloat(getComputedStyle(document.documentElement).fontSize),
            pageSize = root * (innerWidth <= 600 ? 1.5 : 1.75);
          const heading = [...document.querySelectorAll('.content h1,.content h2')].find(visible);
          if (!heading || Math.abs(parseFloat(getComputedStyle(heading).fontSize) - pageSize) > 0.1)
            issues.push('Primary page title does not use the shared scale: ' + heading?.textContent);
          for (const tab of document.querySelectorAll(
            '.content .tabs>button,.content .pve-tabbar [role=tab],.content [role=tablist]>[role=tab]',
          ))
            if (
              visible(tab) &&
              (Math.abs(parseFloat(getComputedStyle(tab).fontSize) - root * 0.875) > 0.1 ||
                getComputedStyle(tab).fontWeight !== '600')
            )
              issues.push('Tab label typography differs: ' + tab.textContent);
          for (const title of document.querySelectorAll('.content .card h3'))
            if (visible(title) && Math.abs(parseFloat(getComputedStyle(title).fontSize) - root) > 0.1)
              issues.push('Panel title size differs: ' + title.textContent);
          const hostHeading = document.querySelector('.docker-host-heading');
          if (hostHeading) {
            const title = hostHeading.querySelector('h1').getBoundingClientRect(),
              badge = hostHeading.querySelector('.badge').getBoundingClientRect();
            if (Math.abs(title.top + title.height / 2 - (badge.top + badge.height / 2)) > 1)
              issues.push('Docker connection badge leaves the host title row');
            if (
              innerWidth >= 768 &&
              hostHeading.querySelector('.docker-host-name').textContent.length <= 40 &&
              title.height > parseFloat(getComputedStyle(hostHeading.querySelector('h1')).lineHeight) + 1
            )
              issues.push('Short Docker host title wraps at desktop width');
          }
          const summaries = document.querySelector('.storage-configuration-stats');
          if (
            summaries &&
            summaries.getBoundingClientRect().bottom >
              document.querySelector('.storage-configuration>[role=tablist]').getBoundingClientRect().top
          )
            issues.push('Storage configuration summaries must precede tabs');
          if (
            ['/tools/shell', '/tools/sftp', '/users'].includes(location.pathname) &&
            [...document.querySelectorAll('.page-header small')].some(el =>
              /Tools[ ]?›|Management[ ]?\//.test(el.textContent),
            )
          )
            issues.push('Legacy duplicate breadcrumb remains');
          for (const link of document.querySelectorAll('.nav-item'))
            if (!link.getAttribute('aria-label')?.trim()) issues.push('Navigation link lacks an accessible label');
          return issues;
        });
        failures.push(...findings.map(issue => `${width}px ${route}: ${issue}`));
      }
      if (checkActionRows) {
        const findings = await page.locator('main.content').evaluate(actionLayoutIssues);
        for (const issue of findings) {
          failures.push(width + 'px ' + route + ': ' + issue);
          console.log('    ' + issue);
        }
        if (route === '/proxmox' || route === '/proxmox?tab=Overview')
          await page.locator('.pve-grid').getByText(copy('Completed'), { exact: true }).first().waitFor();
      }
      const problems = await page.evaluate(() => {
        const issues = [];
        const headerSearch = document.querySelector('.topbar .global-refresh + #workspace-search');
        if (
          !headerSearch?.querySelector('input[type=search]')?.getClientRects().length ||
          !headerSearch.nextElementSibling?.matches('.top-actions')
        )
          issues.push('Shared search missing between refresh and notifications');
        if (document.querySelector('main.content input[aria-label^="Search "]:not([role=dialog] *)'))
          issues.push('Duplicate page search');
        if (document.documentElement.scrollWidth > innerWidth + 1) issues.push('Page has horizontal overflow');
        for (const grid of document.querySelectorAll('.metric-grid')) {
          const cards = [...grid.children].filter(el => el.getBoundingClientRect().width);
          if (innerWidth > 800 && new Set(cards.map(el => Math.round(el.getBoundingClientRect().top))).size > 1)
            issues.push('Split desktop summary row: ' + grid.className);
          if (grid.clientWidth && grid.scrollWidth > grid.clientWidth + 1)
            issues.push('Horizontal card overflow: ' + grid.className);
        }
        const scrollContainer = e => {
          for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
            const c = getComputedStyle(p);
            if (/auto|scroll|hidden|clip/.test(c.overflowX)) return true;
          }
          return false;
        };
        for (const e of document.querySelectorAll('.content .btn,.content select,.content input,.modal .btn')) {
          const r = e.getBoundingClientRect();
          if (r.width && r.right > innerWidth + 1 && !scrollContainer(e))
            issues.push(`Control is outside viewport: ${e.textContent.slice(0, 50) || e.getAttribute('aria-label')}`);
        }
        // A label may wrap at spaces, but ordinary words must not break vertically.
        for (const e of document.querySelectorAll('.health-line>span,.quick-grid .btn>span')) {
          for (const node of e.childNodes) {
            if (node.nodeType !== Node.TEXT_NODE) continue;
            for (const word of node.textContent.matchAll(/\S+/g)) {
              const range = document.createRange();
              range.setStart(node, word.index);
              range.setEnd(node, word.index + word[0].length);
              if (new Set([...range.getClientRects()].map(r => Math.round(r.top))).size > 1)
                issues.push(`Broken word: ${word[0]}`);
            }
          }
        }
        return issues;
      });
      failures.push(...[...errors, ...problems].map(p => `${width}px ${route}: ${p}`));
      assert.equal(await page.locator('.software-update-notice').count(), 0, 'No update banner above page content');
      if (process.env.LAYOUT_CHECK_PATHS === '1') {
        const path = page.getByRole('navigation', { name: 'Page path', exact: true });
        if (route === '/') assert.equal(await path.count(), 0, 'Overview must have no page path');
        else {
          assert.equal(await path.count(), 1, `${route}: exactly one shared page path`);
          const current = path.locator('[aria-current=page]');
          assert.equal(await current.count(), 1, `${route}: one current section`);
          const requested = new URL(route, base).searchParams.get('tab');
          if (requested && route.startsWith('/settings')) {
            const active = new URL(page.url()).searchParams.get('tab') || 'General';
            assert.ok((await path.innerText()).includes(active), `${route}: selected Settings tab in path`);
            const titles = {
              General: 'General Settings',
              Integrations: 'Integrations',
              Security: 'Security Settings',
              Connections: 'Connections',
              Appearance: 'Appearance Settings',
              About: 'About i-Clusters',
            };
            assert.equal(
              await page.locator('.content h1').first().innerText(),
              titles[active],
              `${route}: Settings title matches tab`,
            );
          }
        }
      }
      if (process.env.LAYOUT_CHECK_COMPACT === '1') {
        const compact = await page.evaluate(() => {
          const issues = [];
          if (location.pathname === '/') {
            if (document.body.textContent.includes('Alerts & Updates'))
              issues.push('Removed overview panel is still present');
            if (innerWidth >= 1440) {
              const cards = [...document.querySelectorAll('.dash-main > *')].map(e => e.getBoundingClientRect());
              if (cards.length === 2 && Math.abs(cards[0].top - cards[1].top) > 2)
                issues.push('Primary widgets are not in the same row');
              const tiles = [...document.querySelectorAll('.dash-rings .resource-tile')].map(
                e => e.getBoundingClientRect().top,
              );
              if (new Set(tiles.map(Math.round)).size > 1) issues.push('Resource metrics do not share a desktop row');
            }
          }
          if (location.pathname === '/docker') {
            if (document.querySelector('.docker-host-picker'))
              issues.push('Separate host picker panel is still present');
            const picker = document.querySelector('.docker-host-selector.compact'),
              header = picker?.closest('.page-header,.volume-header,.vm-toolbar');
            if (!header) issues.push('Host selector is outside the page heading');
            else if (!header.querySelector('.docker-command-bar')?.contains(picker))
              issues.push('Host selector is outside the Docker command bar');
            if (
              new URLSearchParams(location.search).get('tab') === 'Updates' &&
              !document.querySelector('.docker-page-header .docker-tab-actions .refresh-button')
            )
              issues.push('Update check button is outside the header');
          }
          return issues;
        });
        failures.push(...compact.map(p => `${width}px ${route}: ${p}`));
      }
      if (process.env.LAYOUT_SCREENSHOTS) {
        mkdirSync(process.env.LAYOUT_SCREENSHOTS, { recursive: true });
        await page.screenshot({
          path: `${process.env.LAYOUT_SCREENSHOTS}/${width}-${route.replace(/[^a-z0-9]/gi, '_')}.png`,
          fullPage: true,
        });
      }

      if (checkRefresh) {
        const button = page.locator('.cluster-switch-button + .global-refresh');
        assert.equal(await button.count(), 1, route + ' has one header refresh');
        assert.equal(
          await page
            .locator('main')
            .getByRole('button', { name: /^Refresh(?:\s|$)/i })
            .count(),
          0,
          route + ' has no duplicate refresh action',
        );
        const before = readCount;
        await button.click();
        assert.equal(await button.getAttribute('data-refreshing'), 'true', route + ' shows refresh progress');
        await page.waitForFunction(
          () => document.querySelector('.global-refresh')?.getAttribute('aria-busy') === 'false',
        );
        assert.ok(readCount > before, route + ' requests fresh data');
        refreshControls++;
      }
    }
    if (process.env.LAYOUT_CLUSTER_SWITCH) {
      const originalViewport = page.viewportSize();
      await page.setViewportSize({ width, height: width <= 390 ? 600 : 800 });
      async function assertCentered(dialog) {
        await dialog.waitFor();
        await page
          .waitForFunction(
            el => {
              const r = el.getBoundingClientRect();
              return (
                Math.abs(r.left + r.width / 2 - document.documentElement.getBoundingClientRect().width / 2) < 2 &&
                Math.abs(r.top + r.height / 2 - innerHeight / 2) < 2 &&
                r.top >= 0 &&
                r.bottom <= innerHeight &&
                r.left >= 0 &&
                r.right <= innerWidth
              );
            },
            await dialog.elementHandle(),
            { timeout: 5000 },
          )
          .catch(async () => {
            const name = await dialog.getByRole('heading').first().textContent();
            const viewport = await page.evaluate(() => ({
              width: document.documentElement.getBoundingClientRect().width,
              height: innerHeight,
            }));
            assert.fail(
              name +
                ' should be centered in ' +
                JSON.stringify(viewport) +
                ', got ' +
                JSON.stringify(await dialog.boundingBox()),
            );
          });
      }
      await page.goto(base + 'proxmox?tab=Virtual+Machines&vmid=100');
      const header = page.getByRole('button', { name: 'Switch cluster', exact: true });
      await header.filter({ hasText: 'Homelab' }).waitFor();
      await header.getByText('Online', { exact: true }).waitFor();
      const sidebar = page.locator('#primary-navigation'),
        navToggle = page.locator('.nav-toggle'),
        desktop = width > 800;
      const proxmoxLink = sidebar.getByRole('link', { name: 'Proxmox', exact: true });
      assert.equal(await navToggle.getAttribute('aria-expanded'), 'false');
      assert.equal(await sidebar.isVisible(), desktop, 'Only desktop keeps page icons visible when collapsed');
      if (desktop) {
        assert.ok(await proxmoxLink.locator('svg,img').first().isVisible());
        assert.equal(await proxmoxLink.textContent(), '');
        assert.equal(await proxmoxLink.getAttribute('title'), 'Proxmox');
        const dockerLink = sidebar.getByRole('link', { name: 'Docker', exact: true });
        await dockerLink.focus();
        await page.keyboard.press('Enter');
        await page.waitForURL(base + 'docker');
        await proxmoxLink.click();
        await page.waitForURL(base + 'proxmox');
        assert.equal(await navToggle.getAttribute('aria-expanded'), 'false');
      }
      await navToggle.click();
      await sidebar.waitFor();
      assert.ok(await proxmoxLink.getByText('Proxmox', { exact: true }).isVisible());
      await page.locator(desktop ? '.nav-toggle' : '.nav-close').click();
      if (desktop) {
        await page.waitForFunction(() => document.querySelector('.sidebar').getBoundingClientRect().width === 72);
        const rail = await sidebar.boundingBox(),
          shell = await page.locator('.main-shell').boundingBox();
        assert.ok(Math.abs(shell.x - rail.x - rail.width) < 2, 'Content has space for the collapsed icon rail');
        assert.ok(await proxmoxLink.isVisible());
      } else await sidebar.waitFor({ state: 'hidden' });
      const adjacent = await header.evaluate(el => {
        const toggle = document.querySelector('.nav-toggle').getBoundingClientRect(),
          button = el.getBoundingClientRect();
        const gap = button.left - toggle.right;
        return gap >= -1 && gap < 28 && Math.abs(button.y + button.height / 2 - (toggle.y + toggle.height / 2)) < 5;
      });
      assert.ok(adjacent, 'Switcher sits immediately beside the navigation toggle');
      assert.ok(
        await page.locator('.top-actions').evaluate(el => parseFloat(getComputedStyle(el).columnGap) <= 6),
        'Header actions are grouped together',
      );
      assert.ok(
        await header.evaluate(el => {
          const name = el.querySelector('#current-cluster-name').getBoundingClientRect(),
            status = el.querySelector('.badge').getBoundingClientRect();
          return (
            name.width > 0 &&
            status.width > 0 &&
            status.left >= name.right - 1 &&
            Math.abs(name.top + name.height / 2 - (status.top + status.height / 2)) < 2
          );
        }),
        'The active cluster name and status fit on the same line',
      );
      const other = await page.context().newPage();
      try {
        await other.goto(base + 'proxmox');
        await other.getByRole('heading', { name: 'Proxmox Cluster', exact: true }).waitFor();
        await header.click();
        const dialog = page.getByRole('dialog', { name: 'Switch cluster', exact: true });
        await assertCentered(dialog);
        for (const scroller of [
          dialog,
          dialog.locator('.cluster-switch-list'),
          dialog.locator('.cluster-switch-actions'),
        ]) {
          const hidden = await scroller.evaluate(
            el =>
              getComputedStyle(el).scrollbarWidth === 'none' ||
              getComputedStyle(el, '::-webkit-scrollbar').width === '0px',
          );
          assert.ok(hidden, 'Switch cluster has no visible vertical scrollbar');
        }
        assert.ok(await dialog.getByRole('button', { name: 'Add cluster', exact: true }).isVisible());
        const officeRow = dialog.getByRole('button', { name: /Office Cluster/ });
        for (const [row, name, status] of [
          [officeRow, 'Office Cluster', 'Offline'],
          [dialog.getByRole('button', { name: /Homelab/ }), 'Homelab', 'Online'],
        ]) {
          const n = await row.getByText(name, { exact: true }).boundingBox(),
            badge = await row.getByText(status, { exact: true }).boundingBox();
          assert.ok(
            n && badge && Math.abs(n.y + n.height / 2 - (badge.y + badge.height / 2)) < 2,
            'Status appears on the same line as the name',
          );
        }
        const homeUrl = page.url(),
          confirm = page.getByRole('dialog', { name: 'Confirm cluster switch', exact: true });
        await officeRow.click();
        await assertCentered(confirm);
        assert.equal(page.url(), homeUrl);
        await confirm.getByRole('button', { name: 'No', exact: true }).click();
        assert.equal(page.url(), homeUrl);
        assert.ok(await officeRow.evaluate(el => el === document.activeElement));
        await officeRow.click();
        await confirm.getByRole('button', { name: 'Yes', exact: true }).click();
        const office = base + 'clusters/' + officeId + '/proxmox';
        await page.waitForURL(office);
        await page.getByRole('heading', { name: 'Proxmox Cluster', exact: true }).waitFor();
        await page.reload();
        await header.filter({ hasText: 'Office Cluster' }).waitFor();
        await header.getByText('Offline', { exact: true }).waitFor();
        await page.locator('.pve-health').getByText('Offline', { exact: true }).waitFor();
        await other.route('**/api/auth/me', r =>
          r.fulfill({ json: { user: { id: 'viewer', name: 'Viewer', role: 'viewer' } } }),
        );
        await other.reload();
        await other.locator('.cluster-switch-button').filter({ hasText: 'Homelab' }).waitFor();
        await other.getByRole('heading', { name: 'Proxmox Cluster', exact: true }).waitFor();
        await other.getByRole('button', { name: 'Switch cluster', exact: true }).click();
        const viewerDialog = other.getByRole('dialog', { name: 'Switch cluster' });
        await viewerDialog.getByRole('button', { name: /Office Cluster/ }).waitFor();
        assert.equal(await viewerDialog.getByRole('button', { name: 'Add cluster', exact: true }).count(), 0);
        await header.click();
        await dialog.getByRole('button', { name: 'Add cluster', exact: true }).click();
        const add = page.getByRole('dialog', { name: 'Add Cluster', exact: true });
        await assertCentered(add);
        const save = add.getByRole('button', { name: 'Save', exact: true });
        await save.scrollIntoViewIfNeeded();
        assert.ok(
          await save.evaluate(el => {
            const r = el.getBoundingClientRect();
            return (
              r.top >= 0 &&
              r.bottom <= innerHeight &&
              el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
            );
          }),
          'Save is reachable inside the centered form',
        );
        assert.equal(await add.locator('input[name=host]').inputValue(), '');
        assert.equal(await add.locator('input[name=verifyTls]').isChecked(), true);
        await add.getByRole('button', { name: 'Cancel', exact: true }).click();
        await assertCentered(dialog);
        assert.ok(
          await dialog
            .getByRole('button', { name: 'Add cluster', exact: true })
            .evaluate(el => el === document.activeElement),
          'Closing the form returns focus to the switcher',
        );
        await dialog.getByRole('button', { name: /Homelab/ }).click();
        await confirm.getByRole('button', { name: 'Yes', exact: true }).click();
        await page.waitForURL(base + 'proxmox');
      } finally {
        await other.close();
        await page.setViewportSize(originalViewport);
      }
    }
    if (process.env.LAYOUT_UPDATE_NOTICE === 'available' && !process.env.LAYOUT_ROLE) {
      await page.goto(base);
      await page.getByRole('button', { name: 'Review software update', exact: true }).click();
      const review = page.getByRole('dialog', { name: 'Software update', exact: true });
      await review.waitFor();
      assert.equal(updateWrites, 0, 'Opening review does not install');
      assert.match(await review.innerText(), /fixture-old-release/);
      assert.match(await review.innerText(), /Fix SSH popup layout/);
      if (process.env.LAYOUT_SCREENSHOTS)
        await review.screenshot({ path: `${process.env.LAYOUT_SCREENSHOTS}/${width}-software-update-review.png` });
      await review.getByRole('button', { name: 'Update Software', exact: true }).click();
      await review.getByRole('progressbar', { name: 'Software update stage progress' }).waitFor();
      assert.equal(updateWrites, 1);
      assert.equal(await page.locator('.connection-notice').count(), 0);
      assert.equal(await page.locator('.update-message').count(), 0);
      assert.ok(await review.getByRole('status').first().isVisible());
      await review.getByRole('button', { name: 'Close', exact: true }).click();
      await page.evaluate(() => sessionStorage.removeItem('iclusters_update_started'));
      updateWrites = 0;
    }
    if (process.env.LAYOUT_CHECK_PATHS === '1') {
      await page.goto(base + 'settings?tab=General');
      await page
        .getByRole('navigation', { name: 'Settings sections', exact: true })
        .getByRole('button', { name: 'Security', exact: true })
        .click();
      await page.getByRole('heading', { name: 'Security Settings', exact: true }).waitFor();
      assert.equal(await page.locator('.page-breadcrumbs [aria-current=page]').innerText(), 'Security');
      await page
        .getByRole('navigation', { name: 'Page path', exact: true })
        .getByRole('link', { name: 'Settings', exact: true })
        .click();
      await page.getByRole('heading', { name: 'General Settings', exact: true }).waitFor();
      await page.goto(base + 'docker?tab=Volumes');
      await page.locator('.page-breadcrumbs').waitFor();
      await page.evaluate(() => {
        localStorage.setItem('iclusters_docker_host', 'docker-fixture');
        window.dispatchEvent(new Event('iclusters-connection'));
      });
      await page.waitForFunction(() => document.querySelector('.page-breadcrumbs')?.textContent.includes('control-vm'));
      assert.equal(await page.locator('.page-breadcrumbs [aria-current=page]').innerText(), 'Volumes');
    }
    if (process.env.LAYOUT_STORAGE_CLEANUP) {
      await page.goto(base + 'storage');
      await page.getByRole('link', { name: 'Connect TrueNAS', exact: true }).waitFor();
      assert.equal(await page.locator('.storage-scope-note').count(), 0);
      assert.equal(await page.getByRole('button', { name: 'media-storage', exact: true }).count(), 0);
      assert.ok(await page.getByRole('button', { name: 'local', exact: true }).isVisible());
      await page.getByRole('link', { name: 'Connect TrueNAS', exact: true }).click();
      const config = page.getByRole('dialog', { name: 'Configure TrueNAS', exact: true });
      await config.waitFor();
      assert.ok(await config.getByLabel('HTTPS endpoint', { exact: true }).isVisible());
      await config.getByRole('button', { name: copy('Close dialog'), exact: true }).click();
      await page.goto(base + 'docker');
      const picker = page.getByLabel('Docker host for resource views', { exact: true });
      await picker.waitFor();
      assert.equal(await picker.locator('option[value="docker-fixture"]').innerText(), 'control-vm');
    }
    if (process.env.LAYOUT_GUEST_RESTART) {
      restartPower = 'running';
      restartVerified = false;
      restartRecord = null;
      allowRestartCompletion = false;
      restartWrites = [];
      await page.goto(base + 'settings?tab=Connections&section=setup');
      await page.getByRole('button', { name: 'Set Up Guest Agent', exact: true }).click();
      const setup = page.getByRole('dialog', { name: 'Set Up QEMU Guest Agent · Control-VM', exact: true });
      await setup.getByLabel('VM SSH address', { exact: true }).fill('192.0.2.100');
      await setup.getByLabel(copy('SSH / sudo password'), { exact: true }).fill('fixture-only');
      await setup.getByRole('button', { name: 'Install / Start & Verify', exact: true }).click();
      const restart = page.getByRole('dialog', { name: 'Restart VM · Control-VM', exact: true });
      await restart.waitFor();
      assert.deepEqual(restartWrites, [], 'Installing must not restart without explicit consent');
      assert.equal(await restart.evaluate(e => e.closest('.modal-backdrop').parentElement === document.body), true);
      if (process.env.LAYOUT_SCREENSHOTS)
        await restart.screenshot({ path: `${process.env.LAYOUT_SCREENSHOTS}/${width}-guest-restart.png` });
      await restart.getByRole('button', { name: 'Shutdown, Start & Verify', exact: true }).click();
      assert.equal(await restart.getByRole('button', { name: copy('Close dialog'), exact: true }).isDisabled(), true);
      const approval = page.getByRole('dialog', { name: 'Authenticate node:node01', exact: true });
      await approval.waitFor();
      await approval.getByLabel('Password', { exact: true }).fill('fixture-only');
      assert.ok(
        await approval.evaluate(e => e.contains(document.activeElement)),
        'Nested SSH approval owns keyboard focus',
      );
      assert.ok(
        Number(await approval.evaluate(e => e.closest('.modal-backdrop').style.zIndex)) >
          Number(await restart.evaluate(e => e.closest('.modal-backdrop').style.zIndex)),
        'SSH approval is above restart popup',
      );
      assert.equal(
        await restart
          .getByRole('button', { name: 'Shutdown, Start & Verify', exact: true })
          .evaluate(e => getComputedStyle(e, '::before').animationName),
        'update-rotate',
      );
      await approval.getByRole('button', { name: 'Confirm', exact: true }).click();
      await restart.getByText('Starting the guest…', { exact: false }).waitFor();
      allowRestartCompletion = true;
      await restart.getByText('The VM is running and QEMU Guest Agent has responded.').waitFor();
      await restart.waitFor({ state: 'detached' });
      assert.deepEqual(restartWrites, ['reboot']);
      await page.locator('.connection-success').waitFor();
      for (const kind of ['vm', 'lxc']) {
        // The provider has finished the original restart while the browser was away.
        allowRestartCompletion = false;
        restartRecord = {
          ...restartRecord,
          id: kind + '-resume-fixture',
          name: 'Recovery ' + kind,
          kind,
          guest: kind === 'vm' ? '100' : '120',
          reason: 'update',
          operation: 'reboot',
          phase: 'booting',
          power: 'stopped',
          task: 'previous-' + kind,
        };
        await page.goto(base);
        await page.reload();
        const resume = page
          .getByRole('region', { name: 'Guest restarts' })
          .getByRole('button', { name: new RegExp('Recovery ' + kind) });
        await resume.click();
        const dialog = page.getByRole('dialog', { name: new RegExp('Restart .*Recovery ' + kind) });
        await dialog.getByText(/Last confirmed power state/).waitFor();
        assert.equal(
          await dialog.getByRole('link', { name: 'View task log' }).getAttribute('href'),
          '/proxmox?tab=Tasks+%26+Logs&restart=' + kind + '-resume-fixture&task=previous-' + kind,
        );
        const count = restartWrites.length;
        assert.equal(await dialog.getByRole('button', { name: /^Start (VM|CT)$/ }).count(), 0);
        restartRecord = { ...restartRecord, phase: 'recoverable' };
        await dialog.getByRole('button', { name: 'Check progress' }).click();
        const recover = dialog.getByRole('button', { name: kind === 'vm' ? 'Start VM' : 'Start CT', exact: true });
        await recover.waitFor();
        assert.equal(restartWrites.length, count);
        await recover.click();
        const approve = page.getByRole('dialog', { name: 'Authenticate node:node01', exact: true });
        await approve.getByLabel('Password', { exact: true }).fill('fixture-only');
        await approve.getByRole('button', { name: 'Confirm', exact: true }).click();
        await dialog.getByText('Starting the guest…', { exact: true }).waitFor();
        assert.deepEqual(restartWrites.slice(count), ['start']);
        allowRestartCompletion = true;
        await dialog.getByText(/Restart complete. Proxmox confirms/).waitFor();
        await dialog.waitFor({ state: 'detached' });
        const logUrl = '/proxmox?tab=Tasks+%26+Logs&restart=' + kind + '-resume-fixture&task=start-fixture-task';
        assert.equal(await page.locator('.restart-toast').count(), 0, 'Foreground success is announced once');
        await page.goto(new URL(logUrl, base).toString());
        await page.getByText('fixture restart log', { exact: false }).waitFor();
        assert.deepEqual(restartWrites.slice(count), ['start']);
      }
      for (const kind of ['vm', 'lxc']) {
        restartRecord = {
          ...restartRecord,
          id: kind + '-background-' + width,
          name: 'Background ' + kind,
          kind,
          reason: 'update',
          phase: 'complete',
          updated_at: new Date().toISOString(),
        };
        await page.goto(base);
        const toast = page.locator('.restart-toast');
        await toast.waitFor();
        assert.match(await toast.innerText(), /Restart complete/);
        assert.equal(await page.locator('main .restart-toast').count(), 0);
        await toast.waitFor({ state: 'detached', timeout: 8000 });
        await page.goto(base + 'proxmox');
        await page.getByRole('heading', { name: 'Proxmox Cluster', exact: true }).waitFor();
        await page.waitForFunction(() => document.querySelector('.pve-stat strong')?.textContent === '1');
        assert.equal(await toast.count(), 0);
        assert.equal(await page.getByRole('button', { name: /Background (vm|lxc)/ }).count(), 0);
      }
      restartRecord = { ...restartRecord, id: 'missing-receipt', name: 'Recovery lxc', task: null, phase: 'unknown' };
      await page.goto(base);
      await page
        .getByRole('region', { name: 'Guest restarts' })
        .getByRole('button', { name: /Recovery lxc/ })
        .click();
      const uncertain = page.getByRole('dialog', { name: 'Restart CT · Recovery lxc' });
      assert.equal(await uncertain.getByRole('button', { name: 'Start CT', exact: true }).count(), 0);
      const historyUrl = await uncertain.getByRole('link', { name: 'View guest task history' }).getAttribute('href');
      await page.goto(new URL(historyUrl, base).toString());
      await page.locator('.task-manager').getByText('Recovery lxc', { exact: true }).waitFor();
      assert.equal(await page.getByRole('heading', { name: 'Task Details' }).count(), 0);
      assert.deepEqual(restartWrites, ['reboot', 'start', 'start']);
    }
    if (process.env.LAYOUT_CONNECTION_CHOICES) {
      if (base.startsWith('https:')) {
        guestKey = undefined;
        await page.goto(base + 'settings?tab=Connections');
        await page.getByRole('button', { name: copy('SSH Key Manager'), exact: true }).click();
        const manager = page.locator('.managed-keys');
        await manager.locator('select option').nth(1).waitFor({ state: 'attached' });
        await manager.locator('select').selectOption({ index: 1 });
        await manager.getByRole('button', { name: copy('Check host key') }).click();
        await manager.getByRole('button', { name: copy('Confirm and generate key') }).click();
        await manager.getByRole('button', { name: copy('Verify installed key') }).waitFor();
        assert.ok(await manager.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        assert.ok(await manager.getByText(/umask 077/).count());
      }
      const openPicker = async () => {
        await page.goto(base + 'settings?tab=Connections');
        await page
          .getByRole('button', { name: copy('Add Connection'), exact: true })
          .first()
          .click();
        return page.getByRole('dialog', { name: copy('Add a connection'), exact: true });
      };
      const chooseCard = async title => {
        const picker = await openPicker();
        await picker
          .locator('.connection-catalog button')
          .filter({ has: page.getByText(copy(title), { exact: true }) })
          .click();
      };
      const picker = await openPicker();
      await picker.waitFor();
      assert.equal(await picker.locator('.connection-catalog button').count(), 3);
      await chooseCard('Docker host');
      const advanced = page.locator('.connection-setup-flow details').filter({ hasText: 'Direct Docker API' });
      assert.equal(await advanced.evaluate(element => element.open), false);
      await advanced.locator('summary').click();
      await advanced.getByRole('button', { name: copy('Direct Docker API'), exact: true }).click();
      await page.getByLabel('Docker HTTPS endpoint', { exact: true }).waitFor();
      await page
        .getByRole('dialog', { name: copy('Docker Connection'), exact: true })
        .getByRole('button', { name: copy('Back to Docker setup'), exact: true })
        .click();
      await page.getByLabel('Docker host', { exact: true }).waitFor();
      await chooseCard('TrueNAS');
      await page.getByLabel('HTTPS endpoint', { exact: false }).waitFor();
      await page.goto(base + 'settings?tab=Integrations');
      await page.getByRole('heading', { name: copy('Notification Channels'), exact: true }).waitFor();
      assert.equal(await page.locator('.notification-settings-channel').count(), 9);
      assert.equal(await page.getByLabel('Search settings', { exact: true }).count(), 0);
      assert.equal(
        await page
          .locator('.notification-settings-channel img')
          .evaluateAll(images => images.every(i => i.complete && i.naturalWidth > 0)),
        true,
      );
      await page.getByRole('button', { name: 'Edit Notification Preferences', exact: true }).click();
      const severity = page.getByLabel('Minimum notification severity', { exact: true });
      await severity.selectOption('critical');
      await page.getByLabel('Delivery timing', { exact: true }).selectOption('digest');
      await page.getByLabel('Digest interval', { exact: true }).selectOption('30');
      await page.getByLabel('Repeat active alerts', { exact: true }).selectOption('240');
      const quiet = page.getByRole('switch', { name: 'Quiet hours (UTC)' });
      await quiet.check();
      await page.getByLabel('Start (UTC)', { exact: true }).fill('23:15');
      await page.getByRole('button', { name: 'Save Notification Preferences', exact: true }).click();
      await page.getByRole('button', { name: 'Edit Notification Preferences', exact: true }).waitFor();
      assert.equal(deliveryPrefs.minimumSeverity, 'critical');
      assert.equal(deliveryPrefs.quietStart, '23:15');
      assert.equal(deliveryPrefs.repeatMinutes, 240);
      assert.equal(deliveryPrefs.digestMinutes, 30);
      await page.getByRole('link', { name: 'Delivery History', exact: true }).click();
      const toolbar = page.locator('.delivery-history-page .notification-toolbar');
      await toolbar.waitFor();
      assert.ok(await page.locator('.topbar #workspace-search input[type=search]').isVisible());
      assert.equal(await toolbar.locator('input').count(), 0, 'Delivery History uses the shared header search');
      const filters = await toolbar.locator(':scope > select').evaluateAll(fields =>
        fields.map(field => ({
          label: field.getAttribute('aria-label'),
          top: Math.round(field.getBoundingClientRect().top),
        })),
      );
      assert.deepEqual(
        filters.map(field => field.label),
        ['Notification severity', 'Notification channel', 'Delivery status', 'Notification period'],
      );
      if (width > 900) assert.equal(new Set(filters.map(field => field.top)).size, 1, 'Delivery filters share one row');
      await page.getByLabel('Notification details sample').click();
      await page.getByRole('dialog').getByRole('heading', { name: 'Notification Delivery Details' }).waitFor();
      await page.keyboard.press('Escape');
      await page.getByRole('link', { name: 'Back to Integrations' }).click();
      await page.getByRole('button', { name: 'Edit Notification Preferences', exact: true }).click();
      assert.equal(await severity.inputValue(), 'critical');
      assert.equal(await page.getByLabel('Start (UTC)', { exact: true }).inputValue(), '23:15');

      await chooseCard('Proxmox');
      await page.getByRole('button', { name: copy('Edit cluster connection'), exact: true }).click();
      const guide = page.locator('.cluster-setup-guide');
      await guide.waitFor();
      assert.equal(await guide.getAttribute('open'), null);
      assert.equal(await guide.locator('summary svg').count(), 1);
      assert.equal(await guide.evaluate(e => getComputedStyle(e).paddingLeft), '16px');
      assert.equal(await guide.locator('summary').evaluate(e => getComputedStyle(e).color), 'rgb(245, 180, 75)');
      await guide.locator('summary').click();
      assert.notEqual(await guide.getAttribute('open'), null);
      await guide.locator('summary').click();
      assert.equal(await guide.getAttribute('open'), null);
      if (process.env.LAYOUT_SCREENSHOTS)
        await page
          .locator('.modal')
          .last()
          .screenshot({ path: `${process.env.LAYOUT_SCREENSHOTS}/${width}-proxmox-guide.png` });
      for (const [setup, label, host] of [
        ['docker', 'Docker host', 'node01:qemu/100'],
        ['proxmox-node', 'Proxmox node', 'node:node01'],
      ]) {
        if (setup === 'docker') await chooseCard('Docker host');
        else await page.goto(base + 'settings?tab=Connections&setup=proxmox-node');
        await page.getByLabel(label, { exact: true }).selectOption(host);
        assert.equal(await page.getByRole('button', { name: 'Generate Pairing Code', exact: true }).count(), 0);
        assert.equal(await page.getByRole('button', { name: 'Prepare Manual Installer', exact: true }).count(), 0);
        const parent = page.getByLabel(label, { exact: true }).locator('xpath=ancestor::div[@role="dialog"][1]'),
          height = await parent.evaluate(e => e.getBoundingClientRect().height);
        await page.getByRole('button', { name: 'Connect Automatically with SSH', exact: true }).click();
        const ssh = page.getByRole('dialog', {
          name: setup === 'docker' ? 'Connect Docker host with SSH' : 'Connect Proxmox node with SSH',
          exact: true,
        });
        await ssh.waitFor();
        await ssh.locator('.automatic-node-pairing').waitFor({ state: 'visible' });
        assert.equal(
          await parent.locator('.automatic-node-pairing').count(),
          0,
          'SSH must not extend the host-selection page',
        );
        assert.equal(await ssh.evaluate(e => e.closest('.modal-backdrop').parentElement === document.body), true);
        assert.ok(Math.abs((await parent.evaluate(e => e.getBoundingClientRect().height)) - height) < 2);
        if (setup === 'docker') assert.ok(await parent.getByRole('option', { name: /Fixture.*Paired/ }).isDisabled());
        for (const dialog of [parent, ssh]) {
          const box = await dialog.evaluate(e => ({
            w: e.getBoundingClientRect().width,
            h: e.getBoundingClientRect().height,
            scroll: e.scrollWidth,
            inner: e.clientWidth,
            vh: window.innerHeight,
          }));
          assert.ok(
            box.w <= 546 && box.h < box.vh && box.scroll <= box.inner + 1,
            'Pairing stays compact without horizontal dialog overflow',
          );
        }
        const identity = ssh.getByText('SSH host key checked automatically.', { exact: true });
        const install = ssh.getByRole('button', { name: 'Install, Pair & Verify Automatically', exact: true });
        const consent = ssh.getByRole('checkbox', { name: 'Approve automatic node pairing', exact: true });
        await identity.waitFor();
        await ssh.getByLabel(copy('SSH / sudo password'), { exact: true }).fill('fixture-only');
        assert.ok(await install.isDisabled(), 'A password alone cannot authorize installation');
        await consent.check();
        assert.ok(await install.isEnabled(), 'A verified target, credentials and consent enable installation');
        if (setup === 'docker') {
          await ssh.getByLabel('Authentication method', { exact: true }).selectOption('key');
          assert.equal(await ssh.getByLabel('Sudo password', { exact: true }).count(), 0);
          await ssh
            .locator('input[type=file]')
            .setInputFiles({ name: 'fixture-key', mimeType: 'text/plain', buffer: Buffer.from('fixture key') });
          await install.click();
          const retry = ssh.getByRole('button', { name: 'Retry pairing', exact: true });
          const back = ssh.getByRole('button', { name: 'Back to host selection', exact: true });
          await retry.waitFor();
          assert.equal(
            Math.round((await retry.boundingBox()).y),
            Math.round((await back.boundingBox()).y),
            'Retry and Back remain on one row',
          );
        }
        await page.keyboard.press('Escape');
        await ssh.waitFor({ state: 'detached' });
        assert.ok(await parent.isVisible());
        assert.equal(await page.getByLabel(label, { exact: true }).inputValue(), host);
        await page.waitForFunction(() => document.activeElement?.textContent === 'Connect Automatically with SSH');
        assert.equal(
          await page
            .getByRole('button', { name: 'Connect Automatically with SSH', exact: true })
            .evaluate(e => e === document.activeElement),
          true,
        );
        await page.getByRole('button', { name: 'Connect Automatically with SSH', exact: true }).click();
        await ssh.waitFor();
        await ssh.getByLabel(copy('SSH / sudo password'), { exact: true }).waitFor();
        assert.equal(await ssh.getByLabel(copy('SSH / sudo password'), { exact: true }).inputValue(), '');
        await identity.waitFor();
        assert.equal(await consent.isChecked(), false);
        assert.ok(await install.isDisabled());
        if (process.env.LAYOUT_SCREENSHOTS)
          await ssh.screenshot({ path: `${process.env.LAYOUT_SCREENSHOTS}/${width}-${setup}-ssh-popup.png` });
        await ssh.getByRole('button', { name: copy('Close dialog'), exact: true }).click();
        await ssh.waitFor({ state: 'detached' });
      }
    }
    if (process.env.LAYOUT_PROXMOX_SAVE) {
      const beforeSaves = clusterSaves,
        beforeTests = clusterTests;
      await page.goto(base + 'settings?tab=Connections&setup=proxmox');
      const form = page.locator('.cluster-form');
      await form.waitFor();
      assert.equal(await form.locator('select').count(), 0, 'Removed access selector must be absent');
      const guide = form.locator('details.cluster-setup-guide');
      assert.equal(await guide.count(), 1);
      assert.equal(await guide.getAttribute('open'), null);
      await guide.locator('summary').click();
      assert.notEqual(await guide.getAttribute('open'), null);
      await guide.locator('summary').click();
      assert.equal(await guide.getAttribute('open'), null);
      for (const [name, value] of Object.entries({
        name: 'Fixture Lab',
        host: 'pve.test',
        port: '8006',
        tokenId: 'iclusters@pve!hub',
        tokenSecret: 'fixture-only',
      }))
        await form.locator(`[name=${name}]`).fill(value);
      await form.getByRole('button', { name: 'Test Connection', exact: true }).click();
      await page.waitForFunction(() =>
        document.querySelector('.cluster-form')?.textContent.includes('Connection verified'),
      );
      assert.equal(clusterSaves, beforeSaves);
      assert.equal(clusterTests, beforeTests + 1);
      await form.getByRole('button', { name: 'Save', exact: true }).click();
      await page.locator('.connection-success').waitFor();
      assert.match(await page.locator('.connection-success').innerText(), /power and configuration access verified/);
      assert.equal(clusterSaves, beforeSaves + 1);
      assert.equal(await page.getByLabel('Proxmox administrator password', { exact: true }).count(), 0);
      await page.waitForFunction(() => !document.querySelector('.cluster-form'));
    }
    if (process.env.LAYOUT_CHECK_ICON_INTERACTIONS === '1') {
      await page.goto(base + 'tools/shell');
      await page.locator('.nav-toggle').waitFor();
      await page.waitForTimeout(200);
      const clear = value => value === 'rgba(0, 0, 0, 0)' || value === 'transparent';
      for (const selector of ['.nav-toggle', '.notification-bell', '.shell-saved', '.shell-view-switch .icon-btn']) {
        const control = page.locator(selector).first();
        if (!(await control.count())) throw Error('Missing representative icon control: ' + selector);
        await page.mouse.move(0, 0);
        await control.evaluate(element => element.blur());
        await page.waitForTimeout(220);
        const before = await control.boundingBox();
        assert.ok(
          clear(await control.evaluate(element => getComputedStyle(element).backgroundColor)),
          selector + ': transparent at rest',
        );
        await control.hover();
        await page.waitForTimeout(220);
        assert.ok(
          clear(await control.evaluate(element => getComputedStyle(element).backgroundColor)),
          selector + ': hover stays transparent',
        );
        const after = await control.boundingBox();
        assert.equal(after.width, before.width, selector + ': hover keeps width');
        assert.equal(after.height, before.height, selector + ': hover keeps height');
        await page.mouse.move(0, 0);
        await page.keyboard.press('Tab');
        await control.focus();
        await page.waitForTimeout(220);
        assert.equal(
          await control.evaluate(element => getComputedStyle(element).outlineStyle),
          'solid',
          selector + ': keyboard focus remains visible',
        );
        assert.ok(
          clear(await control.evaluate(element => getComputedStyle(element).backgroundColor)),
          selector + ': keyboard focus stays transparent',
        );
        await control.evaluate(element => {
          element.blur();
          element.disabled = true;
        });
        await control.hover({ force: true });
        await page.waitForTimeout(220);
        assert.ok(
          clear(await control.evaluate(element => getComputedStyle(element).backgroundColor)),
          selector + ': disabled controls do not acquire a hover background',
        );
        await control.evaluate(element => (element.disabled = false));
        await page.mouse.move(0, 0);
      }
      assert.ok(
        !clear(
          await page.locator('.notification-bell-count').evaluate(element => getComputedStyle(element).backgroundColor),
        ),
        'Notification badge remains visible',
      );
      for (const selector of ['.shell-host-icon', '.shell-host-icon.node', '.shell-host-icon.ct']) {
        const icon = page.locator(selector).first();
        if (await icon.count())
          assert.ok(
            clear(await icon.evaluate(element => getComputedStyle(element).backgroundColor)),
            selector + ': no decorative background',
          );
      }
      assert.ok(
        await page
          .locator('.shell-host')
          .first()
          .evaluate(element => {
            const style = getComputedStyle(element);
            return style.backgroundImage !== 'none' || style.backgroundColor !== 'rgba(0, 0, 0, 0)';
          }),
        'Resource cards retain their surface',
      );
      if (process.env.LAYOUT_SCREENSHOTS) {
        mkdirSync(process.env.LAYOUT_SCREENSHOTS, { recursive: true });
        await page.screenshot({
          path: `${process.env.LAYOUT_SCREENSHOTS}/${width}-transparent-shell.png`,
          fullPage: true,
        });
        await page.locator('.nav-toggle').hover();
        await page.screenshot({ path: `${process.env.LAYOUT_SCREENSHOTS}/${width}-icon-hover.png` });
      }
    }
    if (process.env.LAYOUT_CHECK_MOTION === '1') {
      await page.goto(base);
      await page.locator('#header-language').waitFor();
      for (const reduced of [false, true]) {
        await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
        await page.locator('#header-language').click();
        const options = page.locator('#header-language-options');
        await options.waitFor();
        await page.waitForFunction(
          e => Number(getComputedStyle(e).opacity) === 1 && getComputedStyle(e).transform === 'none',
          await options.elementHandle(),
        );
        await page.keyboard.press('Escape');
        assert.equal(await options.count(), 0);
        await page.getByRole('button', { name: copy('Add Widget') }).click();
        const modal = page.getByRole('dialog');
        await modal.waitFor();
        await page.waitForFunction(
          e => Number(getComputedStyle(e).opacity) === 1 && getComputedStyle(e).transform === 'none',
          await modal.elementHandle(),
        );
        await page.keyboard.press('Escape');
        await modal.waitFor({ state: 'detached' });
      }
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.locator('#header-language').click();
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.waitForFunction(
        e => Number(getComputedStyle(e).opacity) === 1 && getComputedStyle(e).transform === 'none',
        await page.locator('#header-language-options').elementHandle(),
      );
      await page.keyboard.press('Escape');
      await page.emulateMedia({ reducedMotion: 'no-preference' });
    }
    if (process.env.LAYOUT_STORAGE_POPUPS) {
      await page.goto(base + 'storage');
      await page.locator('.storage-pool-table tbody tr').nth(1).waitFor();
      assert.equal(
        await page.locator('.storage-overview-grid aside,.storage-inline-inspect,.storage-distribution').count(),
        0,
      );
      const selectWithoutPopup = async row => {
        assert.equal(await row.getAttribute('data-row-action'), 'select');
        for (const cell of await row.locator('td:not(:last-child)').all()) {
          await cell.click();
          assert.equal(await page.getByRole('dialog').count(), 0, 'Selecting content must not inspect');
          assert.equal(await row.getAttribute('aria-selected'), 'true');
        }
        await row.focus();
        for (const key of ['Enter', 'Space']) {
          await page.keyboard.press(key);
          assert.equal(await page.getByRole('dialog').count(), 0, 'Keyboard selection must not inspect');
        }
      };
      await selectWithoutPopup(page.locator('.storage-pool-table tbody tr').first());
      await selectWithoutPopup(page.locator('.storage-pool-table tbody tr').nth(1));
      assert.equal(await page.locator('.storage-pool-table tbody tr[aria-selected=true]').count(), 1);
      await page.locator('.storage-top').first().click();
      assert.equal(await page.getByRole('dialog').count(), 0, 'Usage selections do not open inspection');
      const poolEye = page.locator('.storage-pool-table tbody tr').nth(1).locator('.table-action').first();
      await poolEye.click();
      let popup = page.getByRole('dialog', { name: copy('Inspect Pool'), exact: true });
      await popup.waitFor();
      assert.ok(await popup.locator('.storage-distribution').isVisible());
      assert.ok((await popup.locator('.storage-inspected-pool').innerText()).includes('node02'));
      assert.equal(await popup.locator('.distribution-summary-legend button').count(), 2);
      const inViewport = async locator => {
        const box = await locator.boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= width + 1, 'Storage popup stays inside viewport');
        assert.equal(
          await locator.evaluate(e => e.scrollWidth <= e.clientWidth + 1),
          true,
          'Storage popup content does not overflow',
        );
      };
      await inViewport(popup);
      if (process.env.LAYOUT_SCREENSHOTS)
        await popup.screenshot({ path: `${process.env.LAYOUT_SCREENSHOTS}/${width}-pool-popup.png` });
      await page.keyboard.press('Escape');
      await popup.waitFor({ state: 'detached' });
      assert.equal(await poolEye.evaluate(e => e === document.activeElement), true);
      await page.goto(base + 'storage?tab=Disks');
      await page.locator('.disk-layout tbody tr').nth(1).waitFor();
      assert.equal(await page.locator('.disk-detail-card').count(), 0);
      await selectWithoutPopup(page.locator('.disk-layout tbody tr').nth(1));
      await page.locator('.disk-capacity-list button').last().click();
      assert.equal(await page.getByRole('dialog').count(), 0, 'Capacity selections do not inspect');
      const diskEye = page.locator('.disk-layout tbody tr').nth(1).locator('.table-action');
      await diskEye.click();
      popup = page.getByRole('dialog', { name: copy('Disk Details'), exact: true });
      await popup.waitFor();
      assert.ok((await popup.innerText()).includes('serial-node02'));
      assert.ok(!(await popup.innerText()).includes('serial-node01'));
      await inViewport(popup);
      await popup.getByRole('button', { name: copy('Refresh S.M.A.R.T.'), exact: true }).click();
      await page.locator('.disk-smart pre').waitFor();
      await popup.getByRole('button', { name: copy('View Details'), exact: true }).click();
      const report = page.getByRole('dialog', { name: copy('Disk Report'), exact: true });
      await report.waitFor();
      assert.ok((await report.locator('pre').innerText()).includes('serial-node02'));
      await page.keyboard.press('Escape');
      await report.waitFor({ state: 'detached' });
      assert.ok(await popup.isVisible());
      if (process.env.LAYOUT_SCREENSHOTS)
        await popup.screenshot({ path: `${process.env.LAYOUT_SCREENSHOTS}/${width}-disk-popup.png` });
      await page.keyboard.press('Escape');
      await popup.waitFor({ state: 'detached' });
      assert.equal(await diskEye.evaluate(e => e === document.activeElement), true);
      await page.goto(base + 'storage?tab=' + encodeURIComponent('Datasets / Volumes'));
      await page.locator('.dataset-layout tbody tr').nth(1).waitFor();
      for (const resource of popupVolumes) {
        const row = page.locator('.dataset-layout tbody tr').filter({ hasText: resource.name });
        await row
          .locator('button')
          .filter({ hasText: copy('Edit') })
          .click();
        popup = page.getByRole('dialog', { name: copy('Edit Dataset / Volume'), exact: true });
        await popup.locator('.storage-resource-edit').waitFor();
        await inViewport(popup);
        const actions = popup.locator('.storage-edit-actions'),
          cancel = actions.getByRole('button', { name: copy('Cancel'), exact: true }),
          save = actions.getByRole('button', { name: copy('Save Changes'), exact: true }),
          a = await cancel.boundingBox(),
          b = await save.boundingBox(),
          form = await popup.locator('form').boundingBox();
        assert.ok(Math.abs(a.y - b.y) < 2, 'Cancel and Save share one row');
        assert.ok(
          a.height >= 40 && a.height <= 64 && b.height >= 40 && b.height <= 64,
          'Edit buttons have normal touch target heights',
        );
        assert.ok(a.x >= form.x && b.x + b.width <= form.x + form.width + 1);
        assert.equal(
          await actions.evaluate(e => getComputedStyle(e).gridColumn),
          '1 / -1',
          'Edit actions span both form columns',
        );
        if (process.env.LAYOUT_SCREENSHOTS && resource.provider === 'proxmox')
          await popup.screenshot({ path: `${process.env.LAYOUT_SCREENSHOTS}/${width}-dataset-actions.png` });
        await cancel.click();
        await popup.waitFor({ state: 'detached' });
      }
    }
    if (process.env.LAYOUT_CHECK_HEADER_LANGUAGE === '1') {
      await page.goto(base);
      await page.locator('#header-language').waitFor();
      const trigger = page.locator('#header-language'),
        profile = page.locator('.sidebar-account .profile-trigger').first(),
        bell = page.locator('.notification-bell');
      assert.equal(await page.locator('.topbar .profile-trigger').count(), 0);
      assert.ok((await bell.boundingBox()).x < (await trigger.boundingBox()).x);
      await trigger.click();
      await page.keyboard.press('End');
      assert.equal(
        await page
          .locator('#header-language-options [data-locale="pt-PT"]')
          .evaluate(e => e === document.activeElement),
        true,
      );
      await page.keyboard.press('Escape');
      assert.equal(await trigger.evaluate(e => e === document.activeElement), true);
      for (const [locale, code, , title] of languageChoices) {
        await trigger.click();
        const menu = page.locator('#header-language-options');
        assert.equal(await menu.locator('[role=option]').count(), 5);
        assert.equal(await menu.locator('img').count(), 0);
        const box = await menu.boundingBox();
        assert.ok(
          box.x >= 0 && box.x + box.width <= width,
          'Language dropdown stays in the viewport: ' +
            JSON.stringify({
              width,
              box,
              style: await menu.evaluate(e => ({
                width: getComputedStyle(e).width,
                minWidth: getComputedStyle(e).minWidth,
                position: getComputedStyle(e).position,
                right: getComputedStyle(e).right,
                padding: getComputedStyle(e).padding,
              })),
            }),
        );
        if (process.env.LAYOUT_SCREENSHOTS && locale === 'fr-FR')
          await page.screenshot({ path: `${process.env.LAYOUT_SCREENSHOTS}/${width}-header-language-menu.png` });
        await menu.locator(`[data-locale="${locale}"]`).click();
        await page.getByRole('heading', { name: title, exact: true }).waitFor();
        assert.equal(await trigger.innerText(), code);
        assert.equal(await page.evaluate(() => localStorage.getItem('iclusters_language')), locale);
        assert.equal(await page.evaluate(() => localStorage.getItem('iclusters_access_token')), 'layout-fixture');
        assert.equal(await trigger.evaluate(e => e === document.activeElement), true);
        await page.reload();
        await page.getByRole('heading', { name: title, exact: true }).waitFor();
        assert.equal(await trigger.innerText(), code);
      }
      await trigger.click();
      await bell.click();
      assert.equal(await page.locator('#header-language-options').count(), 0);
      const notifications = page.locator('#header-notification-panel');
      await notifications.waitFor();
      const notificationBox = await notifications.boundingBox();
      assert.ok(
        notificationBox.x >= 0 && notificationBox.x + notificationBox.width <= width,
        'Alerts remain within the viewport',
      );
      await page.keyboard.press('Escape');
      if (width <= 800) await page.locator('.nav-toggle').click();
      await profile.click();
      await page.locator('.sidebar-popover [role=menuitem]').first().waitFor();
      await page.keyboard.press('Escape');
      assert.equal(await profile.evaluate(e => e === document.activeElement), true);
      if (width <= 800) await page.keyboard.press('Escape');
      await page.goto(base + 'settings?tab=Appearance');
      await page.locator('#interface-language').waitFor();
      const search = page.locator('#workspace-search input').first();
      await search.fill('language');
      const saved = await search.elementHandle();
      await trigger.click();
      await page.locator('#header-language-options [data-locale="fr-FR"]').click();
      await page.waitForFunction(() => document.documentElement.lang === 'fr-FR');
      assert.equal(await page.locator('#interface-language').innerText(), 'Français');
      assert.equal(await search.inputValue(), 'language');
      assert.equal(await saved.evaluate(e => e === document.querySelector('#workspace-search input')), true);
      await page.locator('#interface-language').click();
      await page.locator('#interface-language-options [data-locale="de-DE"]').click();
      await page.waitForFunction(() => document.documentElement.lang === 'de-DE');
      assert.equal(await trigger.innerText(), 'DE');
      await trigger.click();
      await page.locator(`#header-language-options [data-locale="${auditLocale}"]`).click();
      await page.waitForFunction(locale => document.documentElement.lang === locale, auditLocale);
      if (process.env.LAYOUT_SCREENSHOTS) {
        await page.goto(base);
        await trigger.waitFor();
        await page.screenshot({ path: `${process.env.LAYOUT_SCREENSHOTS}/${width}-header-controls.png` });
      }
    }
    if (process.env.LAYOUT_CHECK_LANGUAGES === '1') {
      await page.goto(base);
      if (width > 800) {
        const photo = page.locator('.sidebar-account .saved-account-picture'),
          sidebar = page.locator('#primary-navigation');
        for (let pass = 0; pass < 2; pass++) {
          await photo.waitFor();
          const bounds = await photo.boundingBox(),
            rail = await sidebar.boundingBox(),
            trigger = await page.locator('.sidebar-account .profile-trigger').boundingBox();
          assert.equal(bounds.width, 36, 'The saved avatar uses the 36px size in both sidebar states');
          assert.equal(bounds.height, 36);
          assert.ok(bounds.x >= rail.x && bounds.x + bounds.width <= rail.x + rail.width);
          assert.ok(bounds.y >= trigger.y && bounds.y + bounds.height <= trigger.y + trigger.height);
          await page.locator('.nav-toggle').click();
        }
      }
      const themeButton = page.locator('.header-theme button').first();
      assert.ok((await themeButton.boundingBox()).x > (await page.locator('#header-language').boundingBox()).x);
      const savedAppearance = await page.evaluate(() => localStorage.getItem('iclusters_appearance'));
      assert.equal(await themeButton.getAttribute('role'), 'switch');
      const switchBox = await themeButton.boundingBox();
      assert.ok(switchBox.x >= 0 && switchBox.x + switchBox.width <= width && switchBox.height >= 40);
      const originalTheme = await page.evaluate(() => document.documentElement.dataset.theme);
      for (const input of ['click', 'keyboard']) {
        const previousTheme = await page.evaluate(() => document.documentElement.dataset.theme);
        const next = previousTheme === 'dark' ? 'light' : 'dark';
        if (input === 'click') await themeButton.click();
        else {
          await themeButton.focus();
          await page.keyboard.press('Space');
        }
        assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), next);
        assert.equal(await themeButton.getAttribute('aria-checked'), String(next === 'dark'));
        assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('iclusters_appearance')).theme), next);
        assert.equal(await page.locator('.header-theme [role=menu]').count(), 0);
      }
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), originalTheme);
      await page.reload();
      await themeButton.waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), originalTheme);
      await page.evaluate(
        saved =>
          saved === null
            ? localStorage.removeItem('iclusters_appearance')
            : localStorage.setItem('iclusters_appearance', saved),
        savedAppearance,
      );
      await page.reload();
      if (width <= 800) await page.locator('.nav-toggle').click();
      await page.locator('.sidebar-account .profile-trigger').click();
      await page.getByRole('menuitem', { name: copy('View account'), exact: true }).click();
      const account = page.locator('main .account-page');
      await account.getByRole('tab', { name: copy('Profile'), exact: true }).waitFor();
      assert.equal(new URL(page.url()).pathname, '/account');
      assert.equal(await page.getByRole('dialog').count(), 0);
      await account.getByRole('tab', { name: copy('Security'), exact: true }).click();
      await page.reload();
      await account.getByRole('tab', { name: copy('Security'), exact: true, selected: true }).waitFor();
      await page.goBack();
      await page.locator('.overview-toolbar').waitFor();
      await page.goto(base + 'settings?tab=General&account=security');
      await account.getByRole('tab', { name: copy('Security'), exact: true, selected: true }).waitFor();
      await page.goto(base + 'users');
      await page.getByRole('button', { name: 'View account for Layout Review' }).click();
      await account.getByRole('heading', { name: copy('View account'), exact: true }).waitFor();
      assert.equal(new URL(page.url()).searchParams.get('account'), 'owner');
      assert.equal(await page.locator('.users-list,[role=dialog]').count(), 0);
      await page.reload();
      await account.locator('.account-identity').waitFor();
      await page.goBack();
      await page.locator('.users-list').waitFor();
      for (const [locale, code, name, title] of languageChoices) {
        await page.goto(base + 'settings?tab=Appearance');
        await page.locator('#interface-language').waitFor();
        const search = page.locator('#workspace-search input').first();
        await search.fill('language');
        const saved = await search.elementHandle();
        await page.locator('#interface-language').click();
        const options = page.locator('.language-options [role=option]');
        assert.equal(await options.count(), 5);
        assert.equal(await options.locator('img').count(), 0);
        await page.locator(`[data-locale="${locale}"]`).click();
        await page.waitForFunction(locale => document.documentElement.lang === locale, locale);
        assert.equal(
          await saved.evaluate(element => element === document.querySelector('#workspace-search input')),
          true,
          'Language switching retains the form element',
        );
        assert.equal(await search.inputValue(), 'language');
        assert.equal(await page.locator('#interface-language').innerText(), name);
        assert.equal(await page.evaluate(() => localStorage.getItem('iclusters_access_token')), 'layout-fixture');
        assert.equal(await page.evaluate(() => document.documentElement.dir), 'ltr');
        await page.goto(base);
        await page.getByRole('heading', { name: title, exact: true }).waitFor();
        assert.equal(await page.evaluate(() => localStorage.getItem('iclusters_language')), locale);
        if (locale === 'fr-FR') {
          await page.getByRole('link', { name: 'Rapports de performances', exact: true }).click();
          const range = page.getByRole('combobox', { name: 'Durée de réalisation', exact: true });
          await range.waitFor();
          assert.deepEqual(await range.locator('option').allTextContents(), [
            'Dernière heure',
            '24 dernières heures',
            'La semaine dernière',
            'Le mois dernier',
            "L'année dernière",
          ]);
          if (width <= 800) await page.locator('.nav-toggle').click();
          await page.locator('.sidebar-account .profile-trigger').first().click();
          await page.getByRole('menuitem', { name: 'Se déconnecter', exact: true }).waitFor();
          await page.keyboard.press('Escape');
        }
        await page.goto(base + 'settings');
        const feedback = page.locator('.feedback-trigger');
        await feedback.click();
        const dialog = page.getByRole('dialog');
        const words = locale.startsWith('en')
          ? {}
          : JSON.parse(
              readFileSync(new URL('../src/i18n/packs/' + code.toLowerCase() + '.json', import.meta.url), 'utf8'),
            );
        await dialog
          .getByRole('heading', { name: words['Feedback & Usage'] || 'Feedback & Usage', exact: true })
          .waitFor();
        await dialog.getByLabel(words['Reply email (optional)'] || 'Reply email (optional)').waitFor();
        await page.keyboard.press('Escape');
      }
      await page.goto(base + 'settings?tab=Appearance');
      await page.locator('#interface-language').click();
      await page.keyboard.press('End');
      assert.equal(
        await page.locator('[data-locale="pt-PT"]').evaluate(element => element === document.activeElement),
        true,
      );
      await page.keyboard.press('Escape');
      assert.equal(
        await page.locator('#interface-language').evaluate(element => element === document.activeElement),
        true,
      );
      await page.evaluate(() => {
        sessionStorage.setItem('language-login-audit', '1');
        localStorage.setItem('iclusters_language', 'fr-FR');
        localStorage.removeItem('iclusters_access_token');
      });
      await page.goto(base);
      await page.getByRole('heading', { name: 'Connectez-vous à votre compte', exact: true }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.dir), 'ltr');
      await page.evaluate(locale => {
        sessionStorage.removeItem('language-login-audit');
        localStorage.setItem('iclusters_language', locale);
      }, auditLocale);
    }
    await page.goto(base);
    await page.getByRole('button', { name: copy('Add Widget') }).click();
    await page.getByRole('dialog').waitFor();
    if (checkActionRows)
      failures.push(
        ...(await page.getByRole('dialog').last().evaluate(actionLayoutIssues)).map(
          issue => width + 'px dialog: ' + issue,
        ),
      );
    assert.ok(await page.getByRole('button', { name: copy('Close dialog'), exact: true }).isVisible());
    await page.getByRole('button', { name: copy('Close dialog'), exact: true }).click();
    await page.evaluate(() =>
      window.dispatchEvent(
        new CustomEvent('iclusters-ssh-approval', {
          detail: {
            target: 'docker:11111111-1111-4111-8111-111111111111',
            path: '/docker/updates/image/install',
            dockerHost: '11111111-1111-4111-8111-111111111111:node',
            method: 'POST',
            body: {},
            resolve() {},
            reject() {},
          },
        }),
      ),
    );
    await page.getByLabel(copy('SSH username'), { exact: true }).waitFor();
    assert.ok(await page.getByLabel(copy('SSH / sudo password'), { exact: true }).isVisible());
    if (checkActionRows)
      failures.push(
        ...(await page.getByRole('dialog').last().evaluate(actionLayoutIssues)).map(
          issue => width + 'px dialog: ' + issue,
        ),
      );
    await page.getByRole('button', { name: copy('Close dialog'), exact: true }).click();
  }
  console.log(
    `Reviewed ${selectedRoutes.length * widths.length} page/section layouts and ${widths.length * 2} dialogs.`,
  );
  assert.deepEqual(failures, []);
  console.log('No page overflow, escaped controls, broken dashboard words or runtime errors.');
  if (checkRefresh) console.log(`Verified ${refreshControls} refresh controls request data and visibly rotate.`);
} finally {
  await browser?.close();
  if (server.close) await server.close();
  else await new Promise(resolve => server.httpServer.close(resolve));
}
