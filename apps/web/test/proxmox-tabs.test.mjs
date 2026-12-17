import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';
const rootPath = fileURLToPath(new URL('../', import.meta.url));
async function component(file) {
  const directory = fs.mkdtempSync(path.join(rootPath, 'node_modules', 'audit-ui-'));
  const result = await build({
    entryPoints: [path.join(rootPath, 'src', file)],
    bundle: true,
    format: 'esm',
    platform: 'node',
    packages: 'external',
    loader: { '.css': 'empty' },
    jsx: 'automatic',
    write: false,
    plugins: [
      {
        name: 'fixture-api',
        setup(b) {
          b.onResolve({ filter: /^@xterm\// }, () => ({ path: 'terminal', namespace: 'terminal' }));
          b.onLoad({ filter: /.*/, namespace: 'terminal' }, () => ({
            contents: `export class Terminal {cols=100;rows=28;loadAddon(){}open(){}onData(fn){globalThis.__terminalInput=fn;return {dispose(){}}}write(){}dispose(){}focus(){}getSelection(){return 'selected'}clear(){}paste(text){globalThis.__terminalInput(text)}}export class FitAddon{fit(){}}`,
          }));
          b.onResolve({ filter: /\/api$/ }, () => ({ path: 'fixture-api', namespace: 'fixture' }));
          b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents: `export const clearTokens=()=>{};export const api=(...a)=>globalThis.__auditApi(...a);export const confirmedApi=(...a)=>globalThis.__auditConfirmed(...a);export function setDockerHost(id){localStorage.setItem('iclusters_docker_host',id);window.dispatchEvent(new Event('iclusters-connection'));}`,
          }));
        },
      },
    ],
  });
  const modulePath = path.join(directory, 'component.mjs');
  fs.writeFileSync(modulePath, result.outputFiles[0].text);
  const module = await import(pathToFileURL(modulePath));
  return { module, cleanup: () => fs.rmSync(directory, { recursive: true, force: true }) };
}
function Location() {
  const location = useLocation(),
    navigate = useNavigate();
  return React.createElement(
    React.Fragment,
    null,
    React.createElement('output', {
      'data-location': location.pathname + location.search,
      'data-state': JSON.stringify(location.state),
    }),
    React.createElement('button', { onClick: () => navigate(-1) }, 'Audit Back'),
    React.createElement('button', { onClick: () => navigate(1) }, 'Audit Forward'),
  );
}
function InventoryRoute({ component, props }) {
  const location = useLocation();
  return location.pathname === '/tools/shell' ? null : React.createElement(component, props);
}
async function mounted(
  file,
  props,
  api,
  mobile = true,
  strict = false,
  entry = '/proxmox',
  exportName = 'default',
  routeInventory = false,
) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://iclusters.test' });
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
  const originals = {};
  for (const k of [
    'window',
    'document',
    'localStorage',
    'Event',
    'CustomEvent',
    'HTMLElement',
    'FormData',
    'ResizeObserver',
    'requestAnimationFrame',
  ]) {
    originals[k] = globalThis[k];
    globalThis[k] = dom.window[k];
  }
  dom.window.HTMLElement.prototype.attachEvent = () => {};
  dom.window.HTMLElement.prototype.detachEvent = () => {};
  dom.window.matchMedia = () => ({ matches: mobile, addEventListener() {}, removeEventListener() {} });
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  globalThis.requestAnimationFrame = fn => {
    fn();
    return 1;
  };
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.__auditApi = api;
  globalThis.__auditConfirmed = api;
  dom.window.confirm = () => true;
  const built = await component(file),
    container = dom.window.document.getElementById('root'),
    root = createRoot(container);
  const Component = built.module[exportName];
  const render = async values => {
    await act(async () => {
      root.render(
        React.createElement(
          strict ? React.StrictMode : React.Fragment,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: [entry] },
            React.createElement(Location),
            routeInventory
              ? React.createElement(InventoryRoute, { component: Component, props: values })
              : React.createElement(Component, values),
          ),
        ),
      );
      await new Promise(r => setTimeout(r, 0));
    });
  };
  await render(props);
  return {
    dom,
    container,
    render,
    click: async button => {
      assert.ok(button, 'Expected control is rendered');
      await act(async () => {
        button.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
        await new Promise(r => setTimeout(r, 0));
      });
    },
    close: async () => {
      await act(async () => root.unmount());
      await new Promise(r => setTimeout(r, 10));
      dom.window.close();
      built.cleanup();
      for (const k of Object.keys(originals)) {
        if (originals[k] === undefined) delete globalThis[k];
        else globalThis[k] = originals[k];
      }
      if (navigatorDescriptor) Object.defineProperty(globalThis, 'navigator', navigatorDescriptor);
      else delete globalThis.navigator;
      delete globalThis.__auditApi;
      delete globalThis.__auditConfirmed;
    },
  };
}

const select = async (page, label, value) => {
  const el = page.container.querySelector(`[aria-label="${label}"]`);
  await act(async () => {
    el.value = value;
    el.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
  });
};
const button = (page, label) =>
  [...(page.container.querySelector('.vm-create-wizard') || page.container).querySelectorAll('button')].find(
    b => b.textContent.trim() === label,
  );
const guests = {
  nodes: [{ name: 'n1' }, { name: 'n2' }],
  vms: [
    { id: '101', node: 'n1', name: 'guest-one', status: 'stopped' },
    { id: '102', node: 'n2', name: 'guest-two', status: 'stopped' },
  ],
  lxc: [
    { id: '201', node: 'n1', name: 'ct-one', status: 'stopped' },
    { id: '202', node: 'n2', name: 'ct-two', status: 'stopped' },
  ],
  storage: [],
};
test('VM and CT filters limit the cards and Details actions use the displayed guest', async () => {
  for (const [file, label, expected] of [
    ['VirtualMachines', 'Filter VMs by node', '102'],
    ['LxcContainers', 'Filter containers by node', '202'],
  ]) {
    const writes = [];
    const page = await mounted(
      `pages/${file}.tsx`,
      { data: guests, role: 'operator', refresh: async () => {} },
      async (p, init) => {
        if (init?.method === 'POST') writes.push({ p, body: JSON.parse(init.body) });
        return { config: {}, history: [], interfaces: [], snapshots: [], errors: [] };
      },
    );
    try {
      await select(page, label, 'n2');
      assert.equal(page.container.querySelector('[role=dialog]'), null);
      await page.click(button(page, 'Details'));
      await page.click(button(page, 'Start'));
      assert.ok(writes[0].p.includes('/' + expected + '/start'));
      assert.equal(writes[0].body.node, 'n2');
    } finally {
      await page.close();
    }
  }
});
test('page-wide Refresh reloads mounted Storage and period selection requests matching history', async () => {
  const calls = [];
  const page = await mounted('pages/Proxmox.tsx', { management: () => null }, async p => {
    calls.push(p);
    if (p === '/auth/me') return { user: { role: 'owner' } };
    if (p === '/proxmox/storage') return { resources: [] };
    if (p.startsWith('/proxmox/tasks'))
      return {
        tasks: [{ upid: 'task', node: 'n1', status: 'RUNNING', starttime: Math.floor(Date.now() / 1000) }],
        nodes: [],
      };
    if (p.startsWith('/proxmox')) return { ...guests, cluster: { name: 'Fixture' }, clusterStatus: [], errors: [] };
    return { metrics: [], interfaces: [] };
  });
  try {
    assert.ok([...page.container.querySelectorAll('.badge.blue')].some(b => b.textContent === 'Running'));
    await select(page, 'Task history period', '168');
    assert.ok(calls.includes('/proxmox/tasks?hours=168'));
    await page.click(button(page, 'Storage'));
    const before = calls.filter(p => p === '/proxmox/storage').length;
    await page.click(page.container.querySelector('[aria-label="Refresh Proxmox"]'));
    assert.equal(calls.filter(p => p === '/proxmox/storage').length, before + 1);
  } finally {
    await page.close();
  }
});
test('empty node readings never establish Online cluster health', async () => {
  const page = await mounted('pages/Proxmox.tsx', { management: () => null }, async p =>
    p === '/auth/me'
      ? { user: { role: 'viewer' } }
      : p === '/proxmox'
        ? { nodes: [], vms: [], lxc: [], storage: [], errors: [], cluster: null }
        : {},
  );
  try {
    assert.ok(page.container.querySelector('.pve-health b').textContent === 'Unknown');
    assert.ok(!page.container.querySelector('.pve-heading').textContent.includes('Online'));
  } finally {
    await page.close();
  }
});
test('new task-log pages clear stale contents while the matching response is pending', async () => {
  let resolve;
  const page = await mounted('pages/ProxmoxTasks.tsx', { role: 'viewer', hours: '24' }, async p =>
    p.startsWith('/proxmox/tasks')
      ? { nodes: [{ node: 'n1' }], tasks: [{ upid: 'task', node: 'n1', status: 'OK', endtime: 2, starttime: 1 }] }
      : p.includes('start=500')
        ? new Promise(r => (resolve = r))
        : p.includes('/log')
          ? { logs: Array.from({ length: 500 }, (_, i) => ({ n: i + 1, t: 'old page line' })) }
          : { status: 'stopped', exitstatus: 'OK' },
  );
  try {
    await page.click(button(page, 'View'));
    await page.click(button(page, 'Next lines'));
    assert.ok(!page.container.querySelector('.task-log').textContent.includes('old page line'));
    await act(async () => resolve({ logs: [{ n: 501, t: 'new line' }] }));
    assert.ok(page.container.querySelector('.task-log').textContent.includes('new line'));
  } finally {
    await page.close();
  }
});
test('shared backup archive remains visible on either node after deduplication', async () => {
  const points = ['n1', 'n2'].map(node => ({
    id: node + '-archive',
    node,
    storage: 'backup',
    volid: 'backup:backup/test.vma.zst',
    size: 1,
  }));
  const page = await mounted(
    'pages/ProxmoxBackups.tsx',
    { archiveView: true, role: 'viewer', hours: '24', onTasks() {}, onStorage() {} },
    async p =>
      p === '/backups'
        ? { points, jobs: [{ id: 'job', node: 'n2' }] }
        : p === '/proxmox/storage'
          ? {
              resources: [
                { node: 'n1', name: 'backup', shared: true },
                { node: 'n2', name: 'backup', shared: true },
              ],
            }
          : p === '/proxmox'
            ? { nodes: [{ name: 'n1' }, { name: 'n2' }], vms: [], lxc: [] }
            : { tasks: [] },
  );
  try {
    assert.equal(page.container.querySelector('.backup-table tbody').children.length, 1);
    for (const node of ['n2', 'n1']) {
      await select(page, 'Backup node', node);
      assert.equal(page.container.querySelector('.backup-table tbody').children.length, 1);
      assert.ok(page.container.querySelector('.backup-table tbody').textContent.includes(node));
    }
  } finally {
    await page.close();
  }
});
test('Storage filters keep shared totals and constrain selected table rows', async () => {
  const resources = [
    {
      id: 'n1/shared',
      node: 'n1',
      name: 'shared',
      type: 'nfs',
      shared: true,
      status: 'offline',
      capacity: null,
      used: null,
    },
    {
      id: 'n2/shared',
      node: 'n2',
      name: 'shared',
      type: 'nfs',
      shared: true,
      status: 'online',
      capacity: 1024 ** 3,
      used: 1024 ** 2,
    },
  ];
  const page = await mounted('pages/ProxmoxStorage.tsx', { role: 'admin' }, async p =>
    p === '/proxmox/storage' ? { resources } : { history: [], content: [] },
  );
  try {
    const stat = [...page.container.querySelectorAll('.vm-stat')].find(e => e.textContent.includes('Total Storage'));
    assert.ok(stat.textContent.includes('1.0 GiB'));
    await select(page, 'Storage node', 'n2');
    assert.ok(page.container.querySelector('.storage-table tbody tr.selected').textContent.includes('n2'));
    assert.ok(!page.container.querySelector('.storage-table tbody').textContent.includes('n1'));
  } finally {
    await page.close();
  }
});
test('page-wide Refresh reaches Networks, Storage and Tasks queries', async () => {
  const calls = [];
  const page = await mounted('pages/Proxmox.tsx', { management: () => null }, async p => {
    calls.push(p);
    if (p === '/auth/me') return { user: { role: 'owner' } };
    if (p === '/settings')
      return { settings: { siteName: 'Fixture', refresh: 30 }, integrations: [], capabilities: {} };
    if (p === '/backups') return { jobs: [], points: [] };
    if (p === '/proxmox/network') return { nodes: [], interfaces: [] };
    if (p === '/proxmox/storage') return { resources: [] };
    if (p.startsWith('/proxmox/tasks')) return { tasks: [], nodes: [] };
    if (p.startsWith('/proxmox')) return { ...guests, cluster: { name: 'Fixture' }, clusterStatus: [], errors: [] };
    return { metrics: [], interfaces: [] };
  });
  try {
    assert.deepEqual(
      [...page.container.querySelectorAll('[role=tab]')].map(b => b.textContent),
      ['Overview', 'Nodes', 'Virtual Machines', 'LXC Containers', 'Storage', 'Networks', 'Tasks & Logs'],
    );
    for (const [tab, path] of [
      ['Networks', '/proxmox/network'],
      ['Storage', '/proxmox/storage'],
      ['Tasks & Logs', '/proxmox/tasks?hours=24'],
    ]) {
      await page.click([...page.container.querySelectorAll('[role=tab]')].find(b => b.textContent === tab));
      const tabbar = page.container.querySelector('.pve-tabbar'),
        stats = page.container.querySelector('.network-stats,.vm-stats,.task-stats');
      assert.ok(stats.compareDocumentPosition(tabbar) & 4, 'Summary cards precede navigation');
      const before = calls.filter(p => p === path).length;
      await page.click(page.container.querySelector('[aria-label="Refresh Proxmox"]'));
      assert.ok(calls.filter(p => p === path).length > before, tab);
    }
  } finally {
    await page.close();
  }
});
test('network edit explicitly clears existing fields while retaining populated ones', async () => {
  const writes = [];
  const page = await mounted('pages/ProxmoxNetworks.tsx', { role: 'admin' }, async (p, init) => {
    if (init?.method === 'PUT') {
      writes.push({ p, body: JSON.parse(init.body) });
      return {};
    }
    return p === '/proxmox/network'
      ? {
          nodes: [{ node: 'n1' }],
          interfaces: [
            {
              id: 'n1/vmbr0',
              node: 'n1',
              name: 'vmbr0',
              type: 'bridge',
              cidr: '192.0.2.1/24',
              gateway: '192.0.2.254',
              bridge_ports: 'eno1',
              comments: 'Old',
              status: 'up',
            },
          ],
        }
      : { history: [] };
  });
  try {
    await page.click(page.container.querySelector('[aria-label="Edit vmbr0 on n1"]'));
    const form = page.container.querySelector('.modal form');
    for (const field of ['cidr', 'gateway', 'bridge_ports', 'comments'])
      form.querySelector(`[name="${field}"]`).value = '';
    await act(async () => {
      form.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    assert.deepEqual(writes[0].body.clear, ['cidr', 'gateway', 'bridge_ports', 'comments']);
    assert.equal(writes[0].p, '/proxmox/network/n1/vmbr0');
  } finally {
    await page.close();
  }
});
test('Nodes filter limits cards and Details opens the chosen node', async () => {
  const data = {
    ...guests,
    nodes: [
      { name: 'n1', status: 'offline' },
      { name: 'n2', status: 'online' },
    ],
    nodeServices: [],
    clusterStatus: [],
  };
  const page = await mounted(
    'pages/ClusterNodes.tsx',
    { data, metrics: [], tasks: [], network: {}, hours: '24', role: 'admin', refresh: async () => {} },
    async p => ({ node: p.includes('n2') ? 'n2' : 'n1', config: {}, errors: [] }),
  );
  try {
    await select(page, 'Filter node status', 'online');
    assert.equal(page.container.querySelectorAll('.pve-resource-card').length, 1);
    await page.click(button(page, 'Details'));
    assert.ok(page.container.querySelector('.node-details').textContent.includes('n2'));
    assert.ok(!page.container.querySelector('.node-details').textContent.includes('n1'));
  } finally {
    await page.close();
  }
});
test('unavailable VM and partial network/storage inventories show Unknown counts', async () => {
  const vm = await mounted(
    'pages/VirtualMachines.tsx',
    { data: null, role: 'viewer', refresh: async () => {} },
    async () => ({}),
  );
  try {
    assert.ok(
      [...vm.container.querySelectorAll('.vm-stat')]
        .find(e => e.textContent.includes('Total VMs'))
        .textContent.includes('Unknown'),
    );
  } finally {
    await vm.close();
  }
  for (const [file, label] of [
    ['ProxmoxStorage', 'Storage Resources'],
    ['ProxmoxNetworks', 'Total Interfaces'],
  ]) {
    const page = await mounted(`pages/${file}.tsx`, { role: 'viewer' }, async () => ({
      resources: [],
      nodes: [],
      interfaces: [],
      errors: ['Permission denied'],
    }));
    try {
      assert.ok(
        [...page.container.querySelectorAll('.vm-stat')]
          .find(e => e.textContent.includes(label))
          .textContent.includes('Unknown'),
      );
    } finally {
      await page.close();
    }
  }
});

const reviewFixture = {
  nodes: [
    { name: 'n1', status: 'online', cores: 2, cpu: 1 },
    { name: 'n2', status: 'online', cores: 2, cpu: 2 },
  ],
  vms: [],
  lxc: [],
  storage: [],
  errors: [],
  nodeServices: [
    { id: 'n1:pveproxy', node: 'n1', service: 'pveproxy', name: 'pveproxy', status: 'running' },
    { id: 'n2:pvedaemon', node: 'n2', service: 'pvedaemon', name: 'pvedaemon', status: 'running' },
  ],
  cluster: { name: 'Fixture', url: 'https://pve.test' },
  clusterStatus: [],
};
const reviewApi = async p =>
  p === '/auth/me'
    ? { user: { role: 'owner' } }
    : p.startsWith('/proxmox/tasks')
      ? { tasks: [], nodes: [] }
      : p.startsWith('/proxmox/node/')
        ? { node: p.split('/')[3], errors: [] }
        : p === '/proxmox/storage'
          ? { resources: [], errors: [] }
          : p === '/proxmox/network'
            ? { nodes: [], interfaces: [], errors: [] }
            : p.startsWith('/proxmox')
              ? reviewFixture
              : { metrics: [], interfaces: [] };
const route = page => page.container.querySelector('[data-location]').getAttribute('data-location');

test('Proxmox documentation opens the official guide section for each tab', async () => {
  const page = await mounted('pages/Proxmox.tsx', { management: () => null }, reviewApi);
  try {
    const base = 'https://www.i-clusters.com/docs.html#manual-docs-proxmox-connection-md';
    const link = () => [...page.container.querySelectorAll('a')].find(a => a.textContent.trim() === 'Documentation');
    assert.equal(link()?.href, base);
    for (const [tab, section] of [
      ['Nodes', 'nodes-and-services'],
      ['Virtual Machines', 'virtual-machines'],
      ['LXC Containers', 'lxc-containers'],
      ['Storage', 'proxmox-storage'],
      ['Networks', 'proxmox-networks'],
      ['Tasks & Logs', 'tasks-and-logs'],
    ]) {
      await page.click(button(page, tab));
      assert.equal(link()?.href, base + '~' + section);
      assert.equal(link()?.target, '_blank');
    }
  } finally {
    await page.close();
  }
});

test('Proxmox tabs preserve URL context, reload selection and browser history', async () => {
  let page = await mounted('pages/Proxmox.tsx', { management: () => null }, reviewApi, true, false, '/proxmox?keep=1');
  let saved;
  try {
    await page.click(button(page, 'Networks'));
    assert.equal(new URLSearchParams(route(page).split('?')[1]).get('keep'), '1');
    await page.click(button(page, 'Storage'));
    assert.equal(new URLSearchParams(route(page).split('?')[1]).get('tab'), 'Storage');
    await page.click(button(page, 'Audit Back'));
    assert.equal(page.container.querySelector('[role=tab][aria-selected=true]').textContent, 'Networks');
    await page.click(button(page, 'Audit Forward'));
    assert.equal(page.container.querySelector('[role=tab][aria-selected=true]').textContent, 'Storage');
    saved = route(page);
  } finally {
    await page.close();
  }
  page = await mounted('pages/Proxmox.tsx', { management: () => null }, reviewApi, true, false, saved);
  try {
    assert.equal(page.container.querySelector('[role=tab][aria-selected=true]').textContent, 'Storage');
  } finally {
    await page.close();
  }
});
test('Overview Services opens the clicked node Services section', async () => {
  const page = await mounted('pages/Proxmox.tsx', { management: () => null }, reviewApi);
  try {
    await page.click(page.container.querySelector('[aria-label="List view"]'));
    const buttons = [...page.container.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Services');
    await page.click(buttons[1]);
    assert.ok(route(page).includes('node=n2'));
    assert.ok(route(page).includes('nodeTab=Services'));
    assert.ok(page.container.querySelector('.nodes-detail-head').textContent.startsWith('n2'));
    assert.equal(page.container.querySelector('.nodes-detail-tabs .active').textContent, 'Services');
    assert.ok(page.container.querySelector('.node-details').textContent.includes('pvedaemon'));
  } finally {
    await page.close();
  }
});
test('cluster health becomes Unknown after failed refresh and recovers on successful retry', async () => {
  let fail = false;
  const page = await mounted('pages/Proxmox.tsx', { management: () => null }, async p => {
    if (p === '/proxmox?refresh=1') fail = true;
    if ((p === '/proxmox' || p === '/proxmox?refresh=1') && fail) throw Error('Provider unreachable');
    return reviewApi(p);
  });
  try {
    assert.equal(page.container.querySelector('.pve-health b').textContent, 'Online');
    await page.click(page.container.querySelector('[aria-label="Refresh Proxmox"]'));
    assert.equal(page.container.querySelector('.pve-health b').textContent, 'Unknown');
    assert.ok(page.container.querySelector('[role=alert]').textContent.includes('Provider unreachable'));
    fail = false;
    globalThis.__auditApi = reviewApi;
    await page.click(page.container.querySelector('[aria-label="Refresh Proxmox"]'));
    assert.equal(page.container.querySelector('.pve-health b').textContent, 'Online');
  } finally {
    await page.close();
  }
});
test('node membership requires a reported cluster and node entry', async () => {
  for (const [clusterStatus, member] of [
    [[], false],
    [[{ type: 'node', name: 'n1' }], false],
    [
      [
        { type: 'cluster', name: 'reported-name' },
        { type: 'node', name: 'n1', local: 1 },
      ],
      true,
    ],
  ]) {
    const data = { ...reviewFixture, nodes: [{ name: 'n1', status: 'online' }], clusterStatus };
    const page = await mounted(
      'pages/ClusterNodes.tsx',
      {
        data,
        metrics: [],
        tasks: [],
        network: { interfaces: [] },
        hours: '24',
        role: 'viewer',
        refresh: async () => {},
      },
      async () => ({}),
    );
    try {
      await page.click(page.container.querySelector('[aria-label="List view"]'));
      assert.equal(page.container.querySelector('tbody').textContent.includes('Cluster member'), member);
      await page.click(button(page, 'Details'));
      assert.equal(page.container.querySelector('.node-information').textContent.includes('reported-name'), member);
    } finally {
      await page.close();
    }
  }
});
test('node detail failures remain visible across detail sections', async () => {
  const page = await mounted(
    'pages/ClusterNodes.tsx',
    {
      data: reviewFixture,
      metrics: [],
      tasks: [],
      network: { interfaces: [] },
      hours: '24',
      role: 'viewer',
      refresh: async () => {},
    },
    async () => {
      throw Error('Node details unavailable');
    },
  );
  try {
    await page.click(button(page, 'Details'));
    assert.ok(page.container.querySelector('[role=alert]').textContent.includes('Node details unavailable'));
    await page.click(button(page, 'Services'));
    assert.ok(page.container.querySelector('[role=alert]').textContent.includes('Node details unavailable'));
  } finally {
    await page.close();
  }
});
test('VM agent options report named, numeric, disabled and unavailable readings accurately', async () => {
  for (const [agent, expected] of [
    ['1', 'Enabled'],
    ['enabled=1,freeze-fs-on-backup=0', 'Enabled'],
    ['type=virtio,enabled=1', 'Enabled'],
    ['0', 'Disabled'],
    ['enabled=0', 'Disabled'],
    [undefined, 'Unknown'],
  ]) {
    const page = await mounted(
      'pages/VirtualMachines.tsx',
      {
        data: { ...reviewFixture, vms: [{ id: '101', node: 'n1', name: 'Fixture VM', status: 'running' }] },
        role: 'viewer',
        refresh: async () => {},
      },
      async () => ({
        config: agent === undefined ? {} : { agent },
        status: { status: 'running' },
        history: [],
        interfaces: { result: [] },
        errors: [],
      }),
    );
    try {
      await page.click(button(page, 'Details'));
      const row = [...page.container.querySelectorAll('.vm-summary-facts div')].find(
        d => d.querySelector('dt')?.textContent === 'QEMU Agent',
      );
      assert.equal(row.querySelector('dd').textContent, expected);
      assert.ok(!page.container.textContent.includes('\ufffd'));
      await page.click(button(page, 'Hardware'));
      const hardware = [...page.container.querySelectorAll('.vm-hardware dl div')].find(
        d => d.querySelector('dt')?.textContent === 'QEMU agent',
      );
      assert.equal(hardware.querySelector('dd').textContent, expected);
    } finally {
      await page.close();
    }
  }
});
test('network details and subsequent edits use the latest refreshed configuration', async () => {
  let cidr = '192.0.2.1/24';
  const inventory = () => ({
    nodes: [{ node: 'n1', status: 'online' }],
    errors: [],
    interfaces: [
      { id: 'n1/vmbr0', node: 'n1', name: 'vmbr0', iface: 'vmbr0', type: 'bridge', cidr, address: cidr, status: 'up' },
    ],
  });
  const page = await mounted('pages/ProxmoxNetworks.tsx', { role: 'owner' }, async p =>
    p === '/proxmox/network' ? inventory() : { node: 'n1', history: [], errors: [] },
  );
  try {
    await page.click(page.container.querySelector('[aria-label="View vmbr0 on n1"]'));
    cidr = '192.0.2.99/24';
    await page.click(button(page, 'Refresh'));
    await page.click(button(page, 'Edit Configuration'));
    assert.equal(page.container.querySelector('input[name=cidr]').value, cidr);
  } finally {
    await page.close();
  }
});
test('network edits block stale or removed configuration until explicitly reloaded', async () => {
  let cidr = '192.0.2.1/24',
    removed = false;
  const writes = [];
  const inventory = () => ({
    nodes: [{ node: 'n1' }],
    errors: [],
    interfaces: removed
      ? []
      : [{ id: 'n1/vmbr0', node: 'n1', name: 'vmbr0', iface: 'vmbr0', type: 'bridge', cidr, status: 'up' }],
  });
  const page = await mounted('pages/ProxmoxNetworks.tsx', { role: 'owner' }, async (p, init) => {
    if (init?.method === 'PUT') {
      writes.push(JSON.parse(init.body));
      return {};
    }
    return p === '/proxmox/network' ? inventory() : { node: 'n1', history: [], errors: [] };
  });
  try {
    await page.click(page.container.querySelector('[aria-label="Edit vmbr0 on n1"]'));
    cidr = '192.0.2.99/24';
    await page.click(button(page, 'Refresh'));
    assert.equal(button(page, 'Save Configuration').disabled, true);
    assert.ok(page.container.textContent.includes('changed after the editor opened'));
    await page.click(button(page, 'Reload Configuration'));
    assert.equal(page.container.querySelector('input[name=cidr]').value, cidr);
    assert.equal(button(page, 'Save Configuration').disabled, false);
    page.container.querySelector('input[name=cidr]').value = '192.0.2.77/24';
    await page.click(button(page, 'Reload Configuration'));
    assert.equal(page.container.querySelector('input[name=cidr]').value, cidr);
    await act(async () => {
      page.container
        .querySelector('form')
        .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    assert.equal(writes[0].expectedConfig.cidr, cidr);
    assert.match(page.container.querySelector('.connection-success').textContent, /configuration saved/);
    await act(async () => {
      await new Promise(r => setTimeout(r, 2100));
    });
    assert.equal(page.container.querySelector('.modal'), null);
    await page.click(page.container.querySelector('[aria-label="Edit vmbr0 on n1"]'));
    removed = true;
    await page.click(button(page, 'Refresh'));
    assert.equal(button(page, 'Save Configuration').disabled, true);
  } finally {
    await page.close();
  }
});
test('late task-stop success and failure cannot overwrite another selected task', async () => {
  for (const reject of [false, true]) {
    let settle,
      stopping = false;
    const tasks = [
      { upid: 'task-one', node: 'n1', type: 'qmstart', status: 'RUNNING', starttime: Date.now() / 1000 },
      {
        upid: 'task-two',
        node: 'n1',
        type: 'qmstop',
        status: 'OK',
        starttime: Date.now() / 1000 - 10,
        endtime: Date.now() / 1000,
      },
    ];
    const page = await mounted(
      'pages/ProxmoxTasks.tsx',
      { role: 'owner', hours: '24', data: reviewFixture },
      async (p, init) => {
        if (init?.method === 'DELETE') {
          assert.equal(p, '/tasks/n1/task-one');
          stopping = true;
          return new Promise(
            (resolve, fail) =>
              (settle = reject ? () => fail(Error('Old task stop failed')) : () => resolve({ ok: true })),
          );
        }
        if (p.startsWith('/proxmox/tasks')) return { tasks, nodes: [{ node: 'n1' }], errors: [] };
        if (p.includes('/log')) return { logs: [] };
        return p.includes('/task-one')
          ? stopping
            ? { status: 'stopped', exitstatus: 'task-one-failure', user: 'TASK_ONE_USER' }
            : { status: 'running', user: 'TASK_ONE_USER' }
          : { status: 'stopped', exitstatus: 'OK', user: 'TASK_TWO_USER' };
      },
    );
    try {
      await page.click(page.container.querySelector('[aria-label="View task task-one"]'));
      await page.click(button(page, 'Stop Task'));
      await page.click(page.container.querySelector('[aria-label="View task task-two"]'));
      await act(async () => {
        settle();
        await new Promise(r => setTimeout(r, 0));
      });
      const details = page.container.querySelector('.task-detail-card');
      assert.ok(details.textContent.includes('TASK_TWO_USER'));
      assert.ok(!details.textContent.includes('TASK_ONE_USER'));
      assert.ok(!page.container.textContent.includes('Old task stop failed'));
      assert.equal(details.querySelector('.badge').textContent, 'Completed');
    } finally {
      await page.close();
    }
  }
});

test('Create VM and CT shortcuts consume only the action while retaining their tab', async () => {
  for (const [label, tab] of [
    ['Create VM', 'Virtual Machines'],
    ['Create CT', 'LXC Containers'],
  ]) {
    const page = await mounted('pages/Proxmox.tsx', { management: () => null }, async p =>
      p.startsWith('/proxmox/installation-media')
        ? { isos: [], errors: [] }
        : p.startsWith('/proxmox/ct-templates')
          ? { templates: [], errors: [] }
          : reviewApi(p),
    );
    try {
      await page.click(button(page, label));
      const query = new URLSearchParams(route(page).split('?')[1]);
      assert.equal(query.get('tab'), tab);
      assert.equal(query.has('action'), false);
      assert.equal(page.container.querySelector('[role=tab][aria-selected=true]').textContent, tab);
      assert.ok(page.container.querySelector('.modal'));
      await page.click(button(page, 'Cancel'));
      await page.click(button(page, 'Storage'));
      await page.click(button(page, 'Audit Back'));
      assert.equal(page.container.querySelector('[role=tab][aria-selected=true]').textContent, tab);
      assert.equal(page.container.querySelector('.modal'), null);
    } finally {
      await page.close();
    }
  }
});

test('a direct node Services link survives initial inventory loading', async () => {
  let resolve;
  const page = await mounted(
    'pages/Proxmox.tsx',
    { management: () => null },
    async p => (p === '/proxmox' ? new Promise(r => (resolve = r)) : reviewApi(p)),
    true,
    false,
    '/proxmox?tab=Nodes&node=n2&nodeTab=Services',
  );
  try {
    await act(async () => {
      resolve(reviewFixture);
      await new Promise(r => setTimeout(r, 0));
    });
    assert.ok(page.container.querySelector('.nodes-detail-head').textContent.startsWith('n2'));
    assert.equal(page.container.querySelector('.nodes-detail-tabs .active').textContent, 'Services');
  } finally {
    await page.close();
  }
});

test('creation pop-ups submit the displayed guest and networking options', async () => {
  for (const kind of ['vm', 'ct']) {
    const writes = [],
      data = {
        ...reviewFixture,
        storage: [
          { id: 'n1/local', node: 'n1', name: 'local', status: 'online', type: 'dir', content: 'images,rootdir' },
        ],
      };
    const page = await mounted(
      `pages/${kind === 'vm' ? 'VirtualMachines' : 'LxcContainers'}.tsx`,
      { data, role: 'owner', refresh: async () => {} },
      async (p, init) => {
        if (init?.method === 'POST') {
          writes.push({ p, body: JSON.parse(init.body) });
          return { result: { vmid: '107', node: 'n1', task: 'UPID:new' } };
        }
        if (p.includes('/create-options/'))
          return { node: 'n1', pools: [{ id: 'Apps' }], bridges: [{ name: 'vmbr0' }], nextId: 107, errors: [] };
        if (p.includes('/ct-templates/'))
          return { templates: [{ volid: 'local:vztmpl/os.tar.zst', storage: 'local', name: 'os' }] };
        return { isos: [], config: {}, history: [], errors: [] };
      },
    );
    try {
      await page.click(button(page, kind === 'vm' ? '+ Create VM' : '+ Create Container'));
      const form = page.container.querySelector('.modal form');
      const set = (name, value) => {
        const input = form.querySelector(`[name=${name}]`);
        assert.ok(input, name);
        input.value = value;
      };
      set('name', 'fixture');
      set('guestId', '107');
      set('pool', 'Apps');
      set('storage', 'local');
      set('vlan', '10');
      set('mac', '02:11:22:33:44:55');
      if (kind === 'ct') {
        set('ostemplate', 'local:vztmpl/os.tar.zst');
        set('password', 'fixture-password');
        set('confirmPassword', 'fixture-password');
        form.querySelector('[name=nesting][type=checkbox]').checked = true;
        const mode = form.querySelector('[name=ipv4Mode]');
        await act(async () =>
          mode[Object.keys(mode).find(k => k.startsWith('__reactProps'))].onChange({ target: { value: 'static' } }),
        );
        set('ipv4', '192.0.2.20/24');
        set('gateway4', '192.0.2.1');
        set('nameserver', '192.0.2.53');
      } else set('networkModel', 'e1000');
      await page.click(button(page, 'Confirm'));
      await act(async () => {
        form.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
        await new Promise(r => setTimeout(r, 0));
      });
      const body = writes[0].body;
      assert.equal(body.guestId, '107');
      assert.equal(body.pool, 'Apps');
      assert.equal(body.vlan, '10');
      assert.equal(body.firewall, '1');
      assert.equal(body.mac, '02:11:22:33:44:55');
      if (kind === 'ct') {
        assert.equal(body.unprivileged, '1');
        assert.equal(body.nesting, '1');
        assert.equal(body.ipv4, '192.0.2.20/24');
        assert.equal(body.confirmPassword, 'fixture-password');
        assert.equal(form.querySelector('[name=password]').value, '');
        assert.equal(form.querySelector('[name=confirmPassword]').value, '');
      } else assert.equal(body.networkModel, 'e1000');
    } finally {
      await page.close();
    }
  }
});
test('operators retain unprivileged defaults and cannot choose HA or privileged CTs', async () => {
  const page = await mounted(
    'components/GuestCreateFields.tsx',
    { kind: 'ct', node: 'n1', role: 'operator' },
    async () => ({ pools: [], bridges: [], errors: [] }),
  );
  try {
    assert.equal(page.container.querySelector('[name=addHa]').disabled, true);
    assert.equal(page.container.querySelector('[name=unprivileged]').value, '1');
    const checkbox = [...page.container.querySelectorAll('input[type=checkbox]')].find(e =>
      e.parentElement.textContent.includes('Unprivileged'),
    );
    assert.equal(checkbox.checked, true);
    assert.equal(checkbox.disabled, true);
  } finally {
    await page.close();
  }
});

test('Backup Jobs has six cards and orders enabled upcoming schedules', async () => {
  const jobs = [
    { id: 'late', 'next-run': Math.floor(Date.now() / 1000) + 200, enabled: 1 },
    { id: 'disabled', 'next-run': Math.floor(Date.now() / 1000) + 50, enabled: 0 },
    { id: 'early', 'next-run': Math.floor(Date.now() / 1000) + 100, enabled: 1 },
  ];
  const page = await mounted(
    'pages/ProxmoxBackups.tsx',
    { role: 'viewer', hours: '24', onTasks() {}, onStorage() {} },
    async p =>
      p === '/backups'
        ? { points: [], jobs, errors: [] }
        : p === '/proxmox/storage'
          ? { resources: [], errors: [] }
          : p === '/proxmox'
            ? { nodes: [], vms: [], lxc: [] }
            : { tasks: [], errors: [] },
  );
  try {
    assert.equal(page.container.querySelectorAll('.backup-stats>.card').length, 6);
    assert.equal(page.container.querySelector('.backup-outcome-card'), null);
    assert.ok(page.container.querySelector('a[href*="Backup+Trends"]'));
    assert.equal(button(page, 'Toggle'), undefined);
    assert.equal(button(page, 'Policy'), undefined);
    assert.ok(button(page, 'Run Backup Now'));
    assert.equal(button(page, 'Browse Archives'), undefined);
  } finally {
    await page.close();
  }
});

const backupTabApi = async p =>
  p === '/auth/me'
    ? { user: { role: 'viewer' } }
    : p === '/backups'
      ? {
          jobs: [],
          points: [],
          errors: [],
          providerInventory: { jobs: { configured: false, complete: false } },
          archiveInventory: { configured: false, complete: false },
        }
      : p === '/restore'
        ? {
            points: [],
            snapshots: [],
            errors: [],
            providerInventory: { snapshots: { configured: false, complete: false } },
            archiveInventory: { configured: false, complete: false },
          }
        : p === '/schedules'
          ? {
              items: [],
              truenas: [],
              errors: [],
              providerInventory: {
                items: { configured: false, complete: false },
                truenas: { configured: false, complete: false },
              },
            }
          : p === '/retention'
            ? {
                policies: [],
                truenas: [],
                errors: [],
                providerInventory: { policies: { configured: false, complete: false } },
              }
            : p.startsWith('/proxmox/tasks')
              ? { tasks: [], errors: ['No visible nodes'], coverage: { complete: false } }
              : p === '/proxmox/storage'
                ? { resources: [], errors: ['No visible nodes'], coverage: { complete: false } }
                : { nodes: [], vms: [], lxc: [] };
test('backup tab changes preserve the node, clear view-specific context and support history with unknown inventory', async () => {
  const page = await mounted(
    'pages/Backups.tsx',
    {},
    backupTabApi,
    true,
    false,
    '/backups?node=n1&keep=1&archive=chosen',
  );
  try {
    const metric = label =>
      [...page.container.querySelectorAll('.metric-grid .card')]
        .find(e => e.querySelector('small')?.textContent === label)
        ?.querySelector('strong')?.textContent;
    assert.equal(metric('Backup Archives'), 'Unknown');
    for (const [tab, label] of [
      ['Restore Points', 'Total Restore Points'],
      ['Schedules', 'Total Schedules'],
      ['Retention Policies', 'Known Archive Data'],
      ['Destinations', null],
      ['Reports', null],
    ]) {
      await page.click(button(page, tab));
      const params = new URLSearchParams(route(page).split('?')[1]);
      assert.equal(params.get('node'), 'n1');
      assert.equal(params.has('keep'), false);
      assert.equal(params.has('archive'), false);
      assert.equal(params.get('tab'), tab);
      assert.equal(page.container.querySelector('.tabs .active').textContent, tab);
      if (label) assert.equal(metric(label), 'Unknown', label);
      if (tab === 'Reports') assert.equal(metric('Known Archive Data'), 'Unknown');
    }
    await page.click(button(page, 'Audit Back'));
    assert.equal(page.container.querySelector('.tabs .active').textContent, 'Destinations');
    await page.click(button(page, 'Audit Forward'));
    assert.equal(page.container.querySelector('.tabs .active').textContent, 'Reports');
  } finally {
    await page.close();
  }
});
test('backup node filter scopes job summaries and tasks while retaining cluster-wide schedules', async () => {
  const now = Math.floor(Date.now() / 1000),
    jobs = [
      { id: 'global', comment: 'Cluster schedule', enabled: 1, 'next-run': now + 500 },
      { id: 'n1-job', node: 'n1', enabled: 1, 'next-run': now + 1000 },
      { id: 'n2-job', node: 'n2', enabled: 1, 'next-run': now + 2000 },
      { id: 'past', node: 'n2', enabled: 1, 'next-run': now - 100 },
      { id: 'disabled', node: 'n2', enabled: '0', 'next-run': now + 100 },
    ];
  const page = await mounted(
    'pages/ProxmoxBackups.tsx',
    { role: 'viewer', hours: '24', onTasks() {}, onStorage() {} },
    async p =>
      p === '/backups'
        ? { jobs, points: [], errors: [] }
        : p.startsWith('/proxmox/tasks')
          ? {
              tasks: [
                { upid: 'one', type: 'vzdump', node: 'n1', status: 'OK', endtime: now, starttime: now - 20 },
                { upid: 'two', type: 'vzdump', node: 'n2', status: 'ERROR', endtime: now, starttime: now - 20 },
              ],
              errors: [],
            }
          : p === '/proxmox/storage'
            ? { resources: [] }
            : guests,
  );
  try {
    await select(page, 'Backup node', 'n2');
    const metric = label =>
      [...page.container.querySelectorAll('.metric-grid .card')]
        .find(e => e.textContent.includes(label))
        ?.querySelector('strong')?.textContent;
    assert.equal(metric('Total Backup Jobs'), '4');
    assert.equal(metric('Successful Tasks'), '0');
    assert.equal(metric('Failed Tasks'), '1');
    assert.ok(page.container.querySelector('.backup-table').textContent.includes('Cluster schedule'));
    assert.ok(!page.container.querySelector('.backup-table').textContent.includes('n1-job'));
    assert.equal(new URL(page.container.querySelector('a[href*="Backup+Trends"]').href).searchParams.get('node'), 'n2');
    assert.ok(!page.container.textContent.includes('Upcoming Backups'));
  } finally {
    await page.close();
  }
});

test('shared configuration dialogs focus and restore controls without scrolling the page', async () => {
  const props = {
    open: false,
    onClose() {},
    title: 'Connection settings',
    children: React.createElement('button', null, 'Save'),
  };
  const page = await mounted('components/UI.tsx', props, async () => ({}), true, false, '/proxmox', 'Modal');
  const trigger = page.dom.window.document.createElement('button');
  page.dom.window.document.body.append(trigger);
  trigger.focus();
  const calls = [],
    focus = page.dom.window.HTMLElement.prototype.focus;
  page.dom.window.HTMLElement.prototype.focus = function (options) {
    calls.push({ element: this, options });
    return focus.call(this, options);
  };
  try {
    await page.render({ ...props, open: true });
    assert.equal(page.dom.window.document.activeElement, page.container.querySelector('[aria-label="Close dialog"]'));
    assert.deepEqual(calls.at(-1).options, { preventScroll: true });
    await page.render({ ...props, open: true, success: 'Connected successfully.' });
    assert.equal(page.dom.window.document.activeElement, page.container.querySelector('.connection-success'));
    assert.deepEqual(calls.at(-1).options, { preventScroll: true });
    await page.render(props);
    assert.equal(page.dom.window.document.activeElement, trigger);
    assert.deepEqual(calls.at(-1).options, { preventScroll: true });
  } finally {
    page.dom.window.HTMLElement.prototype.focus = focus;
    await page.close();
  }
});

test('backup jobs load before archive discovery and partial archives retain verified counts and destination warnings', async () => {
  let resolveArchives,
    opened = 0;
  const archives = new Promise(r => {
      resolveArchives = r;
    }),
    jobs = [{ id: 'daily', comment: 'Daily backup', storage: 'backup-ssd', enabled: 1 }];
  const page = await mounted(
    'pages/ProxmoxBackups.tsx',
    {
      role: 'viewer',
      hours: '24',
      onTasks() {},
      onStorage() {
        opened++;
      },
    },
    async p =>
      p === '/backups/jobs'
        ? { jobs, providerInventory: { jobs: { configured: true, complete: true } }, errors: [] }
        : p === '/backups'
          ? archives
          : p === '/proxmox/storage'
            ? {
                resources: [
                  { node: 'n1', name: 'backup-ssd', status: 'online', content: 'backup' },
                  { node: 'n2', name: 'backup-ssd', status: 'not-assigned', applicable: false, content: 'backup' },
                ],
              }
            : p.startsWith('/proxmox/tasks')
              ? { tasks: [], errors: [] }
              : guests,
  );
  try {
    const metric = label =>
      [...page.container.querySelectorAll('.backup-stats .card')]
        .find(e => e.querySelector('small')?.textContent === label)
        ?.querySelector('strong')?.textContent;
    assert.equal(metric('Total Backup Jobs'), '1');
    assert.ok(page.container.querySelector('.backup-table').textContent.includes('Daily backup'));
    assert.match(page.container.querySelector('.backup-scope-warning').textContent, /backup-ssd.*n2/);
    await page.click(button(page, 'Inspect backup destinations'));
    assert.equal(opened, 1);
    await act(async () => {
      resolveArchives({
        jobs,
        points: [{ id: 'archive', storage: 'backup-ssd', size: 100 }],
        errors: ['n2/media-storage is inactive'],
        providerInventory: { jobs: { configured: true, complete: true } },
        archiveInventory: { configured: true, complete: false },
      });
      await new Promise(r => setTimeout(r, 0));
    });
    assert.equal(metric('Total Backup Jobs'), '1');
    assert.equal(metric('Backup Archives'), '1 reported');
    assert.match(page.container.textContent, /Verified archives \/ inventory incomplete/);
    assert.match(page.container.textContent, /n2\/media-storage is inactive/);
  } finally {
    resolveArchives({ jobs, points: [], errors: [] });
    await page.close();
  }
});

test('VM wizard visits all eight tabs, retains edits, reviews values and submits once', async () => {
  const writes = [];
  const page = await mounted(
    'pages/VirtualMachines.tsx',
    {
      data: {
        nodes: [{ name: 'n1' }, { name: 'n2' }],
        vms: [],
        storage: [{ id: 'n1/local', node: 'n1', name: 'local', status: 'online', type: 'dir', content: 'images' }],
      },
      role: 'owner',
      refresh: async () => {},
    },
    async (p, init) => {
      if (init?.method === 'POST') {
        writes.push(JSON.parse(init.body));
        return { result: { vmid: '107', node: 'n1', task: 'new', creationReceipt: 'vm-receipt' } };
      }
      if (p.includes('create-options'))
        return { pools: [{ id: 'Apps' }], bridges: [{ name: 'vmbr0' }], nextId: 107, errors: [] };
      return { isos: [{ volid: 'local:iso/linux.iso', storage: 'local', name: 'linux.iso' }], errors: [] };
    },
  );
  try {
    await page.click(button(page, '+ Create VM'));
    const f = page.container.querySelector('.modal form'),
      tabs = [...f.querySelectorAll('[role=tab]')];
    assert.deepEqual(
      tabs.map(t => t.textContent),
      ['General', 'OS', 'System', 'Disks', 'CPU', 'Memory', 'Network', 'Confirm'],
    );
    for (const el of f.querySelectorAll('[pattern]')) assert.doesNotThrow(() => new RegExp(el.pattern, 'v'));
    const set = (name, value) => {
      f.querySelector(`[name=${name}]`).value = value;
    };
    set('name', 'wizard-vm');
    set('guestId', '107');
    set('pool', 'Apps');
    await page.click(button(page, 'Next'));
    assert.equal(f.querySelector('[role=tab][aria-selected=true]').textContent, 'OS');
    const iso = f.querySelector('[name=iso]');
    await act(async () =>
      iso[Object.keys(iso).find(k => k.startsWith('__reactProps'))].onChange({
        target: { value: 'local:iso/linux.iso' },
      }),
    );
    await page.click(button(page, 'Next'));
    assert.equal(f.querySelector('[role=tab][aria-selected=true]').textContent, 'System');
    set('vga', 'virtio');
    set('machine', 'q35');
    await page.click(button(page, 'Next'));
    set('storage', 'local');
    set('disk', '80');
    set('diskCache', 'writethrough');
    await page.click(button(page, 'Next'));
    set('cores', '4');
    set('cpuType', 'host');
    await page.click(button(page, 'Next'));
    set('memory', '8192');
    await page.click(button(page, 'Next'));
    set('vlan', '10');
    await page.click(button(page, 'Next'));
    assert.match(f.querySelector('.vm-create-review').textContent, /wizard-vm/);
    assert.match(f.querySelector('.vm-create-review').textContent, /8192/);
    assert.equal(writes.length, 0);
    await page.click(button(page, 'Back'));
    assert.equal(f.querySelector('[name=vlan]').value, '10');
    await page.click(button(page, 'Next'));
    await page.click(button(page, 'Finish'));
    assert.equal(writes.length, 1);
    assert.equal(writes[0].iso, 'local:iso/linux.iso');
    assert.equal(writes[0].storage, 'local');
    assert.equal(writes[0].cores, '4');
    assert.equal(writes[0].memory, '8192');
    assert.equal(writes[0].vga, 'virtio');
    assert.equal(writes[0].cpuType, 'host');
    assert.equal(writes[0].firewall, '1');
    assert.equal(writes[0].openConsole, true);
    assert.equal(page.container.querySelector('[role=dialog]'), null);
    const route = page.container.querySelector('[data-location]');
    assert.equal(route.dataset.location, '/tools/shell?mode=console&target=vm%3An1%3A107');
    const consoleState = JSON.parse(route.dataset.state).consoleSelection;
    assert.equal(consoleState.name, 'wizard-vm');
    assert.equal(consoleState.creation.creationReceipt, 'vm-receipt');
  } finally {
    await page.close();
  }
});
test('VM wizard routes invalid hidden fields to their tab and never submits before confirmation', async () => {
  let writes = 0;
  const page = await mounted(
    'pages/VirtualMachines.tsx',
    {
      data: {
        nodes: [{ name: 'n1' }],
        vms: [],
        storage: [{ id: 'x', node: 'n1', name: 'local', status: 'online', content: 'images' }],
      },
      role: 'operator',
      refresh: async () => {},
    },
    async (p, init) => {
      if (init?.method) {
        writes++;
        return {};
      }
      return { pools: [], bridges: [], isos: [], errors: [] };
    },
  );
  try {
    await page.click(button(page, '+ Create VM'));
    const f = page.container.querySelector('.modal form');
    assert.equal(f.querySelector('[name=addHa]').disabled, true);
    f.querySelector('[name=name]').value = 'valid-vm';
    f.querySelector('[name=storage]').value = 'local';
    await act(async () => f.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true })));
    assert.equal(writes, 0);
    assert.equal(f.querySelector('[role=tab][aria-selected=true]').textContent, 'Confirm');
    f.querySelector('[name=memory]').value = '128';
    f.querySelector('[name=balloon]').value = '256';
    await page.click(button(page, 'Finish'));
    assert.equal(writes, 0);
    assert.equal(f.querySelector('[role=tab][aria-selected=true]').textContent, 'Memory');
    f.querySelector('[name=balloon]').value = '0';
    f.querySelector('[name=cores]').value = '128';
    f.querySelector('[name=sockets]').value = '2';
    await page.click(button(page, 'Confirm'));
    await page.click(button(page, 'Finish'));
    assert.equal(writes, 0);
    assert.equal(f.querySelector('[role=tab][aria-selected=true]').textContent, 'CPU');
  } finally {
    await page.close();
  }
});

test('VM wizard node changes reload media and storage, conditional options serialize only when enabled', async () => {
  const calls = [],
    page = await mounted(
      'components/VmCreateWizard.tsx',
      {
        nodes: [{ name: 'n1' }, { name: 'n2' }],
        node: 'n1',
        onNode: n => calls.push(n),
        storage: [{ id: 'one', name: 'local', node: 'n1' }],
        iso: '',
        onIso() {},
        media: { isos: [] },
        onRefreshMedia: () => calls.push('media'),
        role: 'owner',
        onCancel: () => calls.push('cancel'),
        onSubmit() {},
      },
      async () => ({ pools: [], bridges: [{ name: 'vmbr0' }], errors: [] }),
    );
  try {
    const f = page.container.querySelector('form'),
      input = name => f.querySelector(`[name=${name}]`),
      change = async (name, value) =>
        act(async () => {
          const el = input(name);
          el[Object.keys(el).find(k => k.startsWith('__reactProps'))].onChange({
            target: el.type === 'checkbox' ? { checked: value } : { value },
          });
        });
    input('name').value = 'saved-name';
    input('storage').value = 'local';
    await change('node', 'n2');
    assert.deepEqual(calls, ['n2']);
    await page.render({
      nodes: [{ name: 'n1' }, { name: 'n2' }],
      node: 'n2',
      onNode() {},
      storage: [{ id: 'two', name: 'other', node: 'n2' }],
      iso: '',
      onIso() {},
      media: { isos: [] },
      onRefreshMedia: () => calls.push('media'),
      role: 'owner',
      onCancel: () => calls.push('cancel'),
      onSubmit() {},
    });
    assert.equal(input('storage').value, '');
    assert.equal(input('name').value, 'saved-name');
    await page.click(button(page, 'System'));
    assert.equal(input('tpm').disabled, true);
    await change('bios', 'ovmf');
    assert.equal(input('tpm').disabled, false);
    await change('scsihw', 'virtio-scsi-single');
    await page.click(button(page, 'Disks'));
    assert.equal(input('ioThread').disabled, false);
    await change('diskBus', 'sata');
    assert.equal(input('ioThread').disabled, true);
    await page.click(button(page, 'Network'));
    await change('noNetwork', true);
    const values = Object.fromEntries(new page.dom.window.FormData(f));
    assert.equal(values.noNetwork, '1');
    assert.equal(values.bridge, undefined);
    assert.equal(values.firewall, undefined);
    await page.click(button(page, 'OS'));
    await page.click(button(page, 'Refresh ISO list'));
    assert.equal(calls.at(-1), 'media');
    await page.click(button(page, 'Cancel'));
    assert.equal(calls.at(-1), 'cancel');
  } finally {
    await page.close();
  }
});

async function ctWizardPage(role = 'owner', reject = false) {
  const writes = [],
    reads = [];
  const data = {
    nodes: [{ name: 'n1' }, { name: 'n2' }],
    lxc: [],
    storage: [
      { id: 'one', node: 'n1', name: 'local', status: 'online', content: 'rootdir' },
      { id: 'two', node: 'n2', name: 'other', status: 'online', content: 'rootdir' },
    ],
  };
  const page = await mounted('pages/LxcContainers.tsx', { data, role, refresh: async () => {} }, async (p, init) => {
    if (init?.method === 'POST') {
      writes.push(JSON.parse(init.body));
      if (reject) throw Error('Fixture creation rejected');
      return { result: { vmid: '108', node: 'n1', task: 'UPID:ct', creationReceipt: 'ct-receipt' } };
    }
    reads.push(p);
    if (p.includes('create-options'))
      return { pools: [{ id: 'Apps' }], bridges: [{ name: 'vmbr0' }], nextId: 108, errors: [] };
    if (p.includes('ct-templates'))
      return { templates: [{ volid: 'local:vztmpl/debian.tar.zst', storage: 'local', name: 'Debian' }], errors: [] };
    return { config: {}, history: [], errors: [] };
  });
  await page.click(button(page, '+ Create Container'));
  return { ...page, writes, reads };
}
const setCt = (page, name, value) => {
  const el = page.container.querySelector(`.ct-create-wizard [name=${name}]`);
  assert.ok(el, name);
  el.value = value;
};
const changeCt = async (page, name, value) =>
  act(async () => {
    const el = page.container.querySelector(`.ct-create-wizard [name=${name}]`);
    el[Object.keys(el).find(k => k.startsWith('__reactProps'))].onChange({ target: { value } });
  });
test('CT wizard traverses all eight tabs, retains settings and submits matching network, DNS and swap', async () => {
  const page = await ctWizardPage();
  try {
    const f = page.container.querySelector('.ct-create-wizard');
    assert.deepEqual(
      [...f.querySelectorAll('[role=tab]')].map(t => t.textContent),
      ['General', 'Template', 'Disks', 'CPU', 'Memory', 'Network', 'DNS', 'Confirm'],
    );
    for (const el of f.querySelectorAll('[pattern]')) assert.doesNotThrow(() => new RegExp(el.pattern, 'v'));
    setCt(page, 'name', 'ct-fixture');
    setCt(page, 'guestId', '108');
    setCt(page, 'pool', 'Apps');
    setCt(page, 'password', 'fixture8');
    setCt(page, 'confirmPassword', 'fixture8');
    f.querySelector('[name=nesting][type=checkbox]').checked = true;
    assert.equal(f.querySelector('.ct-create-options').querySelectorAll('input[type=checkbox]').length, 3);
    for (const name of ['password', 'confirmPassword']) {
      const field = f.querySelector(`[name=${name}]`);
      assert.equal(field.getAttribute('minlength'), null);
      assert.equal(field.getAttribute('maxlength'), null);
    }
    await page.click(button(page, 'Next'));
    assert.equal(f.querySelector('[role=tab][aria-selected=true]').textContent, 'Template');
    setCt(page, 'ostemplate', 'local:vztmpl/debian.tar.zst');
    await page.click(button(page, 'Next'));
    setCt(page, 'storage', 'local');
    setCt(page, 'disk', '16');
    await page.click(button(page, 'Next'));
    setCt(page, 'cores', '4');
    await page.click(button(page, 'Next'));
    setCt(page, 'memory', '2048');
    setCt(page, 'swap', '0');
    await page.click(button(page, 'Next'));
    setCt(page, 'vlan', '10');
    await changeCt(page, 'ipv4Mode', 'static');
    setCt(page, 'ipv4', '192.0.2.108/24');
    setCt(page, 'gateway4', '192.0.2.1');
    await changeCt(page, 'ipv6Mode', 'static');
    setCt(page, 'ipv6', '2001:db8::108/64');
    setCt(page, 'gateway6', '2001:db8::1');
    await page.click(button(page, 'Next'));
    setCt(page, 'nameserver', '192.0.2.53 2001:db8::53');
    setCt(page, 'searchdomain', 'home.example');
    await page.click(button(page, 'Next'));
    assert.equal(page.writes.length, 0);
    const review = f.querySelector('.vm-create-review').textContent;
    assert.match(review, /ct-fixture/);
    assert.match(review, /2001:db8::108/);
    assert.ok(!review.includes('fixture8'));
    assert.ok(!review.includes('confirmPassword'));
    await page.click(button(page, 'Back'));
    assert.equal(f.querySelector('[name=nameserver]').value, '192.0.2.53 2001:db8::53');
    await page.click(button(page, 'Next'));
    await page.click(button(page, 'Finish'));
    assert.equal(page.writes.length, 1);
    assert.equal(page.writes[0].password, 'fixture8');
    assert.equal(page.writes[0].openConsole, true);
    assert.equal(page.container.querySelector('[role=dialog]'), null);
    const route = page.container.querySelector('[data-location]');
    assert.equal(route.dataset.location, '/tools/shell?mode=console&target=lxc%3An1%3A108');
    const consoleState = JSON.parse(route.dataset.state).consoleSelection;
    assert.equal(consoleState.name, 'ct-fixture');
    assert.equal(consoleState.creation.creationReceipt, 'ct-receipt');
    for (const [key, value] of Object.entries({
      name: 'ct-fixture',
      swap: '0',
      cores: '4',
      memory: '2048',
      disk: '16',
      unprivileged: '1',
      nesting: '1',
      firewall: '1',
      ipv4: '192.0.2.108/24',
      ipv6: '2001:db8::108/64',
      nameserver: '192.0.2.53 2001:db8::53',
      searchdomain: 'home.example',
    }))
      assert.equal(page.writes[0][key], value, key);
    assert.equal(f.querySelector('[name=password]').value, '');
    assert.equal(f.querySelector('[name=confirmPassword]').value, '');
  } finally {
    await page.close();
  }
});
test('CT wizard validates passwords, addresses, swap and DNS across hidden tabs before writes', async () => {
  const page = await ctWizardPage('operator');
  try {
    const f = page.container.querySelector('.ct-create-wizard');
    assert.equal(f.querySelector('[name=addHa]').disabled, true);
    assert.equal(
      [...f.querySelectorAll('input[type=checkbox]')].find(el => el.parentElement.textContent.includes('Unprivileged'))
        .disabled,
      true,
    );
    setCt(page, 'name', 'ct-test');
    setCt(page, 'storage', 'local');
    setCt(page, 'ostemplate', 'local:vztmpl/debian.tar.zst');
    setCt(page, 'password', 'secret-password-123');
    setCt(page, 'confirmPassword', 'different-password');
    await page.click(button(page, 'Confirm'));
    await page.click(button(page, 'Finish'));
    assert.equal(f.querySelector('[role=tab][aria-selected=true]').textContent, 'General');
    setCt(page, 'confirmPassword', 'secret-password-123');
    setCt(page, 'swap', '-1');
    await page.click(button(page, 'Confirm'));
    await page.click(button(page, 'Finish'));
    assert.equal(f.querySelector('[role=tab][aria-selected=true]').textContent, 'Memory');
    setCt(page, 'swap', '512');
    await changeCt(page, 'ipv4Mode', 'static');
    setCt(page, 'ipv4', '999.1.1.1/24');
    await page.click(button(page, 'Confirm'));
    await page.click(button(page, 'Finish'));
    assert.equal(f.querySelector('[role=tab][aria-selected=true]').textContent, 'Network');
    setCt(page, 'ipv4', '192.0.2.10/24');
    setCt(page, 'nameserver', 'invalid-dns');
    await page.click(button(page, 'Confirm'));
    await page.click(button(page, 'Finish'));
    assert.equal(f.querySelector('[role=tab][aria-selected=true]').textContent, 'DNS');
    assert.equal(page.writes.length, 0);
  } finally {
    await page.close();
  }
});
test('CT wizard node changes refresh templates and clear placement, while DHCP omits saved static addresses', async () => {
  const page = await ctWizardPage();
  try {
    const f = page.container.querySelector('.ct-create-wizard');
    setCt(page, 'name', 'retained-name');
    setCt(page, 'storage', 'local');
    setCt(page, 'ostemplate', 'local:vztmpl/debian.tar.zst');
    await changeCt(page, 'node', 'n2');
    assert.ok(page.reads.includes('/proxmox/ct-templates/n2'));
    assert.equal(f.querySelector('[name=storage]').value, '');
    assert.equal(f.querySelector('[name=ostemplate]').value, '');
    assert.equal(f.querySelector('[name=name]').value, 'retained-name');
    await changeCt(page, 'ipv4Mode', 'static');
    setCt(page, 'ipv4', '192.0.2.108/24');
    await changeCt(page, 'ipv4Mode', 'dhcp');
    let values = Object.fromEntries(new page.dom.window.FormData(f));
    assert.equal(values.ipv4, undefined);
    await changeCt(page, 'ipv4Mode', 'static');
    assert.equal(f.querySelector('[name=ipv4]').value, '192.0.2.108/24');
    await page.click(button(page, 'Template'));
    const count = page.reads.filter(p => p.includes('ct-templates')).length;
    await page.click(button(page, 'Refresh Templates'));
    assert.ok(page.reads.filter(p => p.includes('ct-templates')).length > count);
    await page.click(button(page, 'Cancel'));
    assert.equal(page.container.querySelector('.ct-create-wizard'), null);
  } finally {
    await page.close();
  }
});
test('CT wizard failed creation clears passwords and offers validation before retry', async () => {
  const page = await ctWizardPage('owner', true);
  try {
    const f = page.container.querySelector('.ct-create-wizard');
    for (const [key, value] of Object.entries({
      name: 'ct-retry',
      storage: 'local',
      ostemplate: 'local:vztmpl/debian.tar.zst',
      password: 'secret-password-123',
      confirmPassword: 'secret-password-123',
    }))
      setCt(page, key, value);
    await page.click(button(page, 'Confirm'));
    await page.click(button(page, 'Finish'));
    assert.equal(page.writes.length, 1);
    assert.match(f.textContent, /Fixture creation rejected/);
    assert.equal(f.querySelector('[name=password]').value, '');
    assert.equal(f.querySelector('[name=confirmPassword]').value, '');
    await page.click(button(page, 'Finish'));
    assert.equal(page.writes.length, 1);
    assert.equal(f.querySelector('[role=tab][aria-selected=true]').textContent, 'General');
  } finally {
    await page.close();
  }
});

test('CT wizard keyboard tabs and SSH key file loading reject private or oversized inputs', async () => {
  const page = await ctWizardPage();
  try {
    const f = page.container.querySelector('.ct-create-wizard');
    const general = f.querySelector('[role=tab]');
    await act(async () =>
      general.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })),
    );
    assert.equal(f.querySelector('[role=tab][aria-selected=true]').textContent, 'Template');
    await page.click(button(page, 'General'));
    const file = f.querySelector('input[type=file]'),
      load = file[Object.keys(file).find(k => k.startsWith('__reactProps'))].onChange;
    for (const mock of [
      { size: 65537, text: async () => '' },
      { size: 100, text: async () => '-----BEGIN PRIVATE KEY-----' },
    ]) {
      const target = { files: [mock], value: 'upload' };
      await act(async () => load({ target }));
      assert.equal(target.value, '');
      assert.equal(f.querySelector('[name=sshKey]').value, '');
      assert.ok(f.querySelector('[role=alert]'));
    }
    const target = { files: [{ size: 60, text: async () => 'ssh-ed25519 AAAATEST public-fixture' }], value: 'upload' };
    await act(async () => load({ target }));
    assert.equal(f.querySelector('[name=sshKey]').value, 'ssh-ed25519 AAAATEST public-fixture');
    await page.click(button(page, 'Confirm'));
    assert.ok(!f.querySelector('.vm-create-review').textContent.includes('AAAATEST'));
    assert.match(f.querySelector('.vm-create-review').textContent, /Public keys provided/);
  } finally {
    await page.close();
  }
});

test('task content selects and View opens details and logs, which remain closed after refresh', async () => {
  const calls = [],
    task = { upid: 'explicit-task', node: 'n1', type: 'qmstart', status: 'OK', starttime: 1, endtime: 2 };
  const page = await mounted('pages/ProxmoxTasks.tsx', { role: 'viewer', hours: '24' }, async p => {
    calls.push(p);
    return p.startsWith('/proxmox/tasks')
      ? { tasks: [task], nodes: [{ node: 'n1' }] }
      : p.includes('/log')
        ? { logs: [{ n: 1, t: 'explicit log' }] }
        : { status: 'stopped', exitstatus: 'OK' };
  });
  try {
    assert.equal(page.container.querySelector('.task-detail-stack'), null);
    assert.equal(
      calls.some(p => p.startsWith('/tasks/')),
      false,
    );
    await page.click(page.container.querySelector('.task-table tbody td'));
    assert.equal(page.container.querySelector('.task-detail-stack'), null);
    assert.equal(page.container.querySelector('.task-table tbody tr').getAttribute('aria-selected'), 'true');
    await page.click(page.container.querySelector('[aria-label="View task explicit-task"]'));
    assert.ok(page.container.querySelector('.task-detail-heading [aria-label="Close task details"]'));
    assert.match(page.container.querySelector('.task-log').textContent, /explicit log/);
    assert.deepEqual(
      [...page.container.querySelectorAll('.task-log-actions button')].map(b => b.textContent.trim()),
      ['Previous lines', 'Next lines'],
    );
    await page.click(page.container.querySelector('[aria-label="Close task details"]'));
    assert.equal(page.container.querySelector('.task-detail-stack'), null);
    const before = calls.filter(p => p.startsWith('/tasks/')).length;
    await page.click(button(page, 'Refresh'));
    assert.equal(page.container.querySelector('.task-detail-stack'), null);
    assert.equal(calls.filter(p => p.startsWith('/tasks/')).length, before);
    await page.click(page.container.querySelector('[aria-label="View task explicit-task"]'));
    assert.ok(page.container.querySelector('.task-detail-stack'));
  } finally {
    await page.close();
  }
});

test('cluster header owns refresh and the active section action without duplicate page headings', async () => {
  const page = await mounted('pages/Proxmox.tsx', {}, reviewApi);
  try {
    for (const [tab, action] of [
      ['Nodes', 'Add Node'],
      ['Virtual Machines', '+ Create VM'],
      ['LXC Containers', '+ Create Container'],
      ['Storage', 'Add Storage'],
      ['Networks', 'Add Network'],
      ['Tasks & Logs', 'Run Task'],
    ]) {
      await page.click([...page.container.querySelectorAll('[role=tab]')].find(b => b.textContent === tab));
      assert.equal(page.container.querySelectorAll('.pve-heading').length, 1);
      assert.equal(page.container.querySelector('.vm-title,.nodes-title,.task-manager>.page-header'), null);
      const header = page.container.querySelector('.pve-heading-actions');
      assert.ok(header.querySelector('[aria-label="Refresh Proxmox"]'));
      const primary = [...header.querySelectorAll('.btn.primary')];
      assert.deepEqual(
        primary.map(b => b.textContent.trim()),
        [action],
      );
      assert.equal(page.container.querySelector('.pve-tabbar [aria-label="Refresh Proxmox"]'), null);
      await page.click(primary[0]);
      assert.ok(page.container.querySelector('.modal'), tab + ' action opens its form');
      await page.click(page.container.querySelector('.modal [aria-label="Close dialog"]'));
    }
    await page.click(button(page, 'Run Task'));
    assert.ok(page.container.querySelector('.modal'));
  } finally {
    await page.close();
  }
});

test('both overview and Nodes table open the correct node through content, keyboard and actions', async () => {
  const page = await mounted('pages/Proxmox.tsx', {}, reviewApi);
  try {
    await page.click(page.container.querySelector('[aria-label="List view"]'));
    const row = page.container.querySelector('[aria-label="Inspect node n2"]');
    assert.equal(row.tabIndex, 0);
    await page.click(row.querySelector('td'));
    assert.ok(!route(page).includes('node=n2'));
    assert.equal(row.getAttribute('aria-selected'), 'true');
    await page.click(row.querySelector('button.table-action'));
    assert.ok(route(page).includes('node=n2'));
    assert.equal(page.container.querySelector('.nodes-detail-head b').textContent.startsWith('n2'), true);
    await page.click(page.container.querySelector('[aria-label="Close dialog"]'));
    await page.click(page.container.querySelectorAll('[role=tab]')[1]);
    await page.click(page.container.querySelector('[aria-label="List view"]'));
    const first = page.container.querySelector('[aria-label="Inspect node n1"]');
    await act(async () =>
      first.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
    );
    assert.ok(!route(page).includes('node=n1'));
    assert.equal(first.getAttribute('aria-selected'), 'true');
    await page.click(first.querySelector('[aria-label="Details for n1"]'));
    assert.ok(route(page).includes('node=n1'));
    assert.ok(page.container.querySelector('.nodes-detail-head').textContent.startsWith('n1'));
  } finally {
    await page.close();
  }
});

test('closing a pending task read keeps refresh available and ignores its late response', async () => {
  let finish;
  const page = await mounted('pages/ProxmoxTasks.tsx', { role: 'viewer', hours: '24' }, async p =>
    p.startsWith('/proxmox/tasks')
      ? {
          tasks: [{ upid: 'pending', node: 'n1', type: 'qmstart', status: 'OK', starttime: 1, endtime: 2 }],
          nodes: [{ node: 'n1' }],
        }
      : p.includes('/log')
        ? new Promise(r => (finish = r))
        : { status: 'stopped', exitstatus: 'OK' },
  );
  try {
    await page.click(page.container.querySelector('[aria-label="View task pending"]'));
    assert.equal(button(page, 'Refresh').disabled, true);
    await page.click(page.container.querySelector('[aria-label="Close task details"]'));
    assert.equal(button(page, 'Refresh').disabled, false);
    await act(async () => finish({ logs: [{ n: 1, t: 'late output' }] }));
    assert.equal(page.container.querySelector('.task-detail-stack'), null);
    assert.ok(!page.container.textContent.includes('late output'));
  } finally {
    await page.close();
  }
});

test('VM and CT summaries lead directly into page tabs without standalone coverage sections', async () => {
  for (const file of ['VirtualMachines', 'LxcContainers']) {
    const page = await mounted(
      `pages/${file}.tsx`,
      {
        data: guests,
        role: 'viewer',
        navigation: React.createElement('div', { className: 'tabs' }, 'Page tabs'),
        refresh: async () => {},
      },
      async () => ({ config: {}, status: {}, history: [], interfaces: [], errors: [] }),
    );
    try {
      const cards = page.container.querySelector('.vm-stats');
      assert.equal(cards.children.length, 4);
      assert.ok(cards.nextElementSibling.classList.contains('tabs'));
      assert.equal(cards.nextElementSibling.nextElementSibling.className, 'vm-workspace');
      assert.doesNotMatch(page.container.textContent, /guests measured|Missing or offline readings are excluded/);
    } finally {
      await page.close();
    }
  }
});

test('backup archives have their own tab and recovery tests open only on request', async () => {
  const calls = [];
  const page = await mounted(
    'pages/Backups.tsx',
    {},
    async (p, init) => {
      calls.push({ p, init });
      if (p === '/auth/me') return { user: { role: 'owner' } };
      return backupTabApi(p, init);
    },
    true,
    false,
    '/backups?keep=1',
  );
  try {
    const tabs = [...page.container.querySelectorAll('.tabs button')].map(b => b.textContent);
    assert.equal(tabs[1], 'Backup Archives');
    assert.ok(!tabs.includes('Recovery Tests'));
    const toolbar = page.container.querySelector('.backup-manager .page-header .header-actions');
    assert.ok(toolbar.querySelector('[aria-label="Backup reporting period"]'));
    assert.equal(page.container.querySelector('.backup-overview-nav'), null);
    assert.equal(button(page, 'Browse Archives'), undefined);
    await select(page, 'Backup reporting period', '168');
    assert.ok(calls.some(c => c.p === '/proxmox/tasks?hours=168'));
    await page.click(button(page, 'Backup Archives'));
    assert.equal(new URLSearchParams(route(page).split('?')[1]).get('tab'), 'Backup Archives');
    assert.ok(page.container.querySelector('.backup-archives-workspace'));
    assert.ok(
      page.container.querySelector(
        '.backup-manager .page-header .header-actions [aria-label="Backup reporting period"]',
      ),
    );
    assert.equal(button(page, 'Browse Archives'), undefined);
    assert.equal(page.container.querySelector('[role="dialog"]'), null);
    await page.click(button(page, 'Recovery Tests'));
    assert.ok(page.container.querySelector('[role="dialog"]'));
    assert.ok(!calls.some(c => c.init?.method === 'POST'));
    await page.click(page.container.querySelector('[aria-label="Close dialog"]'));
    assert.equal(page.container.querySelector('[role="dialog"]'), null);
  } finally {
    await page.close();
  }
});

test('restore selectors exclude occupied IDs and incompatible storage and clear storage when changing nodes', async () => {
  let submissions = 0;
  const page = await mounted(
    'components/RestoreDestinationForm.tsx',
    {
      archive: { node: 'n1', storage: 'backup', shared: true, type: 'lxc', volid: 'backup:archive' },
      busy: false,
      error: '',
      onSubmit: e => {
        e.preventDefault();
        submissions++;
      },
    },
    async p =>
      p === '/proxmox'
        ? { vms: [{ id: 100 }], lxc: [{ id: 101 }], errors: [] }
        : {
            resources: [
              { node: 'n1', name: 'backup', shared: true, status: 'online', content: 'backup' },
              { node: 'n2', name: 'backup', shared: true, status: 'online', content: 'backup' },
              { node: 'n1', name: 'vm-only', status: 'online', content: 'images' },
              { node: 'n1', name: 'ct-store', status: 'online', content: 'rootdir' },
              { node: 'n2', name: 'ct-two', status: 'online', content: 'rootdir' },
            ],
            errors: [],
          },
  );
  try {
    const form = page.container.querySelector('form'),
      id = form.elements.vmid,
      storage = form.elements.storage,
      node = form.elements.node;
    assert.equal(id.type, 'number');
    assert.equal(id.value, '102');
    assert.deepEqual(
      [...storage.options].map(o => o.value),
      ['', 'ct-store'],
    );
    await act(async () => {
      id.value = '102';
      storage.value = 'ct-store';
      form.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
    });
    assert.equal(submissions, 1);
    await act(async () => {
      node.value = 'n2';
      node.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(form.elements.storage.value, '');
    assert.deepEqual(
      [...form.elements.storage.options].map(o => o.value),
      ['', 'ct-two'],
    );
    await act(async () => form.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true })));
    assert.equal(submissions, 1);
  } finally {
    await page.close();
  }
});

test('Back from a card Shell restores the filtered inventory and scroll position', async () => {
  for (const [file, kind, id] of [
    ['VirtualMachines', 'vm', '102'],
    ['LxcContainers', 'lxc', '202'],
  ]) {
    const page = await mounted(
      'pages/' + file + '.tsx',
      { data: guests, role: 'owner', refresh: async () => {} },
      async () => ({}),
      true,
      false,
      '/proxmox?inventoryNode=n2&search=two&status=stopped',
      'default',
      true,
    );
    try {
      const list = () => page.container.querySelector('.pve-resource-grid');
      assert.equal(list().querySelectorAll('.pve-resource-card').length, 1);
      let restored;
      page.dom.window.scrollY = 320;
      page.dom.window.scrollTo = (_x, y) => {
        restored = y;
      };
      assert.equal(page.container.querySelector('[role=dialog]'), null);
      await page.click(button(page, 'Details'));
      const actions = page.container.querySelector('.vm-detail-actions');
      assert.deepEqual(
        [...actions.querySelectorAll(':scope > button')].map(button => button.textContent.trim()),
        ['Snapshot', 'Backup', 'Console', 'Shell', 'Start', 'Shutdown', 'Reboot'],
      );
      assert.equal(actions.querySelector('details'), null);
      await page.click(page.container.querySelector('[aria-label="Close dialog"]'));
      await page.click(button(page, 'Shell'));
      assert.equal(list(), null);
      assert.equal(
        page.container.querySelector('[data-location]').dataset.location,
        '/tools/shell?target=' + encodeURIComponent(kind + ':n2:' + id),
      );
      await page.click(button(page, 'Audit Back'));
      assert.equal(page.container.querySelector('[role=dialog]'), null);
      assert.match(list().textContent, /two/);
      assert.equal(restored, 320);
    } finally {
      await page.close();
    }
  }
});

test('Proxmox cards distinguish zero and unavailable telemetry and open the matching shell', async () => {
  const data = {
    ...reviewFixture,
    nodes: [{ name: 'n1', ip: '192.0.2.1', status: 'online', cpu: 0, memoryPercent: 62 }],
    vms: [{ id: '101', name: 'Workload', node: 'n1', status: 'running', cpu: 0, memoryPercent: 62, diskPercent: null }],
    lxc: [{ id: '131', name: 'Cache', node: 'n1', status: 'running', cpu: 0, memoryPercent: 62, diskPercent: 28 }],
    storage: [],
  };
  for (const [tab, target, disk] of [
    ['Overview', 'node:n1', null],
    ['Nodes', 'node:n1', null],
    ['Virtual Machines', 'vm:n1:101', null],
    ['LXC Containers', 'lxc:n1:131', 28],
  ]) {
    const detailReads = [],
      page = await mounted(
        'pages/Proxmox.tsx',
        {},
        async path => {
          if (path.includes('/details')) detailReads.push(path);
          if (path === '/proxmox') return data;
          if (path === '/auth/me') return { user: { role: 'owner' } };
          return reviewApi(path);
        },
        true,
        false,
        '/proxmox?' + new URLSearchParams({ tab }),
      );
    try {
      const card = page.container.querySelector('.pve-resource-card');
      assert.ok(card, tab);
      assert.equal(page.container.querySelector('[role=dialog]'), null);
      assert.deepEqual(detailReads, []);
      const reading = key => card.querySelector('[data-metric="' + key + '"]');
      assert.equal(reading('cpu').querySelector('i').style.width, '0%');
      assert.equal(reading('memory').querySelector('i').style.width, '62%');
      assert.equal(reading('disk').lastElementChild.textContent, disk == null ? 'Unknown' : disk + '%');
      assert.equal(reading('disk').querySelector('i')?.style.width, disk == null ? undefined : disk + '%');
      if (tab === 'Overview') assert.equal(card.querySelector('footer'), null);
      else {
        await page.click(button(page, 'Shell'));
        assert.equal(route(page), '/tools/shell?target=' + encodeURIComponent(target));
      }
    } finally {
      await page.close();
    }
  }
});

test('Host cards show measurements from their own cluster and leave offline readings unknown', async () => {
  const profiles = ['default', 'office', 'offline'].map(id => ({
    id,
    name: id,
    configured: true,
    status: id === 'offline' ? 'offline' : 'online',
    endpoint: id + '.example.test:8006',
  }));
  const reads = [];
  const page = await mounted('components/ClusterHosts.tsx', {}, async (path, options) => {
    if (path === '/cluster-profiles') return { clusters: profiles };
    assert.equal(path, '/proxmox');
    const id = options.clusterProfile;
    reads.push(id);
    const cpu = id === 'office' ? 68 : 12;
    return {
      nodes: [{ name: 'node', status: 'online', cpu, cores: 4, memoryBytes: 60, memoryTotal: 100 }],
      storage: [{ id: 'local', node: 'node', status: 'online', used: 20, capacity: 50 }],
    };
  });
  try {
    assert.deepEqual(reads.sort(), ['default', 'office']);
    for (const [id, expected] of [
      ['default', ['12%', '60%', '40%']],
      ['office', ['68%', '60%', '40%']],
      ['offline', ['Unknown', 'Unknown', 'Unknown']],
    ]) {
      const card = page.container.querySelector('article[aria-label="' + id + '"]');
      assert.deepEqual(
        [...card.querySelectorAll('.pve-resource-reading>span:last-child')].map(el => el.textContent),
        expected,
      );
      assert.equal(card.dataset.status, id === 'offline' ? 'offline' : 'online');
      assert.deepEqual(
        [...card.querySelectorAll('footer button')].map(b => b.textContent.trim()),
        ['Check health', 'Remove'],
      );
    }
  } finally {
    await page.close();
  }
});
