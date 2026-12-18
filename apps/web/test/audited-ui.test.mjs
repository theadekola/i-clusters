import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';
function Location() {
  const location = useLocation();
  return React.createElement('output', { 'data-location': location.pathname + location.search, hidden: true });
}
const rootPath = fileURLToPath(new URL('../', import.meta.url));
async function component(file) {
  const directory = fs.mkdtempSync(path.join(rootPath, 'node_modules', 'audit-ui-'));
  const result = await build({
    entryPoints: [path.join(rootPath, 'src', file)],
    bundle: true,
    format: 'esm',
    platform: 'node',
    packages: 'external',
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    write: false,
    plugins: [
      {
        name: 'fixture-api',
        setup(b) {
          b.onResolve({ filter: /^@xterm\// }, () => ({ path: 'terminal-fixture', namespace: 'terminal-fixture' }));
          b.onLoad({ filter: /.*/, namespace: 'terminal-fixture' }, () => ({
            contents: 'export class Terminal {} export class FitAddon {}',
          }));
          b.onResolve({ filter: /\.css$/ }, () => ({ path: 'fixture-css', namespace: 'fixture-css' }));
          b.onLoad({ filter: /.*/, namespace: 'fixture-css' }, () => ({ contents: '' }));
          b.onResolve({ filter: /\/api$/ }, () => ({ path: 'fixture-api', namespace: 'fixture' }));
          b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents: `export const setTokens=()=>{};export const clearTokens=()=>{};export const sessionIdentity=token=>token||'';export const api=(...a)=>globalThis.__auditApi(...a);export const confirmedApi=(...a)=>globalThis.__auditConfirmed(...a);export function setDockerHost(id){localStorage.setItem('iclusters_docker_host',id);window.dispatchEvent(new Event('iclusters-connection'));}`,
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
async function mounted(file, props, api, mobile = true, exportName = 'default') {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://iclusters.test' });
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
  ]) {
    originals[k] = globalThis[k];
    globalThis[k] = dom.window[k];
  }
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  dom.window.matchMedia = () => ({ matches: mobile, addEventListener() {}, removeEventListener() {} });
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
        React.createElement(MemoryRouter, null, React.createElement(Location), React.createElement(Component, values)),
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
      dom.window.close();
      built.cleanup();
      for (const k of Object.keys(originals)) {
        if (originals[k] === undefined) delete globalThis[k];
        else globalThis[k] = originals[k];
      }
      delete globalThis.__auditApi;
      delete globalThis.__auditConfirmed;
    },
  };
}
const button = (container, label) =>
  [...container.querySelectorAll('button')].find(b => b.textContent.trim() === label);
test('VM detail controls are available and Shell routes to the selected target', async () => {
  const data = {
    errors: [],
    vms: [{ id: '101', node: 'pve1', name: 'fixture-vm', status: 'running' }],
    nodes: [{ name: 'pve1' }],
    storage: [],
  };
  const page = await mounted(
    'pages/VirtualMachines.tsx',
    { data, role: 'owner', refresh: async () => {} },
    async () => ({ config: {}, history: [], errors: [] }),
  );
  try {
    await page.click(button(page.container, 'Details'));
    for (const label of ['Console', 'Snapshot', 'Backup']) assert.ok(button(page.container, label));
    assert.equal(button(page.container, 'Console').disabled, true);
    await page.click(button(page.container.querySelector('[role=dialog]'), 'Shell'));
    assert.equal(
      page.container.querySelector('[data-location]').getAttribute('data-location'),
      '/tools/shell?target=vm%3Apve1%3A101',
    );
  } finally {
    await page.close();
  }
});
test('guest task banners clear on completion and show a failure when the exact task fails', async () => {
  const accepted = 'Task accepted. Check task history for completion.';
  for (const [file, key, kind, exitstatus] of [
    ['VirtualMachines', 'vms', 'vm', 'OK'],
    ['LxcContainers', 'lxc', 'lxc', 'WARNINGS: 1'],
    ['LxcContainers', 'lxc', 'lxc', 'start failed'],
  ]) {
    const id = 'UPID:pve1:fixture:',
      taskPath = '/tasks/pve1/' + encodeURIComponent(id);
    const data = {
      errors: [],
      [key]: [{ id: '101', node: 'pve1', name: 'guest', status: 'stopped' }],
      nodes: [{ name: 'pve1' }],
      storage: [],
    };
    let reads = 0,
      refreshes = 0,
      poll;
    const page = await mounted(
      'pages/' + file + '.tsx',
      {
        data,
        role: 'owner',
        refresh: async () => {
          refreshes++;
        },
      },
      async (path, init) => {
        if (path.endsWith('/start')) {
          assert.equal(path, `/actions/proxmox/${kind}/101/start`);
          assert.equal(init.method, 'POST');
          return { message: accepted, result: { node: 'pve1', task: id } };
        }
        if (path.startsWith('/tasks/')) {
          assert.equal(path, taskPath);
          return ++reads === 1 ? { status: 'running' } : { status: 'stopped', exitstatus };
        }
        return { config: {}, errors: [] };
      },
    );
    const schedule = page.dom.window.setTimeout.bind(page.dom.window);
    page.dom.window.setTimeout = (callback, delay, ...args) => {
      if (delay === 3000) {
        poll = callback;
        return 0;
      }
      return schedule(callback, delay, ...args);
    };
    try {
      await page.click(button(page.container, 'Details'));
      await page.click(button(page.container, 'Start'));
      assert.equal(page.container.querySelector('.vm-message').textContent, accepted);
      assert.equal(reads, 1);
      await act(async () => poll());
      assert.equal(page.container.querySelector('.vm-message'), null);
      assert.equal(refreshes, 2);
      const alert = page.container.querySelector('[role=dialog] [role=alert]');
      assert.equal(
        alert?.textContent,
        exitstatus === 'start failed' ? 'Proxmox task failed. Check Tasks & Logs.' : undefined,
      );
    } finally {
      await page.close();
    }
  }
});
test('CT creation requires an initial password and clears node-dependent root storage', async () => {
  const data = {
    lxc: [],
    nodes: [{ name: 'pve1' }, { name: 'pve2' }],
    storage: [
      { id: 'a', node: 'pve1', name: 'disk-a', status: 'online', content: 'rootdir' },
      { id: 'b', node: 'pve2', name: 'disk-b', status: 'online', content: 'rootdir' },
    ],
  };
  const page = await mounted(
    'pages/LxcContainers.tsx',
    { data, role: 'operator', refresh: async () => {} },
    async () => ({
      templates: [{ volid: 'local:vztmpl/debian.tar.zst', storage: 'local', name: 'debian.tar.zst' }],
      errors: [],
    }),
  );
  try {
    await page.click(button(page.container, '+ Create Container'));
    const password = page.container.querySelector('input[name=password]');
    assert.equal(password.required, true);
    assert.equal(password.type, 'password');
    assert.equal(password.getAttribute('minlength'), null);
    assert.equal(password.getAttribute('maxlength'), null);
    const node = page.container.querySelector('select[name=node]');
    await act(async () => {
      node.value = 'pve2';
      node.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    const storage = page.container.querySelector('select[name=storage]');
    assert.equal(storage.value, '');
    assert.ok(storage.querySelector('option[value=disk-b]'));
    assert.equal(storage.querySelector('option[value=disk-a]'), null);
  } finally {
    await page.close();
  }
});
test('Docker viewers can open container logs while management remains disabled', async () => {
  const calls = [];
  const api = async (p, init) => {
    calls.push({ p, init });
    if (p === '/auth/me') return { user: { role: 'viewer' } };
    if (p === '/docker/hosts') return { hosts: [], directEnabled: true };
    if (p === '/docker')
      return {
        host: { hostname: 'fixture-engine' },
        containers: [{ id: 'c1', name: 'fixture', image: 'nginx', status: 'running', labels: {} }],
        images: [],
        volumes: [],
        networks: [],
        stacks: [],
      };
    if (p.includes('/logs')) return { logs: 'fixture log output' };
    return {};
  };
  const page = await mounted('pages/Docker.tsx', {}, api);
  try {
    await page.click(page.container.querySelector('[aria-label="Actions for fixture"]'));
    assert.equal(button(page.container, 'stop').disabled, true);
    assert.equal(button(page.container, 'remove').disabled, true);
    await page.click(button(page.container, 'Logs'));
    assert.ok(page.container.textContent.includes('fixture log output'));
    assert.ok(
      calls.some(
        c => c.p === '/docker/container/c1/logs' && !c.init?.body && (!c.init?.method || c.init.method === 'GET'),
      ),
    );
  } finally {
    await page.close();
  }
});
test('owner setup candidates expose confirmed installation and revocation errors are shown', async () => {
  const calls = [];
  const api = async (p, init) => {
    calls.push({ p, init });
    if (p === '/docker/hosts')
      return {
        hosts: calls.some(c => c.p === '/node-agents/guest/setup') ? [{ id: 'node-a:lxc/102', online: true }] : [],
        directEnabled: true,
      };
    if (p === '/node-agents')
      return {
        nodes: [
          {
            id: 'node-a',
            name: 'pve1',
            online: true,
            version: 2,
            hosts: [{ id: 'lxc/102', name: 'new-guest', online: false, status: 'setup_available', setup: true }],
          },
        ],
      };
    if (p === '/node-agents/guest/setup') return { result: { message: 'Fixture install finished' } };
    if (p === '/node-agents/node-a' && init?.method === 'DELETE') throw Error('Fixture revocation denied');
    return {};
  };
  const page = await mounted('components/NodeAgents.tsx', { owner: true }, api);
  try {
    await page.click(button(page.container, 'Expand'));
    await page.click(button(page.container, 'Install & Connect'));
    const setup = calls.find(c => c.p === '/node-agents/guest/setup');
    assert.equal(setup.init.method, 'POST');
    assert.deepEqual(JSON.parse(setup.init.body), { host: 'node-a:lxc/102' });
    assert.ok(page.container.textContent.includes('Selected Docker host verified and connected.'));
    assert.equal(localStorage.getItem('iclusters_docker_host'), 'node-a:lxc/102');
    await page.click(button(page.container, 'Revoke Agent'));
    assert.ok(page.container.querySelector('[role=alert]').textContent.includes('Fixture revocation denied'));
    assert.equal(button(page.container, 'Revoke Agent').disabled, false);
  } finally {
    await page.close();
  }
});
test('actual React hook clears old resource data on failed path changes and ignores late reads', async () => {
  const source = fs.mkdtempSync(path.join(rootPath, 'src', 'audit-hook-'));
  fs.writeFileSync(
    path.join(source, 'index.tsx'),
    `import React from 'react';import {useApi} from '../hooks';export default function Probe({path}:{path:string}){const live=useApi<any>(path,null,0);return <div data-loading={live.loading}>{live.data?.name||'empty'} | {live.error}</div>}`,
  );
  let resolveOld;
  const page = await mounted(
    path.relative(path.join(rootPath, 'src'), path.join(source, 'index.tsx')),
    { path: '/a' },
    p =>
      p === '/a'
        ? Promise.resolve({ name: 'Guest A' })
        : p === '/slow'
          ? new Promise(r => (resolveOld = r))
          : Promise.reject(Error('Guest B unavailable')),
  );
  try {
    assert.ok(page.container.textContent.includes('Guest A'));
    await page.render({ path: '/slow' });
    assert.ok(page.container.textContent.startsWith('empty'));
    await page.render({ path: '/b' });
    assert.ok(page.container.textContent.includes('empty | Guest B unavailable'));
    await act(async () => resolveOld({ name: 'late old guest' }));
    assert.ok(page.container.textContent.includes('empty | Guest B unavailable'));
    assert.ok(!page.container.textContent.includes('late old guest'));
  } finally {
    await page.close();
    fs.rmSync(source, { recursive: true, force: true });
  }
});

test('backup form switches storage and guest suggestions with the selected node', async () => {
  const resources = [
    { id: 'a', node: 'pve1', name: 'backup-a', status: 'online', content: 'backup' },
    { id: 'b', node: 'pve2', name: 'backup-b', status: 'online', content: 'backup' },
    { id: 'c', node: 'pve2', name: 'offline', status: 'offline', content: 'backup' },
  ];
  const page = await mounted(
    'pages/ProxmoxBackups.tsx',
    { role: 'operator', hours: '24', onTasks() {}, onStorage() {} },
    async p =>
      p === '/backups'
        ? { jobs: [], points: [] }
        : p === '/proxmox/storage'
          ? { resources }
          : p === '/proxmox'
            ? {
                nodes: [{ name: 'pve1' }, { name: 'pve2' }],
                vms: [
                  { id: '101', name: 'a', node: 'pve1' },
                  { id: '102', name: 'b', node: 'pve2' },
                ],
                lxc: [],
              }
            : { tasks: [] },
  );
  try {
    await page.click(button(page.container, 'Create Backup'));
    let storage = page.container.querySelector('select[name=storage]');
    assert.ok(storage.querySelector('option[value=backup-a]'));
    assert.equal(storage.querySelector('option[value=backup-b]'), null);
    const node = page.container.querySelector('select[name=node]');
    await act(async () => {
      node.value = 'pve2';
      node.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    storage = page.container.querySelector('select[name=storage]');
    assert.equal(storage.value, '');
    assert.ok(storage.querySelector('option[value=backup-b]'));
    assert.equal(storage.querySelector('option[value=backup-a]'), null);
    assert.equal(storage.querySelector('option[value=offline]'), null);
    assert.equal(page.container.querySelector('datalist option').value, '102');
  } finally {
    await page.close();
  }
});

test('mobile navigation opens, closes, traps focus and closes after selecting a page', async () => {
  const page = await mounted('components/Layout.tsx', {}, async p =>
    p === '/auth/me' ? { user: { role: 'viewer', name: 'Mobile user' } } : {},
  );
  try {
    const drawer = page.container.querySelector('#primary-navigation');
    const toggle = page.container.querySelector('.nav-toggle');
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(drawer.hasAttribute('inert'), true);
    await page.click(toggle);
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(drawer.getAttribute('role'), 'dialog');
    assert.equal(document.body.style.overflow, 'hidden');
    assert.equal(page.container.querySelector('.main-shell').hasAttribute('inert'), true);
    const links = [...drawer.querySelectorAll('a,button')];
    links.at(-1).focus();
    await act(async () =>
      document.dispatchEvent(
        new page.dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
      ),
    );
    assert.equal(document.activeElement, links[0]);
    await act(async () =>
      document.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
    );
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(document.activeElement, toggle);
    assert.equal(document.body.style.overflow, '');
    await page.click(toggle);
    await page.click(page.container.querySelector('.nav-backdrop'));
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    await page.click(toggle);
    await page.click(drawer.querySelector('a[href="/proxmox"]'));
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(drawer.hasAttribute('inert'), true);
  } finally {
    await page.close();
  }
});

test('desktop navigation starts closed, toggles its icon and saves an explicit open preference', async () => {
  const page = await mounted('components/Layout.tsx', {}, async () => ({ user: { role: 'viewer' } }), false);
  try {
    const toggle = page.container.querySelector('.nav-toggle'),
      sidebar = page.container.querySelector('.sidebar');
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.ok(toggle.querySelector('.lucide-panel-left-open'));
    assert.equal(sidebar.hasAttribute('inert'), false);
    await page.click(toggle);
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.ok(toggle.querySelector('.lucide-panel-left-close'));
    assert.equal(sidebar.hasAttribute('inert'), false);
    assert.equal(localStorage.getItem('iclusters_sidebar'), 'open');
    await page.click(toggle);
    assert.ok(sidebar.classList.contains('collapsed'));
    assert.equal(page.container.querySelector('.nav-backdrop'), null);
  } finally {
    await page.close();
  }
});
test('LXC matches the VM detail layout and switches container hardware and resource data', async () => {
  const data = {
    errors: [],
    nodes: [{ name: 'pve' }],
    storage: [],
    lxc: [
      {
        id: '130',
        name: 'first-ct',
        node: 'pve',
        status: 'running',
        cpu: 2,
        memory: 128,
        memoryTotal: 512,
        memoryPercent: 25,
        disk: 100,
        diskTotal: 1000,
        diskPercent: 10,
      },
      {
        id: '131',
        name: 'second-ct',
        node: 'pve',
        status: 'running',
        cpu: 3,
        memory: 256,
        memoryTotal: 512,
        memoryPercent: 50,
        disk: 400,
        diskTotal: 1000,
        diskPercent: 40,
      },
    ],
  };
  const page = await mounted(
    'pages/LxcContainers.tsx',
    { data, role: 'operator', refresh: async () => {}, clusterUrl: 'https://pve.test' },
    async path => ({
      config: {
        hostname: path.includes('/131/') ? 'second-ct' : 'first-ct',
        ostype: 'debian',
        rootfs: 'local-lvm:vm-131-disk-0,size=8G',
        cores: 2,
        memory: 512,
        unprivileged: 1,
      },
      interfaces: [{ inet: '192.0.2.31/24' }],
      history: [
        { cpu: 0.02, mem: 128, disk: 100, netin: 10, netout: 5 },
        { cpu: 0.03, mem: 256, disk: 400, netin: 20, netout: 10 },
      ],
      errors: [],
    }),
  );
  try {
    assert.equal(page.container.querySelector('[role=dialog]'), null);
    await page.click(page.container.querySelector('[aria-label="List view"]'));
    assert.ok(page.container.querySelector('.vm-table thead').textContent.includes('Actions'));
    assert.equal(page.container.querySelectorAll('.vm-tag-list').length, 0);
    await page.click(page.container.querySelectorAll('.vm-table tbody tr td:last-child button')[1]);
    assert.equal(page.container.querySelectorAll('.vm-resource-cards>div').length, 4);
    assert.ok(page.container.querySelector('.vm-detail-head').textContent.includes('second-ct'));
    await page.click(button(page.container, 'Hardware'));
    assert.ok(page.container.querySelector('.vm-hardware').textContent.includes('Root Disk & Mount Points'));
    assert.ok(page.container.querySelector('.vm-hardware').textContent.includes('vm-131-disk-0'));
    await page.click(button(page.container, 'Overview'));
    assert.ok(button(page.container, 'Snapshot'));
    assert.equal(button(page.container, 'Shell').disabled, true);
  } finally {
    await page.close();
  }
});

test('VM and CT lists paginate after twelve entries and clamp after inventory shrinks', async () => {
  for (const [file, key] of [
    ['VirtualMachines.tsx', 'vms'],
    ['LxcContainers.tsx', 'lxc'],
  ]) {
    const data = {
      errors: [],
      nodes: [{ name: 'pve' }],
      storage: [],
      [key]: Array.from({ length: 13 }, (_, i) => ({
        id: String(100 + i),
        name: 'guest-' + i,
        node: 'pve',
        status: 'running',
      })),
    };
    const props = { data, role: 'owner', refresh: async () => {} };
    const page = await mounted('pages/' + file, props, async () => ({
      config: {},
      history: [],
      interfaces: [],
      errors: [],
    }));
    try {
      await page.click(page.container.querySelector('[aria-label="List view"]'));
      assert.equal(page.container.querySelectorAll('.vm-table tbody tr').length, 12);
      assert.equal(page.container.querySelector('.vm-pagination b').textContent, '1 / 2');
      await page.click([...page.container.querySelectorAll('.vm-pagination button')].at(-1));
      assert.equal(page.container.querySelectorAll('.vm-table tbody tr').length, 1);
      await page.render({ ...props, data: { ...data, [key]: data[key].slice(0, 4) } });
      assert.equal(page.container.querySelector('.vm-pagination b').textContent, '1 / 1');
      assert.equal(page.container.querySelectorAll('.vm-table tbody tr').length, 4);
    } finally {
      await page.close();
    }
  }
});
test('Proxmox storage retains all-node totals and omits management sections and actions', async () => {
  const GiB = 1024 ** 3,
    resources = [
      {
        id: 'a/local',
        name: 'local',
        node: 'a',
        type: 'dir',
        shared: false,
        status: 'online',
        capacity: 100 * GiB,
        used: 30 * GiB,
        available: 70 * GiB,
        usage: 30,
      },
      {
        id: 'b/local',
        name: 'local',
        node: 'b',
        type: 'dir',
        shared: false,
        status: 'online',
        capacity: 200 * GiB,
        used: 50 * GiB,
        available: 150 * GiB,
        usage: 25,
      },
      {
        id: 'a/nfs',
        name: 'nfs',
        node: 'a',
        type: 'nfs',
        shared: true,
        status: 'online',
        capacity: 400 * GiB,
        used: 100 * GiB,
        available: 300 * GiB,
        usage: 25,
      },
      {
        id: 'b/nfs',
        name: 'nfs',
        node: 'b',
        type: 'nfs',
        shared: true,
        status: 'online',
        capacity: 400 * GiB,
        used: 100 * GiB,
        available: 300 * GiB,
        usage: 25,
      },
    ];
  const calls = [];
  const page = await mounted('pages/ProxmoxStorage.tsx', { role: 'owner' }, async p => {
    calls.push(p);
    return p === '/proxmox/storage'
      ? { resources, errors: [] }
      : {
          content: [{ volid: p.includes('/b/') ? 'selected-node-b' : 'selected-node-a', content: 'iso', size: GiB }],
          errors: [],
        };
  });
  try {
    assert.ok(page.container.querySelector('.vm-stats').textContent.includes('700.0 GiB'));
    assert.equal(page.container.textContent.includes('Storage Usage History'), false);
    assert.equal(page.container.querySelectorAll('.distribution-summary-legend button').length, 3);
    const node = page.container.querySelector('[aria-label="Storage node"]');
    await act(async () => {
      node.value = 'a';
      node.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.ok(page.container.querySelector('.vm-stats').textContent.includes('700.0 GiB'));
    await page.click(
      [...page.container.querySelectorAll('.distribution-summary-legend button')].find(b => b.title === 'b / local'),
    );
    assert.equal(page.container.querySelector('.storage-selected-detail'), null);
    assert.equal(page.container.textContent.includes('Quick Actions'), false);
    assert.equal(page.container.querySelector('.storage-table thead').textContent.includes('Actions'), false);
    assert.equal(
      calls.some(p => p.includes('/b/local?history=0')),
      false,
    );
  } finally {
    await page.close();
  }
});
test('Proxmox network interfaces fill the workspace and retain traffic and inspection without topology', async () => {
  const calls = [],
    interfaces = [
      { id: 'a/nic0', name: 'nic0', node: 'a', type: 'eth', status: 'up', address: '192.0.2.10/24' },
      {
        id: 'a/vmbr0',
        name: 'vmbr0',
        node: 'a',
        type: 'bridge',
        status: 'up',
        bridge_ports: 'nic0',
        bridge_vlan_aware: 1,
      },
      {
        id: 'a/vmbr0.20',
        name: 'vmbr0.20',
        node: 'a',
        type: 'vlan',
        status: 'up',
        'vlan-id': 20,
        'vlan-raw-device': 'vmbr0',
        address: '192.0.2.20/24',
      },
    ];
  const page = await mounted('pages/ProxmoxNetworks.tsx', { role: 'owner' }, async p => {
    calls.push(p);
    return p === '/proxmox/network'
      ? { nodes: [{ node: 'a', status: 'online' }], interfaces, errors: [] }
      : p.startsWith('/proxmox/network/a?')
        ? { node: 'a', history: [{ time: 1700000000, netin: 1250000, netout: 2500000 }], errors: [] }
        : { user: { role: 'owner' } };
  });
  try {
    for (const label of ['Apply Node Configuration', 'DNS & Routing', 'Network Diagnostics'])
      assert.equal(page.container.textContent.includes(label), false);
    assert.equal(page.container.querySelector('.pve-topology-root'), null);
    assert.ok(page.container.querySelector('.network-interfaces-only'));
    assert.ok(page.container.querySelector('.network-stats').textContent.includes('30.00 Mbps'));
    assert.equal(calls.filter(p => p === '/proxmox/network/a?timeframe=day').length, 1);
    await page.click(page.container.querySelector('[aria-label="View vmbr0.20 on a"]'));
    assert.ok(page.container.querySelector('.modal').textContent.includes('vlan-id'));
    assert.ok(page.container.querySelector('.modal').textContent.includes('20'));
  } finally {
    await page.close();
  }
});
test('task charts filter reported operations and explicit View loads matching status and log', async () => {
  const calls = [],
    now = Math.floor(Date.now() / 1000);
  const tasks = [
    {
      upid: 'UPID:a:one',
      node: 'a',
      type: 'qmstart',
      id: '100',
      user: 'root@pam',
      status: 'OK',
      starttime: now - 60,
      endtime: now - 30,
    },
    {
      upid: 'UPID:a:two',
      node: 'a',
      type: 'vzclone',
      id: '130',
      user: 'root@pam',
      status: 'ERROR',
      starttime: now - 120,
      endtime: now - 110,
    },
  ];
  const page = await mounted(
    'pages/ProxmoxTasks.tsx',
    { role: 'viewer', hours: '24', data: { vms: [{ id: '100', node: 'a', name: 'actual-vm' }] } },
    async p => {
      calls.push(p);
      if (p.startsWith('/proxmox/tasks')) return { tasks, nodes: [{ node: 'a' }], errors: [] };
      if (p.includes('/log'))
        return { logs: [{ n: 1, t: p.includes('two') ? 'second task output' : 'first task output' }] };
      return { status: 'stopped', exitstatus: p.includes('two') ? 'ERROR' : 'OK' };
    },
  );
  try {
    assert.equal(page.container.querySelectorAll('.distribution-summary').length, 2);
    assert.equal(page.container.querySelector('.task-detail-card'), null);
    await page.click(page.container.querySelector('[aria-label="View task UPID:a:one"]'));
    assert.ok(page.container.querySelector('.task-detail-card').textContent.includes('actual-vm'));
    await page.click(page.container.querySelector('[aria-label="View task UPID:a:two"]'));
    assert.ok(page.container.querySelector('.task-log').textContent.includes('second task output'));
    assert.ok(page.container.querySelector('.task-detail-card').textContent.includes('Failed'));
    assert.equal(page.container.querySelector('.task-detail-card .btn.danger').disabled, true);
    await page.click(
      [...page.container.querySelectorAll('.task-ring-card')]
        .find(c => c.textContent.includes('Task Status'))
        .querySelector('.distribution-summary-legend button'),
    );
    assert.ok(page.container.querySelectorAll('.task-table tbody tr').length < 2);
    assert.ok(calls.some(p => p === '/proxmox/tasks?hours=168'));
  } finally {
    await page.close();
  }
});

test('Docker host selection precedes cards and setup links to central Connections', async () => {
  const calls = [];
  const page = await mounted('pages/Docker.tsx', {}, async p => {
    calls.push(p);
    if (p === '/auth/me') return { user: { role: 'owner' } };
    if (p === '/docker/hosts') return { hosts: [], directEnabled: true };
    if (p === '/docker')
      return { host: { hostname: 'fixture' }, containers: [], images: [], volumes: [], networks: [] };
    return {};
  });
  try {
    assert.ok(
      page.container
        .querySelector('.docker-host-selector.compact')
        .compareDocumentPosition(page.container.querySelector('.docker-stats')) & 4,
    );
    assert.ok(page.container.querySelector('a[href="/settings?tab=Connections"]'));
    assert.ok(page.container.querySelector('.page-header .docker-host-selector.compact'));
    assert.equal(page.container.querySelector('.docker-host-picker'), null);
    assert.equal(button(page.container, 'Pair Proxmox Server'), undefined);
    assert.equal(page.container.querySelector('#automatic-docker-host-details'), null);
    assert.ok(!calls.includes('/node-agents'));
  } finally {
    await page.close();
  }
});

test('Docker image inspection opens only for requested image without side panels', async () => {
  const calls = [];
  const page = await mounted(
    'pages/DockerImages.tsx',
    {
      data: {
        host: { hostname: 'fixture' },
        images: [
          { id: 'sha256:one', name: 'one:latest', tags: ['one:latest'], size: 1024, created: 1 },
          { id: 'sha256:two', name: 'two:latest', tags: ['two:latest'], size: 2048, created: 2 },
        ],
        containers: [],
      },
      enabled: false,
      admin: false,
      refresh: async () => {},
    },
    async p => {
      calls.push(p);
      return { Architecture: 'arm64', Os: 'linux', RootFS: { Layers: ['sha256:layer-two'] } };
    },
  );
  try {
    assert.equal(calls.length, 0);
    assert.equal(page.container.querySelector('.docker-side'), null);
    assert.ok(!page.container.textContent.includes('Top Images by Size'));
    await page.click(page.container.querySelector('[aria-label="Inspect two:latest"]'));
    const modal = page.container.querySelector('.modal');
    assert.ok(modal.textContent.includes('two:latest'));
    assert.ok(modal.textContent.includes('arm64'));
    assert.ok(calls.includes('/docker/image/sha256%3Atwo'));
    assert.equal(button(modal, 'Delete').disabled, true);
    assert.equal(button(modal, 'Run Container').disabled, true);
  } finally {
    await page.close();
  }
});

test('Volume inspection is on demand and referenced volumes cannot be removed', async () => {
  const calls = [];
  const page = await mounted(
    'pages/DockerVolumes.tsx',
    {
      data: {
        host: { hostname: 'fixture' },
        volumes: [{ id: 'app_data', name: 'app_data', driver: 'local' }],
        containers: [
          {
            id: 'c',
            name: 'app',
            status: 'stopped',
            mounts: [{ Type: 'volume', Name: 'app_data', Destination: '/data', RW: true }],
          },
        ],
      },
      enabled: true,
      admin: true,
      refresh: async () => {},
    },
    async p => {
      calls.push(p);
      return p === '/docker/volumes/usage'
        ? { volumes: [{ name: 'app_data', size: 100, references: 1 }] }
        : { Name: 'app_data', Driver: 'local', Mountpoint: '/var/lib/docker/volumes/app_data/_data' };
    },
  );
  try {
    assert.equal(calls.filter(p => p.startsWith('/docker/volume/')).length, 0);
    assert.equal(page.container.querySelector('.docker-side'), null);
    assert.equal(page.container.querySelector('.volume-bottom'), null);
    await page.click(page.container.querySelector('[aria-label="Inspect app_data"]'));
    const modal = page.container.querySelector('.modal');
    assert.ok(modal.textContent.includes('/data'));
    assert.equal(button(modal, 'Remove').disabled, true);
    assert.ok(calls.includes('/docker/volume/app_data'));
  } finally {
    await page.close();
  }
});

test('Compose filters replace hidden selection and power action targets the visible stack', async () => {
  const writes = [];
  const page = await mounted(
    'pages/DockerStacks.tsx',
    {
      data: {
        host: { hostname: 'fixture' },
        stacks: [
          { id: 'a', name: 'running-app' },
          { id: 'b', name: 'stopped-app' },
        ],
        containers: [
          {
            id: 'ca',
            name: 'ca',
            status: 'running',
            labels: { 'com.docker.compose.project': 'running-app', 'com.docker.compose.service': 'web' },
          },
          {
            id: 'cb',
            name: 'cb',
            status: 'exited',
            labels: { 'com.docker.compose.project': 'stopped-app', 'com.docker.compose.service': 'worker' },
          },
        ],
      },
      enabled: true,
      refresh: async () => {},
    },
    async (p, init) => {
      writes.push(p);
      return {};
    },
  );
  try {
    const select = page.container.querySelector('[aria-label="Stack status"]');
    await act(async () => {
      select.value = 'Stopped';
      select.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.ok(page.container.querySelector('.compose-details').textContent.includes('stopped-app'));
    assert.ok(!page.container.querySelector('.compose-details').textContent.includes('running-app'));
    await page.click(button(page.container, 'Start'));
    assert.deepEqual(writes, ['/docker/stack/b/start']);
  } finally {
    await page.close();
  }
});

test('Docker exposes six resource tabs and preserves summary navigation', async () => {
  const page = await mounted('pages/Docker.tsx', {}, async p =>
    p === '/auth/me'
      ? { user: { role: 'owner' } }
      : p === '/docker'
        ? { host: { hostname: 'fixture' }, containers: [], images: [], volumes: [], networks: [], stacks: [] }
        : p === '/docker/hosts'
          ? { hosts: [], directEnabled: true }
          : p === '/docker/volumes/usage'
            ? { volumes: [] }
            : { nodes: [] },
  );
  try {
    for (const [tab, selector] of [
      ['Containers', '.docker-stats'],
      ['Images', '.image-summary'],
      ['Volumes', '.volume-summary'],
      ['Compose Stacks', '.volume-summary'],
    ]) {
      await page.click([...page.container.querySelectorAll('[role=tab]')].find(b => b.textContent === tab));
      assert.deepEqual(
        [...page.container.querySelectorAll('[role=tab]')].map(b => b.textContent),
        ['Containers', 'Images', 'Volumes', 'Compose Stacks', 'Events', 'Updates'],
      );
      assert.ok(
        page.container.querySelector(selector).compareDocumentPosition(page.container.querySelector('[role=tablist]')) &
          4,
      );
    }
  } finally {
    await page.close();
  }
});

test('Storage Pools skips offline history and filtering selects an online visible pool', async () => {
  const calls = [],
    GiB = 1024 ** 3;
  const pools = [
    { id: 'a/off', name: 'off', node: 'a', provider: 'proxmox', status: 'offline', type: 'dir' },
    {
      id: 'b/local',
      name: 'local',
      node: 'b',
      provider: 'proxmox',
      status: 'online',
      type: 'dir',
      capacity: GiB,
      used: GiB / 2,
      available: GiB / 2,
      usage: 50,
    },
  ];
  const page = await mounted('pages/Storage.tsx', {}, async p => {
    calls.push(p);
    if (p === '/auth/me') return { user: { role: 'viewer' } };
    if (p === '/storage?view=pools')
      return {
        pools,
        summary: {
          pools: 2,
          online: 1,
          capacity: GiB,
          used: GiB / 2,
          available: GiB / 2,
          distribution: [{ ...pools[1], key: 'proxmox:b/local' }],
        },
        snapshots: [],
        alerts: [],
        services: [],
        errors: [],
      };
    if (p.startsWith('/proxmox/tasks')) return { tasks: [] };
    return { history: [], content: [], hosts: [] };
  });
  try {
    assert.ok(calls.some(p => p.startsWith('/proxmox/storage/b/local')));
    assert.ok(!calls.some(p => p.startsWith('/proxmox/storage/a/off')));
    const node = page.container.querySelector('[aria-label="Storage node"]');
    await act(async () => {
      node.value = 'a';
      node.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.ok(!calls.some(p => p.startsWith('/proxmox/storage/a/off')));
    await page.click(page.container.querySelector('button[aria-label^="Inspect "]'));
    assert.ok(
      page.container
        .querySelector('[role=dialog] .storage-inspected-pool')
        .textContent.includes('Live history and contents are unavailable'),
    );
  } finally {
    await page.close();
  }
});

test('Disk host filter switches details and SMART request to the visible host', async () => {
  const calls = [];
  const page = await mounted('pages/StorageDisks.tsx', { onTab() {} }, async p => {
    calls.push(p);
    return p === '/storage/disks'
      ? {
          resources: [
            { id: 'a', name: '/dev/sda', node: 'a', provider: 'proxmox', size: 100, health: 'PASSED' },
            { id: 'b', name: '/dev/sda', node: 'b', provider: 'proxmox', size: 200, health: 'PASSED' },
          ],
        }
      : { report: { health: 'PASSED', attributes: [] }, sampledAt: new Date().toISOString() };
  });
  try {
    const host = page.container.querySelector('[aria-label="Disk host"]');
    await act(async () => {
      host.value = 'b';
      host.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(page.container.querySelector('.disk-details'), null);
    await page.click(page.container.querySelector('button[aria-label="Inspect /dev/sda on b"]'));
    assert.ok(page.container.querySelector('[role=dialog] .disk-details').textContent.includes('b'));
    await page.click(button(page.container, 'Read S.M.A.R.T.'));
    assert.ok(calls.includes('/storage/disks/b/smart?disk=%2Fdev%2Fsda'));
    assert.ok(!calls.includes('/storage/disks/a/smart?disk=%2Fdev%2Fsda'));
  } finally {
    await page.close();
  }
});

test('Dataset filtering keeps details and snapshot actions tied to the visible resource', async () => {
  const resources = [
    {
      id: 'a',
      name: 'tank/a',
      resourceId: 'tank/a',
      provider: 'truenas',
      pool: 'tank',
      type: 'Dataset',
      mountpoint: '/mnt/tank/a',
    },
    {
      id: 'b',
      name: 'other/b',
      resourceId: 'other/b',
      provider: 'truenas',
      pool: 'other',
      type: 'Dataset',
      mountpoint: '/mnt/other/b',
    },
  ];
  const page = await mounted('pages/StorageDatasets.tsx', { onTab() {} }, async p =>
    p === '/auth/me'
      ? { user: { role: 'owner' } }
      : { resources, summary: {}, snapshots: [], truenasEnabled: true, errors: [] },
  );
  try {
    const pool = page.container.querySelector('[aria-label="Dataset pool"]');
    await act(async () => {
      pool.value = 'truenas:other';
      pool.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(page.container.querySelector('.dataset-detail-card'), null);
    await page.click(page.container.querySelector('tr[aria-label="Select other/b"]'));
    assert.equal(page.container.querySelector('.dataset-detail-card'), null);
    await page.click(button(page.container, 'Snapshot'));
    assert.ok(page.container.querySelector('.modal').textContent.includes('other/b'));
  } finally {
    await page.close();
  }
});

test('Share protocol filters switch details and edit form to the visible share', async () => {
  const resources = [
    {
      id: 's',
      resourceId: '1',
      name: 'media',
      protocol: 'SMB',
      provider: 'truenas',
      path: '/mnt/media',
      enabled: true,
    },
    {
      id: 'n',
      resourceId: '2',
      name: 'backup',
      protocol: 'NFS',
      provider: 'truenas',
      path: '/mnt/backup',
      enabled: true,
      networks: ['192.0.2.0/24'],
    },
  ];
  const page = await mounted('pages/StorageShares.tsx', { onTab() {} }, async p =>
    p === '/auth/me' ? { user: { role: 'owner' } } : { resources, services: [], truenasEnabled: true, errors: [] },
  );
  try {
    const filter = page.container.querySelector('[aria-label="Share protocol"]');
    await act(async () => {
      filter.value = 'NFS';
      filter.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(page.container.querySelector('.share-detail-card'), null);
    await page.click(page.container.querySelector('button[aria-label="Inspect backup"]'));
    assert.ok(page.container.querySelector('.modal .share-detail-card').textContent.includes('backup'));
    await page.click(button(page.container, 'Edit Share'));
    assert.equal(page.container.querySelector('.modal form input[name=path]').value, '/mnt/backup');
    assert.equal(page.container.querySelector('.modal form input[name=networks]').value, '192.0.2.0/24');
  } finally {
    await page.close();
  }
});

test('Storage pages expose configuration and all resource navigation sections', async () => {
  for (const file of [
    'Storage',
    'StorageConfiguration',
    'StorageDisks',
    'StorageDatasets',
    'StorageSnapshots',
    'StorageShares',
  ]) {
    const page = await mounted('pages/' + file + '.tsx', { onTab() {} }, async p =>
      p === '/auth/me'
        ? { user: { role: 'viewer' } }
        : {
            resources: [],
            pools: [],
            summary: {},
            services: [],
            series: [],
            snapshots: [],
            alerts: [],
            tasks: [],
            sources: [],
          },
    );
    try {
      assert.deepEqual(
        [...page.container.querySelectorAll('[role=tab]')].map(b => b.textContent),
        ['Storage Pools', 'Configuration', 'Disks', 'Datasets / Volumes', 'Snapshots', 'Shares'],
      );
    } finally {
      await page.close();
    }
  }
});

test('Network map branches reported guests by node and removes redundant overview panels', async () => {
  const calls = [];
  const page = await mounted('pages/Network.tsx', {}, async p => {
    calls.push(p);
    return p === '/auth/me'
      ? { user: { role: 'viewer' } }
      : p === '/proxmox'
        ? {
            clusterStatus: [{ type: 'cluster', name: 'Example cluster' }],
            nodes: [
              { name: 'one', status: 'online', cpu: 0, memoryPercent: 50 },
              { name: 'two', status: 'offline', cpu: 90 },
            ],
            vms: [
              { id: '100', name: 'API VM', node: 'one', status: 'running' },
              { id: '200', name: 'Offline guest', node: 'two', status: 'running' },
            ],
            lxc: [{ id: '130', name: 'Cache CT', node: 'one', status: 'running' }],
          }
        : { interfaces: [], networks: [], connectors: [] };
  });
  try {
    assert.equal(page.container.querySelectorAll('.cluster-topology-branch').length, 2);
    assert.ok(page.container.querySelector('.cluster-topology-root').textContent.includes('Example cluster'));
    assert.ok(
      page.container.querySelector('[aria-label="Inspect node one"] .topology-system-icon .topology-dot.online'),
    );
    assert.ok(
      page.container.querySelector('[aria-label="Inspect VM Offline guest on two"]').textContent.includes('unknown'),
    );
    const map = page.container.querySelector('.network-tree');
    assert.equal(map.querySelectorAll('.cluster-topology-guest svg circle.topology-dot').length, 3);
    assert.ok(map.querySelector('.kind-qemu svg circle.topology-dot.running'));
    assert.ok(map.querySelector('.kind-lxc svg circle.topology-dot.running'));
    assert.ok(map.querySelector('.kind-qemu svg circle.topology-dot.unknown'));
    assert.equal(map.querySelector('.cluster-topology-guest > i.topology-dot'), null);
    assert.equal(page.container.querySelector('.network-health-panel'), null);
    assert.equal(page.container.querySelector('.network-map-bottom'), null);
    await page.click(page.container.querySelector('[aria-label="Inspect CT Cache CT on one"]'));
    assert.ok(page.container.querySelector('.modal').textContent.includes('Cache CT'));
    const before = calls.length;
    await page.click(button(page.container, 'Refresh'));
    assert.ok(calls.slice(before).includes('/proxmox'));
    assert.ok(calls.slice(before).includes('/network'));
  } finally {
    await page.close();
  }
});

test('Interface dashboard selects visible interface after node filtering', async () => {
  const interfaces = [
    { id: 'a/nic0', name: 'nic0', node: 'a', type: 'eth', status: 'up' },
    { id: 'b/vmbr0', name: 'vmbr0', node: 'b', type: 'bridge', status: 'up' },
  ];
  const page = await mounted('pages/ProxmoxNetworks.tsx', { interfaceView: true, role: 'viewer' }, async p =>
    p === '/proxmox/network'
      ? { nodes: [{ node: 'a' }, { node: 'b' }], interfaces, errors: [] }
      : { node: p.includes('/b') ? 'b' : 'a', history: [] },
  );
  try {
    assert.ok(page.container.querySelector('.interface-detail').textContent.includes('nic0'));
    const node = page.container.querySelector('[aria-label="Network node"]');
    await act(async () => {
      node.value = 'b';
      node.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.ok(page.container.querySelector('.interface-detail').textContent.includes('vmbr0'));
    assert.ok(!page.container.querySelector('.interface-detail').textContent.includes('nic0'));
    assert.ok(page.container.querySelector('.interface-types'));
  } finally {
    await page.close();
  }
});

test('Device filters switch visible details and normalize unknown Docker availability', async () => {
  const page = await mounted('pages/NetworkDevices.tsx', {}, async p =>
    p === '/dashboard'
      ? { nodes: [{ name: 'pve', status: 'online', ip: '192.0.2.1' }], guests: [] }
      : { hosts: [{ id: 'host', name: 'docker-host' }] },
  );
  try {
    const type = page.container.querySelector('[aria-label="Device type"]');
    await act(async () => {
      type.value = 'Docker Host';
      type.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.ok(page.container.querySelector('.device-details-card').textContent.includes('docker-host'));
    assert.ok(page.container.querySelector('.device-details-card').textContent.includes('unknown'));
    assert.ok(!page.container.querySelector('.device-details-card').textContent.includes('192.0.2.1'));
  } finally {
    await page.close();
  }
});

test('Routing node filters select the visible gateway and edits include configuration precondition', async () => {
  const writes = [];
  const interfaces = ['a', 'b'].map(node => ({
    id: node + '/vmbr0',
    node,
    name: 'vmbr0',
    type: 'bridge',
    gateway: node === 'a' ? '192.0.2.1' : '198.51.100.1',
    status: 'up',
  }));
  const page = await mounted('pages/NetworkRouting.tsx', { onMap() {} }, async (p, init) => {
    if (init?.method === 'PUT') {
      writes.push({ p, body: JSON.parse(init.body) });
      return {};
    }
    return p === '/auth/me' ? { user: { role: 'owner' } } : { interfaces, nodes: [{ node: 'a' }, { node: 'b' }] };
  });
  try {
    const node = page.container.querySelector('[aria-label="Route node"]');
    await act(async () => {
      node.value = 'b';
      node.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.ok(page.container.querySelector('.route-detail').textContent.includes('198.51.100.1'));
    await page.click(page.container.querySelector('.network-routing button[aria-label^="Edit "]'));
    const form = page.container.querySelector('.modal form');
    await act(async () => {
      form.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    assert.equal(writes[0].p, '/proxmox/network/b/vmbr0');
    assert.ok(writes[0].body.expectedConfig);
  } finally {
    await page.close();
  }
});

test('DNS search updates settings and editor for the visible node', async () => {
  const page = await mounted('pages/NetworkDNS.tsx', {}, async p =>
    p === '/auth/me'
      ? { user: { role: 'owner' } }
      : {
          resolvers: [
            { node: 'a', search: 'local', dns1: '192.0.2.1' },
            { node: 'b', search: 'other', dns1: '198.51.100.1' },
          ],
        },
  );
  try {
    const input = page.container.querySelector('[aria-label="Search DNS configuration"]');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(page.dom.window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, '198.51.100.1');
      input.dispatchEvent(new page.dom.window.Event('input', { bubbles: true }));
      input.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    await page.click(
      [...page.container.querySelectorAll('.dns-server-count')].find(b => b.textContent.includes('198.51.100.1')),
    );
    await page.click(button(page.container, 'Edit Settings'));
    assert.equal(page.container.querySelector('.modal input[name=dns1]').value, '198.51.100.1');
  } finally {
    await page.close();
  }
});

test('Traffic Analysis orders history before selecting latest rates and Network exposes Docker Networks tab', async () => {
  const trafficReads = [];
  const traffic = await mounted('pages/NetworkTraffic.tsx', {}, async p => {
    trafficReads.push(p);
    return p === '/proxmox/network'
      ? { nodes: [{ node: 'pve' }], interfaces: [] }
      : {
          history: [
            { time: 200, netin: 250000, netout: 125000 },
            { time: 100, netin: 125000, netout: 125000 },
          ],
        };
  });
  try {
    assert.ok(traffic.container.querySelector('.network-stats').textContent.includes('2.00 Mbps'));
    assert.ok(traffic.container.querySelector('.traffic-distribution-card'));
    const toolbar = traffic.container.querySelector('.network-panel-head .header-actions');
    assert.ok(toolbar.querySelector('[aria-label="Traffic node"]'));
    assert.ok(toolbar.querySelector('[aria-label="Traffic time range"]'));
    assert.ok(button(toolbar, 'Refresh'));
    assert.equal(button(traffic.container, 'Export CSV'), undefined);
    assert.equal(button(traffic.container, 'Export JSON'), undefined);
    const before = trafficReads.filter(p => p === '/proxmox/network/pve?timeframe=day').length;
    await traffic.click(button(toolbar, 'Refresh'));
    assert.equal(trafficReads.filter(p => p === '/proxmox/network/pve?timeframe=day').length, before + 1);
  } finally {
    await traffic.close();
  }
  const map = await mounted('pages/Network.tsx', {}, async () => ({
    interfaces: [],
    networks: [],
    services: [],
    connectors: [],
  }));
  try {
    assert.ok([...map.container.querySelectorAll('.tabs button')].some(b => b.textContent === 'Docker Networks'));
  } finally {
    await map.close();
  }
});

const restoreFixture = {
  points: [
    {
      id: 'archive-new',
      node: 'n1',
      storage: 'backup',
      vmid: 101,
      volid: 'backup:backup/new.vma.zst',
      type: 'qemu',
      created: '2026-10-15T02:00:00Z',
      size: 1024 ** 3,
      protected: true,
    },
    {
      id: 'archive-old',
      node: 'n2',
      storage: 'backup',
      vmid: 102,
      volid: 'backup:backup/old.tar.zst',
      type: 'lxc',
      created: '2026-10-14T02:00:00Z',
      size: 2 * 1024 ** 3,
      protected: false,
    },
  ],
  snapshots: [],
  errors: [],
};
test('restore filters keep details visible and grid selection opens the same archive', async () => {
  const page = await mounted('pages/Restore.tsx', {}, async p =>
    p === '/auth/me' ? { user: { role: 'owner' } } : restoreFixture,
  );
  try {
    assert.ok(!page.container.querySelector('.restore-detail-card'));
    await page.click(page.container.querySelector('button[aria-label="View restore point archive-new"]'));
    assert.ok(page.container.querySelector('.restore-detail-card').textContent.includes('new.vma.zst'));
    const type = page.container.querySelector('[aria-label="Restore point type"]');
    await act(async () => {
      type.value = 'lxc';
      type.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(page.container.querySelectorAll('.restore-table tbody tr').length, 1);
    assert.ok(!page.container.querySelector('.restore-detail-card'));
    await page.click(page.container.querySelector('button[aria-label="View restore point archive-old"]'));
    assert.ok(page.container.querySelector('.restore-detail-card').textContent.includes('old.tar.zst'));
    assert.ok(!page.container.querySelector('.restore-detail-card').textContent.includes('new.vma.zst'));
    await page.click(page.container.querySelector('[aria-label="Grid view"]'));
    assert.equal(page.container.querySelectorAll('.restore-point-grid>.backup-grid-card').length, 1);
    await page.click(page.container.querySelector('.restore-point-grid .backup-grid-select'));
    await page.click(page.container.querySelector('button[aria-label="Restore archive-old"]'));
    assert.ok(page.container.querySelector('.modal').textContent.includes('old.tar.zst'));
    assert.equal(page.container.querySelector('.modal [name=node]').value, 'n2');
  } finally {
    await page.close();
  }
});
test('restore inventory failure is retryable and complete empty sizes become zero', async () => {
  let fail = true;
  const page = await mounted('pages/Restore.tsx', {}, async p => {
    if (p === '/auth/me') return { user: { role: 'owner' } };
    if (fail) throw Error('Failed to fetch');
    return { points: [], snapshots: [], errors: [] };
  });
  try {
    assert.ok(page.container.querySelector('[role=alert]').textContent.includes('Unable to load restore points'));
    assert.ok(page.container.querySelector('.restore-empty').textContent.includes('unavailable'));
    assert.ok(
      [...page.container.querySelectorAll('.restore-stats>.card')]
        .find(c => c.textContent.includes('Archive Storage'))
        .textContent.includes('Unknown'),
    );
    fail = false;
    await page.click(button(page.container, 'Retry'));
    assert.equal(page.container.querySelector('[role=alert]'), null);
    assert.ok(
      [...page.container.querySelectorAll('.restore-stats>.card')]
        .find(c => c.textContent.includes('Archive Storage'))
        .textContent.includes('0.0 GiB'),
    );
  } finally {
    await page.close();
  }
});
test('restore submits the chosen archive and new guest through confirmed API', async () => {
  const writes = [];
  const page = await mounted('pages/Restore.tsx', {}, async (p, init) => {
    if (init?.method === 'POST') {
      writes.push({ p, body: JSON.parse(init.body) });
      return { result: { task: 'restore-task' } };
    }
    return p === '/auth/me'
      ? { user: { role: 'owner' } }
      : p === '/proxmox'
        ? { nodes: [{ name: 'n2' }], vms: [{ id: 101 }], lxc: [{ id: 102 }] }
        : p === '/proxmox/storage'
          ? { resources: [{ id: 'n2/local-lvm', name: 'local-lvm', node: 'n2', status: 'online', content: 'rootdir' }] }
          : restoreFixture;
  });
  try {
    await page.click(page.container.querySelector('[aria-label="Restore archive-old"]'));
    const form = page.container.querySelector('.modal form');
    form.querySelector('[name=vmid]').value = '100';
    form.querySelector('[name=storage]').value = 'local-lvm';
    await act(async () => {
      form.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    assert.deepEqual(writes, [
      { p: '/restore/archive-old/run', body: { vmid: '100', storage: 'local-lvm', node: 'n2' } },
    ]);
    assert.ok(page.container.querySelector('[role=status]').textContent.includes('restore-task'));
    assert.equal(page.container.querySelector('.modal'), null);
  } finally {
    await page.close();
  }
});

const scheduleFixture = {
  items: [
    {
      id: 'same',
      comment: 'Daily backup',
      node: 'n1',
      vmid: '101',
      storage: 'backup',
      schedule: '02:00',
      enabled: 1,
      'next-run': 1900000000,
    },
    { id: 'off', comment: 'Disabled backup', node: 'n1', enabled: '0', 'next-run': 1800000000 },
  ],
  truenas: [
    {
      id: 'same',
      dataset: 'tank/data',
      schedule: { hour: '3', minute: '0' },
      enabled: true,
      lifetime_value: 7,
      lifetime_unit: 'DAY',
    },
  ],
  errors: [],
};
const scheduleApi = async p =>
  p === '/auth/me'
    ? { user: { role: 'owner' } }
    : p === '/schedules'
      ? scheduleFixture
      : p === '/proxmox/storage'
        ? { resources: [{ id: 'disk', node: 'n1', name: 'backup', content: 'backup', status: 'online' }] }
        : { nodes: [{ name: 'n1' }], vms: [{ id: 101, node: 'n1' }], lxc: [] };
test('schedule status filters, duplicate provider IDs and next runs retain correct details', async () => {
  const page = await mounted('pages/Schedules.tsx', {}, scheduleApi);
  try {
    assert.equal(page.container.querySelectorAll('.schedule-table tbody tr').length, 3);
    assert.equal(page.container.querySelectorAll('.schedule-stats>.card').length, 4);
    assert.ok(page.container.querySelector('.schedule-upcoming').textContent.includes('Daily backup'));
    assert.ok(!page.container.querySelector('.schedule-upcoming').textContent.includes('Disabled backup'));
    await page.click(page.container.querySelector('[aria-label="Details truenas:same"]'));
    assert.ok(page.container.querySelector('.schedule-details').textContent.includes('tank/data'));
    const select = page.container.querySelector('[aria-label="Schedule status"]');
    await act(async () => {
      select.value = 'disabled';
      select.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(page.container.querySelectorAll('.schedule-table tbody tr').length, 1);
    assert.ok(page.container.querySelector('.schedule-details').textContent.includes('Disabled backup'));
    await page.click(button(page.container, 'View Calendar'));
    assert.ok(page.container.querySelector('.modal').textContent.includes('Daily backup'));
    assert.ok(!page.container.querySelector('.modal').textContent.includes('Disabled backup'));
  } finally {
    await page.close();
  }
});
test('schedule import requires review and submits only supported form fields', async () => {
  const writes = [];
  const page = await mounted('pages/Schedules.tsx', {}, async (p, init) => {
    if (init?.method === 'POST') {
      writes.push({ p, body: JSON.parse(init.body) });
      return {};
    }
    return scheduleApi(p);
  });
  try {
    await page.click(button(page.container, 'Import Schedule'));
    const file = page.container.querySelector('[aria-label="Schedule JSON file"]');
    Object.defineProperty(file, 'files', {
      value: [
        {
          size: 100,
          text: async () =>
            JSON.stringify({
              provider: 'proxmox',
              name: 'Imported schedule',
              node: 'n1',
              vmid: '101',
              storage: 'backup',
              schedule: '02:00',
              unexpected: 'ignored',
            }),
        },
      ],
    });
    await act(async () => {
      file.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    await page.click(button(page.container, 'Review Schedule'));
    assert.equal(writes.length, 0);
    assert.equal(page.container.querySelector('.modal [name=name]').value, 'Imported schedule');
    await act(async () => {
      page.container
        .querySelector('.modal form')
        .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    assert.equal(writes[0].p, '/schedules');
    assert.equal(writes[0].body.name, 'Imported schedule');
    assert.equal(writes[0].body.unexpected, undefined);
  } finally {
    await page.close();
  }
});
test('schedule toggle uses its provider endpoint and fetch failures are retryable', async () => {
  let fail = false;
  const writes = [];
  const page = await mounted('pages/Schedules.tsx', {}, async (p, init) => {
    if (init?.method === 'POST') {
      writes.push(p);
      return {};
    }
    if (p === '/schedules' && fail) throw Error('Failed to fetch');
    return scheduleApi(p);
  });
  try {
    await page.click(page.container.querySelector('[aria-label="Toggle truenas:same"]'));
    assert.deepEqual(writes, ['/truenas/schedule/same/toggle']);
    fail = true;
    await page.click(page.container.querySelector('[aria-label="Refresh schedules"]'));
    assert.ok(page.container.querySelector('[role=alert]').textContent.includes('Unable to load schedules'));
    assert.equal(page.container.querySelector('[aria-label="Toggle proxmox:same"]').disabled, true);
    fail = false;
    await page.click(button(page.container, 'Retry'));
    assert.equal(page.container.querySelector('[role=alert]'), null);
  } finally {
    await page.close();
  }
});

const retentionFixture = {
  policies: [
    {
      id: 'same',
      comment: 'Daily VM policy',
      node: 'n1',
      vmid: '101',
      storage: 'backup',
      rule: 'keep-last=7,keep-weekly=4',
      enabled: 1,
      schedule: '02:00',
      'next-run': 1900000000,
    },
    { id: 'empty', comment: 'Unconfigured backup', node: 'n2', vmid: '102', enabled: 1, rule: null },
  ],
  truenas: [{ id: 'same', dataset: 'tank/data', enabled: true, lifetime_value: 7, lifetime_unit: 'DAY' }],
  errors: [],
};
const retentionApi = async p =>
  p === '/auth/me' ? { user: { role: 'owner' } } : p === '/retention' ? retentionFixture : { logs: [] };
test('retention filters keep details synchronized and distinguish provider IDs', async () => {
  const page = await mounted('pages/Retention.tsx', {}, retentionApi);
  try {
    assert.equal(page.container.querySelectorAll('.retention-stats>.card').length, 5);
    assert.equal(page.container.querySelectorAll('.retention-table tbody tr').length, 3);
    await page.click(page.container.querySelector('[aria-label="Inspect truenas:same"]'));
    assert.ok(page.container.querySelector('.retention-details').textContent.includes('tank/data'));
    const type = page.container.querySelector('[aria-label="Retention type"]');
    await act(async () => {
      type.value = 'proxmox';
      type.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.ok(!page.container.querySelector('.retention-details'));
    await page.click(page.container.querySelector('button[aria-label="Inspect proxmox:same"]'));
    assert.ok(page.container.querySelector('.retention-details').textContent.includes('Daily VM policy'));
    assert.ok(!page.container.querySelector('.retention-details').textContent.includes('tank/data'));
    assert.equal(button(page.container, 'Policy Assignments'), undefined);
    assert.ok(page.container.querySelector('.retention-table').textContent.includes('Guest 101'));
    await page.click(page.container.querySelector('[aria-label="Retention grid view"]'));
    assert.equal(page.container.querySelectorAll('.retention-point-grid>.backup-grid-card').length, 2);
  } finally {
    await page.close();
  }
});
test('retention editing submits the selected backup rule and excludes snapshot targets', async () => {
  const writes = [];
  const page = await mounted('pages/Retention.tsx', {}, async (p, init) => {
    if (init?.method === 'POST') {
      writes.push({ p, body: JSON.parse(init.body) });
      return {};
    }
    return retentionApi(p);
  });
  try {
    await page.click(page.container.querySelector('[aria-label="Edit proxmox:same"]'));
    assert.equal(page.container.querySelectorAll('.modal select option').length, 3);
    const form = page.container.querySelector('.modal form');
    await act(async () => {
      form.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    assert.deepEqual(writes, [{ p: '/retention', body: { jobId: 'same', rule: 'keep-last=7,keep-weekly=4' } }]);
    assert.ok(page.container.querySelector('[role=status]').textContent.includes('saved'));
  } finally {
    await page.close();
  }
});
test('cleanup requires a successful preview and submits its exact scope', async () => {
  const calls = [];
  const page = await mounted('pages/Retention.tsx', {}, async (p, init) => {
    calls.push({ p, init });
    if (p.startsWith('/retention/preview?'))
      return {
        previewToken: 'preview-token',
        items: [
          { volid: 'backup:old.vma.zst', keep: 0 },
          { volid: 'backup:new.vma.zst', keep: 1 },
        ],
      };
    if (p === '/retention/run') return { result: { task: 'cleanup-task' } };
    return retentionApi(p);
  });
  try {
    await page.click(page.container.querySelector('button[aria-label^="Inspect proxmox:"]'));
    await page.click(button(page.container, 'Preview Cleanup'));
    assert.equal(button(page.container, 'Run Cleanup'), undefined);
    await act(async () => {
      page.container
        .querySelector('.modal form')
        .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    assert.ok(page.container.querySelector('.retention-preview').textContent.includes('Remove'));
    assert.ok(page.container.querySelector('.retention-preview').textContent.includes('Keep'));
    const query = new URLSearchParams(calls.find(c => c.p.startsWith('/retention/preview?')).p.split('?')[1]);
    assert.equal(query.get('node'), 'n1');
    assert.equal(query.get('vmid'), '101');
    await page.click(button(page.container, 'Run Cleanup'));
    const run = calls.find(c => c.p === '/retention/run');
    assert.deepEqual(JSON.parse(run.init.body), {
      jobId: 'same',
      node: 'n1',
      storage: 'backup',
      rule: 'keep-last=7,keep-weekly=4',
      vmid: '101',
      previewToken: 'preview-token',
    });
    assert.ok(page.container.querySelector('[role=status]').textContent.includes('cleanup-task'));
  } finally {
    await page.close();
  }
});
test('retention fetch failures show unknown totals and can be retried', async () => {
  let fail = true;
  const page = await mounted('pages/Retention.tsx', {}, async p => {
    if (p === '/retention' && fail) throw Error('Failed to fetch');
    return retentionApi(p);
  });
  try {
    assert.ok(page.container.querySelector('[role=alert]').textContent.includes('Unable to load retention policies'));
    assert.ok(page.container.querySelector('.retention-stats').textContent.includes('Unknown'));
    fail = false;
    await page.click(button(page.container, 'Retry'));
    assert.equal(page.container.querySelector('[role=alert]'), null);
    assert.equal(page.container.querySelectorAll('.retention-table tbody tr').length, 3);
  } finally {
    await page.close();
  }
});

const destinationFixture = {
  resources: [
    {
      id: 'n1/shared',
      node: 'n1',
      name: 'shared',
      type: 'nfs',
      content: 'backup',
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
      content: 'backup',
      shared: true,
      status: 'online',
      capacity: 2 * 1024 ** 3,
      used: 1024 ** 3,
      available: 1024 ** 3,
    },
    {
      id: 'n1/local',
      node: 'n1',
      name: 'local',
      type: 'dir',
      content: 'images,backup',
      shared: false,
      status: 'offline',
      capacity: 1024 ** 3,
      used: 0,
      available: 1024 ** 3,
    },
    {
      id: 'n1/images',
      node: 'n1',
      name: 'images',
      type: 'lvmthin',
      content: 'images',
      shared: false,
      status: 'online',
      capacity: 100 * 1024 ** 3,
      used: 0,
    },
  ],
  errors: [],
};
const destinationApi = async p =>
  p === '/auth/me'
    ? { user: { role: 'owner' } }
    : p === '/proxmox/storage'
      ? destinationFixture
      : {
          status: { active: 1, enabled: 1 },
          content: [{ volid: 'shared:backup/fixture.vma.zst', content: 'backup', vmid: 101, size: 1024 ** 3 }],
          history: [],
          errors: [],
        };
test('backup destinations deduplicate shared capacity and filters replace hidden details', async () => {
  const page = await mounted('pages/BackupDestinations.tsx', {}, destinationApi);
  try {
    assert.equal(page.container.querySelectorAll('.destination-stats>.card').length, 5);
    assert.equal(page.container.querySelectorAll('.destination-table tbody tr').length, 2);
    const total = [...page.container.querySelectorAll('.destination-stats>.card')].find(c =>
      c.textContent.includes('Storage Capacity'),
    );
    assert.ok(total.textContent.includes('2.0 GiB'));
    const status = page.container.querySelector('[aria-label="Destination status"]');
    await act(async () => {
      status.value = 'offline';
      status.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(page.container.querySelectorAll('.destination-table tbody tr').length, 1);
    await page.click(page.container.querySelector('button[aria-label^="Actions for destination"]'));
    assert.ok(page.container.querySelector('.destination-identity').textContent.includes('local'));
    assert.ok(!page.container.querySelector('.destination-identity').textContent.includes('shared'));
    const browse = [...page.container.querySelectorAll('a')].find(a => a.textContent.includes('Browse Archives'));
    assert.ok(browse.getAttribute('href').match(/tab=Backup(?:%20|\+)Archives/));
    await page.click(browse);
    assert.ok(page.container.querySelector('[data-location]').getAttribute('data-location').includes('storage=local'));
  } finally {
    await page.close();
  }
});
test('Test All checks each node destination without changing storage', async () => {
  const calls = [];
  const page = await mounted('pages/BackupDestinations.tsx', {}, async (p, init) => {
    calls.push({ p, init });
    return destinationApi(p);
  });
  try {
    await page.click(button(page.container, 'Check availability'));
    assert.equal(page.container.querySelectorAll('.destination-checks>div').length, 3);
    assert.deepEqual(
      calls
        .filter(c => c.p.includes('history=0'))
        .map(c => c.p)
        .sort(),
      [
        '/proxmox/storage/n1/local?history=0',
        '/proxmox/storage/n1/shared?history=0',
        '/proxmox/storage/n2/shared?history=0',
      ],
    );
    assert.ok(!calls.some(c => ['POST', 'PUT', 'DELETE'].includes(c.init?.method)));
  } finally {
    await page.close();
  }
});
test('adding a destination registers backup content through the storage API', async () => {
  const writes = [];
  const page = await mounted('pages/BackupDestinations.tsx', {}, async (p, init) => {
    if (init?.method === 'POST') {
      writes.push({ p, body: JSON.parse(init.body) });
      return {};
    }
    return destinationApi(p);
  });
  try {
    await page.click(button(page.container, 'Add Destination'));
    const form = page.container.querySelector('.modal form');
    form.querySelector('[name=storage]').value = 'new-backup';
    form.querySelector('[name=path]').value = '/mnt/backup';
    await act(async () => {
      form.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    assert.equal(writes[0].p, '/proxmox/storage');
    assert.equal(writes[0].body.content, 'backup');
    assert.equal(writes[0].body.type, 'dir');
    assert.equal(writes[0].body.storage, 'new-backup');
    assert.match(
      page.container.querySelector('.connection-success').textContent,
      /Backup destination configured successfully/,
    );
    assert.ok(page.container.querySelector('.modal'));
    await act(async () => {
      await new Promise(r => setTimeout(r, 2100));
    });
    assert.equal(page.container.querySelector('.modal'), null);
    assert.ok(page.container.querySelector('[role=status]').textContent.includes('registered'));
  } finally {
    await page.close();
  }
});
test('destination fetch failures and missing measurements do not become zero capacity', async () => {
  let fail = true;
  const page = await mounted('pages/BackupDestinations.tsx', {}, async p => {
    if (p === '/proxmox/storage' && fail) throw Error('Failed to fetch');
    return p === '/proxmox/storage'
      ? {
          resources: [
            {
              id: 'n1/missing',
              node: 'n1',
              name: 'missing',
              type: 'dir',
              content: 'backup',
              status: 'online',
              shared: false,
              capacity: null,
              used: null,
            },
          ],
          errors: [],
        }
      : destinationApi(p);
  });
  try {
    assert.ok(page.container.querySelector('[role=alert]').textContent.includes('Unable to load backup destinations'));
    assert.equal(page.container.querySelectorAll('.destination-bottom>.card').length, 2);
    fail = false;
    await page.click(button(page.container, 'Retry'));
    assert.equal(page.container.querySelector('[role=alert]'), null);
    for (const label of ['Storage Capacity', 'Used Storage'])
      assert.ok(
        [...page.container.querySelectorAll('.destination-stats>.card')]
          .find(c => c.textContent.includes(label))
          .textContent.includes('Unknown'),
      );
  } finally {
    await page.close();
  }
});

const reportFixture = {
  tasks: [
    {
      upid: 'report-ok',
      node: 'n1',
      type: 'vzdump',
      id: '101',
      status: 'OK',
      starttime: 1900000000,
      endtime: 1900000120,
    },
    {
      upid: 'report-fail',
      node: 'n2',
      type: 'vzdump',
      id: '102',
      status: 'error',
      starttime: 1900000200,
      endtime: 1900000260,
    },
    { upid: 'report-running', node: 'n1', type: 'vzdump', id: '103', status: 'running', starttime: 1900000300 },
    { upid: 'not-backup', node: 'n1', type: 'qmstart', status: 'OK', starttime: 1900000000, endtime: 1900000001 },
  ],
  errors: [],
  truncated: [],
  sampledAt: '2030-01-01T00:00:00Z',
};
const reportApi = async p =>
  p.startsWith('/proxmox/tasks')
    ? reportFixture
    : p.startsWith('/tasks/')
      ? { logs: [{ n: 1, t: 'Selected backup task log' }] }
      : { resources: [], errors: [] };
test('backup reports scope metrics to backup tasks and outcome filters update details', async () => {
  const page = await mounted('pages/BackupReports.tsx', { hours: '24', setHours() {} }, reportApi);
  try {
    assert.equal(page.container.querySelectorAll('.report-stats>.card').length, 5);
    assert.equal(page.container.querySelectorAll('.backup-report-table tbody tr').length, 3);
    assert.ok(
      [...page.container.querySelectorAll('.report-stats>.card')]
        .find(c => c.textContent.includes('Successful'))
        .textContent.includes('50.0%'),
    );
    const outcome = page.container.querySelector('[aria-label="Report outcome"]');
    await act(async () => {
      outcome.value = 'Failed';
      outcome.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(page.container.querySelectorAll('.backup-report-table tbody tr').length, 1);
    assert.ok(page.container.querySelector('.report-details').textContent.includes('report-fail'));
    assert.ok(!page.container.querySelector('.report-details').textContent.includes('report-running'));
  } finally {
    await page.close();
  }
});
test('backup reports inspect the exact selected task log endpoint', async () => {
  const calls = [];
  const page = await mounted('pages/BackupReports.tsx', { hours: '24', setHours() {} }, async p => {
    calls.push(p);
    return reportApi(p);
  });
  try {
    await page.click(page.container.querySelector('[aria-label="Inspect report report-fail"]'));
    await page.click(button(page.container, 'Open Task Logs'));
    assert.ok(calls.includes('/tasks/n2/report-fail/log?start=0'));
    assert.ok(page.container.querySelector('.modal pre').textContent.includes('Selected backup task log'));
  } finally {
    await page.close();
  }
});
test('backup report preview includes only filtered tasks and coverage metadata', async () => {
  const page = await mounted('pages/BackupReports.tsx', { hours: '168', setHours() {} }, reportApi);
  try {
    const outcome = page.container.querySelector('[aria-label="Report outcome"]');
    await act(async () => {
      outcome.value = 'Failed';
      outcome.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(button(page.container, 'Export Report'), undefined);
    await page.click(button(page.container, 'Create Report'));
    await page.click(button(page.container, 'View Report'));
    const data = JSON.parse(page.container.querySelector('[role=dialog] pre').textContent);
    assert.equal(data.hours, 168);
    assert.equal(data.filters.status, 'Failed');
    assert.deepEqual(
      data.tasks.map(t => t.upid),
      ['report-fail'],
    );
    assert.ok(data.coverage.scope.includes('Returned'));
  } finally {
    await page.close();
  }
});
test('backup report failures use unknown statistics and recover through retry', async () => {
  let fail = true;
  const page = await mounted('pages/BackupReports.tsx', { hours: '24', setHours() {} }, async p => {
    if (p.startsWith('/proxmox/tasks') && fail) throw Error('Failed to fetch');
    return reportApi(p);
  });
  try {
    assert.ok(page.container.querySelector('[role=alert]').textContent.includes('Unable to load backup reports'));
    assert.ok([...page.container.querySelectorAll('.report-stats strong')].every(c => c.textContent === 'Unknown'));
    fail = false;
    await page.click(button(page.container, 'Retry'));
    assert.equal(page.container.querySelector('[role=alert]'), null);
  } finally {
    await page.close();
  }
});

test('backup creation displays guest-discovery failures inside the form', async () => {
  const page = await mounted(
    'pages/ProxmoxBackups.tsx',
    { role: 'owner', hours: '24', onTasks() {}, onStorage() {} },
    async p => {
      if (p === '/proxmox') throw Error('Guest inventory denied');
      return p === '/proxmox/storage'
        ? { resources: [] }
        : p.startsWith('/proxmox/tasks')
          ? { tasks: [], errors: [] }
          : { jobs: [], points: [], errors: [] };
    },
  );
  try {
    await page.click(button(page.container, 'Create Backup'));
    assert.ok(page.container.querySelector('.modal button.btn.primary').disabled);
    assert.ok(page.container.querySelector('.modal').textContent.includes('Guest inventory denied'));
  } finally {
    await page.close();
  }
});
test('backup overview uses exitstatus consistently with reports', async () => {
  const page = await mounted(
    'pages/ProxmoxBackups.tsx',
    { role: 'owner', hours: '24', onTasks() {}, onStorage() {} },
    async p =>
      p.startsWith('/proxmox/tasks')
        ? {
            tasks: [
              {
                upid: 'fixture',
                type: 'vzdump',
                status: 'stopped',
                exitstatus: 'OK',
                starttime: 1900000000,
                endtime: 1900000060,
              },
            ],
            errors: [],
          }
        : p === '/proxmox/storage'
          ? { resources: [] }
          : p === '/proxmox'
            ? { nodes: [], vms: [], lxc: [] }
            : { jobs: [], points: [], errors: [] },
  );
  try {
    const stats = page.container.querySelectorAll('.backup-stats>.card');
    assert.equal(stats[2].querySelector('strong').textContent, '1');
    assert.equal(stats[3].querySelector('strong').textContent, '0');
  } finally {
    await page.close();
  }
});
test('restore counts verified shared archives once while keeping local archives distinct', async () => {
  let shared = true;
  const data = () => ({
    points: ['n1', 'n2'].map(node => ({
      id: node,
      node,
      storage: 'backup',
      volid: 'backup:backup/archive',
      shared,
      type: 'qemu',
      size: 1024 ** 3,
      created: new Date().toISOString(),
    })),
    snapshots: [],
    errors: [],
  });
  const page = await mounted('pages/Restore.tsx', {}, async p =>
    p === '/auth/me' ? { user: { role: 'owner' } } : data(),
  );
  try {
    assert.equal(page.container.querySelector('.restore-stats strong').textContent, '1');
    assert.equal(page.container.querySelectorAll('tbody tr').length, 1);
    shared = false;
    await page.click(button(page.container, 'Refresh'));
    assert.equal(page.container.querySelector('.restore-stats strong').textContent, '2');
    assert.equal(page.container.querySelectorAll('tbody tr').length, 2);
  } finally {
    await page.close();
  }
});

const activeAlertFixture = [
  {
    id: 'critical',
    title: 'Memory high',
    details: 'A very long diagnostic message '.repeat(15),
    severity: 'critical',
    status: 'active',
    provider: 'proxmox',
    source: 'host-a',
    triggered: '2026-10-15T08:00:00Z',
  },
  {
    id: 'warning',
    title: 'Disk low',
    details: 'Storage threshold exceeded',
    severity: 'warning',
    status: 'active',
    provider: 'docker',
    source: 'host-b',
    triggered: '2026-10-14T08:00:00Z',
  },
  {
    id: 'ack',
    title: 'Seen condition',
    severity: 'warning',
    status: 'acknowledged',
    provider: 'proxmox',
    source: 'host-a',
  },
  { id: 'resolved', title: 'Recovered', severity: 'info', status: 'resolved', provider: 'docker', source: 'host-b' },
];
const activeAlertApi = async p =>
  p === '/auth/me'
    ? { user: { role: 'owner' } }
    : p === '/alerts'
      ? { alerts: activeAlertFixture, rules: [] }
      : p === '/notifications'
        ? {
            history: [{ id: 'notice', channel: 'email', event: 'critical', sentAt: '2026-10-15T08:05:00Z' }],
            channels: ['email'],
          }
        : { logs: [] };
test('active alerts default to active conditions and expose full details from compact rows', async () => {
  const page = await mounted('pages/Alerts.tsx', {}, activeAlertApi);
  try {
    assert.equal(page.container.querySelectorAll('.active-alert-stats>.card').length, 5);
    assert.equal(page.container.querySelectorAll('.active-alert-table tbody tr').length, 3);
    await page.click(page.container.querySelector('[aria-label="Details for alert critical"]'));
    assert.equal(page.container.querySelector('.modal .alert-full-details').textContent, activeAlertFixture[0].details);
    assert.ok(page.container.querySelector('.active-alert-notifications').textContent.includes('email'));
  } finally {
    await page.close();
  }
});
test('active alert status filters include acknowledged and resolved records on demand', async () => {
  const page = await mounted('pages/Alerts.tsx', {}, activeAlertApi);
  try {
    const status = page.container.querySelector('[aria-label="Alert status"]');
    await act(async () => {
      status.value = 'acknowledged';
      status.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(page.container.querySelectorAll('.active-alert-table tbody tr').length, 1);
    assert.ok(page.container.querySelector('.active-alert-table tbody').textContent.includes('Seen condition'));
    assert.equal(page.container.querySelector('[aria-label="Acknowledge alert ack"]'), null);
    await page.click(page.container.querySelector('[aria-label="Reset alert filters"]'));
    assert.equal(page.container.querySelectorAll('.active-alert-table tbody tr').length, 3);
    await page.click(page.container.querySelector('.active-alert-source-bars button'));
    assert.equal(page.container.querySelectorAll('.active-alert-table tbody tr').length, 2);
  } finally {
    await page.close();
  }
});
test('acknowledged alerts stay active until manual resolution or measured recovery', async () => {
  let alerts = activeAlertFixture.map(a => ({ ...a }));
  const writes = [];
  const page = await mounted('pages/Alerts.tsx', {}, async (p, init) => {
    if (init?.method === 'POST') {
      writes.push(p);
      const status = p.endsWith('/resolve') ? 'resolved' : 'acknowledged';
      alerts = alerts.map(a => (a.id === 'critical' ? { ...a, status } : a));
      return { result: { status } };
    }
    return p === '/alerts' ? { alerts, rules: [] } : activeAlertApi(p);
  });
  try {
    assert.equal(page.container.querySelector('[aria-label="Resolve alert critical"]').disabled, true);
    await page.click(page.container.querySelector('[aria-label="Acknowledge alert critical"]'));
    assert.deepEqual(writes, ['/alerts/critical/acknowledge']);
    assert.equal(page.container.querySelectorAll('.active-alert-table tbody tr').length, 3);
    assert.equal(page.container.querySelector('[aria-label="Resolve alert critical"]').disabled, false);
    assert.ok(page.container.querySelector('[role=status]').textContent.includes('acknowledged'));
    assert.ok(!page.container.querySelector('[role=status]').textContent.includes('resolved'));
    const critical = [...page.container.querySelectorAll('.active-alert-stats>.card')].find(
      c => c.querySelector('small')?.textContent === 'Critical',
    );
    assert.equal(critical.querySelector('strong').textContent, '1');
    await page.click(page.container.querySelector('[aria-label="Resolve alert critical"]'));
    assert.deepEqual(writes, ['/alerts/critical/acknowledge', '/alerts/critical/resolve']);
    assert.equal(page.container.querySelectorAll('.active-alert-table tbody tr').length, 2);
    assert.equal(page.container.querySelector('[aria-label="Details for alert critical"]'), null);
    alerts = alerts.map(row => (row.id === 'warning' ? { ...row, status: 'resolved' } : row));
    await page.click(button(page.container, 'Refresh'));
    assert.equal(page.container.querySelectorAll('.active-alert-table tbody tr').length, 1);
    assert.ok(page.container.querySelector('.active-alert-table tbody').textContent.includes('Seen condition'));
  } finally {
    await page.close();
  }
});
test('viewers cannot acknowledge alerts or fetch owner notification delivery records', async () => {
  const calls = [];
  const page = await mounted('pages/Alerts.tsx', {}, async p => {
    calls.push(p);
    return p === '/auth/me' ? { user: { role: 'viewer' } } : activeAlertApi(p);
  });
  try {
    assert.equal(page.container.querySelector('[aria-label="Acknowledge alert critical"]').disabled, true);
    assert.ok(!calls.includes('/notifications'));
    assert.equal(button(page.container, 'Create Alert Rule'), undefined);
  } finally {
    await page.close();
  }
});
test('alert fetch errors display unknown summary values and retry restores active rows', async () => {
  let fail = true;
  const page = await mounted('pages/Alerts.tsx', {}, async p => {
    if (p === '/alerts' && fail) throw Error('Failed to fetch');
    return activeAlertApi(p);
  });
  try {
    assert.ok(page.container.querySelector('[role=alert]').textContent.includes('Unable to load alerts'));
    assert.ok(
      [...page.container.querySelectorAll('.active-alert-stats strong')].every(s => s.textContent === 'Unknown'),
    );
    fail = false;
    await page.click(button(page.container, 'Retry'));
    assert.equal(page.container.querySelector('[role=alert]'), null);
    assert.equal(page.container.querySelectorAll('.active-alert-table tbody tr').length, 3);
  } finally {
    await page.close();
  }
});

const historyRedesignFixture = [
  {
    id: 'history-1',
    title: 'Recent recovery',
    severity: 'critical',
    source: 'host-a',
    provider: 'proxmox',
    status: 'resolved',
    details: 'Full recovery message '.repeat(20),
    triggered: new Date(Date.now() - 3600000).toISOString(),
    resolvedAt: new Date(Date.now() - 3540000).toISOString(),
  },
  {
    id: 'history-2',
    title: 'Missing resolution time',
    severity: 'warning',
    source: 'host-b',
    provider: 'docker',
    status: 'resolved',
    triggered: new Date(Date.now() - 7200000).toISOString(),
  },
  {
    id: 'history-3',
    title: 'Acknowledged issue',
    severity: 'warning',
    source: 'host-b',
    provider: 'docker',
    status: 'acknowledged',
    triggered: new Date(Date.now() - 10800000).toISOString(),
  },
];
test('Alert History has one header and one summary block inside Alerts navigation', async () => {
  const page = await mounted('pages/Alerts.tsx', {}, async p =>
    p === '/auth/me' ? { user: { role: 'viewer' } } : { alerts: historyRedesignFixture, rules: [] },
  );
  try {
    await page.click(button(page.container, 'Alert History'));
    assert.deepEqual(
      [...page.container.querySelectorAll('h1')].map(h => h.textContent),
      ['Alert History'],
    );
    assert.equal(page.container.querySelectorAll('.active-alert-stats').length, 0);
    assert.equal(page.container.querySelectorAll('.history-stats>.card').length, 5);
    assert.equal(page.container.querySelectorAll('.history-table tbody tr').length, 3);
    await page.click(page.container.querySelector('[aria-label="History details history-1"]'));
    assert.equal(
      page.container.querySelector('.modal .alert-full-details').textContent,
      historyRedesignFixture[0].details,
    );
    const resolved = [...page.container.querySelectorAll('.modal dl>div')].find(
      row => row.querySelector('dt').textContent === 'Resolved',
    );
    assert.equal(
      resolved.querySelector('dd').textContent,
      new Date(historyRedesignFixture[0].resolvedAt).toLocaleString(),
    );
  } finally {
    await page.close();
  }
});
test('history status filtering and duration labels preserve unknown resolution times', async () => {
  const page = await mounted(
    'pages/AlertHistory.tsx',
    { alerts: historyRedesignFixture, onDetails() {} },
    async () => ({}),
  );
  try {
    const row = [...page.container.querySelectorAll('.history-table tbody tr')].find(r =>
      r.textContent.includes('Missing resolution time'),
    );
    assert.ok(row.textContent.includes('Not reported'));
    assert.ok(!row.textContent.includes('Not resolved'));
    const select = page.container.querySelector('[aria-label="History status"]');
    await act(async () => {
      select.value = 'acknowledged';
      select.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(page.container.querySelectorAll('.history-table tbody tr').length, 1);
    assert.ok(page.container.querySelector('tbody').textContent.includes('Acknowledged issue'));
  } finally {
    await page.close();
  }
});
test('history has no export actions or export-only selection column', async () => {
  const page = await mounted(
    'pages/AlertHistory.tsx',
    { alerts: historyRedesignFixture, onDetails() {} },
    async () => ({}),
  );
  try {
    assert.equal(button(page.container, 'Export History'), undefined);
    assert.equal(page.container.querySelector('.history-table input[type=checkbox]'), null);
    assert.equal(page.container.querySelectorAll('.history-table tbody tr').length, 3);
  } finally {
    await page.close();
  }
});
test('history custom date range rejects reversed inputs before changing rows', async () => {
  const page = await mounted(
    'pages/AlertHistory.tsx',
    { alerts: historyRedesignFixture, onDetails() {} },
    async () => ({}),
  );
  try {
    await act(async () => {
      for (const [label, value] of [
        ['History start date', '2026-10-15'],
        ['History end date', '2026-10-01'],
      ]) {
        const input = page.container.querySelector(`[aria-label="${label}"]`);
        input.value = value;
        input.dispatchEvent(new page.dom.window.Event('input', { bubbles: true }));
      }
    });
    await page.click(button(page.container, 'Apply'));
    assert.ok(page.container.querySelector('[role=alert]').textContent.includes('start date'));
    assert.equal(page.container.querySelectorAll('.history-table tbody tr').length, 3);
  } finally {
    await page.close();
  }
});

const ruleRedesignFixture = [
  {
    id: 'rule-cpu',
    name: 'CPU high',
    provider: 'proxmox',
    metric: 'cpu',
    threshold: 80,
    severity: 'critical',
    enabled: true,
  },
  {
    id: 'rule-storage',
    name: 'Storage high',
    provider: 'all',
    metric: 'storage',
    threshold: 90,
    severity: 'warning',
    enabled: false,
  },
];
test('Alert Rules shows one header and preserves only the existing Alerts tabs', async () => {
  const page = await mounted('pages/Alerts.tsx', {}, async p =>
    p === '/auth/me'
      ? { user: { role: 'owner' } }
      : p === '/alerts'
        ? { alerts: [], rules: ruleRedesignFixture }
        : { channels: ['email'] },
  );
  try {
    await page.click(button(page.container, 'Alert Rules'));
    assert.deepEqual(
      [...page.container.querySelectorAll('h1')].map(h => h.textContent),
      ['Alert Rules'],
    );
    assert.equal(page.container.querySelectorAll('.active-alert-stats').length, 0);
    assert.equal(page.container.querySelectorAll('.rule-stats>.card').length, 5);
    assert.deepEqual(
      [...page.container.querySelectorAll('.rules-redesign>.tabs button')].map(b => b.textContent),
      ['Active Alerts', 'Alert History', 'Alert Rules'],
    );
    assert.equal(page.container.querySelectorAll('.rule-table tbody tr').length, 2);
  } finally {
    await page.close();
  }
});
test('rule toggle sends a boolean and duplication excludes the original identity', async () => {
  const writes = [];
  const page = await mounted(
    'pages/AlertRules.tsx',
    { rules: ruleRedesignFixture, alerts: [], admin: true, refresh: async () => {}, onHistory() {} },
    async (p, init) => {
      writes.push({ p, body: init?.body ? JSON.parse(init.body) : null });
      return {};
    },
  );
  try {
    await page.click(page.container.querySelector('[aria-label="Enable Storage high"]'));
    assert.deepEqual(writes[0], { p: '/alerts/rules/rule-storage', body: { enabled: true } });
    await page.click(page.container.querySelector('[aria-label="Duplicate rule rule-cpu"]'));
    assert.deepEqual(writes[1], {
      p: '/alerts/rules',
      body: { name: 'CPU high (copy)', provider: 'proxmox', metric: 'cpu', threshold: 80, severity: 'critical' },
    });
  } finally {
    await page.close();
  }
});
test('rule editor blocks changed definitions until explicitly reloaded', async () => {
  const props = { rules: ruleRedesignFixture, alerts: [], admin: true, refresh: async () => {}, onHistory() {} };
  const page = await mounted('pages/AlertRules.tsx', props, async () => ({}));
  try {
    await page.click(page.container.querySelector('[aria-label="Edit rule rule-cpu"]'));
    assert.equal(page.container.querySelector('[name=threshold]').value, '80');
    await page.render({ ...props, rules: [{ ...ruleRedesignFixture[0], threshold: 85 }, ruleRedesignFixture[1]] });
    assert.equal(button(page.container, 'Save Changes').disabled, true);
    assert.ok(page.container.querySelector('[role=alert]').textContent.includes('changed'));
    await page.click(button(page.container, 'Reload Rule'));
    assert.equal(page.container.querySelector('[name=threshold]').value, '85');
    assert.equal(button(page.container, 'Save Changes').disabled, false);
  } finally {
    await page.close();
  }
});
test('rule creation submits editable fields and deletion requires the selected rule confirmation', async () => {
  const writes = [];
  const page = await mounted(
    'pages/AlertRules.tsx',
    { rules: ruleRedesignFixture, alerts: [], admin: true, refresh: async () => {}, onHistory() {} },
    async (p, init) => {
      writes.push({ p, method: init?.method, body: init?.body ? JSON.parse(init.body) : null });
      return {};
    },
  );
  try {
    const form = page.container.querySelector('.rule-editor form');
    form.querySelector('[name=name]').value = 'New CPU rule';
    await act(async () => {
      form.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    assert.equal(writes[0].p, '/alerts/rules');
    assert.equal(writes[0].body.name, 'New CPU rule');
    assert.equal(writes[0].body.threshold, '80');
    await page.click(page.container.querySelector('[aria-label="Delete rule rule-storage"]'));
    assert.equal(writes.length, 1);
    assert.ok(page.container.querySelector('.modal').textContent.includes('Storage high'));
    await page.click(button(page.container, 'Delete Rule'));
    assert.equal(writes[1].p, '/alerts/rules/rule-storage');
    assert.equal(writes[1].method, 'DELETE');
  } finally {
    await page.close();
  }
});
test('rule viewers cannot mutate rules or request owner channel diagnostics', async () => {
  const calls = [];
  const page = await mounted(
    'pages/AlertRules.tsx',
    { rules: ruleRedesignFixture, alerts: [], admin: false, owner: false, refresh: async () => {}, onHistory() {} },
    async p => {
      calls.push(p);
      return {};
    },
  );
  try {
    assert.equal(page.container.querySelector('[aria-label="Enable CPU high"]').disabled, true);
    assert.equal(button(page.container, 'Create Rule').disabled, true);
    assert.equal(page.container.querySelector('[aria-label="Delete rule rule-cpu"]').disabled, true);
    assert.ok(!calls.includes('/notifications'));
  } finally {
    await page.close();
  }
});

const notificationRedesignFixture = {
  channels: ['email', 'discord', 'telegram'],
  pending: 2,
  incomplete: [],
  history: [
    {
      id: 'notice-email',
      channel: 'email',
      event: 'active',
      createdAt: new Date(Date.now() - 400000).toISOString(),
      sentAt: new Date(Date.now() - 300000).toISOString(),
      alert: { title: 'CPU high', severity: 'critical', source: 'node01', details: 'CPU reading above threshold' },
      metadataSource: 'delivery-snapshot',
    },
    {
      id: 'notice-discord',
      channel: 'discord',
      event: 'active',
      createdAt: new Date(Date.now() - 200000).toISOString(),
      sentAt: null,
      error: 'Discord delivery failed',
      nextAttempt: Date.now() + 30000,
      alert: {
        title: 'Storage high',
        severity: 'warning',
        source: 'node02',
        details: 'Storage reading above threshold',
      },
      metadataSource: 'delivery-snapshot',
    },
    {
      id: 'notice-telegram',
      channel: 'telegram',
      event: 'resolved',
      createdAt: new Date(Date.now() - 100000).toISOString(),
      sentAt: null,
      alert: { title: 'Recovered alert', severity: 'critical', source: 'node03', details: 'Condition cleared' },
      metadataSource: 'delivery-snapshot',
    },
  ],
};
const notificationRedesignApi = async p =>
  p === '/auth/me'
    ? { user: { role: 'owner' } }
    : p === '/alerts'
      ? { alerts: [], rules: [] }
      : notificationRedesignFixture;
test('Alerts notification links navigate to Settings without a Notifications tab', async () => {
  const page = await mounted('pages/Alerts.tsx', {}, notificationRedesignApi);
  try {
    assert.deepEqual(
      [...page.container.querySelectorAll('.tabs button')].map(b => b.textContent),
      ['Active Alerts', 'Alert History', 'Alert Rules'],
    );
    await page.click(button(page.container, 'View All'));
    assert.equal(
      page.container.querySelector('[data-location]').getAttribute('data-location'),
      '/settings?tab=Connections&section=notifications',
    );
  } finally {
    await page.close();
  }
});
test('notification filters and delivery details use actual recorded metadata', async () => {
  const page = await mounted('pages/AlertNotifications.tsx', { owner: true }, notificationRedesignApi);
  try {
    const failed = [...page.container.querySelectorAll('.notification-table tbody tr')].find(r =>
      r.textContent.includes('Storage high'),
    );
    assert.ok(failed.textContent.includes('Retry:'));
    assert.ok(!failed.textContent.includes('Retry: Not reported'));
    const select = page.container.querySelector('[aria-label="Delivery status"]');
    await act(async () => {
      select.value = 'failed';
      select.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(page.container.querySelectorAll('.notification-table tbody tr').length, 1);
    await page.click(page.container.querySelector('[aria-label="Notification details notice-discord"]'));
    assert.ok(page.container.querySelector('.modal').textContent.includes('Discord delivery failed'));
    assert.ok(page.container.querySelector('.modal').textContent.includes('Captured at queue time'));
  } finally {
    await page.close();
  }
});
test('notification test-all uses configured channels and reports mixed results', async () => {
  const sent = [];
  const page = await mounted('pages/AlertNotifications.tsx', { owner: true }, async (p, init) => {
    if (p === '/notifications/test') {
      const channel = JSON.parse(init.body).channel;
      sent.push(channel);
      if (channel === 'discord') throw Error('Discord test failed');
      return { delivered: true };
    }
    return notificationRedesignFixture;
  });
  try {
    await page.click(button(page.container, 'Test All Channels'));
    assert.deepEqual(sent, ['email', 'discord', 'telegram']);
    assert.ok(page.container.querySelector('[role=status]').textContent.includes('Email (SMTP): Test delivered'));
    assert.ok(page.container.querySelector('[role=status]').textContent.includes('Discord: Discord test failed'));
    assert.ok(page.container.querySelector('[role=status]').textContent.includes('Telegram: Test delivered'));
  } finally {
    await page.close();
  }
});
test('notification fetch failures use unknown counts and retry restores rows', async () => {
  let fail = true;
  const page = await mounted('pages/AlertNotifications.tsx', { owner: true }, async () => {
    if (fail) throw Error('Failed to fetch');
    return notificationRedesignFixture;
  });
  try {
    assert.ok(page.container.querySelector('[role=alert]').textContent.includes('Unable to load notifications'));
    assert.ok(
      [...page.container.querySelectorAll('.notification-stats strong')].every(s => s.textContent === 'Unknown'),
    );
    assert.equal(button(page.container, 'Test All Channels').disabled, true);
    fail = false;
    await page.click(button(page.container, 'Retry'));
    assert.equal(page.container.querySelector('[role=alert]'), null);
    assert.equal(page.container.querySelectorAll('.notification-table tbody tr').length, 3);
  } finally {
    await page.close();
  }
});
test('non-owners cannot fetch notification diagnostics or send channel tests', async () => {
  const calls = [];
  const page = await mounted('pages/AlertNotifications.tsx', { owner: false }, async p => {
    calls.push(p);
    return {};
  });
  try {
    assert.equal(calls.length, 0);
    assert.equal(button(page.container, 'Test All Channels'), undefined);
    assert.ok(page.container.textContent.includes('cannot access'));
  } finally {
    await page.close();
  }
});

const usersRedesignFixture = [
  {
    id: 'owner',
    name: 'Fixture Owner',
    email: 'owner@test.local',
    role: 'owner',
    status: 'active',
    twoFactor: false,
    lastLogin: '2026-10-12T10:28:10Z',
    createdAt: '2025-01-12T09:14:00Z',
  },
  {
    id: 'viewer',
    name: 'Fixture Viewer',
    email: 'viewer@test.local',
    role: 'viewer',
    status: 'active',
    twoFactor: true,
    lastLogin: null,
    createdAt: '2025-02-01T10:00:00Z',
  },
  {
    id: 'admin',
    name: 'Fixture Admin',
    email: 'admin@test.local',
    role: 'admin',
    status: 'inactive',
    twoFactor: false,
  },
];
test('Users has compact account summaries, working detail tabs, filters and card view', async () => {
  const calls = [];
  const page = await mounted('pages/Users.tsx', {}, async p => {
    calls.push(p);
    return p === '/users/viewer/permissions'
      ? {
          role: 'viewer',
          keys: ['vm.view'],
          ceiling: ['vm.view'],
          editable: true,
          revision: 0,
          templates: [],
          changes: [],
          next: null,
        }
      : p === '/users'
        ? { users: usersRedesignFixture }
        : p === '/auth/me'
          ? { user: { sub: 'owner', role: 'owner' } }
          : p.startsWith('/audit?accountId=viewer&')
            ? {
                logs: [
                  {
                    id: '1',
                    group: 'infrastructure',
                    action: 'inventory.read',
                    resource: 'network',
                    status: 'success',
                    time: new Date().toISOString(),
                  },
                ],
                logins: [],
                summary: Object.fromEntries(
                  ['total', 'signin', 'security', 'infrastructure'].map(k => [k, { current: 0, previous: 0 }]),
                ),
              }
            : {};
  });
  try {
    assert.equal(page.container.querySelectorAll('h1').length, 1);
    assert.equal(page.container.querySelectorAll('.users-stats>button').length, 5);
    assert.equal(page.container.querySelectorAll('.users-table tbody tr').length, 3);
    assert.equal(page.container.querySelector('[role=dialog]'), null);
    await page.click(page.container.querySelector('[aria-label="View account for Fixture Owner"]'));
    assert.equal(page.container.querySelector('[role=dialog],.users-table'), null);
    assert.equal(button(page.container, 'Deactivate User').disabled, true);
    await page.click(page.container.querySelector('.account-page .page-header a'));
    await page.click(page.container.querySelector('[aria-label="View account for Fixture Viewer"]'));
    assert.ok(page.container.querySelector('.account-identity').textContent.includes('Fixture Viewer'));
    await page.click(button(page.container, 'Roles & Permissions'));
    assert.ok(page.container.querySelector('.account-layout').textContent.includes('Restricted'));
    await page.click(button(page.container, 'Activity'));
    assert.ok(page.container.querySelector('.activity-recent').textContent.includes('inventory read'));
    assert.ok(!page.container.querySelector('.activity-recent').textContent.includes('private.other.actor'));
    await page.click(page.container.querySelector('.account-page .page-header a'));
    await page.click(page.container.querySelectorAll('.users-stats>button')[4]);
    assert.equal(page.container.querySelectorAll('.users-table tbody tr').length, 1);
    assert.ok(page.container.querySelector('.users-table').textContent.includes('Fixture Admin'));
    await page.click(page.container.querySelector('[aria-label="Reset filters"]'));
    await page.click(page.container.querySelector('[aria-label="Card view"]'));
    assert.equal(page.container.querySelectorAll('.users-account-card').length, 3);
    await page.click(page.container.querySelector('.users-account-card'));
    await page.click(page.container.querySelector('.account-page .page-header a'));
    assert.equal(page.container.querySelector('.account-layout'), null);
    await page.click(page.container.querySelectorAll('.users-account-card')[1]);
    assert.ok(page.container.querySelector('.account-layout'));
  } finally {
    await page.close();
  }
});
test('account permission switches stage changes, reset them, and save a named role within the account ceiling', async () => {
  const route = '/users/target/permissions',
    ceiling = ['vm.view', 'vm.manage', 'network.view'];
  let policy = {
    role: 'operator',
    keys: [...ceiling],
    ceiling,
    editable: true,
    templateCeiling: ceiling,
    revision: 4,
    templates: [{ name: 'Network Reviewer', keys: ['cluster.view', 'network.view'] }],
    changes: [],
    next: null,
  };
  const writes = [];
  const page = await mounted(
    'components/AccountPermissions.tsx',
    { account: { id: 'target', role: 'operator' }, owner: true },
    async (p, init) => {
      assert.equal(p, route);
      if (init?.method === 'PUT') {
        const draft = JSON.parse(init.body);
        writes.push(draft);
        policy = { ...policy, ...draft, revision: 5 };
      }
      return policy;
    },
  );
  try {
    const control = () => page.container.querySelector('[role=switch][aria-label="Virtual Machines · Manage"]');
    await page.click(control());
    assert.equal(control().getAttribute('aria-checked'), 'false');
    assert.equal(writes.length, 0);
    await page.click(button(page.container, 'Reset Changes'));
    assert.equal(control().getAttribute('aria-checked'), 'true');
    await page.click(page.container.querySelector('.perm-templates button'));
    await page.click(button(page.container, 'Apply role'));
    assert.equal(control().getAttribute('aria-checked'), 'false');
    await page.click(button(page.container, 'Save Permissions'));
    assert.deepEqual(writes, [{ keys: ['network.view'], template: 'Network Reviewer', revision: 4 }]);
    assert.equal(page.container.querySelector('.perm-assigned strong').textContent, 'Network Reviewer');
  } finally {
    await page.close();
  }
});
test('Users status writes require review and preserve protected accounts', async () => {
  const calls = [];
  let users = structuredClone(usersRedesignFixture);
  const page = await mounted('pages/Users.tsx', {}, async (p, init) => {
    calls.push({ p, init });
    if (p === '/users') return { users };
    if (p === '/auth/me') return { user: { sub: 'admin', role: 'admin' } };
    if (p === '/users/viewer/toggle') {
      users = users.map(u => (u.id === 'viewer' ? { ...u, status: 'inactive' } : u));
      return { status: 'inactive' };
    }
    return {};
  });
  try {
    await page.click(page.container.querySelector('[aria-label="View account for Fixture Owner"]'));
    assert.equal(page.container.querySelector('[role=dialog],.users-table'), null);
    assert.equal(button(page.container, 'Deactivate User').disabled, true);
    await page.click(page.container.querySelector('.account-page .page-header a'));
    await page.click(page.container.querySelector('[aria-label="View account for Fixture Admin"]'));
    assert.equal(button(page.container, 'Activate User').disabled, true);
    await page.click(page.container.querySelector('.account-page .page-header a'));
    await page.click(page.container.querySelector('[aria-label="View account for Fixture Viewer"]'));
    await page.click(button(page.container, 'Deactivate User'));
    assert.equal(calls.filter(c => c.init?.method === 'POST').length, 0);
    await page.click(button(page.container, 'Confirm account change'));
    assert.equal(calls.filter(c => c.p === '/users/viewer/toggle').length, 1);
    assert.equal(button(page.container, 'Activate User').disabled, false);
    assert.ok(page.container.querySelector('[role=status]').textContent.includes('deactivated'));
  } finally {
    await page.close();
  }
});
test('Users creation submits validated account data and retains form on API error', async () => {
  const calls = [];
  let fail = true;
  const page = await mounted('pages/Users.tsx', {}, async (p, init) => {
    calls.push({ p, init });
    if (p === '/auth/me') return { user: { sub: 'admin', role: 'admin' } };
    if (p === '/users' && init?.method === 'POST') {
      if (fail) throw Error('Username already exists');
      return { id: 'new' };
    }
    return { users: usersRedesignFixture };
  });
  try {
    await page.click(button(page.container, 'Add User'));
    const form = page.container.querySelector('.users-create');
    assert.equal(form.querySelector('option[value=owner]'), null);
    assert.equal(form.querySelector('[name=password]').minLength, 12);
    form.querySelector('[name=name]').value = 'New User';
    form.querySelector('[name=username]').value = 'new_user';
    form.querySelector('[name=password]').value = 'fixture-password-123';
    await act(async () => {
      form.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    assert.ok(page.container.querySelector('[role=dialog]').textContent.includes('Username already exists'));
    assert.equal(form.querySelector('[name=password]').value, 'fixture-password-123');
    fail = false;
    await act(async () => {
      form.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    assert.equal(page.container.querySelector('[role=dialog]'), null);
    const posted = JSON.parse(calls.find(c => c.init?.method === 'POST').init.body);
    assert.deepEqual(posted, {
      name: 'New User',
      username: 'new_user',
      password: 'fixture-password-123',
      role: 'viewer',
    });
  } finally {
    await page.close();
  }
});
test('Users failed reads show unknown metrics and recover without misleading zero totals', async () => {
  let fail = true;
  const page = await mounted('pages/Users.tsx', {}, async p => {
    if (p === '/auth/me') return { user: { sub: 'owner', role: 'owner' } };
    if (fail) throw Error('Accounts unavailable');
    return { users: [] };
  });
  try {
    assert.equal(page.container.querySelectorAll('.users-stat strong')[0].textContent, 'Unknown');
    assert.ok(page.container.querySelector('[role=alert]').textContent.includes('Accounts unavailable'));
    fail = false;
    await page.click(button(page.container, 'Retry'));
    assert.equal(page.container.querySelectorAll('.users-stat strong')[0].textContent, '0');
    assert.ok(page.container.textContent.includes('No matching users.'));
  } finally {
    await page.close();
  }
});
test('Users pagination clamps after filtered results and two-factor filtering uses reported flags', async () => {
  const users = Array.from({ length: 17 }, (_, i) => ({
    ...usersRedesignFixture[1],
    id: 'u' + i,
    name: 'User ' + i,
    twoFactor: i === 16,
  }));
  const page = await mounted(
    'pages/Users.tsx',
    {},
    async p => (p === '/auth/me' ? { user: { sub: 'owner', role: 'owner' } } : { users }),
    false,
  );
  try {
    assert.equal(page.container.querySelectorAll('.users-table tbody tr').length, 8);
    await page.click(page.container.querySelector('[aria-label="Next users"]'));
    assert.equal(page.container.querySelector('.users-pagination b').textContent, '2 / 3');
    const select = page.container.querySelector('[aria-label="Filter two-factor status"]');
    await act(async () => {
      select.value = 'Enabled';
      select.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(page.container.querySelectorAll('.users-table tbody tr').length, 1);
    assert.equal(page.container.querySelector('.users-pagination b').textContent, '1 / 1');
    assert.ok(page.container.querySelector('.users-table').textContent.includes('User 16'));
  } finally {
    await page.close();
  }
});

const auditRedesignFixture = [
  {
    id: 'event-1',
    time: '2026-10-15T10:00:00Z',
    user: 'owner@test.local',
    action: 'vm.create',
    resource: 'VM 101',
    details: { result: { message: 'Created production machine', cores: 4 } },
    status: 'success',
    ip: '192.0.2.10',
  },
  {
    id: 'event-2',
    time: '2026-10-14T10:00:00Z',
    user: 'operator@test.local',
    action: 'backup.run',
    resource: 'backup-daily',
    details: { error: 'Backup storage unavailable' },
    status: 'failed',
    ip: '192.0.2.20',
  },
  {
    id: 'event-3',
    time: '2026-10-13T10:00:00Z',
    user: 'system',
    action: 'software.update',
    resource: 'iclusters',
    details: {},
    status: 'queued',
    ip: '127.0.0.1',
  },
  {
    id: 'event-4',
    time: '2026-10-12T10:00:00Z',
    user: 'owner@test.local',
    action: 'vm.start',
    resource: 'VM 101',
    details: { error: 'Node offline' },
    status: 'error',
    ip: '192.0.2.10',
  },
];
test('Audit redesign selects event details, filters failures and keeps queued tasks separate', async () => {
  const page = await mounted('pages/Audit.tsx', {}, async () => ({ logs: auditRedesignFixture }));
  try {
    assert.equal(page.container.querySelector('.page-header small'), null);
    assert.equal(page.container.querySelectorAll('.audit-stats>button').length, 5);
    assert.equal(page.container.querySelectorAll('.audit-table tbody tr').length, 4);
    assert.ok(page.container.querySelector('.audit-details').textContent.includes('Created production machine'));
    await page.click(page.container.querySelector('[aria-label="View audit event event-3"]'));
    assert.ok(
      page.container
        .querySelector('.audit-details')
        .textContent.includes('Queued means the provider accepted the task'),
    );
    await page.click(page.container.querySelectorAll('.audit-stats>button')[3]);
    assert.equal(page.container.querySelectorAll('.audit-table tbody tr').length, 2);
    assert.ok(!page.container.querySelector('.audit-table tbody').textContent.includes('queued'));
    await page.click(page.container.querySelector('[aria-label="Reset audit filters"]'));
    await page.click(page.container.querySelector('[aria-label="Close log details"]'));
    assert.equal(page.container.querySelector('.audit-details'), null);
    await page.click(page.container.querySelector('[aria-label="View audit event event-2"]'));
    assert.ok(page.container.querySelector('.audit-details').textContent.includes('Backup storage unavailable'));
  } finally {
    await page.close();
  }
});
test('Audit opens a scoped report with chronological bounds in the dialog', async () => {
  const page = await mounted('pages/Audit.tsx', {}, async () => ({ logs: auditRedesignFixture }));
  try {
    assert.equal(button(page.container, 'Export Logs'), undefined);
    const select = page.container.querySelector('[aria-label="Audit user"]');
    await act(async () => {
      select.value = 'owner@test.local';
      select.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    await page.click(button(page.container, 'Time ↓'));
    await page.click(button(page.container, 'Create Audit Report'));
    const report = JSON.parse(page.container.querySelector('[role=dialog] pre').textContent);
    assert.equal(report.events, 2);
    assert.equal(report.filters.user, 'owner@test.local');
    assert.equal(report.firstEvent, '2026-10-12T10:00:00Z');
    assert.equal(report.lastEvent, '2026-10-15T10:00:00Z');
    assert.equal(report.byStatus.success, 1);
    assert.equal(report.byStatus.error, 1);
  } finally {
    await page.close();
  }
});
test('Audit date validation flags a reversed range and can reset filters', async () => {
  const page = await mounted('pages/Audit.tsx', {}, async () => ({ logs: auditRedesignFixture }));
  try {
    await page.click(page.container.querySelector('[aria-label="More audit filters"]'));
    for (const [label, value] of [
      ['Audit from date', '2026-10-15'],
      ['Audit to date', '2026-10-10'],
    ]) {
      const input = page.container.querySelector(`[aria-label="${label}"]`);
      await act(async () => {
        input.value = value;
        input.dispatchEvent(new page.dom.window.Event('input', { bubbles: true }));
      });
    }
    assert.ok(page.container.querySelector('[role=alert]').textContent.includes('start date'));
    assert.equal(button(page.container, 'Create Audit Report').disabled, true);
    await page.click(button(page.container, 'Clear Filters'));
    assert.equal(page.container.querySelector('[role=alert]'), null);
    assert.equal(page.container.querySelectorAll('.audit-table tbody tr').length, 4);
  } finally {
    await page.close();
  }
});
test('Audit pagination and failed reads recover with honest unavailable metrics', async () => {
  let fail = true;
  const logs = Array.from({ length: 12 }, (_, i) => ({ ...auditRedesignFixture[0], id: 'audit-' + i }));
  const page = await mounted('pages/Audit.tsx', {}, async () => {
    if (fail) throw Error('Audit store offline');
    return { logs };
  });
  try {
    assert.equal(page.container.querySelector('.audit-stat strong').textContent, 'Unknown');
    fail = false;
    await page.click(button(page.container, 'Retry'));
    assert.equal(page.container.querySelectorAll('.audit-table tbody tr').length, 10);
    await page.click(page.container.querySelector('[aria-label="Next audit page"]'));
    assert.equal(page.container.querySelectorAll('.audit-table tbody tr').length, 2);
    assert.equal(page.container.querySelector('.audit-pagination b').textContent, '2 / 2');
    const input = page.container.querySelector('[aria-label="Search logs"]');
    await act(async () => {
      input.value = 'nothing matches';
      input.dispatchEvent(new page.dom.window.Event('input', { bubbles: true }));
    });
    assert.equal(page.container.querySelector('.audit-pagination b').textContent, '1 / 1');
    assert.ok(page.container.textContent.includes('No matching audit events.'));
  } finally {
    await page.close();
  }
});
test('Users Accounts and Audit Logs tabs switch without duplicate headings or private reads for audit roles', async () => {
  for (const role of ['owner', 'auditor', 'operator']) {
    const calls = [];
    const page = await mounted('pages/Users.tsx', {}, async p => {
      calls.push(p);
      return p === '/auth/me'
        ? { user: { sub: 'self', role } }
        : p === '/users'
          ? { users: usersRedesignFixture }
          : { logs: auditRedesignFixture };
    });
    try {
      assert.equal(page.container.querySelectorAll('.users-management-tabs button').length, 2);
      if (role === 'owner') {
        assert.equal(page.container.querySelector('h1').textContent, 'Users');
        await page.click(button(page.container, 'Audit Logs'));
        assert.equal(page.container.querySelectorAll('h1').length, 1);
        assert.equal(page.container.querySelector('h1').textContent, 'Audit Logs');
        assert.ok(
          page.container.querySelector('[data-location]').getAttribute('data-location').includes('tab=Audit+Logs'),
        );
        await page.click(button(page.container, 'Accounts'));
        assert.equal(page.container.querySelector('h1').textContent, 'Users');
      } else {
        assert.equal(button(page.container, 'Accounts').disabled, true);
        assert.equal(page.container.querySelector('h1').textContent, 'Audit Logs');
        assert.equal(calls.includes('/users'), false);
      }
    } finally {
      await page.close();
    }
  }
});
test('Audit sidebar entry is removed on desktop and mobile while Users remains discoverable for auditors', async () => {
  for (const mobile of [true, false]) {
    const page = await mounted(
      'components/Layout.tsx',
      {},
      async p => (p === '/auth/me' ? { user: { role: 'auditor', name: 'Auditor' } } : {}),
      mobile,
    );
    try {
      assert.equal(page.container.querySelector('nav a[href="/audit"]'), null);
      assert.ok(page.container.querySelector('nav a[href="/users"]'));
    } finally {
      await page.close();
    }
  }
  const app = fs.readFileSync(path.join(rootPath, 'src/App.tsx'), 'utf8');
  assert.ok(
    app.replace(/\s+/g, '').includes('<Routepath="/audit"element={<Navigateto="/users?tab=Audit%20Logs"replace/>}/>'),
  );
});

const monitoringRedesignFixture = () => ({
  sampledAt: new Date().toISOString(),
  nodes: [
    { name: 'node-a', status: 'online', cpu: 25, memoryPercent: 40, uptime: 90000 },
    { name: 'node-b', status: 'online', cpu: 75, memoryPercent: 60, uptime: 1000 },
    { name: 'offline-node', status: 'offline', cpu: 99, memoryPercent: 99 },
  ],
  hosts: [{ name: 'node-a', status: 'online', uptime: 90000 }],
  services: Array.from({ length: 7 }, (_, i) => ({
    id: 'provider-' + i,
    name: 'Provider ' + i,
    provider: i === 0 ? 'proxmox' : 'docker',
    status: i === 6 ? 'partial' : 'reachable',
    response: i === 0 ? 0 : 20,
    error: i === 6 ? 'Fixture statistics unavailable' : null,
  })),
  storage: [{ name: 'local', usage: 30 }],
  resources: [{ id: 'inventory', name: 'Inventory has no CPU' }],
  guests: [
    { id: '101', name: 'Measured Guest', node: 'node-a', type: 'qemu', status: 'running', cpu: 90, memory: 1024 ** 3 },
  ],
  alerts: [
    {
      id: 'alert-1',
      title: 'Memory threshold',
      source: 'node-a',
      details: 'Memory threshold exceeded',
      severity: 'warning',
      status: 'active',
      triggered: new Date().toISOString(),
    },
  ],
  metrics: [
    { time: new Date(Date.now() - 10 * 60000).toISOString(), cpu: 50, memory: 50 },
    { time: new Date(Date.now() - 5 * 60000).toISOString(), cpu: null, memory: null },
    { time: new Date(Date.now() - 2 * 3600000).toISOString(), cpu: 99, memory: 99 },
  ],
});
const monitoringRedesignApi =
  (data, role = 'viewer', calls = []) =>
  async (p, init) => {
    calls.push({ p, init });
    if (p === '/auth/me') return { user: { role } };
    if (p === '/dashboard') return data;
    if (p === '/monitoring' || p === '/monitoring?refresh=1')
      return {
        dockerFleet: {
          hosts: [
            {
              id: 'engine',
              node: 'node-a',
              name: 'Engine',
              status: 'reachable',
              inventory: {
                containers: [{ id: 'c1', name: 'Measured Docker', status: 'running', cpu: 150, memory: 2 * 1024 ** 3 }],
              },
            },
          ],
        },
      };
    if (p.startsWith('/proxmox/network/'))
      return {
        history: [
          { time: Date.now() / 1000 - 60, netin: 250000, netout: 125000 },
          { time: Date.now() / 1000, netin: 0, netout: null },
        ],
      };
    if (p === '/audit')
      return {
        logs: [
          { id: 'e1', action: 'vm.start', user: 'operator@test', status: 'success', time: new Date().toISOString() },
        ],
      };
    return {};
  };
test('Monitoring uses measured guest and Docker CPU, online-node averages and working details', async () => {
  const calls = [];
  const page = await mounted(
    'pages/Monitoring.tsx',
    {},
    monitoringRedesignApi(monitoringRedesignFixture(), 'viewer', calls),
  );
  try {
    assert.equal(page.container.querySelectorAll('.monitor-stats>button').length, 5);
    assert.ok(
      page.container
        .querySelector('.monitor-stats')
        .compareDocumentPosition(page.container.querySelector('nav[aria-label="Monitoring"]')) & 4,
    );
    assert.ok(page.container.querySelectorAll('.monitor-resource')[0].textContent.includes('50.0%'));
    assert.ok(page.container.querySelectorAll('.monitor-resource')[1].textContent.includes('50.0%'));
    assert.equal(page.container.querySelectorAll('.monitor-top-row')[0].textContent.includes('150.0%'), true);
    assert.equal(page.container.querySelectorAll('.monitor-top-row')[1].textContent.includes('Measured Guest'), true);
    assert.equal(
      calls.some(c => c.p === '/audit'),
      false,
    );
    assert.ok([...page.container.querySelectorAll('a')].some(a => a.textContent === 'Network Traffic'));
    await page.click(page.container.querySelector('.monitor-top-row'));
    assert.ok(page.container.querySelector('[role=dialog]').textContent.includes('Measured Docker'));
    await page.click(page.container.querySelector('[aria-label="Close dialog"]'));
    await page.click(page.container.querySelector('.monitor-alert'));
    assert.ok(page.container.querySelector('[role=dialog]').textContent.includes('Memory threshold exceeded'));
  } finally {
    await page.close();
  }
});
test('Monitoring service paging, diagnosis and customization controls operate without hidden actions', async () => {
  const page = await mounted('pages/Monitoring.tsx', {}, monitoringRedesignApi(monitoringRedesignFixture(), 'owner'));
  try {
    assert.equal(page.container.querySelectorAll('.monitor-services tbody tr').length, 6);
    await page.click(button(page.container, 'Next'));
    assert.equal(page.container.querySelectorAll('.monitor-services tbody tr').length, 1);
    await page.click(page.container.querySelector('[aria-label="Inspect service Provider 6"]'));
    assert.ok(page.container.querySelector('[role=dialog]').textContent.includes('Fixture statistics unavailable'));
    await page.click(page.container.querySelector('[aria-label="Close dialog"]'));
    const select = page.container.querySelector('[aria-label="Monitoring service status"]');
    await act(async () => {
      select.value = 'reachable';
      select.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(page.container.querySelectorAll('.monitor-services tbody tr').length, 6);
    assert.ok(page.container.querySelector('.monitor-sidebar').textContent.includes('vm.start'));
    await page.click(button(page.container, 'Customize'));
    const boxes = page.container.querySelectorAll('.monitor-customize input');
    for (const b of boxes) await page.click(b);
    await page.click(button(page.container, 'Done'));
    assert.equal(page.container.querySelector('.monitor-upper'), null);
    assert.equal(page.container.querySelector('.monitor-services'), null);
    assert.equal(page.container.querySelector('.monitor-sidebar'), null);
    await page.click(page.container.querySelectorAll('.monitor-stats>button')[2]);
    assert.ok(page.container.querySelector('.monitor-services'));
  } finally {
    await page.close();
  }
});
test('Monitoring refresh recovers and the period control updates', async () => {
  const base = monitoringRedesignApi(monitoringRedesignFixture());
  let fail = true;
  const page = await mounted('pages/Monitoring.tsx', {}, async (p, init) => {
    if (p === '/monitoring?refresh=1' && fail) throw Error('Refresh unavailable');
    return base(p, init);
  });
  try {
    await page.click(page.container.querySelector('[aria-label="Refresh monitoring"]'));
    assert.ok(page.container.querySelector('[role=alert]').textContent.includes('Refresh unavailable'));
    fail = false;
    await page.click(button(page.container, 'Retry'));
    assert.equal(page.container.querySelector('[role=alert]'), null);
    assert.ok([...page.container.querySelectorAll('a')].some(a => a.textContent === 'Performance Reports'));
    assert.equal(page.container.querySelector('[aria-label="Export monitoring"]'), null);
  } finally {
    await page.close();
  }
});
test('Monitoring failed data is unavailable rather than healthy and refresh restores measurements', async () => {
  const data = monitoringRedesignFixture(),
    base = monitoringRedesignApi(data);
  let fail = true;
  const page = await mounted('pages/Monitoring.tsx', {}, async (p, init) => {
    if (p === '/dashboard' && fail) throw Error('Dashboard unavailable');
    return base(p, init);
  });
  try {
    assert.equal(page.container.querySelector('.monitor-stat strong').textContent, 'Unknown');
    assert.equal(page.container.querySelector('.monitor-resource b').textContent, 'Unavailable');
    fail = false;
    await page.click(button(page.container, 'Retry'));
    assert.equal(page.container.querySelector('.monitor-stat strong').textContent, 'Degraded');
  } finally {
    await page.close();
  }
});
test('Monitoring handles unavailable network data and never invents throughput from missing samples', async () => {
  let fail = true;
  const page = await mounted('pages/NetworkTraffic.tsx', {}, async path => {
    if (path === '/proxmox/network') return { nodes: [{ node: 'one', status: 'online' }], interfaces: [] };
    if (fail) throw Error('RRD unavailable');
    return { history: [{ time: 100, netin: null, netout: -1 }] };
  });
  try {
    assert.match(page.container.querySelector('[role=alert]').textContent, /RRD unavailable/);
    fail = false;
    await page.click(button(page.container, 'Retry network'));
    assert.equal(page.container.querySelector('[role=alert]'), null);
    assert.match(page.container.querySelector('.network-stats').textContent, /Unavailable/);
  } finally {
    await page.close();
  }
});

const unifiedRestoreFixture = {
  ...restoreFixture,
  snapshots: [
    {
      id: 'tank/data@before-change',
      name: 'before-change',
      dataset: 'tank/data',
      properties: { creation: { rawvalue: '1760000000' } },
    },
  ],
};
const unifiedRestoreApi =
  (calls = [], role = 'owner') =>
  async (p, init) => {
    calls.push({ p, init });
    if (p === '/auth/me') return { user: { role } };
    if (p === '/restore') return unifiedRestoreFixture;
    if (p.startsWith('/proxmox/tasks'))
      return {
        tasks: [
          {
            upid: 'restore-ok',
            type: 'qmrestore',
            id: '301',
            node: 'n1',
            status: 'stopped',
            exitstatus: 'OK',
            starttime: 1760000000,
            endtime: 1760000060,
          },
          {
            upid: 'backup-only',
            type: 'vzdump',
            id: '101',
            status: 'stopped',
            exitstatus: 'OK',
            starttime: 1760000000,
            endtime: 1760000060,
          },
        ],
        errors: [],
      };
    return { ok: true };
  };
test('Restore has one combined archive/snapshot list and omits removed provider and reference tabs', async () => {
  const calls = [];
  const page = await mounted('pages/Restore.tsx', {}, unifiedRestoreApi(calls));
  try {
    assert.equal(page.container.querySelectorAll('.restore-table tbody tr').length, 3);
    assert.equal(page.container.querySelectorAll('.restore-redesign>.tabs').length, 0);
    for (const label of ['Proxmox Archives', 'TrueNAS Snapshots', 'By VM/Container', 'Deleted Points'])
      assert.equal(button(page.container, label), undefined);
    assert.equal(page.container.querySelectorAll('.restore-analytics>.card').length, 3);
    assert.ok(page.container.querySelector('.restore-operations').textContent.includes('301'));
    assert.ok(!page.container.querySelector('.restore-operations').textContent.includes('backup-only'));
    const type = page.container.querySelector('[aria-label="Restore point type"]');
    await act(async () => {
      type.value = 'snapshot';
      type.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(page.container.querySelectorAll('.restore-table tbody tr').length, 1);
    assert.ok(!page.container.querySelector('.restore-detail-card'));
    await page.click(page.container.querySelector('button[aria-label^="View restore point"]'));
    assert.ok(page.container.querySelector('.restore-detail-card').textContent.includes('before-change'));
    assert.ok(page.container.querySelector('.restore-detail-card').textContent.includes('Rollback Snapshot'));
    assert.equal(
      calls.some(c => c.init?.method === 'POST'),
      false,
    );
  } finally {
    await page.close();
  }
});
test('Snapshot rollback reviews the selected dataset before dispatching the snapshot API', async () => {
  const calls = [];
  const page = await mounted('pages/Restore.tsx', {}, unifiedRestoreApi(calls));
  try {
    await page.click(page.container.querySelector('[aria-label="Restore tank/data@before-change"]'));
    assert.equal(
      calls.some(c => c.init?.method === 'POST'),
      false,
    );
    assert.ok(page.container.querySelector('[role=dialog]').textContent.includes('tank/data'));
    await page.click(button(page.container, 'Confirm Snapshot Rollback'));
    const writes = calls.filter(c => c.init?.method === 'POST');
    assert.equal(writes.length, 1);
    assert.equal(writes[0].p, '/truenas/snapshot/tank%2Fdata%40before-change/rollback');
    assert.equal(page.container.querySelector('[role=dialog]'), null);
    assert.ok(page.container.querySelector('[role=status]').textContent.includes('rollback submitted'));
  } finally {
    await page.close();
  }
});
test('Restore keeps snapshot protection unknown when filtering', async () => {
  const page = await mounted('pages/Restore.tsx', {}, unifiedRestoreApi());
  try {
    const protection = page.container.querySelector('[aria-label="Restore point protection"]');
    await act(async () => {
      protection.value = 'unknown';
      protection.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    const rows = page.container.querySelectorAll('.restore-table tbody tr');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].getAttribute('aria-label'), 'Restore point snapshot:tank/data@before-change');
    assert.equal(page.container.querySelector('[aria-label="Export restore points"]'), null);
    await page.click(page.container.querySelector('[aria-label="Reset restore filters"]'));
    assert.equal(page.container.querySelectorAll('.restore-table tbody tr').length, 3);
  } finally {
    await page.close();
  }
});
test('Restore list pagination and detail closing preserve the selected source', async () => {
  const data = {
    points: Array.from({ length: 12 }, (_, i) => ({
      ...restoreFixture.points[0],
      id: 'archive-' + i,
      volid: 'backup:backup/point-' + i,
      created: new Date(Date.now() - i * 60000).toISOString(),
    })),
    snapshots: [],
    errors: [],
  };
  const page = await mounted('pages/Restore.tsx', {}, async p =>
    p === '/restore' ? data : p === '/auth/me' ? { user: { role: 'viewer' } } : { tasks: [] },
  );
  try {
    assert.equal(page.container.querySelectorAll('.restore-table tbody tr').length, 10);
    await page.click(button(page.container, 'Next'));
    assert.equal(page.container.querySelectorAll('.restore-table tbody tr').length, 2);
    await page.click(page.container.querySelector('button[aria-label^="View restore point"]'));
    await page.click(page.container.querySelector('[aria-label="Close dialog"]'));
    assert.equal(page.container.querySelector('.restore-detail-card'), null);
    await page.click(page.container.querySelector('.restore-row-name'));
    assert.ok(page.container.querySelector('.restore-detail-card'));
    await page.click(page.container.querySelector('[aria-label="Close dialog"]'));
    await page.click(page.container.querySelector('[aria-label^="View restore point"]'));
    assert.ok(page.container.querySelector('.restore-detail-card'));
    assert.equal(button(page.container, 'Restore to New Guest').disabled, true);
    await page.click(page.container.querySelector('[aria-label="Reset restore filters"]'));
    assert.equal(page.container.querySelectorAll('.restore-table tbody tr').length, 10);
  } finally {
    await page.close();
  }
});

const unifiedScheduleFixture = () => {
  const now = new Date(),
    next =
      new Date(
        now.getFullYear(),
        now.getMonth(),
        Math.min(now.getDate() + 1, new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()),
        23,
        59,
      ).getTime() / 1000;
  return {
    items: [
      {
        id: 'backup',
        comment: 'Daily Production',
        node: 'n1',
        vmid: '101',
        storage: 'backup',
        schedule: '02:00',
        enabled: true,
        'next-run': String(next),
      },
      { id: 'old', comment: 'Stale next reading', node: 'n1', enabled: true, 'next-run': Date.now() / 1000 - 3600 },
      { id: 'disabled', comment: 'Disabled Future', node: 'n1', enabled: false, 'next-run': next },
    ],
    truenas: [{ id: 1, dataset: 'tank/data', enabled: true, schedule: { hour: '3', minute: '0' } }],
    errors: [],
  };
};
const unifiedScheduleApi =
  (calls = [], role = 'owner', fixture = unifiedScheduleFixture()) =>
  async (p, init) => {
    calls.push({ p, init });
    if (init?.method === 'POST') return { result: { task: 'fixture-task' } };
    if (p === '/auth/me') return { user: { role } };
    if (p === '/schedules') return fixture;
    if (p === '/proxmox/storage')
      return { resources: [{ id: 's', node: 'n1', name: 'backup', status: 'online', content: 'backup' }] };
    if (p === '/proxmox/tasks?hours=168')
      return {
        tasks: [
          {
            upid: 'success',
            type: 'vzdump',
            id: 101,
            node: 'n1',
            status: 'stopped',
            exitstatus: 'OK',
            starttime: Date.now() / 1000 - 120,
            endtime: Date.now() / 1000 - 60,
          },
          {
            upid: 'failed',
            type: 'vzdump',
            id: 102,
            node: 'n1',
            status: 'stopped',
            exitstatus: 'ERROR',
            starttime: Date.now() / 1000 - 120,
            endtime: Date.now() / 1000 - 60,
          },
          {
            upid: 'running',
            type: 'vzdump',
            id: 103,
            node: 'n1',
            status: 'running',
            starttime: Date.now() / 1000 - 10,
          },
          { upid: 'other', type: 'qmstart', status: 'stopped', exitstatus: 'OK', endtime: Date.now() / 1000 },
        ],
        errors: [],
      };
    return { nodes: [{ name: 'n1' }], vms: [{ id: 101, node: 'n1' }], lxc: [] };
  };
test('Schedules combines provider types without the removed or reference tab pages', async () => {
  const page = await mounted('pages/Schedules.tsx', {}, unifiedScheduleApi());
  try {
    assert.equal(page.container.querySelectorAll('.schedule-stats>.card').length, 4);
    assert.equal(page.container.querySelectorAll('.schedule-main>.tabs').length, 0);
    for (const label of [
      'All Schedules',
      'Backup Schedules',
      'Snapshot Schedules',
      'Maintenance',
      'Updates',
      'Health Checks',
      'Custom Tasks',
    ])
      assert.equal(button(page.container, label), undefined);
    assert.equal(page.container.querySelectorAll('.schedule-table tbody tr').length, 4);
    const type = page.container.querySelector('[aria-label="Schedule type"]');
    await act(async () => {
      type.value = 'truenas';
      type.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(page.container.querySelectorAll('.schedule-table tbody tr').length, 1);
    assert.ok(page.container.querySelector('.schedule-table').textContent.includes('tank/data'));
    assert.ok(page.container.querySelectorAll('.schedule-stats>.card')[3].textContent.includes('2'));
    assert.ok(page.container.querySelector('.schedule-results').textContent.includes('manual runs'));
  } finally {
    await page.close();
  }
});
test('Schedule calendar uses actual month days and only reported run dates', async () => {
  const fixture = unifiedScheduleFixture(),
    page = await mounted('pages/Schedules.tsx', {}, unifiedScheduleApi([], 'owner', fixture));
  try {
    assert.ok(page.container.querySelector('.schedule-upcoming').textContent.includes('Daily Production'));
    assert.ok(!page.container.querySelector('.schedule-upcoming').textContent.includes('Stale next reading'));
    assert.ok(!page.container.querySelector('.schedule-upcoming').textContent.includes('Disabled Future'));
    const now = new Date(),
      last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const cells = page.container.querySelectorAll('.schedule-month-grid>button');
    assert.equal(cells.length, last);
    assert.deepEqual(
      [...cells].map(b => Number(b.querySelector('span').textContent)),
      Array.from({ length: last }, (_, i) => i + 1),
    );
    const nextDay = new Date(Number(fixture.items[0]['next-run']) * 1000).getDate();
    await page.click([...cells].find(b => Number(b.querySelector('span').textContent) === nextDay));
    assert.ok(page.container.querySelector('[role=dialog]').textContent.includes('Daily Production'));
    assert.ok(!page.container.querySelector('[role=dialog]').textContent.includes('Disabled Future'));
    await page.click(page.container.querySelector('[aria-label="Close dialog"]'));
    await page.click(page.container.querySelector('[aria-label="Next schedule month"]'));
    assert.equal(
      page.container.querySelectorAll('.schedule-month-grid>button').length,
      new Date(now.getFullYear(), now.getMonth() + 2, 0).getDate(),
    );
  } finally {
    await page.close();
  }
});
test('Schedule templates require review and Run Now targets the selected supported backup', async () => {
  const calls = [];
  const page = await mounted('pages/Schedules.tsx', {}, unifiedScheduleApi(calls));
  try {
    await page.click(button(page.container, 'Schedule Templates'));
    await page.click(button(page.container, 'Weekly Proxmox Backup'));
    assert.equal(
      calls.some(c => c.init?.method === 'POST'),
      false,
    );
    assert.equal(page.container.querySelector('.modal [name=schedule]').value, 'sun 03:00');
    assert.equal(page.container.querySelector('.modal [name=vmid]').value, '');
    await page.click(page.container.querySelector('[aria-label="Close dialog"]'));
    await page.click(button(page.container, 'Run Now'));
    assert.equal(calls.filter(c => c.init?.method === 'POST').length, 1);
    assert.equal(calls.find(c => c.init?.method === 'POST').p, '/backups/backup/run');
    await page.click(page.container.querySelector('[aria-label="Details truenas:1"]'));
    assert.equal(button(page.container, 'Run Now').disabled, true);
  } finally {
    await page.close();
  }
});
test('Schedules execution filters separate completed, running and unrelated provider tasks', async () => {
  const page = await mounted('pages/Schedules.tsx', {}, unifiedScheduleApi());
  try {
    await page.click(button(page.container, 'Successful'));
    const dialog = page.container.querySelector('[role=dialog]');
    assert.ok(dialog.textContent.includes('101'));
    assert.ok(!dialog.textContent.includes('102'));
    assert.ok(!dialog.textContent.includes('103'));
    assert.ok(!dialog.textContent.includes('other'));
    assert.ok(dialog.textContent.includes('manual backup runs'));
  } finally {
    await page.close();
  }
});
test('Schedules execution failures remain unknown and viewer actions remain protected', async () => {
  const base = unifiedScheduleApi([], 'viewer');
  const page = await mounted('pages/Schedules.tsx', {}, async (p, init) => {
    if (p === '/proxmox/tasks?hours=168') throw Error('Task service offline');
    return base(p, init);
  });
  try {
    assert.ok(page.container.querySelectorAll('.schedule-stats>.card')[3].textContent.includes('Unknown'));
    assert.ok(page.container.querySelector('.schedule-results').textContent.includes('history unavailable'));
    for (const label of ['Create Schedule', 'Import Schedule', 'Schedule Templates', 'Run Now'])
      assert.equal(button(page.container, label).disabled, true);
    assert.equal(page.container.querySelector('[aria-label="Toggle proxmox:backup"]').disabled, true);
    assert.equal(page.container.querySelectorAll('.schedule-table tbody tr').length, 4);
  } finally {
    await page.close();
  }
});

const retentionObjectFixture = {
  policies: [
    {
      id: 'object',
      comment: 'Object Rules',
      node: 'n1',
      storage: 'backup',
      vmid: '101',
      enabled: 1,
      rule: { 'keep-last': 7, 'keep-daily': '14', 'keep-weekly': 4 },
      'next-run': String(Date.now() / 1000 + 3600),
    },
    {
      id: 'overlap',
      comment: 'Overlapping Rules',
      node: 'n1',
      storage: 'backup',
      vmid: '101',
      enabled: 1,
      rule: { 'keep-last': 2 },
    },
  ],
  truenas: [],
  errors: [],
};
const retentionObjectApi =
  (calls = [], role = 'owner') =>
  async (p, init) => {
    calls.push({ p, init });
    if (p === '/auth/me') return { user: { role } };
    if (p === '/retention') return retentionObjectFixture;
    if (p === '/restore')
      return {
        points: [
          {
            id: 'a',
            node: 'n1',
            storage: 'backup',
            vmid: 101,
            shared: true,
            volid: 'backup:backup/shared',
            created: new Date().toISOString(),
            size: 1024 ** 3,
          },
          {
            id: 'b',
            node: 'n2',
            storage: 'backup',
            vmid: 101,
            shared: true,
            volid: 'backup:backup/shared',
            created: new Date().toISOString(),
            size: 1024 ** 3,
          },
        ],
        snapshots: [],
        errors: [],
      };
    if (p.startsWith('/retention/preview?'))
      return {
        previewToken: 'preview-token',
        items: [
          { volid: 'backup:old', keep: 0, size: 2 * 1024 ** 3 },
          { volid: 'backup:new', keep: 1, size: 3 * 1024 ** 3 },
        ],
      };
    if (p === '/audit')
      return {
        logs: [
          {
            id: 'queue',
            time: new Date().toISOString(),
            action: 'proxmox.retention.prune',
            resource: 'backup',
            status: 'queued',
            details: { result: { task: 'UPID:queued' } },
          },
        ],
      };
    return { result: { task: 'cleanup-fixture' } };
  };
test('Retention object rules render readable counts and submit valid textual edits', async () => {
  const calls = [];
  const page = await mounted('pages/Retention.tsx', {}, retentionObjectApi(calls));
  try {
    await page.click(page.container.querySelector('button[aria-label^="Inspect proxmox:"]'));
    assert.equal(page.container.querySelectorAll('.retention-stats>.card').length, 5);
    assert.equal(page.container.querySelectorAll('.retention-overview>.tabs').length, 0);
    for (const label of ['Policy Assignments', 'Cleanup History', 'Advanced'])
      assert.equal(button(page.container, label), undefined);
    assert.ok(!page.container.textContent.includes('[object Object]'));
    assert.ok(!page.container.textContent.includes('Keep undefined'));
    assert.ok(page.container.querySelector('.retention-details').textContent.includes('Keep 14'));
    assert.ok(page.container.querySelector('.retention-details').textContent.includes('Daily backups'));
    await page.click(page.container.querySelector('[aria-label="Edit proxmox:object"]'));
    assert.equal(
      page.container.querySelector('[aria-label="Retention rule"]').value,
      'keep-last=7,keep-daily=14,keep-weekly=4',
    );
    const form = page.container.querySelector('.modal form');
    await act(async () => {
      form.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    const write = calls.find(c => c.p === '/retention' && c.init?.method === 'POST');
    assert.deepEqual(JSON.parse(write.init.body), { jobId: 'object', rule: 'keep-last=7,keep-daily=14,keep-weekly=4' });
  } finally {
    await page.close();
  }
});
test('Retention archive analytics deduplicate shared volumes and disclose overlapping policy matches', async () => {
  const page = await mounted('pages/Retention.tsx', {}, retentionObjectApi());
  try {
    const data = [...page.container.querySelectorAll('.retention-stats>.card')].find(c =>
      c.textContent.includes('Known Archive Data'),
    );
    assert.ok(data.textContent.includes('1.0 GiB'));
    assert.ok(page.container.querySelector('.retention-storage-legend').textContent.includes('Multiple policies'));
    assert.ok(page.container.querySelector('.retention-storage-legend').textContent.includes('1.0 GiB'));
    await page.click(button(page.container, 'Multiple policies1.0 GiB'));
    assert.ok(page.container.querySelector('[role=dialog]').textContent.includes('backup:backup/shared'));
    assert.ok(!page.container.querySelector('.retention-history').textContent.includes('Deleted'));
    assert.ok(page.container.querySelector('.retention-history').textContent.includes('queued'));
  } finally {
    await page.close();
  }
});
test('Retention previews normalize object rules and preserve exact scope before cleanup', async () => {
  const calls = [];
  const page = await mounted('pages/Retention.tsx', {}, retentionObjectApi(calls));
  try {
    await page.click(page.container.querySelector('button[aria-label^="Inspect proxmox:"]'));
    assert.ok(page.container.querySelector('.retention-stats').textContent.includes('Not previewed'));
    await page.click(button(page.container, 'Preview Cleanup'));
    assert.equal(page.container.querySelector('input[name=rule]').value, 'keep-last=7,keep-daily=14,keep-weekly=4');
    const form = page.container.querySelector('.modal form');
    await act(async () => {
      form.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    assert.ok(page.container.querySelector('.retention-stats').textContent.includes('2.0 GiB'));
    await page.click(button(page.container, 'Run Cleanup'));
    const write = calls.find(c => c.p === '/retention/run');
    assert.deepEqual(JSON.parse(write.init.body), {
      jobId: 'object',
      node: 'n1',
      storage: 'backup',
      rule: 'keep-last=7,keep-daily=14,keep-weekly=4',
      vmid: '101',
      previewToken: 'preview-token',
    });
    assert.ok(page.container.querySelector('[role=status]').textContent.includes('cleanup-fixture'));
  } finally {
    await page.close();
  }
});
test('Retention rejects malformed rule objects before submitting policy edits', async () => {
  const calls = [],
    base = retentionObjectApi(calls);
  const page = await mounted('pages/Retention.tsx', {}, async (p, init) => {
    if (p === '/retention')
      return {
        policies: [{ ...retentionObjectFixture.policies[0], rule: { 'keep-last': 7, unsupported: { nested: 1 } } }],
        truenas: [],
        errors: [],
      };
    if (p.startsWith('/retention/preview?')) return { items: [{ volid: 'backup:unknown', keep: null }] };
    return base(p, init);
  });
  try {
    await page.click(page.container.querySelector('button[aria-label^="Inspect proxmox:"]'));
    assert.ok(page.container.querySelector('.retention-details').textContent.includes('Review retention setting'));
    await page.click(page.container.querySelector('[aria-label="Edit proxmox:object"]'));
    const form = page.container.querySelector('.modal form');
    await act(async () => form.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true })));
    assert.ok(page.container.querySelector('.modal [role=alert]'));
    assert.equal(
      calls.some(c => c.init?.method === 'POST'),
      false,
    );
  } finally {
    await page.close();
  }
});
test('Retention viewer can read policy rules without private audit reads or cleanup actions', async () => {
  const calls = [];
  const page = await mounted('pages/Retention.tsx', {}, retentionObjectApi(calls, 'viewer'));
  try {
    await page.click(page.container.querySelector('button[aria-label^="Inspect proxmox:"]'));
    assert.equal(
      calls.some(c => c.p === '/audit'),
      false,
    );
    assert.equal(button(page.container, 'Create Policy').disabled, true);
    assert.equal(button(page.container, 'Preview Cleanup').disabled, true);
    assert.equal(page.container.querySelector('[aria-label="Edit proxmox:object"]').disabled, true);
    assert.ok(page.container.querySelector('.retention-history').textContent.includes('cannot view'));
    await page.click(page.container.querySelector('[aria-label="Close dialog"]'));
    assert.equal(page.container.querySelector('.retention-details'), null);
    await page.click(page.container.querySelector('[aria-label="Inspect proxmox:overlap"]'));
    assert.ok(page.container.querySelector('.retention-details').textContent.includes('Overlapping Rules'));
  } finally {
    await page.close();
  }
});

test('Retention cleanup execution stays disabled when the provider has no explicit removals', async () => {
  const calls = [],
    base = retentionObjectApi(calls);
  const page = await mounted('pages/Retention.tsx', {}, async (p, init) =>
    p.startsWith('/retention/preview?')
      ? { items: [{ volid: 'backup:kept', keep: 1 }, { volid: 'backup:unknown' }] }
      : base(p, init),
  );
  try {
    await page.click(page.container.querySelector('button[aria-label^="Inspect proxmox:"]'));
    await page.click(button(page.container, 'Preview Cleanup'));
    await act(async () => {
      page.container
        .querySelector('.modal form')
        .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    assert.equal(button(page.container, 'Run Cleanup').disabled, true);
    assert.equal(
      calls.some(c => c.p === '/retention/run'),
      false,
    );
  } finally {
    await page.close();
  }
});

test('destinations remove category tabs and category graphics filter the unified table', async () => {
  const page = await mounted('pages/BackupDestinations.tsx', {}, destinationApi);
  try {
    assert.equal(page.container.querySelector('.destination-overview>.tabs'), null);
    await page.click(
      [...page.container.querySelectorAll('.destination-legend button')].find(b => b.textContent.includes('Network')),
    );
    assert.equal(page.container.querySelector('[aria-label="Backup destination type"]').value, 'category:Network');
    assert.equal(page.container.querySelectorAll('.destination-table tbody tr').length, 1);
    await page.click(page.container.querySelector('button[aria-label^="Actions for destination"]'));
    assert.ok(page.container.querySelector('.destination-identity').textContent.includes('shared'));
    await page.click(button(page.container, 'Reset Filters'));
    assert.equal(page.container.querySelectorAll('.destination-table tbody tr').length, 2);
    if (page.container.querySelector('[aria-label="Close dialog"]'))
      await page.click(page.container.querySelector('[aria-label="Close dialog"]'));
    assert.equal(page.container.querySelector('.destination-details'), null);
    await page.click(button(page.container, 'Show Details'));
    assert.ok(page.container.querySelector('.destination-details'));
  } finally {
    await page.close();
  }
});
test('destination selection checks all node copies of shared storage using reads only', async () => {
  const calls = [];
  const page = await mounted('pages/BackupDestinations.tsx', {}, async (p, init) => {
    calls.push({ p, init });
    return destinationApi(p);
  });
  try {
    await page.click(page.container.querySelector('[aria-label="Select destination n2/shared"]'));
    await page.click(button(page.container, 'Check Selected'));
    assert.deepEqual(
      calls
        .filter(c => c.p.includes('history=0'))
        .map(c => c.p)
        .sort(),
      ['/proxmox/storage/n1/shared?history=0', '/proxmox/storage/n2/shared?history=0'],
    );
    assert.ok(!calls.some(c => ['POST', 'PUT', 'DELETE'].includes(c.init?.method)));
  } finally {
    await page.close();
  }
});
test('destination missing totals remain unknown in table and detail, partial API data stays partial', async () => {
  const page = await mounted('pages/BackupDestinations.tsx', {}, async p =>
    p === '/auth/me'
      ? { user: { role: 'owner' } }
      : p === '/proxmox/storage'
        ? {
            resources: [
              {
                id: 'n1/empty',
                node: 'n1',
                name: 'empty',
                content: 'backup',
                type: 'dir',
                shared: false,
                status: 'offline',
                capacity: 0,
                used: 0,
                available: 0,
                path: '/mnt/empty',
              },
            ],
            coverage: { complete: false },
            errors: [],
          }
        : { status: { total: 0, used: 0, avail: 0 }, errors: [] },
  );
  try {
    await page.click(page.container.querySelector('button[aria-label^="Actions for destination"]'));
    assert.ok(page.container.querySelector('.destination-stats').textContent.includes('Unknown'));
    assert.ok(!page.container.querySelector('.destination-table tbody').textContent.includes('0.0 GiB'));
    assert.ok(!page.container.querySelector('.destination-facts').textContent.includes('0.0 GiB'));
    assert.ok(page.container.querySelector('.destination-facts').textContent.includes('/mnt/empty'));
    await page.click(button(page.container, 'Edit'));
    assert.equal(button(page.container, 'Disable Destination').disabled, true);
  } finally {
    await page.close();
  }
});
test('destination content errors do not look like empty archives and viewers cannot change storage', async () => {
  const calls = [];
  const page = await mounted('pages/BackupDestinations.tsx', {}, async (p, init) => {
    calls.push({ p, init });
    return p === '/auth/me'
      ? { user: { role: 'viewer' } }
      : p === '/proxmox/storage'
        ? destinationFixture
        : { status: { active: 1, enabled: 1 }, content: [], errors: ['content: Provider denied access'] };
  });
  try {
    await page.click(page.container.querySelector('button[aria-label^="Actions for destination"]'));
    assert.equal(button(page.container, 'Add Destination').disabled, true);
    assert.ok(
      [...page.container.querySelectorAll('a')]
        .find(a => a.textContent.includes('Browse Archives'))
        .getAttribute('href')
        .match(/tab=Backup(?:%20|\+)Archives/),
    );
    await page.click(button(page.container, 'Edit'));
    assert.equal(button(page.container, 'Disable Destination').disabled, true);
    assert.ok(
      page.container.querySelector('.destination-detail-errors').textContent.includes('Provider denied access'),
    );
    assert.ok(!calls.some(c => ['POST', 'PUT', 'DELETE'].includes(c.init?.method)));
  } finally {
    await page.close();
  }
});
test('destination pagination and selection follow storage rows while detail writes use exact identity', async () => {
  const calls = [],
    resources = Array.from({ length: 8 }, (_, i) => ({
      id: 'pve/store' + i,
      name: 'store' + i,
      node: 'pve',
      type: 'dir',
      content: 'backup',
      status: 'online',
      shared: false,
      capacity: 100,
      used: 20,
      available: 80,
    }));
  const page = await mounted('pages/BackupDestinations.tsx', {}, async (p, init) => {
    calls.push({ p, init });
    return p === '/auth/me'
      ? { user: { role: 'owner' } }
      : p === '/proxmox/storage'
        ? { resources, errors: [] }
        : { status: { active: 1, enabled: 1 }, errors: [] };
  });
  try {
    assert.equal(page.container.querySelectorAll('.destination-table tbody tr').length, 6);
    await page.click(page.container.querySelector('[aria-label="Next destinations page"]'));
    assert.equal(page.container.querySelectorAll('.destination-table tbody tr').length, 2);
    await page.click(page.container.querySelector('[aria-label="Actions for destination pve/store7"]'));
    await page.click(button(page.container, 'Edit'));
    await page.click(button(page.container, 'Disable Destination'));
    const write = calls.find(c => c.init?.method === 'PUT');
    assert.equal(write.p, '/proxmox/storage/store7/enabled');
    assert.deepEqual(JSON.parse(write.init.body), { enabled: false });
  } finally {
    await page.close();
  }
});

test('Reports use a unified overview and keep long provider results inside report details', async () => {
  const page = await mounted('pages/BackupReports.tsx', { hours: '24', setHours() {} }, reportApi);
  try {
    assert.equal(page.container.querySelector('.backup-reports>.tabs'), null);
    assert.equal(page.container.querySelector('.report-charts'), null);
    assert.match(page.container.querySelector('a[href*="monitoring"]').href, /tab=Backup\+Trends/);
    assert.equal(page.container.querySelectorAll('.report-builder-list>button').length, 4);
    await page.click(page.container.querySelector('[aria-label="Inspect report report-fail"]'));
    assert.ok(page.container.querySelector('.modal').textContent.includes('report-fail'));
    assert.ok(page.container.querySelector('.modal').textContent.includes('error'));
  } finally {
    await page.close();
  }
});
test('Monitoring hosts backup graphs and the backup workflow keeps its report builder', async () => {
  const page = await mounted('pages/BackupReports.tsx', { hours: '24', setHours() {}, trends: true }, reportApi);
  try {
    assert.equal(page.container.querySelectorAll('.report-charts>.card').length, 2);
    assert.equal(page.container.querySelectorAll('.report-middle>.card').length, 2);
    assert.equal(page.container.querySelector('.report-builder-list'), null);
  } finally {
    await page.close();
  }
});
test('Reports deduplicate shared archive data, respect period and node, and preserve missing readings', async () => {
  const now = Date.now(),
    GiB = 1024 ** 3,
    points = [
      {
        id: 'n1/shared',
        node: 'n1',
        storage: 'nas',
        volid: 'nas:backup/one',
        shared: true,
        type: 'qemu',
        vmid: 101,
        created: new Date(now - 3600000).toISOString(),
        size: 2 * GiB,
      },
      {
        id: 'n2/shared',
        node: 'n2',
        storage: 'nas',
        volid: 'nas:backup/one',
        shared: true,
        type: 'qemu',
        vmid: 101,
        created: new Date(now - 3600000).toISOString(),
        size: 2 * GiB,
      },
      { id: 'n1/missing', node: 'n1', storage: 'local', created: new Date(now - 2000000).toISOString(), size: null },
      { id: 'old', node: 'n1', created: new Date(now - 10 * 86400000).toISOString(), size: 20 * GiB },
    ];
  const page = await mounted('pages/BackupReports.tsx', { hours: '24', setHours() {} }, async p =>
    p === '/restore' ? { points, errors: [] } : reportApi(p),
  );
  try {
    const card = [...page.container.querySelectorAll('.report-stats>.card')].find(c =>
      c.textContent.includes('Known Archive Data'),
    );
    assert.ok(card.textContent.includes('2.0 GiB'));
    assert.ok(card.textContent.includes('partial'));
    const node = page.container.querySelector('[aria-label="Report node"]');
    await act(async () => {
      node.value = 'n2';
      node.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.ok(card.textContent.includes('2.0 GiB'));
    assert.equal(page.container.querySelectorAll('.backup-report-table tbody tr').length, 1);
    await page.click(button(page.container, 'Report Coverage'));
    assert.ok(page.container.querySelector('.modal').textContent.includes('Returned Proxmox vzdump tasks'));
  } finally {
    await page.close();
  }
});
test('Report type filter selects exact guest types and duplicate tasks do not inflate outcomes', async () => {
  const tasks = [...reportFixture.tasks, reportFixture.tasks[0]],
    points = [
      { id: 'one', node: 'n1', vmid: 101, type: 'qemu' },
      { id: 'two', node: 'n2', vmid: 102, type: 'lxc' },
    ];
  const page = await mounted('pages/BackupReports.tsx', { hours: '24', setHours() {} }, async p =>
    p.startsWith('/proxmox/tasks') ? { tasks, errors: [] } : p === '/restore' ? { points, errors: [] } : reportApi(p),
  );
  try {
    assert.equal(page.container.querySelectorAll('.backup-report-table tbody tr').length, 3);
    const select = page.container.querySelector('[aria-label="Report backup type"]');
    await act(async () => {
      select.value = 'LXC';
      select.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(page.container.querySelector('[aria-label="Report backup type"]').value, 'LXC');
    assert.equal(page.container.querySelectorAll('.backup-report-table tbody tr').length, 1);
    assert.ok(page.container.querySelector('tbody').textContent.includes('Guest 102'));
  } finally {
    await page.close();
  }
});
test('Report builder previews storage readings and coverage without inventing scheduled deliveries', async () => {
  const calls = [],
    GiB = 1024 ** 3;
  const page = await mounted('pages/BackupReports.tsx', { hours: '168', setHours() {} }, async (p, init) => {
    calls.push({ p, init });
    return p === '/proxmox/storage'
      ? {
          resources: [
            {
              id: 'n1/local',
              name: 'local',
              node: 'n1',
              type: 'dir',
              content: 'backup',
              shared: false,
              status: 'online',
              capacity: 10 * GiB,
              used: 3 * GiB,
            },
          ],
          errors: [],
        }
      : p === '/restore'
        ? { points: [], errors: [] }
        : reportApi(p);
  });
  try {
    await page.click(
      [...page.container.querySelectorAll('.report-builder-list>button')].find(b =>
        b.textContent.includes('Storage Report'),
      ),
    );
    assert.equal(page.container.querySelector('[aria-label="Report contents"]').value, 'storage');
    const form = page.container.querySelector('.report-build-form');
    await act(async () => form.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true })));
    const result = JSON.parse(page.container.querySelector('[role=dialog] pre').textContent);
    assert.equal(result.kind, 'storage');
    assert.equal(result.destinations.length, 1);
    assert.equal(result.destinations[0].used, 3 * GiB);
    assert.ok(result.archiveCoverage.scope.includes('node and period'));
    assert.equal(result.tasks, undefined);
    assert.ok(!calls.some(call => ['POST', 'PUT', 'DELETE'].includes(call.init?.method)));
  } finally {
    await page.close();
  }
});
test('Archive API errors remain explicit while task reports and source coverage remain usable', async () => {
  const page = await mounted('pages/BackupReports.tsx', { hours: '720', setHours() {} }, async p => {
    if (p === '/restore') throw Error('Archive service unavailable');
    return reportApi(p);
  });
  try {
    assert.ok(page.container.querySelector('[role=alert]').textContent.includes('Archive service unavailable'));
    const card = [...page.container.querySelectorAll('.report-stats>.card')].find(c =>
      c.textContent.includes('Known Archive Data'),
    );
    assert.ok(card.textContent.includes('Unknown'));
    await page.click(button(page.container, 'Report Coverage'));
    assert.ok(page.container.querySelector('.modal').textContent.includes('Archive service unavailable'));
  } finally {
    await page.close();
  }
});
test('Reports paginate and clamp results when outcome cards filter the table', async () => {
  const tasks = Array.from({ length: 15 }, (_, i) => ({
    upid: 'backup-' + i,
    node: 'n1',
    type: 'vzdump',
    id: 100 + i,
    status: i === 14 ? 'error' : 'OK',
    starttime: 1900000000 + i * 100,
    endtime: 1900000060 + i * 100,
  }));
  const page = await mounted('pages/BackupReports.tsx', { hours: '24', setHours() {} }, async p =>
    p.startsWith('/proxmox/tasks') ? { tasks, errors: [] } : reportApi(p),
  );
  try {
    assert.equal(page.container.querySelectorAll('.backup-report-table tbody tr').length, 6);
    await page.click(page.container.querySelector('[aria-label="Next reports page"]'));
    assert.ok(page.container.querySelector('.report-pagination').textContent.includes('2 / 3'));
    await page.click(page.container.querySelector('[aria-label="Inspect Failed"]'));
    assert.equal(page.container.querySelectorAll('.backup-report-table tbody tr').length, 1);
    assert.ok(page.container.querySelector('.report-pagination').textContent.includes('1 / 1'));
    assert.ok(page.container.querySelector('.report-details').textContent.includes('backup-14'));
  } finally {
    await page.close();
  }
});

test('resource cells and keyboard select while explicit actions inspect the correct resource', async () => {
  const stamp = new Date().toISOString();
  const alerts = ['first', 'second'].map(id => ({
    id,
    title: id,
    severity: 'warning',
    status: 'active',
    source: id,
    triggered: stamp,
  }));
  const resources = ['first', 'second'].map(id => ({
    id,
    name: id,
    node: id,
    provider: 'proxmox',
    size: 100,
    health: 'PASSED',
  }));
  const interfaces = ['first', 'second'].map(id => ({
    id,
    name: 'vmbr0',
    node: id,
    type: 'bridge',
    status: 'up',
    gateway: id === 'first' ? '192.0.2.1' : '192.0.2.2',
  }));
  const data = {
    nodes: resources.map(r => ({ ...r, node: r.id, status: 'online' })),
    guests: [],
    hosts: [],
    interfaces,
    resolvers: resources.map(r => ({
      node: r.node,
      search: 'local',
      dns1: r.id === 'first' ? '192.0.2.1' : '192.0.2.2',
    })),
    pools: resources.map(r => ({ ...r, type: 'dir', status: 'offline' })),
    resources,
    summary: {},
    snapshots: [],
    alerts: [],
    services: [],
    errors: [],
    history: [],
    content: [],
    logs: resources.map(r => ({
      id: r.id,
      time: stamp,
      user: r.name,
      resource: r.name,
      action: 'read',
      status: 'success',
      details: {},
    })),
  };
  for (const file of [
    'Storage',
    'StorageDisks',
    'NetworkDevices',
    'NetworkRouting',
    'NetworkDNS',
    'ProxmoxNetworks',
    'ActiveAlerts',
    'AlertHistory',
    'Audit',
  ]) {
    const details = [];
    const props =
      file === 'ProxmoxNetworks'
        ? { interfaceView: true }
        : ['ActiveAlerts', 'AlertHistory'].includes(file)
          ? { alerts, operator: true, onDetails: r => details.push(r.id), acknowledge() {}, onNotifications() {} }
          : {};
    const page = await mounted('pages/' + file + '.tsx', props, async p =>
      p === '/auth/me' ? { user: { role: 'owner' } } : p === '/docker/hosts' ? { hosts: [] } : data,
    );
    try {
      const rows = [...page.container.querySelectorAll('tbody .inspectable-row')];
      assert.equal(rows.length, 2, file);
      assert.equal(rows[0].tabIndex, 0, file);
      await page.click(rows[1].querySelectorAll('td')[1]);
      if (['ActiveAlerts', 'AlertHistory'].includes(file)) assert.deepEqual(details, [], file);
      assert.equal(rows[1].getAttribute('aria-selected'), 'true', file);
      assert.equal(rows[0].getAttribute('aria-selected'), 'false', file);
      await page.click(rows[1].lastElementChild.querySelector('button'));
      if (['ActiveAlerts', 'AlertHistory'].includes(file)) assert.deepEqual(details, ['second'], file);
      else assert.ok(rows[1].className.includes('selected'), file + ' action selects second row');
      await act(async () => {
        rows[0].dispatchEvent(
          new page.dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
        );
      });
      if (['ActiveAlerts', 'AlertHistory'].includes(file)) assert.deepEqual(details, ['second'], file);
      assert.equal(rows[0].getAttribute('aria-selected'), 'true', file);
      assert.equal(rows[1].getAttribute('aria-selected'), 'false', file);
      await page.click(rows[0].lastElementChild.querySelector('button'));
      if (['ActiveAlerts', 'AlertHistory'].includes(file)) assert.deepEqual(details, ['second', 'first'], file);
      else assert.ok(rows[0].className.includes('selected'), file + ' action selects first row');
      const actions = rows[0].lastElementChild.querySelectorAll('button');
      for (const action of actions) {
        assert.equal(action.textContent.trim(), '', file + ' action is icon only');
        assert.ok(action.getAttribute('aria-label'), file + ' action has accessible name');
        assert.ok(action.title, file + ' action has tooltip');
      }
    } finally {
      await page.close();
    }
  }
});

test('alert acknowledgement and history checkboxes do not bubble into row inspection', async () => {
  const alert = {
    id: 'fixture',
    title: 'Fixture',
    severity: 'warning',
    status: 'active',
    source: 'Host',
    triggered: new Date().toISOString(),
  };
  for (const file of ['ActiveAlerts', 'AlertHistory']) {
    const details = [],
      ack = [];
    const page = await mounted(
      'pages/' + file + '.tsx',
      {
        alerts: [alert],
        operator: true,
        onDetails: r => details.push(r.id),
        acknowledge: r => ack.push(r.id),
        onNotifications() {},
      },
      async () => ({}),
    );
    try {
      if (file === 'ActiveAlerts') {
        await page.click(page.container.querySelector('button[aria-label="Acknowledge alert fixture"] svg'));
        assert.deepEqual(ack, ['fixture']);
      }
      assert.deepEqual(details, []);
      const row = page.container.querySelector('tbody .inspectable-row');
      await act(async () =>
        row.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })),
      );
      assert.deepEqual(details, []);
      const inspect = row.lastElementChild.querySelector('button');
      await page.click(inspect.querySelector('svg'));
      assert.deepEqual(details, ['fixture']);
    } finally {
      await page.close();
    }
  }
});

test('storage power icons preserve the target without opening inspection', async () => {
  const writes = [];
  const page = await mounted('pages/Storage.tsx', {}, async (p, init) => {
    if (init?.method) {
      writes.push({ path: p, body: JSON.parse(init.body) });
      return {};
    }
    if (p === '/auth/me') return { user: { role: 'owner' } };
    if (p === '/storage?view=pools')
      return {
        pools: [
          { id: 'node/store', node: 'node', name: 'store', provider: 'proxmox', status: 'disabled', type: 'dir' },
        ],
        summary: {},
        errors: [],
      };
    return { tasks: [], history: [], content: [] };
  });
  try {
    const power = page.container.querySelector('button[aria-label="Enable store on node (all assigned nodes)"]');
    assert.equal(power.textContent.trim(), '');
    await page.click(power.querySelector('svg'));
    assert.deepEqual(writes, [{ path: '/proxmox/storage/store/enabled', body: { enabled: true } }]);
    assert.equal(page.container.querySelector('.storage-inline-inspect'), null);
    assert.equal(page.container.querySelector('[role=dialog]'), null);
  } finally {
    await page.close();
  }
});

const guestRepairData = {
  endpoint: 'https://pve.example:8006',
  user: 'iclusters@pve',
  tokenId: 'iclusters@pve!reader',
  trustedTls: true,
  connectionId: 'bound-connection',
  guests: [
    { id: '100', name: 'One', node: 'n1' },
    { id: '101', name: 'Two', node: 'n2' },
  ],
};
const repairField = async (page, label, value) => {
  const input = page.container.querySelector(`[aria-label="${label}"]`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(page.dom.window.HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new page.dom.window.Event('input', { bubbles: true }));
    input.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
  });
};
test('guest permission repair requires selected VMs, consent and credentials, clears passwords and closes after verified success', async () => {
  const writes = [];
  let repaired = 0,
    closed = 0;
  const page = await mounted(
    'components/GuestPermissionRepair.tsx',
    { onClose: () => closed++, onRepaired: () => repaired++ },
    async (p, init) => {
      if (init?.method === 'POST') {
        writes.push({ p, body: JSON.parse(init.body) });
        return { verified: true, vmids: ['100'], message: 'Guest access verified.' };
      }
      return guestRepairData;
    },
  );
  try {
    const apply = () => button(page.container, 'Apply & Verify Access');
    assert.equal(apply().disabled, true);
    assert.equal(page.container.querySelector('[aria-label="Allow discovery for One (100)"]').checked, false);
    await page.click(page.container.querySelector('[aria-label="Allow discovery for One (100)"]'));
    await repairField(page, 'Proxmox administrator password', 'temporary admin password');
    await page.click(page.container.querySelector('[aria-label="Approve selected guest permissions"]'));
    assert.equal(apply().disabled, false);
    await act(async () => {
      page.container
        .querySelector('form')
        .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0].body.vmids, ['100']);
    assert.equal(writes[0].body.connectionId, 'bound-connection');
    assert.equal(writes[0].body.password, 'temporary admin password');
    assert.equal(page.container.querySelector('[aria-label="Proxmox administrator password"]'), null);
    assert.equal(repaired, 0);
    assert.ok(page.container.textContent.includes('successfully verified for VM 100'));
    await act(async () => new Promise(r => setTimeout(r, 2100)));
    assert.equal(closed, 1);
    assert.equal(repaired, 1);
  } finally {
    await page.close();
  }
});
test('guest permission failure keeps the form open, clears secrets and requires fresh credentials to retry', async () => {
  let closed = 0,
    repaired = 0;
  const page = await mounted(
    'components/GuestPermissionRepair.tsx',
    { onClose: () => closed++, onRepaired: () => repaired++ },
    async (p, init) => {
      if (init?.method === 'POST') throw Error('Administrator permission denied');
      return guestRepairData;
    },
  );
  try {
    await page.click(page.container.querySelector('[aria-label="Allow discovery for One (100)"]'));
    await repairField(page, 'Proxmox administrator password', 'temporary password');
    await page.click(page.container.querySelector('[aria-label="Approve selected guest permissions"]'));
    await act(async () => {
      page.container
        .querySelector('form')
        .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    assert.ok(page.container.querySelector('[role=alert]').textContent.includes('permission denied'));
    assert.equal(page.container.querySelector('[aria-label="Proxmox administrator password"]').value, '');
    assert.equal(button(page.container, 'Apply & Verify Access').disabled, true);
    assert.equal(closed + repaired, 0);
  } finally {
    await page.close();
  }
});
test('guest repair honors self-signed connection mode and connection health opens the guided flow', async () => {
  const page = await mounted('components/GuestPermissionRepair.tsx', { onClose() {}, onRepaired() {} }, async () => ({
    ...guestRepairData,
    trustedTls: false,
  }));
  try {
    assert.equal(page.container.querySelector('[aria-label="Proxmox administrator password"]').disabled, false);
    assert.ok(page.container.textContent.includes('without verifying server identity'));
    assert.equal(button(page.container, 'Apply & Verify Access').disabled, true);
  } finally {
    await page.close();
  }
  const health = await mounted(
    'components/ConnectionHealthGuide.tsx',
    {
      row: {
        id: 'proxmox',
        name: 'Cluster',
        issues: [{ code: 'guest-permission', title: 'Guest access denied', detail: 'HTTP 403' }],
        manage: '/proxmox',
      },
      busy: false,
      onClose() {},
      onRecheck() {},
      onSetup() {},
    },
    async () => guestRepairData,
  );
  try {
    await health.click(button(health.container, 'Fix Guest Discovery Access'));
    assert.equal(health.container.querySelectorAll('[role=dialog]').length, 1);
    assert.ok(health.container.textContent.includes('Connected user: iclusters@pve'));
  } finally {
    await health.close();
  }
});

test('rechecking guest access removes successful VMs and restores VMs whose access was revoked', async () => {
  let verified = true;
  const page = await mounted('components/GuestPermissionRepair.tsx', { onClose() {}, onRepaired() {} }, async () => ({
    ...guestRepairData,
    totalCount: 2,
    verifiedCount: verified ? 1 : 0,
    guests: verified ? guestRepairData.guests.filter(g => g.id !== '100') : guestRepairData.guests,
  }));
  try {
    assert.equal(page.container.querySelector('[aria-label="Allow discovery for One (100)"]'), null);
    assert.ok(page.container.querySelector('[aria-label="Allow discovery for Two (101)"]'));
    assert.ok(page.container.textContent.includes('1 VM already has verified access'));
    verified = false;
    await page.click(button(page.container, 'Recheck VM Access'));
    assert.ok(page.container.querySelector('[aria-label="Allow discovery for One (100)"]'));
    verified = true;
    await page.click(button(page.container, 'Recheck VM Access'));
    assert.equal(page.container.querySelector('[aria-label="Allow discovery for One (100)"]'), null);
  } finally {
    await page.close();
  }
});
test('all verified VMs leave a complete message without asking for administrator credentials', async () => {
  const page = await mounted('components/GuestPermissionRepair.tsx', { onClose() {}, onRepaired() {} }, async () => ({
    ...guestRepairData,
    guests: [],
    verifiedCount: 2,
    totalCount: 2,
  }));
  try {
    assert.ok(
      page.container.textContent.includes('All visible VMs already have verified guest discovery permissions.'),
    );
    assert.equal(page.container.querySelector('[aria-label="Proxmox administrator password"]'), null);
    assert.equal(page.container.querySelectorAll('input[type=checkbox]').length, 0);
    assert.equal(button(page.container, 'Apply & Verify Access').disabled, true);
  } finally {
    await page.close();
  }
});
test('unverified repair results never hide pending VMs or display a success message', async () => {
  const page = await mounted(
    'components/GuestPermissionRepair.tsx',
    {
      onClose() {},
      onRepaired() {
        throw Error('Must not announce success');
      },
    },
    async (p, init) => (init?.method === 'POST' ? { verified: true, vmids: ['101'] } : guestRepairData),
  );
  try {
    await page.click(page.container.querySelector('[aria-label="Allow discovery for One (100)"]'));
    await repairField(page, 'Proxmox administrator password', 'temporary password');
    await page.click(page.container.querySelector('[aria-label="Approve selected guest permissions"]'));
    await act(async () => {
      page.container
        .querySelector('form')
        .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    assert.ok(page.container.querySelector('[role=alert]').textContent.includes('every selected VM'));
    assert.ok(page.container.querySelector('[aria-label="Allow discovery for One (100)"]'));
    assert.equal(page.container.querySelector('.connection-success'), null);
  } finally {
    await page.close();
  }
});
test('Overview directs guest access repairs to central Connections', async () => {
  const calls = [];
  const page = await mounted('pages/Overview.tsx', {}, async p => {
    calls.push(p);
    if (p === '/auth/me') return { user: { role: 'owner' } };
    if (p === '/backups') return { jobs: [], points: [], errors: [] };
    return {
      nodes: [],
      guests: [],
      services: [],
      hosts: [],
      metrics: [],
      alerts: [],
      resources: [],
      discoveryLimitations: ['VM 100: Proxmox HTTP 403'],
    };
  });
  try {
    assert.ok(page.container.querySelector('a[href="/settings?tab=Connections&section=setup"]'));
    assert.equal(button(page.container, 'Fix Guest Discovery Access'), undefined);
    assert.equal(page.container.querySelector('[role=dialog]'), null);
    assert.ok(!calls.includes('/connections/proxmox/guest-permissions'));
  } finally {
    await page.close();
  }
});

test('storage shows assigned host uses and hides registrations for unassigned nodes', async () => {
  const pools = [
    {
      id: 'node01/backup-ssd',
      node: 'node01',
      name: 'backup-ssd',
      provider: 'proxmox',
      status: 'online',
      type: 'dir',
      path: '/mnt/backup',
      content: 'backup',
      assignedNodes: ['node01'],
      scopeVerified: true,
    },
    {
      id: 'node02/backup-ssd',
      node: 'node02',
      name: 'backup-ssd',
      provider: 'proxmox',
      status: 'not-assigned',
      applicable: false,
      type: 'dir',
      path: '/mnt/backup',
      content: 'backup',
      assignedNodes: ['node01'],
      availabilityReason: 'Assigned to node01; not assigned to node02.',
    },
    {
      id: 'tn-pool',
      node: 'nas-vm',
      name: 'media-pool',
      provider: 'truenas',
      type: 'ZFS',
      status: 'ONLINE',
      location: 'TrueNAS pool media-pool',
    },
  ];
  const page = await mounted('pages/Storage.tsx', {}, async p =>
    p === '/auth/me'
      ? { user: { role: 'owner' } }
      : p === '/storage?view=pools'
        ? { pools, summary: { notAssigned: 1 }, providerInventory: { truenas: { configured: true } } }
        : { tasks: [], history: [], content: [] },
  );
  try {
    assert.equal(page.container.querySelectorAll('tbody tr').length, 2);
    assert.ok(!page.container.querySelector('tbody').textContent.includes('not assigned to node02'));
    const assigned = [...page.container.querySelectorAll('tbody tr')].find(row =>
      row.textContent.includes('backup-ssd'),
    );
    assert.match(assigned.textContent, /Supports: Backups/);
    assert.match(assigned.textContent, /node01/);
    const select = page.container.querySelector('[aria-label="Storage provider"]');
    await act(async () => {
      select.value = 'truenas';
      select.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(page.container.querySelectorAll('tbody tr').length, 1);
    assert.match(page.container.querySelector('tbody').textContent, /nas-vm/);
    assert.match(page.container.querySelector('tbody').textContent, /TrueNAS pool media-pool/);
  } finally {
    await page.close();
  }
});

test('alert details enable Resolve after acknowledgement and show the recorded manual resolution', async () => {
  let alert = { ...activeAlertFixture[0] },
    writes = [];
  const page = await mounted('pages/Alerts.tsx', {}, async (p, init) => {
    if (init?.method === 'POST') {
      writes.push(p);
      if (p.endsWith('/acknowledge')) alert = { ...alert, status: 'acknowledged', acknowledgedBy: 'operator' };
      else
        alert = {
          ...alert,
          status: 'resolved',
          resolution: 'manual',
          resolvedBy: 'operator',
          resolvedAt: new Date().toISOString(),
        };
      return { result: { status: alert.status } };
    }
    return p === '/alerts' ? { alerts: [alert], rules: [] } : activeAlertApi(p);
  });
  try {
    await page.click(page.container.querySelector('[aria-label="Details for alert critical"]'));
    assert.equal(button(page.container, 'Resolve').disabled, true);
    await page.click(button(page.container, 'Acknowledge'));
    assert.equal(button(page.container, 'Resolve').disabled, false);
    await page.click(button(page.container, 'Resolve'));
    assert.deepEqual(writes, ['/alerts/critical/acknowledge', '/alerts/critical/resolve']);
    assert.match(page.container.querySelector('.modal').textContent, /Manually resolved/);
    assert.match(page.container.querySelector('.modal').textContent, /operator/);
    assert.equal(page.container.querySelectorAll('.active-alert-table tbody tr').length, 0);
  } finally {
    await page.close();
  }
});

test('Monitoring does not degrade healthy endpoints for informational update notices', async () => {
  const data = monitoringRedesignFixture();
  data.nodes = data.nodes.map(n => ({ ...n, status: 'online' }));
  data.services = data.services.map(s => ({ ...s, status: 'reachable', error: null }));
  data.alerts = [{ id: 'update', title: 'Docker image update available', status: 'active', severity: 'info' }];
  const page = await mounted('pages/Monitoring.tsx', {}, monitoringRedesignApi(data));
  try {
    assert.equal(page.container.querySelector('.monitor-stat strong').textContent, 'Healthy');
    assert.match(page.container.querySelector('.monitor-stat').textContent, /endpoints responding/);
  } finally {
    await page.close();
  }
});
test('Monitoring reports attention when all Proxmox nodes are offline even if the API responds', async () => {
  const data = monitoringRedesignFixture();
  data.nodes = data.nodes.map(n => ({ ...n, status: 'offline' }));
  data.services = [{ provider: 'proxmox', status: 'reachable' }];
  data.alerts = [];
  const page = await mounted('pages/Monitoring.tsx', {}, monitoringRedesignApi(data));
  try {
    assert.equal(page.container.querySelector('.monitor-stat strong').textContent, 'Needs attention');
  } finally {
    await page.close();
  }
});
test('Monitoring labels pending collections as refreshing rather than a failed connection', async () => {
  const data = monitoringRedesignFixture();
  data.services = [{ id: 'docker-fleet', provider: 'docker', name: 'Docker collection', status: 'pending' }];
  data.alerts = [];
  const page = await mounted('pages/Monitoring.tsx', {}, monitoringRedesignApi(data));
  try {
    assert.equal(page.container.querySelector('.monitor-stat strong').textContent, 'Refreshing');
  } finally {
    await page.close();
  }
});

test('operational tools require a fresh connector and preserve unavailable measurements', async () => {
  const calls = [];
  const page = await mounted('components/OperationsHealth.tsx', {}, async (p, options) => {
    calls.push({ p, options });
    if (p === '/auth/me') return { user: { role: 'owner' } };
    if (p === '/operations/health')
      return { nodes: [{ id: 'node', name: 'node', status: 'update-required', version: 6 }] };
    return { routes: [] };
  });
  try {
    assert.match(page.container.textContent, /update-required/);
    assert.equal(button(page.container, 'Run Network Diagnostics').disabled, true);
    assert.equal(
      calls.some(c => c.options?.method === 'POST'),
      false,
    );
  } finally {
    await page.close();
  }
});
test('recovery tests never run automatically or allow verification without console evidence', async () => {
  const calls = [];
  const page = await mounted('components/RecoveryTests.tsx', {}, async (p, options) => {
    calls.push({ p, options });
    if (p === '/recovery-tests')
      return { tests: [{ id: 'r', node: 'n', vmid: 900, status: 'boot-requested', dataVerified: false }] };
    if (p === '/recovery-tests/r')
      return {
        test: { id: 'r', vmid: 900, status: 'boot-requested' },
        guestStatus: 'running',
        isolated: true,
        note: 'Inspect console',
      };
    return { points: [] };
  });
  try {
    assert.equal(
      calls.some(c => c.options?.method === 'POST'),
      false,
    );
    await page.click(button(page.container, 'View Verification'));
    assert.equal(button(page.container, 'Record Verified Recovery').disabled, true);
    assert.ok(button(page.container, 'Close'));
  } finally {
    await page.close();
  }
});

test('report refresh controls request every source used by their page without submitting provider writes', async () => {
  const cases = [
    ['pages/Storage.tsx', 'Refresh', ['/storage?view=pools', '/proxmox/tasks?hours=24']],
    ['pages/ProxmoxNetworks.tsx', 'Refresh', ['/proxmox/network', '/proxmox/network/fixture?timeframe=day']],
    ['pages/ProxmoxTasks.tsx', 'Refresh', ['/proxmox/tasks?hours=24', '/proxmox/tasks?hours=168']],
    ['pages/NetworkTraffic.tsx', 'Refresh', ['/proxmox/network', '/proxmox/network/fixture?timeframe=day']],
    ['pages/Users.tsx', 'Refresh', ['/users', '/auth/me']],
    ['pages/Schedules.tsx', 'Refresh', ['/schedules', '/proxmox/storage', '/proxmox', '/proxmox/tasks?hours=168']],
    ['pages/Retention.tsx', 'Refresh', ['/retention', '/restore']],
    ['pages/BackupDestinations.tsx', 'Refresh', ['/proxmox/storage']],
    ['pages/BackupReports.tsx', 'Refresh', ['/proxmox/tasks?hours=24', '/proxmox/storage', '/restore']],
    ['pages/ProxmoxTasks.tsx', 'Refresh', ['/proxmox/tasks?hours=24']],
    ['pages/NetworkDNS.tsx', 'Refresh', ['/network/dns']],
    ['pages/NetworkRouting.tsx', 'Refresh', ['/proxmox/network', '/proxmox']],
    ['pages/NetworkDevices.tsx', 'Refresh', ['/dashboard', '/docker/hosts']],
    ['pages/StorageShares.tsx', 'Refresh', ['/storage/shares']],
    ['pages/StorageSnapshots.tsx', 'Refresh', ['/storage/snapshots?refresh=1']],
    ['components/OperationsHealth.tsx', 'Refresh Readings', ['/operations/health', '/operations/performance']],
    ['components/RecoveryTests.tsx', 'Refresh Recovery Tests', ['/recovery-tests', '/restore']],
  ];
  for (const [file, label, expected] of cases) {
    const calls = [];
    const page = await mounted(file, { role: 'owner', hours: '24' }, async (p, options) => {
      calls.push({ p, options });
      if (p === '/auth/me') return { user: { role: 'owner' } };
      return {
        nodes:
          p === '/proxmox/storage'
            ? ['fixture']
            : [{ id: 'fixture', node: 'fixture', name: 'fixture', status: 'online' }],
        hosts: [],
        connections: [],
        users: [],
        vms: [],
        lxc: [],
        alerts: [],
        rules: [],
        interfaces: [],
        resolvers: [],
        tasks: [],
        points: [],
        snapshots: [],
        storage: [],
        disks: [],
        shares: [],
        datasets: [],
        tests: [],
        routes: [],
        services: [],
        resources: [],
        logs: [],
        providerInventory: {},
        coverage: { complete: true },
        archiveInventory: { complete: true },
        errors: [],
      };
    });
    try {
      const before = calls.length;
      const refreshButton =
        button(page.container, label) ||
        [...page.container.querySelectorAll('button')].find(
          b => /^Refresh/.test(b.textContent.trim()) || (b.getAttribute('aria-label') || '').startsWith('Refresh'),
        );
      assert.ok(refreshButton, file + ' must expose a refresh control');
      await page.click(refreshButton);
      for (const path of expected)
        assert.ok(
          calls.slice(before).some(c => c.p === path),
          file +
            ' must refresh ' +
            path +
            '; got ' +
            calls
              .slice(before)
              .map(c => c.p)
              .join(','),
        );
      assert.ok(
        calls.every(c => !c.options?.method || c.options.method === 'GET'),
        file + ' refresh must be read-only',
      );
    } finally {
      await page.close();
    }
  }
});
test('pending report indicator places its message after the circle and has an accessible status', async () => {
  const page = await mounted('components/ReportLoading.tsx', { message: 'Preparing report' }, async () => ({}));
  try {
    const status = page.container.querySelector('[role=status]');
    assert.ok(status.querySelector('.report-loading-circle[aria-hidden=true]'));
    assert.equal(status.lastElementChild.textContent, 'Preparing report');
    assert.equal(status.querySelector('.report-loading-circle').nextElementSibling, status.lastElementChild);
  } finally {
    await page.close();
  }
});

test('Proxmox preserves available-node summaries and refresh restores a recovered node', async () => {
  const GiB = 1024 ** 3;
  let returned = false;
  const inventory = () => ({
    resourceInventoryComplete: true,
    cluster: { name: 'Fixture' },
    clusterStatus: [{ type: 'cluster', quorate: returned ? 1 : 0 }],
    nodes: [
      { id: 'a', name: 'a', status: 'online', cpu: 25, cores: 8, memoryBytes: 4 * GiB, memoryTotal: 16 * GiB },
      {
        id: 'b',
        name: 'b',
        status: returned ? 'online' : 'offline',
        cpu: returned ? 50 : null,
        cores: returned ? 4 : null,
        memoryBytes: returned ? 2 * GiB : null,
        memoryTotal: returned ? 8 * GiB : null,
      },
    ],
    vms: [],
    lxc: [],
    errors: [],
    storage: [
      { id: 'a/local', node: 'a', name: 'local', status: 'online', used: 10 * GiB, capacity: 100 * GiB, usage: 10 },
      {
        id: 'b/local',
        node: 'b',
        name: 'local',
        status: returned ? 'online' : 'unknown',
        used: returned ? 20 * GiB : null,
        capacity: returned ? 200 * GiB : null,
      },
    ],
  });
  const page = await mounted('pages/Proxmox.tsx', {}, async p =>
    p.startsWith('/proxmox/tasks')
      ? { tasks: [] }
      : p.startsWith('/proxmox')
        ? inventory()
        : p === '/auth/me'
          ? { user: { role: 'owner' } }
          : {},
  );
  const usage = () => [...page.container.querySelectorAll('.pve-stat progress')].map(bar => [bar.value, bar.max]);
  try {
    assert.deepEqual(usage(), [
      [2, 8],
      [4 * GiB, 16 * GiB],
      [10 * GiB, 100 * GiB],
    ]);
    assert.match(page.container.textContent, /CPU in use/);
    assert.match(page.container.textContent, /1\/2 nodes online/);
    assert.match(page.container.querySelector('.pve-stats').textContent, /10.0 GiB/);
    assert.ok(page.container.querySelector('.distribution-summary-ring'));
    returned = true;
    await page.click(page.container.querySelector('[aria-label="Refresh Proxmox"]'));
    assert.match(page.container.textContent, /2\/2 nodes online/);
    assert.deepEqual(usage(), [
      [4, 12],
      [6 * GiB, 24 * GiB],
      [30 * GiB, 300 * GiB],
    ]);
    assert.doesNotMatch(page.container.querySelector('.pve-stats').textContent, /Available CPU/);
    assert.match(page.container.querySelector('.pve-stats').textContent, /30.0 GiB/);
    assert.match(page.container.querySelector('.pve-stats').textContent, /6.0 GiB/);
  } finally {
    await page.close();
  }
});

test('Storage and Datasets keep measured capacity cards when another node is unavailable', async () => {
  const GiB = 1024 ** 3;
  for (const file of ['Storage', 'StorageDatasets']) {
    let recovered = false;
    const page = await mounted(`pages/${file}.tsx`, { onTab() {} }, async p => {
      if (p === '/auth/me') return { user: { role: 'viewer' } };
      if (p === '/storage?view=pools' || p.startsWith('/storage/datasets'))
        return {
          pools: [],
          resources: [],
          summary: {
            complete: recovered,
            coverage: { complete: recovered, missingNodes: recovered ? [] : ['offline-node'] },
            pools: 1,
            online: 1,
            measured: 1,
            measuredCapacity: 100 * GiB,
            measuredUsed: 30 * GiB,
            measuredAvailable: 70 * GiB,
            capacity: recovered ? 200 * GiB : null,
            used: recovered ? 60 * GiB : null,
            available: recovered ? 140 * GiB : null,
            distribution: [],
          },
        };
      return {};
    });
    try {
      const cards = page.container.querySelector(file === 'Storage' ? '.storage-overview-stats' : '.dataset-stat-grid');
      assert.match(cards.textContent, /100.0 GiB/);
      assert.match(cards.textContent, /30.0 GiB/);
      assert.match(cards.textContent, /70.0 GiB/);
      assert.match(page.container.textContent, /offline-node/);
      recovered = true;
      await page.click([...page.container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Refresh'));
      assert.match(cards.textContent, /200.0 GiB/);
      assert.match(cards.textContent, /60.0 GiB/);
    } finally {
      await page.close();
    }
  }
});

test('VM and CT summaries preserve live guest measurements despite unavailable guest rows', async () => {
  const GiB = 1024 ** 3;
  for (const file of ['VirtualMachines', 'LxcContainers']) {
    const live = {
        id: '1',
        name: 'healthy-guest',
        node: 'a',
        status: 'running',
        memory: 2 * GiB,
        memoryTotal: 4 * GiB,
        disk: 10 * GiB,
        diskTotal: 100 * GiB,
        cpu: 10,
      },
      offline = {
        id: '2',
        name: 'unavailable-guest',
        node: 'b',
        nodeAvailable: false,
        status: 'unknown',
        memory: null,
        memoryTotal: null,
        disk: null,
        diskTotal: null,
      };
    const data = {
      resourceInventoryComplete: true,
      nodes: [
        { name: 'a', status: 'online' },
        { name: 'b', status: 'offline' },
      ],
      vms: [live, offline],
      lxc: [live, offline],
      storage: [],
      errors: ['b unavailable'],
    };
    const page = await mounted(`pages/${file}.tsx`, { data, refresh: async () => {} }, async () => ({}));
    try {
      const cards = page.container.querySelector('.vm-stats');
      assert.match(cards.textContent, /2.0 GiB/);
      assert.match(cards.textContent, /10.0 GiB/);
      assert.doesNotMatch(page.container.textContent, /guests measured/);
      assert.match(page.container.textContent, /healthy-guest/);
      assert.match(page.container.textContent, /unavailable-guest/);
    } finally {
      await page.close();
    }
  }
});

test('history cleanup button is admin-only and popup reviews an inclusive range for instant or scheduled clearing', async () => {
  for (const admin of [false, true]) {
    const page = await mounted('pages/AlertHistory.tsx', { alerts: [], onDetails() {}, admin }, async () => ({
      jobs: [],
    }));
    try {
      const clear = button(page.container, 'Clear History');
      assert.equal(!!clear, admin);
      if (admin) {
        await page.click(clear);
        assert.ok(page.container.querySelector('[role=dialog]'));
        assert.match(
          page.container.querySelector('[role=dialog]').textContent,
          /Active and acknowledged alerts are preserved/,
        );
        assert.ok(page.container.querySelector('[aria-label="Clear history from"]'));
      }
    } finally {
      await page.close();
    }
  }
  const calls = [];
  let refreshed = 0;
  const page = await mounted('components/ClearAlertHistory.tsx', { onCleared: () => refreshed++ }, async (p, init) => {
    calls.push({ p, init });
    if (p.endsWith('/preview')) return { count: 2 };
    if (p.endsWith('/clear')) return { result: { removed: 2 } };
    if (init?.method === 'POST') return { result: { id: 'job' } };
    return { jobs: [] };
  });
  try {
    const input = async (label, value) =>
      act(async () => {
        const element = page.container.querySelector(`[aria-label="${label}"]`);
        element.value = value;
        element.dispatchEvent(new page.dom.window.Event('input', { bubbles: true }));
      });
    await input('Clear history from', '2026-10-01');
    await input('Clear history to', '2026-10-02');
    const submit = async () =>
      act(async () => {
        page.container
          .querySelector('form')
          .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
        await new Promise(r => setTimeout(r, 0));
      });
    await submit();
    const clear = calls.find(c => c.p.endsWith('/clear'));
    assert.ok(clear);
    const range = JSON.parse(clear.init.body);
    assert.equal(new Date(range.from).getHours(), 0);
    assert.equal(new Date(range.to).getHours(), 23);
    assert.equal(new Date(range.to).getMilliseconds(), 999);
    assert.match(page.container.textContent, /2 resolved history records cleared/);
    await act(async () => {
      const mode = page.container.querySelector('select');
      mode.value = 'schedule';
      mode.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    });
    await input('History cleanup time', '2099-10-05T10:00');
    await submit();
    assert.ok(calls.some(c => c.p.endsWith('/cleanups') && c.init?.method === 'POST' && JSON.parse(c.init.body).runAt));
    assert.equal(refreshed, 2);
  } finally {
    await page.close();
  }
});

test('automatic connector updates require per-node opt-in and explain the one-time bootstrap', async () => {
  const calls = [];
  let enabled = false;
  const page = await mounted(
    'components/AutomaticConnectorUpdates.tsx',
    { node: { id: 'node-fixture', version: 8 } },
    async (p, init) => {
      calls.push({ p, init });
      if (init?.method === 'PUT') enabled = JSON.parse(init.body).enabled;
      return { enabled, state: 'waiting' };
    },
  );
  try {
    assert.match(page.container.textContent, /One manual connector update is required/);
    const enable = button(page.container, 'Enable automatic updates');
    assert.equal(enable.disabled, true);
    await page.click(page.container.querySelector('input[type=checkbox]'));
    assert.equal(enable.disabled, false);
    await page.click(enable);
    assert.equal(JSON.parse(calls.find(c => c.init?.method === 'PUT').init.body).confirm, true);
    assert.ok(calls.every(c => c.p.includes('/node-fixture/')));
    assert.ok(button(page.container, 'Disable automatic updates'));
    await page.click(button(page.container, 'Disable automatic updates'));
    assert.equal(enabled, false);
  } finally {
    await page.close();
  }
});

test('uniform distribution report keeps measured zeroes and clickable complete labels', async () => {
  let selected = false;
  const page = await mounted(
    'components/DistributionSummary.tsx',
    {
      items: [
        {
          id: 'a',
          name: 'Storage A',
          value: 10,
          color: '#168aff',
          onClick: () => {
            selected = true;
          },
        },
        { id: 'b', name: 'Storage B', value: 0, color: '#00cc8d' },
      ],
      total: '10 GiB',
      label: 'Total capacity',
      footer: 'Measured pools only.',
    },
    async () => ({}),
  );
  try {
    assert.equal(page.container.querySelectorAll('.distribution-summary-ring').length, 1);
    assert.equal(page.container.querySelectorAll('.distribution-summary-legend>div').length, 1);
    assert.ok(page.container.textContent.includes('0 (0%)'));
    assert.equal(page.container.querySelector('[role=img]').getAttribute('aria-label'), 'Total capacity: 10 GiB');
    await page.click(page.container.querySelector('[title="Storage A"]'));
    assert.equal(selected, true);
  } finally {
    await page.close();
  }
});
test('node disk card displays connector rates and explains unavailable history', async () => {
  const page = await mounted('pages/PerformanceReports.tsx', { onTab() {} }, async () => ({
    selected: { id: 'node:one', node: 'one', type: 'node' },
    sources: [],
    series: [{ time: 1000, cpu: 10 }],
    diskIO: {
      source: 'connector',
      series: [],
      current: { diskRead: 1048576, diskWrite: 2097152 },
      message: 'Proxmox node history does not include disk throughput.',
    },
  }));
  try {
    assert.ok(page.container.textContent.includes('3.00 MiB/s'));
    assert.ok(page.container.textContent.includes('Connector physical disk interval'));
    assert.ok(page.container.textContent.includes('Proxmox node history does not include disk throughput.'));
  } finally {
    await page.close();
  }
});

test('topology follows guest migration and node recovery without retaining the wrong branch', async () => {
  let data = {
    nodes: [
      { name: 'a', status: 'online' },
      { name: 'b', status: 'offline' },
    ],
    vms: [{ id: '1', name: 'Moving VM', node: 'a', status: 'running' }],
    lxc: [],
  };
  const page = await mounted('components/ClusterTopology.tsx', { data, loading: false }, async () => ({}));
  try {
    await page.click(page.container.querySelector('[aria-label="Inspect VM Moving VM on a"]'));
    data = {
      ...data,
      nodes: [
        { name: 'a', status: 'online' },
        { name: 'b', status: 'online' },
      ],
      vms: [{ id: '1', name: 'Moving VM', node: 'b', status: 'running' }],
    };
    await page.render({ data, loading: false });
    assert.equal(page.container.querySelector('[aria-label="Inspect VM Moving VM on a"]'), null);
    assert.ok(page.container.querySelector('[aria-label="Inspect VM Moving VM on b"]'));
    assert.ok(page.container.querySelector('.modal').textContent.includes('no longer'));
    await page.render({ data, loading: false, error: 'Connection unavailable' });
    assert.ok(page.container.querySelector('[aria-label="Inspect VM Moving VM on b"]').textContent.includes('unknown'));
    assert.ok(page.container.querySelector('[aria-label="Inspect node b"]').textContent.includes('unconfirmed'));
  } finally {
    await page.close();
  }
});

test('topology search retains the matching parent and discovers an additional connected node', async () => {
  const data = {
    nodes: [{ name: 'a', status: 'online' }],
    vms: [
      { id: '1', name: 'API service', node: 'a', status: 'running' },
      { id: '2', name: 'Other VM', node: 'a', status: 'running' },
    ],
    lxc: [],
  };
  const page = await mounted('components/ClusterTopology.tsx', { data, loading: false }, async () => ({}));
  try {
    const field = page.container.querySelector('[aria-label="Search topology"]');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(page.dom.window.HTMLInputElement.prototype, 'value').set;
      setter.call(field, 'API service');
      field.dispatchEvent(new page.dom.window.Event('input', { bubbles: true }));
    });
    assert.equal(page.container.querySelectorAll('.cluster-topology-guest').length, 1);
    assert.ok(page.container.querySelector('[aria-label="Inspect node a"]'));
    await act(async () => {
      field.value = '';
      field.dispatchEvent(new page.dom.window.Event('input', { bubbles: true }));
    });
    await page.render({
      data: {
        ...data,
        nodes: [...data.nodes, { name: 'b', status: 'online' }],
        lxc: [{ id: '130', node: 'b', name: 'New CT', status: 'running' }],
      },
      loading: false,
    });
    assert.ok(page.container.querySelector('[aria-label="Inspect CT New CT on b"]'));
    await page.click(page.container.querySelector('[aria-label="Zoom in topology"]'));
    assert.equal(page.container.querySelector('.cluster-topology-canvas').style.zoom, '1.1');
    assert.equal(page.container.querySelector('[aria-label="Reset topology zoom"]'), null);
    await page.click(page.container.querySelector('[aria-label="Zoom out topology"]'));
    assert.equal(page.container.querySelector('.cluster-topology-canvas').style.zoom, '1');
  } finally {
    await page.close();
  }
});
test('topology shows runtime guest host IPs on cards and details but masks unavailable parent readings', async () => {
  const data = {
    nodes: [{ name: 'one', status: 'online' }],
    nodeCoverage: [{ node: 'one', readings: ['status'] }],
    vms: [
      {
        id: '100',
        name: 'app',
        node: 'one',
        status: 'running',
        addresses: ['192.0.2.100', '2001:db8::100'],
        addressSource: 'QEMU guest agent',
        addressStatus: 'reported',
      },
    ],
    lxc: [{ id: '130', name: 'cache', node: 'one', status: 'running', addresses: [], addressStatus: 'unavailable' }],
  };
  const page = await mounted('components/ClusterTopology.tsx', { data, loading: false }, async () => ({}));
  try {
    assert.ok(page.container.querySelector('[aria-label="Inspect VM app on one"]').textContent.includes('192.0.2.100'));
    assert.ok(
      page.container.querySelector('[aria-label="Inspect CT cache on one"]').textContent.includes('IP unavailable'),
    );
    await page.click(page.container.querySelector('[aria-label="Inspect VM app on one"]'));
    assert.ok(!page.container.querySelector('.modal').textContent.includes('2001:db8::100'));
    assert.ok(page.container.querySelector('.modal').textContent.includes('192.0.2.100'));
    await page.render({ data: { ...data, nodeCoverage: [{ node: 'one', readings: [] }] }, loading: false });
    assert.ok(
      page.container
        .querySelector('[aria-label="Inspect node one"]')
        .textContent.includes('Proxmox connection unconfirmed'),
    );
    assert.ok(!page.container.querySelector('.modal').textContent.includes('192.0.2.100'));
  } finally {
    await page.close();
  }
});

test('Monitoring refresh continues independent reads when forced provider collection fails', async () => {
  const calls = [];
  const page = await mounted('pages/Monitoring.tsx', {}, async (p, options) => {
    calls.push({ p, options });
    if (p === '/monitoring?refresh=1') throw Error('Provider collection unavailable');
    if (p === '/auth/me') return { user: { role: 'owner' } };
    return {
      nodes: [],
      vms: [],
      lxc: [],
      services: [],
      metrics: [],
      alerts: [],
      containers: [],
      logs: [],
      resources: [],
    };
  });
  try {
    const before = calls.length;
    await page.click(page.container.querySelector('[aria-label="Refresh monitoring"]'));
    const reads = calls.slice(before);
    for (const path of ['/dashboard', '/monitoring', '/audit'])
      assert.ok(
        reads.some(c => c.p === path),
        path + ' must still refresh',
      );
    assert.match(page.container.textContent, /Provider collection unavailable/);
    assert.doesNotMatch(page.container.textContent, /Hardware temperatures|Temperature sensors|°C/);
    assert.ok(
      !reads.some(c => c.p === '/operations/health'),
      'Removed overview temperature panel must not fetch hardware reports',
    );
    assert.ok(reads.every(c => !c.options?.method || c.options.method === 'GET'));
  } finally {
    await page.close();
  }
});
test('empty Traffic Analysis can retry discovery without another page or reload', async () => {
  let populated = false;
  const calls = [];
  const page = await mounted('pages/NetworkTraffic.tsx', {}, async p => {
    calls.push(p);
    return p === '/proxmox/network'
      ? { nodes: populated ? [{ node: 'one', status: 'online' }] : [], interfaces: [] }
      : { history: [] };
  });
  try {
    populated = true;
    await page.click(button(page.container, 'Refresh Traffic Sources'));
    assert.ok(calls.some(p => p.startsWith('/proxmox/network/one?')));
    assert.ok(page.container.querySelector('[aria-label="Traffic node"]'));
  } finally {
    await page.close();
  }
});

test('task Refresh reloads completed details, logs and the separate chart history', async () => {
  let version = 'first';
  const calls = [],
    task = { upid: 'UPID:a:fixture', node: 'a', type: 'qmstart', id: '1', status: 'OK', starttime: 100, endtime: 110 };
  const page = await mounted('pages/ProxmoxTasks.tsx', { role: 'viewer', hours: '24' }, async p => {
    calls.push(p);
    if (p.startsWith('/proxmox/tasks')) return { tasks: [task], nodes: [{ node: 'a' }] };
    if (p.includes('/log')) return { logs: [{ n: 1, t: version }] };
    return { status: 'stopped', exitstatus: 'OK' };
  });
  try {
    await page.click(page.container.querySelector('.task-table tbody button'));
    assert.match(page.container.querySelector('.task-log').textContent, /first/);
    version = 'updated log';
    const before = calls.length;
    await page.click(button(page.container, 'Refresh'));
    assert.match(page.container.querySelector('.task-log').textContent, /updated log/);
    for (const path of [
      '/proxmox/tasks?hours=24',
      '/proxmox/tasks?hours=168',
      '/tasks/a/UPID%3Aa%3Afixture',
      '/tasks/a/UPID%3Aa%3Afixture/log?start=0',
    ])
      assert.ok(calls.slice(before).includes(path), path);
    version = 'parent refresh log';
    await act(async () => {
      const detail = { prefixes: ['/proxmox'], requests: [] };
      window.dispatchEvent(new CustomEvent('iclusters-resource-refresh', { detail }));
      await Promise.all(detail.requests);
    });
    assert.match(page.container.querySelector('.task-log').textContent, /parent refresh log/);
  } finally {
    await page.close();
  }
});
test('storage Refresh updates the displayed pool history and task feed with inventory', async () => {
  const calls = [],
    pool = {
      id: 'a/local',
      provider: 'proxmox',
      name: 'local',
      node: 'a',
      type: 'dir',
      status: 'online',
      capacity: 100,
      used: 20,
      available: 80,
    };
  let content = 'first-content';
  const page = await mounted('pages/Storage.tsx', {}, async p => {
    calls.push(p);
    if (p === '/auth/me') return { user: { role: 'viewer' } };
    if (p.startsWith('/storage?')) return { pools: [pool], summary: { capacity: 100, used: 20, available: 80 } };
    if (p.startsWith('/proxmox/storage/')) return { history: [], content: [{ volid: content, size: 1 }] };
    return { tasks: [] };
  });
  try {
    content = 'updated-content';
    const before = calls.length;
    await page.click(button(page.container, 'Refresh'));
    assert.ok(calls.slice(before).includes('/proxmox/storage/a/local?timeframe=day'));
    assert.ok(calls.slice(before).includes('/proxmox/tasks?hours=24'));
    assert.ok(page.container.textContent.includes('updated-content'));
  } finally {
    await page.close();
  }
});
test('account Refresh reloads the open activity panel while preserving the selected account', async () => {
  const calls = [],
    user = { id: 'u1', username: 'example', name: 'Example', role: 'viewer', status: 'active' };
  let action = 'before';
  const page = await mounted('pages/Users.tsx', {}, async path => {
    calls.push(path);
    if (path === '/auth/me') return { user: { id: 'owner', role: 'owner' } };
    if (path === '/users') return { users: [user] };
    if (path.startsWith('/audit?accountId=u1&'))
      return {
        logs: [
          {
            id: 'a1',
            group: 'infrastructure',
            time: new Date().toISOString(),
            action,
            resource: 'fixture',
            status: 'success',
          },
        ],
        logins: [],
        summary: Object.fromEntries(
          ['total', 'signin', 'security', 'infrastructure'].map(key => [key, { current: 0, previous: 0 }]),
        ),
      };
    return {};
  });
  try {
    await page.click(page.container.querySelector('[aria-label="View account for Example"]'));
    await page.click(button(page.container, 'Activity'));
    assert.match(page.container.querySelector('.activity-recent').textContent, /before/);
    action = 'after';
    const before = calls.length;
    await page.click(button(page.container, 'Refresh'));
    assert.ok(calls.slice(before).some(p => p.startsWith('/audit?accountId=u1&')));
    assert.match(page.container.querySelector('.activity-recent').textContent, /after/);
  } finally {
    await page.close();
  }
});

test('workspace refresh includes the independently loaded Docker Events report', async () => {
  const calls = [];
  const page = await mounted('pages/Docker.tsx', {}, async p => {
    calls.push(p);
    return p === '/auth/me'
      ? { user: { role: 'viewer' } }
      : p === '/docker/hosts'
        ? { hosts: [], directEnabled: true }
        : p.startsWith('/docker/events')
          ? { events: [], since: 1, until: 2 }
          : { host: { hostname: 'fixture' }, containers: [], images: [], networks: [], volumes: [], stacks: [] };
  });
  try {
    await page.click(button(page.container, 'Events'));
    const before = calls.length;
    await act(async () => {
      const detail = { prefixes: ['/docker'], requests: [] };
      window.dispatchEvent(new CustomEvent('iclusters-resource-refresh', { detail }));
      await Promise.all(detail.requests);
    });
    assert.ok(calls.slice(before).includes('/docker'));
    assert.ok(calls.slice(before).includes('/docker/events?hours=24'));
  } finally {
    await page.close();
  }
});

test('node list rows select and Details opens a focused dialog', async () => {
  const data = {
    nodes: [
      { name: 'alpha', ip: '192.0.2.10', status: 'online' },
      { name: 'beta', ip: '192.0.2.11', status: 'online' },
    ],
    vms: [],
    lxc: [],
    storage: [],
    nodeServices: [{ id: 'beta-cron', node: 'beta', name: 'cron', status: 'running' }],
  };
  const page = await mounted(
    'pages/ClusterNodes.tsx',
    { data, metrics: [], tasks: [], network: {}, hours: '24', role: 'viewer', refresh: async () => {} },
    async p => ({ node: p.includes('beta') ? 'beta' : 'alpha', errors: [] }),
  );
  try {
    await page.click(page.container.querySelector('[aria-label="List view"]'));
    const beta = page.container.querySelector('[aria-label="Inspect node beta"]');
    await page.click(beta.querySelectorAll('td')[1]);
    assert.equal(beta.getAttribute('aria-selected'), 'true');
    assert.doesNotMatch(page.container.querySelector('[data-location]').getAttribute('data-location'), /node=beta/);
    await page.click(beta.querySelector('.row-content-name'));
    assert.equal(beta.firstElementChild.querySelectorAll('button').length, 0);
    await page.click(page.container.querySelector('[aria-label="Details for beta"]'));
    assert.match(page.container.querySelector('[data-location]').getAttribute('data-location'), /node=beta/);
    assert.ok(page.container.querySelector('[role=dialog]').contains(page.dom.window.document.activeElement));
    await page.click(page.container.querySelector('[aria-label="Close dialog"]'));
    await page.click(page.container.querySelector('[aria-label="Details for alpha"]'));
    assert.ok(page.container.querySelector('[role=dialog]').textContent.includes('Node details for alpha'));
    await page.click(page.container.querySelector('[aria-label="Close dialog"]'));
    await page.click(page.container.querySelector('.node-service-pills button'));
    assert.match(page.container.querySelector('[data-location]').getAttribute('data-location'), /nodeTab=Services/);
    assert.ok(page.container.querySelector('[role=dialog]').textContent.includes('Node details for beta'));
  } finally {
    await page.close();
  }
});
test('VM details group guest-agent failures and explain separate permission failures', async () => {
  const data = {
    vms: [{ id: '201', name: 'Storage VM', node: 'one', status: 'running' }],
    nodes: [{ name: 'one' }],
    lxc: [],
    storage: [],
  };
  const errors = [
    'os: Proxmox HTTP 500: No QEMU guest agent configured',
    'interfaces: Proxmox HTTP 500: No QEMU guest agent configured',
    'snapshots: Proxmox HTTP 403: permission denied',
  ];
  const page = await mounted(
    'pages/VirtualMachines.tsx',
    { data, role: 'viewer', refresh: async () => {} },
    async () => ({ config: { agent: 0 }, status: { status: 'running' }, history: [], errors }),
  );
  try {
    await page.click(button(page.container, 'Details'));
    const notice = page.container.querySelector('.vm-detail .permission-help');
    assert.equal(notice.querySelectorAll('p').length, 2);
    assert.match(notice.textContent, /Guest OS \/ IP address/);
    assert.match(notice.textContent, /Enable QEMU Guest Agent/);
    assert.match(notice.textContent, /Snapshots.*access to this VM/);
    assert.doesNotMatch(notice.textContent, /HTTP|500|403/);
  } finally {
    await page.close();
  }
});
test('Proxmox overview node identity opens the selected node overview', async () => {
  const data = {
    resourceInventoryComplete: true,
    nodes: [{ name: 'alpha', ip: '192.0.2.10', status: 'online' }],
    vms: [],
    lxc: [],
    storage: [],
    errors: [],
  };
  const page = await mounted('pages/Proxmox.tsx', {}, async p =>
    p === '/auth/me'
      ? { user: { role: 'viewer' } }
      : p.includes('/tasks')
        ? { tasks: [] }
        : p.includes('/details')
          ? { node: 'alpha' }
          : p === '/proxmox'
            ? data
            : {},
  );
  try {
    const card = page.container.querySelector('article[aria-label="alpha"]');
    assert.equal(card.querySelector('footer'), null);
    await page.click(button(card, 'alpha'));
    const url = page.container.querySelector('[data-location]').getAttribute('data-location');
    assert.match(url, /tab=Overview/);
    assert.match(url, /node=alpha/);
    assert.match(url, /nodeTab=Overview/);
    assert.ok(page.container.querySelector('[role=dialog]').textContent.includes('Node details for alpha'));
  } finally {
    await page.close();
  }
});

test('alert rule content is readable by viewers and management buttons remain independent', async () => {
  const writes = [],
    props = { rules: ruleRedesignFixture, alerts: [], admin: false, refresh: async () => {}, onHistory() {} };
  const page = await mounted('pages/AlertRules.tsx', props, async (p, init) => {
    if (init?.method) writes.push(p);
    return {};
  });
  try {
    const row = page.container.querySelector('[aria-label="Alert rule CPU high"]');
    await page.click(row.querySelectorAll('td')[3]);
    assert.equal(page.container.querySelector('.modal'), null);
    assert.equal(row.getAttribute('aria-selected'), 'true');
    await page.click(page.container.querySelector('[aria-label="View rule rule-cpu"]'));
    assert.match(page.container.querySelector('.modal').textContent, /CPU high/);
    assert.match(page.container.querySelector('.modal').textContent, /80%/);
    assert.equal(page.container.querySelector('[aria-label="Edit rule rule-cpu"]').disabled, true);
    await page.click(page.container.querySelector('[aria-label="Close dialog"]'));
    await page.click(page.container.querySelector('[aria-label="View rule rule-storage"]'));
    assert.match(page.container.querySelector('.modal').textContent, /Storage high/);
    assert.deepEqual(writes, []);
  } finally {
    await page.close();
  }
});

test('backup schedules, retention and destinations select content without submitting operations', async () => {
  for (const [file, api] of [
    ['Schedules', scheduleApi],
    ['Retention', retentionApi],
    ['BackupDestinations', destinationApi],
  ]) {
    const writes = [],
      page = await mounted('pages/' + file + '.tsx', {}, async (p, init) => {
        if (init?.method) writes.push(p);
        return api(p, init);
      });
    try {
      const rows = [...page.container.querySelectorAll('tbody .inspectable-row')];
      assert.ok(rows.length > 1, file);
      const row = rows.at(-1);
      await page.click(row.querySelectorAll('td')[2]);
      assert.ok(row.classList.contains('selected'), file + ' content selects its own record');
      await act(async () =>
        rows[0].dispatchEvent(
          new page.dom.window.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }),
        ),
      );
      assert.ok(rows[0].classList.contains('selected'), file + ' keyboard selects its own record');
      assert.deepEqual(writes, [], file + ' inspection must not run, edit or delete anything');
    } finally {
      await page.close();
    }
  }
});

test('selection is exclusive within a table, independent across tables, and actionless rows open directly', async () => {
  const source = fs.mkdtempSync(path.join(rootPath, 'src', 'audit-selection-'));
  fs.writeFileSync(
    path.join(source, 'index.tsx'),
    `import React from 'react';import {SelectionBody,InspectableRow} from '../components/TableActions';export default function Probe({inspect,action}){return <>{['first','second'].map(table=><table key={table} aria-label={table}><SelectionBody>{['alpha','beta'].map(name=><InspectableRow key={name} aria-label={table+' '+name} onInspect={()=>inspect(table+' '+name)}><td><button className="resource-name-action" onClick={()=>inspect(name)}>{name}</button><label><input type="checkbox"/>Keep</label></td><td>running</td><td>{table==='first'?<button aria-label={'View '+name} disabled={name==='beta'} onClick={()=>action(name)}>View</button>:'No actions'}</td></InspectableRow>)}</SelectionBody></table>)}</>}`,
  );
  const inspections = [],
    actions = [],
    page = await mounted(
      path.relative(path.join(rootPath, 'src'), path.join(source, 'index.tsx')),
      { inspect: x => inspections.push(x), action: x => actions.push(x) },
      async () => ({}),
    );
  try {
    const first = page.container.querySelector('table[aria-label=first]'),
      second = page.container.querySelector('table[aria-label=second]'),
      [a, b] = first.querySelectorAll('tbody tr'),
      other = second.querySelector('tbody tr');
    await page.click(a.querySelector('td'));
    await page.click(b.querySelector('td'));
    assert.equal(a.getAttribute('aria-selected'), 'false');
    assert.equal(b.getAttribute('aria-selected'), 'true');
    assert.deepEqual(inspections, []);
    assert.deepEqual(actions, []);
    assert.equal(first.querySelectorAll('td:first-child button').length, 0);
    await page.click(b.querySelector('input'));
    assert.deepEqual(inspections, []);
    await page.click(b.querySelector('td:last-child button'));
    assert.deepEqual(actions, []);
    assert.deepEqual(inspections, []);
    await page.click(a.querySelector('td:last-child button'));
    assert.deepEqual(actions, ['alpha']);
    assert.deepEqual(inspections, []);
    assert.equal(a.getAttribute('aria-selected'), 'true');
    assert.equal(b.getAttribute('aria-selected'), 'false');
    await page.click(other.querySelector('td'));
    assert.deepEqual(inspections, ['second alpha']);
    assert.equal(other.getAttribute('aria-selected'), 'true');
    assert.equal(a.getAttribute('aria-selected'), 'true');
    await act(async () =>
      other.dispatchEvent(
        new page.dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      ),
    );
    assert.deepEqual(inspections, ['second alpha', 'second alpha']);
  } finally {
    await page.close();
    fs.rmSync(source, { recursive: true, force: true });
  }
});

test('Monitoring places its summary before navigation and keeps diagnostics restricted', async () => {
  for (const role of ['owner', 'viewer']) {
    const page = await mounted('pages/Monitoring.tsx', {}, monitoringRedesignApi(monitoringRedesignFixture(), role));
    try {
      const actions = page.container.querySelector('.monitoring-actions');
      assert.ok(actions);
      const tabs = page.container.querySelector('nav[aria-label="Monitoring"]'),
        summary = page.container.querySelector('.monitor-stats');
      assert.ok(actions.compareDocumentPosition(summary) & 4);
      assert.ok(summary.compareDocumentPosition(tabs) & 4);
      assert.equal(tabs.querySelectorAll('a').length, 5);
      assert.doesNotMatch(tabs.textContent, /Provider Jobs|Hardware & Diagnostics/);
      assert.ok([...tabs.querySelectorAll('a')].some(a => a.textContent === 'Temperatures'));
      assert.ok(button(actions, 'Customize'));
      assert.ok(actions.querySelector('[aria-label="Refresh monitoring"]'));
      assert.equal(page.container.querySelector('.page-header>div:first-child a'), null);
    } finally {
      await page.close();
    }
  }
});
test('Collapsed navigation retains accessible names and hover labels', async () => {
  const page = await mounted('components/Layout.tsx', {}, async () => ({ user: { role: 'owner' } }), false);
  try {
    assert.ok(page.container.querySelector('.sidebar.collapsed'));
    const links = [...page.container.querySelectorAll('nav[aria-label="Pages"] a')];
    assert.ok(links.length >= 10);
    for (const link of links) {
      assert.ok(link.getAttribute('aria-label')?.trim());
      assert.equal(link.title, link.getAttribute('aria-label'));
    }
  } finally {
    await page.close();
  }
});
test('About identifies the source release and links its verification to the recorded run', async () => {
  const page = await mounted(
    'components/AboutSettings.tsx',
    {
      data: {
        system: { version: '1.0.0', revision: 'abcdef123456', updatePinned: true, updateChannel: 'development' },
      },
      owner: false,
      search: '',
    },
    async () => ({}),
  );
  try {
    assert.ok(page.container.textContent.includes('Release channelSource release'));
    assert.ok(page.container.textContent.includes('Update sourcePinned revision'));
    const evidence = page.container.querySelector(
      'a[href="https://github.com/theadekola/i-clusters/commit/abcdef123456/checks"]',
    );
    assert.match(evidence.textContent, /Installed revision checks/);
    assert.match(evidence.textContent, /abcdef123456/);
    assert.ok(page.container.textContent.includes('Not embedded in this build'));
    await page.render({ data: { system: { version: '1.0.0' } }, owner: false, search: '' });
    assert.ok(page.container.textContent.includes('Release channelNot reported'));
    assert.ok(page.container.textContent.includes('Update sourceNot reported'));
    assert.ok(
      page.container
        .querySelector('a[href="https://github.com/theadekola/i-clusters/actions/workflows/checks.yml"]')
        ?.textContent.includes('Release verification history'),
    );
    assert.equal(page.container.querySelector('a[href*="/commit/"]'), null);
  } finally {
    await page.close();
  }
});

for (const mode of ['shell', 'sftp']) {
  test(mode + ' refreshes the host list automatically', async () => {
    let reads = 0;
    const page = await mounted('pages/Shell.tsx', { mode }, async (path, options) => {
      assert.equal(options?.method ?? 'GET', 'GET');
      if (path !== '/proxmox') return {};
      reads++;
      return { nodes: [{ name: reads === 1 ? 'first-host' : 'updated-host' }], refreshing: reads === 1 };
    });
    try {
      assert.ok(button(page.container, 'Refresh Hosts') === undefined);
      assert.match(page.container.textContent, /first-host/);
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 1200));
      });
      assert.match(page.container.textContent, /updated-host/);
      assert.doesNotMatch(page.container.textContent, /first-host/);
    } finally {
      await page.close();
    }
  });
}

test('host picker retains the active filter, search and layout when guest status changes', async () => {
  let status = 'stopped';
  const api = async path =>
    path === '/proxmox'
      ? { nodes: [{ name: 'node01' }], vms: [{ vmid: 101, node: 'node01', name: 'Jellyfin', status }] }
      : {};
  const page = await mounted('pages/Shell.tsx', {}, api);
  try {
    const select = page.container.querySelector('[aria-label="Shell host type"]');
    const search = page.container.querySelector('[aria-label="Search shell hosts"]');
    await act(async () => {
      select.value = 'Virtual Machines';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await repairField(page, 'Search shell hosts', 'Jelly');
    await page.click(page.container.querySelector('[aria-label="Grid view"]'));
    const connect = page.container.querySelector('[aria-label="Connect to Jellyfin"]');
    const row = connect.closest('.shell-host');
    assert.equal(row.querySelector('.host-status').textContent.trim(), 'stopped');
    status = 'running';
    await act(async () => {
      window.dispatchEvent(new Event('iclusters-settings'));
      await Promise.resolve();
    });
    assert.equal(page.container.querySelector('[aria-label="Connect to Jellyfin"]'), connect);
    assert.equal(row.querySelector('.host-status').textContent.trim(), 'running');
    assert.equal(select.value, 'Virtual Machines');
    assert.equal(search.value, 'Jelly');
    assert.equal(page.container.querySelector('[aria-label="Grid view"]').getAttribute('aria-pressed'), 'true');
  } finally {
    await page.close();
  }
});

test('VMs show measured filesystem usage on desktop and omit allocation labels across layouts', async () => {
  const GiB = 1024 ** 3;
  const vm = {
    id: '100',
    node: 'n',
    name: 'fixture',
    status: 'running',
    diskCapacity: 120 * GiB,
    attachedDisks: [{ kind: 'managed', size: 120 * GiB }],
  };
  const data = {
    nodes: [{ name: 'n' }],
    vms: [
      { ...vm, disk: 20 * GiB, diskTotal: 80 * GiB, diskPercent: 25 },
      { ...vm, id: '101', name: 'no-agent' },
    ],
  };
  const page = await mounted(
    'pages/VirtualMachines.tsx',
    { data, role: 'viewer', refresh: async () => {} },
    async () => ({ config: {}, errors: ['os: No QEMU guest agent configured'] }),
  );
  try {
    assert.match(page.container.querySelector('.vm-stats').textContent, /Disk Usage20\.0 GiBof 80\.0 GiB/);
    await page.click(page.container.querySelector('[aria-label="List view"]'));
    assert.match(page.container.querySelector('.vm-table').textContent, /20\.0 GiB used · 60\.0 GiB free/);
    assert.match(page.container.querySelector('.vm-table').textContent, /Usage unavailable/);
    await page.click(page.container.querySelector('.vm-table td:last-child button'));
    assert.match(
      page.container.querySelector('.vm-resource-cards').textContent,
      /Disk25%20\.0 GiB used · 60\.0 GiB free/,
    );
    assert.doesNotMatch(page.container.textContent, /120\.0 GiB|attached disk capacity/i);
    await page.click(page.container.querySelector('[aria-label="Close dialog"]'));
    await page.click(
      [...page.container.querySelectorAll('.mobile-guest-row')]
        .find(row => row.textContent.includes('no-agent'))
        .querySelector('button'),
    );
    const diskReading = page.container.querySelector('.vm-resource-cards [title="Guest usage unavailable"]');
    assert.equal(diskReading.textContent, 'Not reported');
    assert.equal(diskReading.closest('div').querySelector('strong').textContent, 'N/A');
    assert.match(page.container.querySelector('.vm-summary-facts').textContent, /QEMU AgentDisabled/);
    await page.click(page.container.querySelector('[aria-label="Close dialog"]'));
    await page.click(page.container.querySelector('[aria-label="Grid view"]'));
    assert.ok(page.container.querySelector('.pve-resource-grid'));
    assert.doesNotMatch(page.container.textContent, /120\.0 GiB|attached disk capacity/i);
  } finally {
    await page.close();
  }
});

test('the volumes view lists a direct host attachment and its known size without inventing usage or pool membership', async () => {
  const host = {
    id: 'host-disk',
    node: 'n',
    vmid: '100',
    resourceId: '/dev/fixture',
    name: '/dev/fixture',
    disk: 'scsi1',
    type: 'VM host disk',
    provider: 'proxmox',
    pool: null,
    size: 1024 ** 4,
    used: null,
    available: null,
    editable: false,
    status: 'Attached',
  };
  const page = await mounted('pages/StorageDatasets.tsx', { onTab() {} }, async p =>
    p === '/auth/me' ? { user: { role: 'owner' } } : { resources: [host], errors: [], summary: {} },
  );
  try {
    const row = page.container.querySelector('[aria-label="Select /dev/fixture"]');
    assert.match(row.textContent, /100 · scsi1/);
    assert.match(row.textContent, /Host attachmentsVM host disk1\.0 TiBNot reportedNot reported/);
    assert.equal(row.querySelector('button').disabled, true);
    assert.match(
      page.container.querySelector('.dataset-bottom').textContent,
      /Reported disk sizes\/dev\/fixture1\.0 TiB/,
    );
    assert.match(page.container.querySelector('.dataset-stat-grid').textContent, /Mount PointsNot applicable/);
  } finally {
    await page.close();
  }
});

test('backup schedule tabs preserve options and submit retention and notifications together', async () => {
  const writes = [];
  const page = await mounted('pages/Schedules.tsx', {}, async (p, init) => {
    if (init?.method === 'POST') {
      writes.push(JSON.parse(init.body));
      return {};
    }
    return scheduleApi(p);
  });
  try {
    await page.click(button(page.container, 'Create Schedule'));
    const dialog = page.container.querySelector('.modal');
    assert.deepEqual(
      [...dialog.querySelectorAll('[role=tab]')].map(tab => tab.textContent),
      ['General', 'Notifications', 'Retention'],
    );
    const form = dialog.querySelector('form');
    const change = async (name, value) =>
      act(async () => {
        const field = form.elements.namedItem(name);
        field.value = value;
        field.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
      });
    form.elements.namedItem('name').value = 'Nightly';
    form.elements.namedItem('schedule').value = '03:00';
    await change('storage', 'backup');
    await change('selection', 'exclude');
    await page.click(dialog.querySelector('[aria-label="Select guest 101"]'));
    await change('mode', 'suspend');
    await change('compress', 'lzo');
    await page.click(button(dialog, 'Notifications'));
    await page.click(dialog.querySelector('[value="legacy-sendmail"]'));
    form.elements.namedItem('mailto').value = 'ops@example.com';
    await change('mailnotification', 'failure');
    await page.click(button(dialog, 'Retention'));
    form.elements.namedItem('keep-weekly').value = '4';
    await page.click(button(dialog, 'Save Schedule'));
    assert.deepEqual(writes, [
      {
        storage: 'backup',
        schedule: '03:00',
        selection: 'exclude',
        compress: 'lzo',
        mode: 'suspend',
        name: 'Nightly',
        enabled: '1',
        vmid: '101',
        notification: 'legacy-sendmail',
        mailto: 'ops@example.com',
        mailnotification: 'failure',
        retention: 'keep-weekly=4',
        node: 'n1',
      },
    ]);
  } finally {
    await page.close();
  }
});

test('restore uses a numeric stepper, suggests a free ID and blocks occupied IDs', async () => {
  const archive = { id: 'fixture', node: 'node-a', type: 'qemu', storage: 'backup', volid: 'backup:backup/archive' };
  const page = await mounted(
    'components/RestoreDestinationForm.tsx',
    { archive, busy: false, error: '', onSubmit: event => event.preventDefault() },
    async p =>
      p === '/proxmox'
        ? { vms: [{ id: 100 }], lxc: [{ id: 102 }], errors: [] }
        : { resources: [{ node: 'node-a', name: 'local-lvm', status: 'online', content: 'images' }], errors: [] },
    false,
  );
  try {
    const field = page.container.querySelector('input[name=vmid]');
    assert.ok(field);
    assert.equal(field.type, 'number');
    assert.equal(field.min, '100');
    assert.equal(field.max, '999999999');
    assert.equal(field.step, '1');
    assert.equal(field.value, '101');
    assert.equal(page.container.querySelector('select[name=vmid]'), null);
    const change = async value =>
      act(async () => {
        Object.getOwnPropertyDescriptor(page.dom.window.HTMLInputElement.prototype, 'value').set.call(field, value);
        field.dispatchEvent(new page.dom.window.Event('input', { bubbles: true }));
      });
    await change('102');
    assert.equal(field.getAttribute('aria-invalid'), 'true');
    assert.equal(button(page.container, 'Restore').disabled, true);
    await change('250000');
    assert.equal(field.getAttribute('aria-invalid'), 'false');
    assert.equal(button(page.container, 'Restore').disabled, false);
  } finally {
    await page.close();
  }
});

for (const target of ['vm:pve1:101', 'lxc:pve1:102', 'node:pve1'])
  test('changed SSH key requires explicit replacement and a fresh fingerprint check for ' + target, async () => {
    const host = '192.0.2.101',
      oldKey = 'SHA256:' + 'A'.repeat(43),
      newKey = 'SHA256:' + 'B'.repeat(43);
    let revoked = false,
      replaced = false,
      probes = 0;
    const page = await mounted(
      'components/SSHAccess.tsx',
      { target, host, onConnected: () => {} },
      async (path, init) => {
        if (path === '/ssh/fingerprint') {
          probes++;
          if (replaced) return { fingerprint: newKey };
          throw Object.assign(Error('Connection blocked.'), {
            body: {
              code: 'ssh_host_key_changed',
              host,
              port: 22,
              expected: [oldKey],
              canReplace: true,
              revoked,
              candidate: revoked ? newKey : null,
            },
          });
        }
        if (path === '/ssh/host-trust/revoke') {
          assert.deepEqual(JSON.parse(init.body), { host, port: 22, expected: [oldKey], confirm: true });
          revoked = true;
          return { ok: true };
        }
        assert.equal(path, '/ssh/host-trust/replace');
        assert.deepEqual(JSON.parse(init.body), {
          host,
          port: 22,
          expected: [oldKey],
          verifiedFingerprint: newKey,
          confirm: true,
        });
        replaced = true;
        return { ok: true };
      },
      false,
      'SSHLogin',
    );
    try {
      const waitForProbe = () =>
        act(async () => {
          await new Promise(resolve => setTimeout(resolve, 350));
        });
      await waitForProbe();
      assert.equal(button(page.container, 'Retry SSH verification'), undefined);
      await page.click(button(page.container, 'Revoke SSH verification'));
      assert.equal(revoked, true);
      assert.equal(replaced, false);
      await waitForProbe();
      assert.equal(button(page.container, 'Verify and replace').disabled, false);
      assert.equal(page.container.querySelector('.ssh-trust-review input'), null);
      assert.equal(page.container.querySelector('.ssh-trust-review code').textContent, newKey);
      assert.equal(button(page.container, 'Connect').disabled, true);
      await page.click(button(page.container, 'Verify and replace'));
      await waitForProbe();
      assert.equal(replaced, true);
      assert.equal(probes, 3);
      assert.equal(button(page.container, 'Connect').disabled, false);
    } finally {
      await page.close();
    }
  });

test('Temperature reports combine jobs and power with role-aware dialogs', async () => {
  for (const role of ['owner', 'admin', 'viewer']) {
    const calls = [],
      base = monitoringRedesignApi(monitoringRedesignFixture(), role, calls);
    const page = await mounted('pages/Monitoring.tsx', {}, async (p, init) => {
      if (p === '/monitoring/temperatures/alerts') return { enabled: false, system: 85, drive: 65 };
      if (p.startsWith('/monitoring/temperatures?')) return { enabled: true, hosts: [], sensors: [], series: [] };
      return base(p, init);
    });
    try {
      const root = page.container,
        doc = page.dom.window.document;
      await page.click(root.querySelector('a[href="/monitoring?tab=Temperatures"]'));
      assert.match(root.textContent, /TrueNAS Jobs/);
      assert.equal(root.textContent.includes('Node power'), role !== 'viewer');
      assert.equal(
        calls.some(c => c.p.startsWith('/operations/power')),
        role !== 'viewer',
      );
      assert.equal(doc.querySelector('.temperature-limits'), null);
      for (const [label, allowed, selector] of [
        ['Temperature alerts', role === 'owner', '.temperature-limits'],
        ['Hardware & Diagnostics', role !== 'viewer', '.operational-panel'],
        ['Proxmox Tasks', true, '.proxmox-task-report'],
      ]) {
        const trigger = button(root, label);
        assert.equal(!!trigger, allowed, label);
        if (!allowed) continue;
        await page.click(trigger);
        const dialog = doc.querySelector('[role=dialog]');
        assert.ok(dialog?.querySelector(selector), label);
        await page.click(dialog.querySelector('[aria-label="Close dialog"]'));
        assert.equal(doc.querySelector('[role=dialog]'), null);
      }
    } finally {
      await page.close();
    }
  }
});

test('SSH retries an unavailable pinned host without revoking its key', async () => {
  const host = '192.0.2.101',
    fingerprint = 'SHA256:' + 'A'.repeat(43);
  let calls = 0;
  const page = await mounted(
    'components/SSHAccess.tsx',
    { target: 'vm:pve1:101', host, onConnected() {} },
    async path => {
      assert.equal(path, '/ssh/fingerprint');
      if (++calls === 1)
        throw Object.assign(Error('SSH unavailable'), {
          body: { code: 'ssh_connection_unavailable', host, port: 22, expected: [fingerprint], canReplace: true },
        });
      return { fingerprint };
    },
    false,
    'SSHLogin',
  );
  try {
    const wait = () =>
      act(async () => {
        await new Promise(resolve => setTimeout(resolve, 350));
      });
    await wait();
    assert.equal(button(page.container, 'Revoke SSH verification'), undefined);
    assert.ok(button(page.container, 'Connect').disabled);
    await page.click(button(page.container, 'Refresh'));
    await wait();
    assert.equal(calls, 2);
    assert.equal(button(page.container, 'Connect').disabled, false);
    assert.equal(page.container.querySelector('[role=alert]'), null);
  } finally {
    await page.close();
  }
});
