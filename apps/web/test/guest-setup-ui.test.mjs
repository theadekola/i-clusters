import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';
import { randomUUID } from 'node:crypto';

// These values exist only for this test process. All provider requests in this suite are mocked.
const testPassword = randomUUID(),
  replacementPassword = randomUUID();
const testKey = randomUUID(),
  alternateKey = randomUUID();
const webhookFixture = new URL('/' + randomUUID(), 'https://notifications.example.invalid').href;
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
            contents: `export const clearTokens=()=>{};export const setTokens=(...a)=>{globalThis.__securityTokens=a};export const api=(...a)=>globalThis.__auditApi(...a);export const confirmedApi=(...a)=>globalThis.__auditConfirmed(...a);export function setDockerHost(id){localStorage.setItem('iclusters_docker_host',id);window.dispatchEvent(new Event('iclusters-connection'));}`,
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
async function mounted(file, props, api, mobile = true, strict = false, exportName = 'default', initialRoute = '/') {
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
          React.createElement(MemoryRouter, { initialEntries: [initialRoute] }, React.createElement(Component, values)),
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

const openNotifications = async page => page.click(button(page, 'Integrations'));
const button = (page, label) =>
  [...page.container.querySelectorAll('button')].find(b => b.textContent.trim() === label);
test('legacy Remote Access links open Connected without a Remote Access tab', async () => {
  const page = await settingsPage(
    'owner',
    false,
    false,
    false,
    false,
    false,
    '/settings?tab=Connections&section=remote',
  );
  try {
    const nav = page.container.querySelector('[aria-label="Connection sections"]');
    assert.deepEqual(
      [...nav.querySelectorAll('button')].map(button => button.textContent.trim()),
      ['Connected', 'Host', 'Needs Setup'],
    );
    assert.equal(nav.querySelector('[aria-current="page"]').textContent.trim(), 'Connected');
  } finally {
    await page.close();
  }
});
test('Android install prompt waits for a user gesture, is single use and disappears after acceptance', async () => {
  const page = await mounted('components/InstallPrompt.tsx', {}, async () => ({}), false);
  let prompted = 0;
  try {
    assert.equal(page.container.textContent, '');
    const event = new page.dom.window.Event('beforeinstallprompt', { cancelable: true });
    event.prompt = async () => {
      prompted++;
    };
    event.userChoice = Promise.resolve({ outcome: 'accepted' });
    await act(async () => {
      page.dom.window.dispatchEvent(event);
    });
    assert.equal(event.defaultPrevented, true);
    assert.equal(prompted, 0);
    await page.click(button(page, 'Install i-Clusters'));
    assert.equal(prompted, 1);
    assert.equal(page.container.textContent, '');
  } finally {
    await page.close();
  }
});
test('iPhone scanned links show Home Screen guidance without claiming native installation', async () => {
  const page = await mounted('components/InstallPrompt.tsx', {}, async () => ({}), false);
  try {
    page.dom.reconfigure({ url: 'https://iclusters.test/?install=1' });
    Object.defineProperty(page.dom.window.navigator, 'userAgent', {
      value: 'Mozilla/5.0 (iPhone) AppleWebKit Safari',
      configurable: true,
    });
    await page.render({});
    assert.match(page.container.textContent, /Share → Add to Home Screen → Add/);
    assert.equal(button(page, 'Install i-Clusters'), undefined);
    await page.click(page.container.querySelector('[aria-label="Dismiss installation prompt"]'));
    assert.equal(page.container.textContent, '');
  } finally {
    await page.close();
  }
});
test('installed display mode suppresses mobile installation guidance', async () => {
  const page = await mounted('components/InstallPrompt.tsx', {}, async () => ({}), true);
  try {
    page.dom.reconfigure({ url: 'https://iclusters.test/?install=1' });
    Object.defineProperty(page.dom.window.navigator, 'userAgent', { value: 'Android', configurable: true });
    await page.render({});
    assert.equal(page.container.textContent, '');
  } finally {
    await page.close();
  }
});
test('guest-access-required VM exposes SSH installer and Direct Engine verification changes no configuration', async () => {
  const calls = [];
  const page = await mounted('components/NodeAgents.tsx', { owner: true }, async (p, init) => {
    calls.push({ p, init });
    if (p === '/docker/hosts') return { hosts: [], directEnabled: true };
    if (p === '/node-agents')
      return {
        nodes: [
          {
            id: 'node-a',
            name: 'Friendly node',
            hostname: 'n1',
            online: true,
            version: 2,
            hosts: [
              {
                id: 'qemu/101',
                name: 'guest',
                online: false,
                setup: false,
                status: 'guest_access_required',
                error: 'Guest agent unavailable',
              },
            ],
          },
        ],
      };
    if (p === '/connections/docker/verify')
      return {
        configured: false,
        status: 'not-configured',
        message: 'No direct Docker endpoint is configured. Paired-node connections do not require one.',
      };
    return {};
  });
  try {
    await page.click(button(page, 'Expand'));
    await page.click(button(page, 'Install & Connect'));
    assert.ok(page.container.querySelector('.modal').textContent.includes('Install QEMU Guest Agent and Docker'));
    assert.equal(page.container.querySelector('input[name=password]').type, 'password');
    assert.ok(page.container.querySelector('.modal').textContent.includes('n1'));
    assert.ok(!page.container.querySelector('.modal').textContent.includes('Friendly node'));
    await page.click(page.container.querySelector('.modal-head button'));
    await page.click(button(page, 'Verify Direct Engine'));
    assert.ok(page.container.textContent.includes('Paired-node connections do not require one'));
    assert.ok(calls.every(c => !c.init?.method || c.init.method === 'GET'));
    assert.equal(localStorage.getItem('iclusters_docker_host'), null);
  } finally {
    await page.close();
  }
});
test('SSH bootstrap submits exact VM identity after fingerprint verification and clears credentials', async () => {
  const calls = [],
    ready = [],
    busy = [];
  const fp = 'SHA256:' + 'a'.repeat(43);
  const page = await mounted(
    'components/GuestBootstrap.tsx',
    {
      node: { name: 'n1' },
      guest: { id: 'qemu/101', name: 'guest' },
      onReady: r => ready.push(r),
      onBusy: b => busy.push(b),
    },
    async (p, init) => {
      calls.push({ p, init });
      return p === '/ssh/fingerprint'
        ? { fingerprint: fp }
        : { result: { requiresPowerCycle: true, message: 'Power cycle required' } };
    },
  );
  try {
    const host = page.container.querySelector('input[name=host]');
    const props = host[Object.keys(host).find(k => k.startsWith('__reactProps'))];
    await act(async () => {
      props.onChange({ target: { value: '192.0.2.10' } });
    });
    await act(async () => {
      await new Promise(r => setTimeout(r, 300));
    });
    const password = page.container.querySelector('input[name=password]');
    password.value = testKey;
    await act(async () => {
      page.container
        .querySelector('form')
        .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    const submitted = JSON.parse(calls.find(c => c.p === '/node-agents/guest/bootstrap').init.body);
    assert.equal(submitted.node, 'n1');
    assert.equal(submitted.vmid, '101');
    assert.equal(submitted.fingerprint, fp);
    assert.equal(ready.length, 0);
    assert.match(document.body.querySelector('[role=dialog]').textContent, /Restart VM/);
    assert.ok(!calls.some(c => c.p.startsWith('/actions/proxmox/')));
    await page.click([...document.body.querySelectorAll('button')].find(b => b.textContent === 'Later'));
    assert.equal(ready[0].requiresPowerCycle, true);
    assert.equal(password.value, '');
    assert.deepEqual(busy, [true, false]);
    assert.ok(!localStorage.getItem('iclusters-ssh-vm:n1:101'));
    assert.ok(!calls.some(c => c.p.includes('/status/')));
  } finally {
    await page.close();
  }
});
test('Install & Connect verifies and selects only the requested guest after installation', async () => {
  const calls = [];
  let installed = false;
  const page = await mounted('components/NodeAgents.tsx', { owner: true }, async (p, init) => {
    calls.push({ p, init });
    if (p === '/docker/hosts')
      return {
        hosts: installed
          ? [
              { id: 'node-a:lxc/102', online: true },
              { id: 'unrelated', online: true },
            ]
          : [{ id: 'unrelated', online: true }],
        directEnabled: false,
      };
    if (p === '/node-agents')
      return {
        nodes: [
          {
            id: 'node-a',
            name: 'n1',
            online: true,
            version: 2,
            hosts: [{ id: 'lxc/102', name: 'guest', online: false, setup: true }],
          },
        ],
      };
    if (p === '/node-agents/guest/setup') {
      installed = true;
      return { result: { message: 'Installed' } };
    }
    if (p === '/docker/hosts/node-a%3Alxc%2F102/verify') return { id: 'node-a:lxc/102', host: { version: 'test' } };
    throw Error('Unexpected request ' + p);
  });
  try {
    assert.equal(localStorage.getItem('iclusters_docker_host'), null);
    await page.click(button(page, 'Expand'));
    await page.click(button(page, 'Install & Connect'));
    assert.equal(localStorage.getItem('iclusters_docker_host'), 'node-a:lxc/102');
    assert.ok(calls.some(c => c.p === '/docker/hosts/node-a%3Alxc%2F102/verify'));
    assert.ok(!calls.some(c => c.p.includes('unrelated/verify')));
  } finally {
    await page.close();
  }
});

test('Connections wizard offers pairing choices and keeps Direct Docker API in Advanced setup', async () => {
  const calls = [];
  const page = await mounted('components/ConnectionManager.tsx', {}, async (p, init) => {
    calls.push({ p, init });
    if (p === '/auth/me') return { user: { role: 'owner' } };
    if (p === '/notifications') return { channels: [], history: [] };
    if (p === '/configuration/ai') return { fields: [] };
    if (p.startsWith('/connections/proxmox/guests')) return { guests: [] };
    if (p === '/connections/proxmox') return { cluster: null };
    if (p === '/connections/docker') return { connection: null };
    if (p === '/node-agents') return { nodes: [] };
    if (p === '/docker/hosts') return { hosts: [], directEnabled: false };
    throw Error('Unexpected ' + p);
  });
  try {
    await page.click(button(page, 'Add Connection'));
    assert.ok([...page.container.querySelectorAll('.connection-catalog b')].some(b => b.textContent === 'Proxmox'));
    assert.ok([...page.container.querySelectorAll('.connection-catalog b')].some(b => b.textContent === 'Docker host'));
    assert.deepEqual(
      [...page.container.querySelectorAll('.connection-catalog b')].map(b => b.textContent),
      ['Proxmox', 'Docker host', 'TrueNAS'],
    );
    assert.ok(!page.container.textContent.includes('Direct Engine (not configured)'));
    assert.ok(calls.every(c => !c.init?.method || c.init.method === 'GET'));
  } finally {
    await page.close();
  }
});
test('Connections denies non-owner setup without fetching owner resources', async () => {
  const calls = [];
  const page = await mounted('components/ConnectionManager.tsx', {}, async p => {
    calls.push(p);
    if (p === '/auth/me') return { user: { role: 'admin' } };
    throw Error('Owner route requested');
  });
  try {
    assert.ok(page.container.textContent.includes('Ask an i-Clusters owner'));
    assert.deepEqual(calls, ['/auth/me']);
  } finally {
    await page.close();
  }
});
test('Standalone pairing keeps code out of shell arguments and verifies the exact Engine before selection', async () => {
  const calls = [];
  let fail = true;
  const page = await mounted('components/PairConnector.tsx', { kind: 'docker' }, async (p, init) => {
    calls.push({ p, init });
    if (p === '/node-agents/pairing-targets?kind=docker')
      return { targets: [{ id: 'node:101', name: 'Media Server', label: 'Media Server · VM 101' }] };
    if (p === '/node-agents/pairing')
      return { code: 'fixture-pairing-code', kind: 'docker', expiresAt: new Date(Date.now() + 600000).toISOString() };
    if (p === '/node-agents/pairing/status') return { paired: true, id: 'standalone' };
    if (p === '/node-agents')
      return {
        nodes: [
          { id: 'unrelated', online: true, hosts: [{ id: 'node', online: true }] },
          { id: 'standalone', online: true, hosts: [{ id: 'node', online: true }] },
        ],
      };
    if (p === '/docker/hosts/standalone%3Anode/verify') {
      if (fail) throw Error('Engine failed verification');
      return { id: 'standalone:node', host: { version: 'fixture' } };
    }
    throw Error('Unexpected ' + p);
  });
  try {
    assert.equal(page.container.querySelector('input'), null);
    await changeControl(page.container.querySelector('[aria-label="Docker host"]'), 'node:101');
    await act(async () => {
      page.container
        .querySelector('form')
        .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    const request = JSON.parse(calls.find(c => c.p === '/node-agents/pairing').init.body);
    assert.deepEqual(request, { kind: 'docker', name: 'Media Server' });
    assert.ok(page.container.querySelector('.node-command').textContent.includes('/api/docker-agent/install'));
    assert.ok(!page.container.querySelector('.node-command').textContent.includes('fixture-pairing-code'));
    await page.click(button(page, 'Verify & Connect'));
    assert.equal(localStorage.getItem('iclusters_docker_host'), null);
    assert.ok(page.container.textContent.includes('Engine failed verification'));
    fail = false;
    await page.click(button(page, 'Verify & Connect'));
    assert.match(page.container.querySelector('.connection-success').textContent, /verified successfully/);
    await act(async () => {
      await new Promise(r => setTimeout(r, 2100));
    });
    assert.equal(localStorage.getItem('iclusters_docker_host'), 'standalone:node');
    assert.ok(!calls.some(c => c.p.includes('unrelated/verify')));
  } finally {
    await page.close();
  }
});
test('Pairing over HTTP cannot generate a code', async () => {
  const calls = [];
  const page = await mounted('components/PairConnector.tsx', { kind: 'docker' }, async p => {
    calls.push(p);
    return {};
  });
  try {
    page.dom.reconfigure({ url: 'http://iclusters.test' });
    await page.render({ kind: 'docker' });
    assert.equal(button(page, 'Connect Automatically with SSH').disabled, true);
    assert.ok(page.container.textContent.includes('working HTTPS'));
    assert.ok(calls.every(p => p.startsWith('/node-agents/pairing-targets')));
  } finally {
    await page.close();
  }
});

test('Removing a selected connector revokes access without selecting another Engine', async () => {
  const calls = [];
  let removed = false;
  const page = await mounted('components/ConnectionManager.tsx', {}, async (p, init) => {
    calls.push({ p, init });
    if (p === '/auth/me') return { user: { role: 'owner' } };
    if (p === '/notifications') return { channels: [], history: [] };
    if (p === '/configuration/ai') return { fields: [] };
    if (p.startsWith('/connections/proxmox/guests')) return { guests: [] };
    if (p === '/connections/proxmox') return { cluster: null };
    if (p === '/connections/docker') return { connection: null };
    if (p === '/node-agents')
      return {
        nodes: removed
          ? []
          : [
              {
                id: 'selected',
                name: 'Media Server',
                kind: 'docker',
                online: true,
                hosts: [{ id: 'node', online: true }],
              },
            ],
      };
    if (p === '/docker/hosts') return { hosts: [], directEnabled: false };
    if (p === '/node-agents/selected' && init?.method === 'DELETE') {
      removed = true;
      return { ok: true };
    }
    throw Error('Unexpected ' + p);
  });
  try {
    localStorage.setItem('iclusters_docker_host', 'selected:node');
    await page.click(button(page, 'Needs Setup'));
    await page.click(button(page, 'Remove'));
    assert.equal(removed, true);
    assert.equal(localStorage.getItem('iclusters_docker_host'), 'selected:node');
    assert.ok(!page.container.querySelector('.connection-row'));
    assert.ok(!calls.some(c => c.p.includes('/verify')));
  } finally {
    await page.close();
  }
});

const connectionRows = [
  {
    id: 'proxmox',
    name: 'Home Cluster',
    kind: 'proxmox',
    provider: 'proxmox',
    method: 'Proxmox API',
    endpoint: 'https://pve.test:8006',
    manage: '/proxmox',
    source: 'saved',
    status: 'online',
    issues: [
      {
        code: 'guest-permission',
        title: 'Guest discovery needs attention',
        detail: 'VM 106: HTTP 403 VM.GuestAgent.Unrestricted',
      },
    ],
  },
  {
    id: 'a:qemu/106',
    agentId: 'a',
    name: 'Media Server',
    kind: 'docker',
    provider: 'docker',
    method: 'Through paired node',
    endpoint: 'node01',
    manage: '/docker',
    status: 'attention',
    version: 3,
    issues: [{ code: 'connector-update', title: 'Connector update available', detail: 'Version 3 is reporting.' }],
    verifyHost: 'a:qemu/106',
  },
  {
    id: 'truenas',
    name: 'NAS Storage',
    kind: 'other',
    provider: 'truenas',
    method: 'Server-configured integration',
    endpoint: 'Server configuration',
    manage: '/storage',
    status: 'offline',
    issues: [],
  },
];
async function connectionPage({ failVerify = false } = {}) {
  const calls = [];
  const page = await mounted('components/ConnectionManager.tsx', {}, async (p, init) => {
    calls.push({ p, init });
    if (p === '/auth/me') return { user: { role: 'owner' } };
    if (p === '/notifications') return { channels: [], history: [] };
    if (p === '/configuration/ai') return { fields: [] };
    if (p.startsWith('/connections/proxmox/guests')) return { guests: [] };
    if (p === '/connections/proxmox') return { cluster: { name: 'Home Cluster', host: 'pve.test', source: 'saved' } };
    if (p === '/connections/docker') return { connection: null };
    if (p === '/node-agents') return { nodes: [] };
    if (p === '/docker/hosts') return { hosts: [], directEnabled: false };
    if (p.startsWith('/connections/health')) return { connections: connectionRows, refreshing: false };
    if (p === '/connections/proxmox/verify') return { status: 'reachable' };
    if (p === '/docker/hosts/a%3Aqemu%2F106/verify') {
      if (failVerify) throw Error('Selected Engine timed out');
      return { host: { version: 'fixture' } };
    }
    throw Error('Unexpected ' + p);
  });
  await page.click(button(page, 'Needs Setup'));
  return { ...page, calls };
}
test('connection inventory filters, searches, sorts and switches views without performing writes', async () => {
  const page = await connectionPage();
  try {
    assert.equal(page.container.querySelectorAll('.connection-row').length, 3);
    await page.click(button(page, 'Docker (1)'));
    assert.equal(page.container.querySelectorAll('.connection-row').length, 1);
    assert.match(page.container.querySelector('.connection-row').textContent, /Media Server/);
    await page.click(button(page, 'All (3)'));
    const input = page.container.querySelector('input[aria-label="Search connections"]');
    await act(async () =>
      input[Object.keys(input).find(k => k.startsWith('__reactProps'))].onChange({ target: { value: 'NAS' } }),
    );
    assert.equal(page.container.querySelectorAll('.connection-row').length, 1);
    await page.click(page.container.querySelector('button[aria-label="Grid view"]'));
    assert.ok(page.container.querySelector('.connection-inventory.grid'));
    await act(async () =>
      input[Object.keys(input).find(k => k.startsWith('__reactProps'))].onChange({ target: { value: '' } }),
    );
    const sort = page.container.querySelector('select[aria-label="Sort connections"]');
    await act(async () =>
      sort[Object.keys(sort).find(k => k.startsWith('__reactProps'))].onChange({ target: { value: 'status' } }),
    );
    assert.match(page.container.querySelector('.connection-row').textContent, /Media Server/);
    await page.click(button(page, 'Services (1)'));
    assert.equal(page.container.querySelectorAll('.connection-row').length, 1);
    assert.match(page.container.querySelector('.connection-row').textContent, /NAS Storage/);
    assert.ok(page.calls.every(c => !c.init?.method || c.init.method === 'GET'));
    assert.equal(localStorage.getItem('iclusters_docker_host'), null);
  } finally {
    await page.close();
  }
});
test('connection health exposes scoped repair guidance and rechecks without granting permissions', async () => {
  const page = await connectionPage();
  try {
    await page.click(page.container.querySelector('.connection-row button:nth-child(3)'));
    const modal = page.container.querySelector('.modal');
    assert.match(modal.textContent, /VM.GuestAgent.Unrestricted/);
    assert.match(modal.textContent, /intended \/vms\/ID/);
    await page.click([...modal.querySelectorAll('button')].find(b => b.textContent.includes('Recheck Setup')));
    assert.ok(page.calls.some(c => c.p === '/connections/health?refresh=1'));
    assert.ok(page.calls.every(c => !c.init?.method || c.init.method === 'GET'));
  } finally {
    await page.close();
  }
});
test('Open verifies the exact Docker Engine before selection and reports failure inside Manage', async () => {
  const page = await connectionPage();
  try {
    await page.click(
      [...page.container.querySelectorAll('.connection-row')]
        .find(r => r.textContent.includes('Media Server'))
        .querySelector('button'),
    );
    assert.equal(localStorage.getItem('iclusters_docker_host'), 'a:qemu/106');
    assert.ok(page.calls.some(c => c.p === '/docker/hosts/a%3Aqemu%2F106/verify'));
  } finally {
    await page.close();
  }
  const failed = await connectionPage({ failVerify: true });
  try {
    await failed.click(
      [...failed.container.querySelectorAll('.connection-row')]
        .find(r => r.textContent.includes('Media Server'))
        .querySelector('button'),
    );
    assert.equal(localStorage.getItem('iclusters_docker_host'), null);
    assert.match(failed.container.querySelector('.modal [role=alert]').textContent, /timed out/);
  } finally {
    await failed.close();
  }
});

test('guided guest setup expands and highlights only the requested host without starting installation', async () => {
  const calls = [];
  const page = await mounted(
    'components/NodeAgents.tsx',
    { owner: true, hidePair: true, focusHost: 'a:qemu/106', focusRequest: 1 },
    async (p, init) => {
      calls.push({ p, init });
      if (p === '/docker/hosts') return { hosts: [], directEnabled: false };
      if (p === '/node-agents')
        return {
          nodes: [
            {
              id: 'a',
              name: 'node01',
              hostname: 'node01',
              online: true,
              version: 4,
              hosts: [
                { id: 'qemu/106', name: 'Target Guest', online: false, setup: true },
                { id: 'qemu/107', name: 'Other Guest', online: false, setup: true },
              ],
            },
          ],
        };
      throw Error('Unexpected ' + p);
    },
  );
  try {
    await new Promise(r => setTimeout(r, 5));
    assert.equal(page.container.querySelectorAll('.connection-target-guest').length, 1);
    assert.equal(page.container.querySelector('.connection-target-guest').dataset.guestHost, 'a:qemu/106');
    assert.ok(page.container.querySelector('#automatic-docker-host-details'));
    assert.ok(calls.every(c => !c.init?.method || c.init.method === 'GET'));
  } finally {
    await page.close();
  }
});

const settingsFixture = {
  settings: { siteName: 'i-Clusters', description: 'My infrastructure', refresh: 30 },
  system: {
    updateChannel: 'development',
    updateBranch: 'staging',
    updatePinned: false,
    version: '3.0.0',
    buildNumber: '20261016160000-abcdef123456',
    buildDate: '2026-10-16T16:00:00.000Z',
    revision: 'abcdef1234567890abcdef1234567890abcdef12',
    hostname: 'controller',
    runtime: 'v24',
    platform: 'linux',
    timezone: 'UTC',
  },
  integrations: [],
  capabilities: { twoFactor: false },
};
async function settingsPage(
  role = 'owner',
  failSave = false,
  failSecurity = false,
  failAudit = false,
  failNotifications = false,
  failDiagnostics = false,
  initialRoute = '/',
  file = 'pages/Settings.tsx',
) {
  const calls = [];
  let notificationPreferences = {
    enabled: true,
    channels: { discord: true, telegram: true, email: true },
    minimumSeverity: 'info',
    notifyResolved: true,
  };
  let settings = { ...settingsFixture.settings };
  const page = await mounted(
    file,
    {},
    async (p, init) => {
      calls.push({ p, init });
      if (p === '/account/security') {
        if (failSecurity) throw Error('Account security unavailable');
        return { mfaEnabled: true, remember: false, newDeviceMfa: false };
      }
      if (p === '/account/tokens') return { tokens: [] };
      if (p === '/account/sessions') return { sessions: [] };
      if (p === '/configuration/discord')
        return {
          id: 'discord',
          name: 'Discord',
          disabled: false,
          fields: [
            {
              key: 'DISCORD_WEBHOOK_URL',
              label: 'Webhook URL',
              type: 'password',
              required: true,
              value: '',
              hasValue: false,
            },
          ],
        };
      if (p === '/security' && failSecurity) throw Error('Security policy temporarily unavailable');
      if (p === '/audit' && failAudit) throw Error('Audit service temporarily unavailable');
      if (p === '/security')
        return {
          authenticationRequired: true,
          roles: ['viewer', 'auditor', 'operator', 'admin', 'owner'],
          twoFactor: false,
          accessTokenLifetime: '15m',
          refreshTokenLifetime: '7d',
          loginRequests: 20,
          loginWindowMs: 900000,
          password: { minimumCharacters: 12, maximumBytes: 72 },
          sessionManagement: false,
        };
      if (p === '/audit')
        return {
          logs: [
            {
              id: '1',
              action: 'connection.test',
              user: 'owner@example.test',
              resource: 'proxmox',
              time: '2026-10-15T10:00:00Z',
              status: 'success',
              ip: '192.0.2.1',
            },
          ],
        };
      if (p === '/auth/me') return { user: { role, name: 'Adekola' } };
      if (p === '/settings' && init?.method === 'PUT') {
        if (failSave) throw Error('Settings validation failed');
        settings = JSON.parse(init.body);
        return { ok: true, result: settings };
      }
      if (p === '/settings') return { ...settingsFixture, settings };
      if (p === '/updates') return { enabled: false, available: false, message: 'Updater not installed' };
      if (p === '/notifications' && failNotifications) throw Error('Notification service unavailable');
      if (p === '/notifications')
        return {
          channels: ['discord'],
          preferences: notificationPreferences,
          history: [],
          pending: 0,
          incomplete: [],
          failures: [],
        };
      if (p === '/notifications/preferences' && init?.method === 'PUT') {
        if (failSave) throw Error('Notification preferences could not be saved');
        notificationPreferences = JSON.parse(init.body);
        return { ok: true, result: notificationPreferences };
      }
      if (p === '/notifications/test') return { result: { delivered: true } };
      if (p === '/alerts')
        return {
          alerts: [],
          rules: [{ id: 'cpu', name: 'CPU high', provider: 'proxmox', metric: 'cpu', threshold: 80, enabled: true }],
        };
      if (p === '/diagnostics' && failDiagnostics) throw Error('Provider diagnostics unavailable');
      if (p === '/diagnostics')
        return {
          checks: [{ provider: 'proxmox', method: '/version', status: 'passed' }],
          versions: { proxmox: '9' },
          writesVerified: false,
          note: 'Provider reads only',
        };
      if (p === '/notifications') return { channels: [], history: [] };
      if (p === '/configuration/ai') return { fields: [] };
      if (p.startsWith('/connections/proxmox/guests')) return { guests: [] };
      if (p === '/connections/proxmox') return { cluster: null };
      if (p === '/connections/docker') return { connection: null };
      if (p === '/connections/health') return { connections: [] };
      if (p === '/node-agents') return { nodes: [] };
      if (p === '/docker/hosts') return { hosts: [], directEnabled: false };
      throw Error('Unexpected ' + p);
    },
    true,
    false,
    'default',
    initialRoute,
  );
  return { ...page, calls };
}
async function securityPage(role = 'owner', failSecurity = false, failAudit = false) {
  return settingsPage(
    role,
    false,
    failSecurity,
    failAudit,
    false,
    false,
    '/account?section=Security',
    'components/AccountPage.tsx',
  );
}
const changeControl = async (element, value) =>
  act(async () => {
    assert.ok(element);
    element[Object.keys(element).find(k => k.startsWith('__reactProps'))].onChange({
      target: element.type === 'checkbox' ? { checked: value } : { value },
    });
    await new Promise(r => setTimeout(r, 0));
  });
const iconButton = (page, label) => page.container.querySelector(`button[aria-label="${label}"]`);
const saveSection = async (page, title) => {
  const form = page.container.querySelector(`form[aria-label="${title}"]`);
  assert.ok(form);
  await act(async () => {
    form.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 0));
  });
};
const leaveField = async (page, selector) =>
  act(async () => {
    const control = page.container.querySelector(selector);
    assert.ok(control);
    control.dispatchEvent(new page.dom.window.FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    await new Promise(r => setTimeout(r, 0));
  });
test('General combines site, runtime and maintenance settings without running infrastructure changes', async () => {
  const page = await settingsPage();
  try {
    assert.equal(page.container.querySelectorAll('.general-settings-grid > *').length, 8);
    assert.ok(!page.container.textContent.includes('Session & Access'));
    for (const title of ['System Behaviour', 'Resource Limits', 'Units & Measurement'])
      assert.ok(!page.container.textContent.includes(title), title);
    assert.ok(page.calls.every(c => !c.init?.method || c.init.method === 'GET'));
    assert.equal(page.container.querySelector('input[name=siteName]').value, 'i-Clusters');
  } finally {
    await page.close();
  }
});
test('Refresh saves preserve read-only site information and avoid duplicate writes', async () => {
  const page = await settingsPage();
  try {
    const name = page.container.querySelector('input[name=siteName]');
    assert.equal(name.readOnly, true);
    assert.equal(page.container.querySelector('textarea[name=description]').readOnly, true);
    await changeControl(page.container.querySelector('input[name=refresh]'), '60');
    assert.ok(!page.calls.some(c => c.init?.method === 'PUT'));
    await leaveField(page, 'input[name=refresh]');
    const saves = page.calls.filter(c => c.init?.method === 'PUT');
    assert.equal(saves.length, 1);
    assert.deepEqual(JSON.parse(saves[0].init.body), {
      siteName: 'i-Clusters',
      description: 'My infrastructure',
      refresh: 60,
    });
    await leaveField(page, 'input[name=refresh]');
    assert.equal(page.calls.filter(c => c.init?.method === 'PUT').length, 1);
  } finally {
    await page.close();
  }
});

test('Read-only roles can apply dashboard switches without editing shared settings', async () => {
  const page = await settingsPage('viewer');
  try {
    assert.equal(page.container.querySelector('input[name=siteName]').readOnly, true);
    assert.equal(page.container.querySelector('input[name=refresh]').disabled, true);
    assert.equal(iconButton(page, 'Edit Site Information'), null);
    const toggle = [...page.container.querySelectorAll('.settings-toggle')]
      .find(l => l.textContent.includes('Show Quick Actions'))
      .querySelector('input');
    assert.equal(toggle.disabled, false);
    await changeControl(toggle, false);
    assert.ok(!page.calls.some(c => c.init?.method === 'PUT'));
    assert.ok(!JSON.parse(localStorage.getItem('iclusters-widgets')).includes('actions'));
    assert.match(page.container.textContent, /Dashboard preferences saved/);
  } finally {
    await page.close();
  }
});

test('Rejected refresh saves retain the draft and allow retry without changing site information', async () => {
  const page = await settingsPage('owner', true);
  try {
    await changeControl(page.container.querySelector('input[name=refresh]'), '90');
    await leaveField(page, 'input[name=refresh]');
    assert.match(page.container.querySelector('[role=alert]').textContent, /validation failed/);
    assert.equal(page.container.querySelector('input[name=refresh]').value, '90');
    assert.equal(page.container.querySelector('input[name=siteName]').value, 'i-Clusters');
    await leaveField(page, 'input[name=refresh]');
    assert.equal(page.calls.filter(c => c.init?.method === 'PUT').length, 2);
  } finally {
    await page.close();
  }
});

test('settings search and section tabs expose working routes and keep Connections accessible', async () => {
  const page = await settingsPage();
  try {
    await changeControl(page.container.querySelector('input[aria-label="Search settings"]'), 'Regional');
    assert.equal(page.container.querySelectorAll('.settings-overview-card').length, 1);
    assert.match(page.container.querySelector('.settings-overview-card').textContent, /Regional Settings/);
    await changeControl(page.container.querySelector('input[aria-label="Search settings"]'), '');
    await openNotifications(page);
    assert.ok(page.container.querySelector('.notification-settings-channels'));
    assert.ok(!page.container.querySelector('a[href="/alerts?tab=Notifications"]'));
    await page.click(button(page, 'Connections'));
    assert.ok(page.container.querySelector('.connections-page'));
    assert.ok(page.calls.some(c => c.p === '/connections/health'));
  } finally {
    await page.close();
  }
});
test('Settings import previews only whitelisted fields and requires explicit restoration', async () => {
  const page = await settingsPage();
  try {
    assert.equal(iconButton(page, 'Edit Backup & Restore'), null);
    const input = page.container.querySelector('input[type=file]');
    assert.equal(input.disabled, false);
    await act(async () => {
      await input[Object.keys(input).find(k => k.startsWith('__reactProps'))].onChange({
        target: {
          files: [
            {
              size: 100,
              text: async () =>
                JSON.stringify({
                  schema: 1,
                  settings: {
                    siteName: 'Imported',
                    description: 'Reviewed settings',
                    refresh: 60,
                    tokenSecret: testKey,
                  },
                }),
            },
          ],
          value: 'fixture',
        },
      });
    });
    assert.ok(!page.calls.some(c => c.init?.method === 'PUT'));
    const preview = page.container.querySelector('[aria-label="Imported settings preview"]');
    assert.match(preview.textContent, /Imported/);
    assert.match(preview.textContent, /60/);
    assert.ok(!page.container.textContent.includes(testKey));
    assert.equal(page.container.querySelector('#backup-restore input[type=number]'), null);
    page.dom.window.confirm = () => false;
    await page.click(button(page, 'Restore Imported Settings'));
    assert.ok(!page.calls.some(c => c.init?.method === 'PUT'));
    page.dom.window.confirm = () => true;
    await page.click(button(page, 'Restore Imported Settings'));
    assert.deepEqual(JSON.parse(page.calls.find(c => c.init?.method === 'PUT').init.body), {
      siteName: 'Imported',
      description: 'Reviewed settings',
      refresh: 60,
    });
    assert.match(page.container.textContent, /General settings restored/);
  } finally {
    await page.close();
  }
});

test('Settings regional preview tolerates nonstandard embedded-browser locale tags', async () => {
  const page = await settingsPage();
  try {
    Object.defineProperty(page.dom.window.navigator, 'language', { value: 'en-US@posix', configurable: true });
    await page.render({});
    assert.equal(page.container.querySelectorAll('.general-settings-grid > *').length, 8);
    assert.match(page.container.textContent, /LanguageEnglish/);
  } finally {
    await page.close();
  }
});

test('Site and refresh fields are directly editable without edit or save controls', async () => {
  const page = await settingsPage();
  try {
    for (const name of ['Edit', 'Save Changes', 'Cancel']) assert.ok(!button(page, name));
    for (const name of [
      'Edit Site Information',
      'Save Site Information',
      'Edit Refresh Preferences',
      'Save Refresh Preferences',
    ])
      assert.equal(iconButton(page, name), null);
    assert.equal(page.container.querySelector('input[name=siteName]').disabled, false);
    assert.equal(page.container.querySelector('input[name=refresh]').disabled, false);
    assert.ok([...page.container.querySelectorAll('input[role=switch]')].every(i => !i.disabled));
    await leaveField(page, 'input[name=siteName]');
    assert.ok(!page.calls.some(c => c.init?.method === 'PUT'));
  } finally {
    await page.close();
  }
});

test('Automatic saves validate fields and leave them usable after success or failure', async () => {
  const page = await settingsPage();
  try {
    await changeControl(page.container.querySelector('input[name=refresh]'), '0');
    await leaveField(page, 'input[name=refresh]');
    assert.ok(!page.calls.some(c => c.init?.method === 'PUT'));
    await changeControl(page.container.querySelector('input[name=refresh]'), '60');
    await leaveField(page, 'input[name=refresh]');
    assert.equal(page.calls.filter(c => c.init?.method === 'PUT').length, 1);
    assert.equal(page.container.querySelector('input[name=refresh]').disabled, false);
    assert.equal(page.container.querySelector('input[name=siteName]').disabled, false);
  } finally {
    await page.close();
  }
});

test('General follows the requested card order without browser certificate enrollment', async () => {
  const page = await settingsPage();
  try {
    const cards = [...page.container.querySelector('.general-settings-grid').children];
    assert.deepEqual(
      cards.map(card => card.querySelector('h2').textContent),
      [
        'Site Information',
        'System Information',
        'Regional Settings',
        'Dashboard Layout',
        'Network Security',
        'Backup & Restore',
        'System Maintenance',
        'Provider Compatibility Checks',
      ],
    );
    assert.ok(cards[6].querySelector('form[aria-label="Refresh Preferences"]'));
    assert.ok(!page.container.textContent.includes('Browser Certificate Setup'));
    assert.ok(!page.container.querySelector('a[href="/local-ca.crt"]'));
  } finally {
    await page.close();
  }
});

test('General includes runtime maintenance Backup Restore and read-only diagnostics', async () => {
  const page = await settingsPage();
  try {
    assert.equal(page.container.querySelectorAll('.system-settings-card').length, 2);
    assert.ok(page.container.querySelector('#backup-restore'));
    assert.equal(button(page, 'Export Settings'), undefined);
    assert.ok(button(page, 'Run read-only checks'));
    assert.ok(page.container.querySelector('a[href$="?tab=General#provider-compatibility"]'));
    assert.match(page.container.textContent, /PostgreSQL/);
    assert.ok(!page.calls.some(c => c.p === '/diagnostics'));
  } finally {
    await page.close();
  }
});

test('General provider diagnostics run only explicitly and never request notification credentials', async () => {
  const page = await settingsPage();
  try {
    assert.ok(!page.calls.some(c => c.p === '/notifications' || c.p === '/diagnostics'));
    await page.click(button(page, 'Run read-only checks'));
    assert.match(page.container.textContent, /passed/);
    assert.equal(button(page, 'Download Diagnostics'), undefined);
    assert.ok(!page.calls.some(c => c.init?.method === 'PUT' || c.init?.method === 'POST'));
  } finally {
    await page.close();
  }
});

test('Typing refresh alone never submits before field completion', async () => {
  const page = await settingsPage();
  try {
    await changeControl(page.container.querySelector('input[name=refresh]'), '90');
    assert.ok(!page.calls.some(c => c.init?.method === 'PUT'));
    await leaveField(page, 'input[name=refresh]');
    assert.equal(page.calls.filter(c => c.init?.method === 'PUT').length, 1);
  } finally {
    await page.close();
  }
});

test('Account security opens individual controls and keeps credential fields closed initially', async () => {
  const page = await securityPage();
  try {
    assert.equal(page.container.querySelectorAll('.security-row').length, 5);
    assert.equal(page.container.querySelectorAll('[role=switch]').length, 3);
    assert.equal(page.container.querySelector('input[type=password]'), null);
    await page.click(button(page, 'Manage Sessions'));
    assert.ok(page.calls.some(c => c.p === '/account/sessions'));
    await page.click(button(page, 'Manage Tokens'));
    assert.ok(page.calls.some(c => c.p === '/account/tokens'));
    assert.ok(page.container.textContent.includes('No active tokens.'));
    assert.ok(page.calls.every(c => !c.init?.method || c.init.method === 'GET'));
  } finally {
    await page.close();
  }
});
test('Account security errors can be retried without changing a setting', async () => {
  const page = await securityPage('viewer', true);
  try {
    assert.match(page.container.textContent, /Account security unavailable/);
    assert.ok(page.container.querySelector('[role=switch]').disabled);
    await page.click(button(page, 'Retry'));
    assert.ok(page.calls.filter(c => c.p === '/account/security').length >= 2);
    assert.ok(!page.calls.some(c => c.p === '/audit' || c.init?.method === 'POST'));
  } finally {
    await page.close();
  }
});

test('Notifications save immediately and restore rejected changes', async () => {
  for (const failed of [false, true]) {
    const page = await settingsPage('owner', failed);
    try {
      await openNotifications(page);
      assert.ok(!button(page, 'Edit'));
      const toggle = page.container.querySelector('input[role=switch]');
      assert.equal(toggle.disabled, false);
      await changeControl(toggle, false);
      await act(async () => {
        await new Promise(r => setTimeout(r, 0));
      });
      assert.equal(toggle.checked, failed);
      assert.equal(page.calls.filter(c => c.p === '/notifications/preferences' && c.init?.method === 'PUT').length, 1);
      assert.ok(!page.calls.some(c => c.p === '/settings' && c.init?.method === 'PUT'));
      assert.match(
        page.container.textContent,
        failed ? /Notification preferences could not be saved/ : /Delivery preferences saved/,
      );
    } finally {
      await page.close();
    }
  }
});
test('Notification viewer does not request private delivery data', async () => {
  const page = await settingsPage('viewer');
  try {
    await openNotifications(page);
    assert.ok(!button(page, 'Edit'));
    assert.ok(!page.calls.some(c => c.p === '/notifications'));
  } finally {
    await page.close();
  }
});

test('Alerts no longer contains a Notifications tab and notification actions navigate to Settings', async () => {
  const page = await mounted('pages/Alerts.tsx', {}, async p =>
    p === '/auth/me' ? { user: { role: 'viewer' } } : { alerts: [], rules: [] },
  );
  try {
    assert.ok(![...page.container.querySelectorAll('.tabs button')].some(b => b.textContent === 'Notifications'));
    await page.click(button(page, 'View Channels'));
    assert.ok(!page.container.querySelector('.alerts-notifications-page'));
  } finally {
    await page.close();
  }
});

test('Failed notification reads prevent preference writes', async () => {
  const page = await settingsPage('owner', false, false, false, true);
  try {
    await openNotifications(page);
    assert.ok(page.container.querySelector('input[role=switch]').disabled);
    assert.ok(button(page, 'Retry Notifications'));
    assert.ok(!page.calls.some(c => c.init?.method === 'PUT'));
  } finally {
    await page.close();
  }
});
test('Removed settings tabs are absent and viewers cannot run owner diagnostics or imports', async () => {
  for (const role of ['owner', 'viewer']) {
    const page = await settingsPage(role);
    try {
      for (const name of ['System', 'Advanced', 'Backup & Restore']) assert.ok(!button(page, name));
      assert.equal(!!button(page, 'Run read-only checks'), role === 'owner');
      assert.equal(
        page.container.querySelector('input[aria-label="Import general settings"]').disabled,
        role !== 'owner',
      );
      assert.ok(!page.calls.some(c => c.p === '/diagnostics'));
    } finally {
      await page.close();
    }
  }
});

test('Diagnostic errors stay retryable in General', async () => {
  const page = await settingsPage('owner', false, false, false, false, true);
  try {
    await page.click(button(page, 'Run read-only checks'));
    assert.match(page.container.textContent, /Provider diagnostics unavailable/);
    await page.click(button(page, 'Run read-only checks'));
    assert.equal(page.calls.filter(c => c.p === '/diagnostics').length, 2);
    assert.ok(!page.calls.some(c => c.init?.method === 'POST'));
  } finally {
    await page.close();
  }
});
test('Appearance choices apply immediately and Sidebar uses its own edit and save icons', async () => {
  const page = await settingsPage('viewer');
  try {
    await page.click(button(page, 'Appearance'));
    assert.ok(!button(page, 'Edit'));
    await page.click(
      [...page.container.querySelectorAll('.appearance-choice')].find(
        b => b.querySelector('b')?.textContent === 'Light',
      ),
    );
    assert.equal(JSON.parse(localStorage.getItem('iclusters_appearance')).theme, 'light');
    assert.equal(page.dom.window.document.documentElement.dataset.theme, 'light');
    const select = page.container.querySelector('select[aria-label="Sidebar Display"]');
    assert.equal(select.disabled, true);
    await page.click(iconButton(page, 'Edit Sidebar'));
    await changeControl(select, 'expanded');
    assert.equal(localStorage.getItem('iclusters_sidebar'), 'collapsed');
    await page.click(iconButton(page, 'Save Sidebar'));
    assert.equal(localStorage.getItem('iclusters_sidebar'), 'open');
    assert.ok(!page.calls.some(c => c.init?.method === 'PUT'));
  } finally {
    await page.close();
  }
});

test('Appearance failed sidebar saves keep the draft and previous preference', async () => {
  const page = await settingsPage();
  const proto = Object.getPrototypeOf(localStorage),
    original = proto.setItem;
  try {
    await page.click(button(page, 'Appearance'));
    await page.click(iconButton(page, 'Edit Sidebar'));
    await changeControl(page.container.querySelector('[aria-label="Sidebar Display"]'), 'collapsed');
    proto.setItem = function () {
      throw Error('Browser storage unavailable');
    };
    await page.click(iconButton(page, 'Save Sidebar'));
    assert.match(page.container.textContent, /Browser storage unavailable/);
    assert.ok(iconButton(page, 'Save Sidebar'));
    assert.equal(page.container.querySelector('[aria-label="Sidebar Display"]').value, 'collapsed');
    assert.equal(localStorage.getItem('iclusters_sidebar'), null);
  } finally {
    proto.setItem = original;
    await page.close();
  }
});

test('Informational and delivery tabs still omit form actions', async () => {
  const page = await settingsPage();
  try {
    for (const tab of ['General', 'Notifications', 'About']) {
      if (tab === 'Notifications') await openNotifications(page);
      else await page.click(button(page, tab));
      for (const name of ['Edit', 'Cancel', 'Save Changes']) assert.ok(!button(page, name), tab + ' ' + name);
    }
  } finally {
    await page.close();
  }
});

test('About keeps six product-information cards without repeated runtime or instance fields', async () => {
  const page = await settingsPage();
  try {
    await page.click(button(page, 'About'));
    assert.equal(page.container.querySelectorAll('.about-settings-card').length, 6);
    assert.ok(!page.container.querySelector('input[aria-label="About instance name"]'));
    assert.ok(!button(page, 'Edit'));
    assert.ok(!page.container.textContent.includes('API uptime'));
    assert.match(page.container.textContent, /Apache License 2\.0/);
    assert.match(page.container.textContent, /Release channelDevelopment \/ Staging/);
    assert.match(page.container.textContent, /Update sourceConfigured Git upstream \(staging\)/);
    assert.ok(
      page.container.querySelector(
        'a[href="https://github.com/theadekola/i-clusters/commit/abcdef1234567890abcdef1234567890abcdef12/checks"]',
      ),
    );
    for (const path of ['terms', 'privacy'])
      assert.ok(page.container.querySelector(`a[href="https://www.i-clusters.com/${path}.html"]`));
    assert.match(page.container.textContent, /20261016160000-abcdef123456/);
    assert.match(page.container.textContent, /2026-10-16T16:00:00.000Z/);
    for (const file of ['LICENSE', 'SECURITY.md', 'PRIVACY.md', 'TERMS.md'])
      assert.ok(page.container.querySelector(`a[href$="/${file}"]`));
    assert.ok(page.container.querySelector('a[href="https://www.i-clusters.com/docs.html#manual-docs-readme-md"]'));
    assert.ok(!page.container.textContent.includes('Not published in repository'));
    assert.ok(!page.container.textContent.includes('SQLite'));
    assert.match(
      page.container.querySelector('.about-introduction').textContent,
      /self-hosted interface for managing Proxmox VE/,
    );
    assert.match(
      page.container.querySelector('.about-introduction').textContent,
      /Keep the server names you use in Proxmox VE/,
    );
    assert.doesNotMatch(page.container.textContent, /Built and maintained by/);
    assert.ok(page.calls.every(c => !c.init?.method || c.init.method === 'GET'));
    for (const [path, label] of [
      ['support', 'Contact Us'],
      ['donate', 'Support'],
    ]) {
      assert.equal(
        page.container.querySelector('a.about-resource[href="https://www.i-clusters.com/' + path + '.html"] b')
          ?.textContent,
        label,
      );
    }
    for (const a of page.container.querySelectorAll('.about-resource')) {
      assert.equal(a.target, '_blank');
      assert.match(a.rel, /noopener/);
      assert.ok(a.href.startsWith('https://'));
      assert.ok(!a.href.includes('/discussions'));
    }
  } finally {
    await page.close();
  }
});
test('About viewers cannot edit instance details or request software update status', async () => {
  const page = await settingsPage('viewer');
  try {
    await page.click(button(page, 'About'));
    assert.ok(!button(page, 'Edit'));
    assert.ok(!page.container.querySelector('input[aria-label="About instance name"]'));
    assert.ok(!page.container.querySelector('.about-update'));
    assert.ok(!page.calls.some(c => c.p === '/updates'));
    await changeControl(page.container.querySelector('input[aria-label="Search settings"]'), 'Developer');
    assert.equal(page.container.querySelectorAll('.about-settings-card').length, 0);
    assert.deepEqual(
      [...page.container.querySelectorAll('.about-resource')].map(a => a.href),
      [],
    );
  } finally {
    await page.close();
  }
});
test('About update control explains missing updater without issuing an installation', async () => {
  const page = await settingsPage();
  try {
    await page.click(button(page, 'About'));
    await page.click(button(page, 'Check for Updates'));
    assert.match(document.body.querySelector('[role=dialog]').textContent, /Updater not installed/);
    assert.ok(!page.calls.some(c => c.p === '/updates' && c.init?.method === 'POST'));
    assert.ok(!page.calls.some(c => c.p === '/updates/check'));
  } finally {
    await page.close();
  }
});

test('Appearance section labels persist across navigation and failed saves restore the switch', async () => {
  const page = await settingsPage();
  const proto = Object.getPrototypeOf(localStorage),
    original = proto.setItem;
  try {
    await page.click(button(page, 'Appearance'));
    let input = page.container.querySelector('.settings-toggle input');
    await changeControl(input, false);
    assert.equal(JSON.parse(localStorage.getItem('iclusters_appearance')).sectionLabels, false);
    await page.click(button(page, 'About'));
    await page.click(button(page, 'Appearance'));
    input = page.container.querySelector('.settings-toggle input');
    assert.equal(input.checked, false);
    proto.setItem = function () {
      throw Error('Browser storage unavailable');
    };
    await changeControl(input, true);
    assert.equal(input.checked, false);
    assert.match(page.container.textContent, /Browser storage unavailable/);
  } finally {
    proto.setItem = original;
    await page.close();
  }
});

test('Explicit notification tests still require confirmation and do not change preferences', async () => {
  const page = await settingsPage();
  try {
    await openNotifications(page);
    page.dom.window.confirm = () => false;
    await page.click(button(page, 'Test'));
    assert.ok(!page.calls.some(c => c.p === '/notifications/test'));
    page.dom.window.confirm = () => true;
    await page.click(button(page, 'Test'));
    assert.equal(page.calls.filter(c => c.p === '/notifications/test').length, 1);
    assert.ok(!page.calls.some(c => c.init?.method === 'PUT'));
  } finally {
    await page.close();
  }
});
test('Configuration dialog saves secrets once, masks saved reads, and tests only after confirmation', async () => {
  const calls = [];
  let saved = false,
    tested = 0;
  const page = await mounted(
    'components/ConfigurationDialog.tsx',
    { service: 'discord', onClose: () => {}, onSaved: () => {} },
    async (p, init) => {
      calls.push({ p, init });
      if (p.endsWith('/test')) {
        tested++;
        return { result: { delivered: true } };
      }
      const config = {
        id: 'discord',
        name: 'Discord',
        disabled: false,
        fields: [
          {
            key: 'DISCORD_WEBHOOK_URL',
            label: 'Webhook URL',
            type: 'password',
            required: true,
            value: '',
            hasValue: saved,
          },
        ],
      };
      if (init?.method === 'PUT') {
        saved = true;
        return { result: { ...config, fields: config.fields.map(f => ({ ...f, hasValue: true })) } };
      }
      return config;
    },
  );
  try {
    assert.equal(page.container.querySelector('input').type, 'password');
    await changeControl(page.container.querySelector('input'), webhookFixture);
    await page.click(button(page, 'Save Configuration'));
    assert.equal(calls.filter(c => c.init?.method === 'PUT').length, 1);
    assert.equal(page.container.querySelector('input'), null);
    assert.match(page.container.querySelector('.connection-success').textContent, /Configuration saved successfully/);
    await page.render({ service: '', onClose() {} });
    await page.render({ service: 'discord', onClose() {} });
    assert.equal(page.container.querySelector('input').value, '');
    page.dom.window.confirm = () => false;
    await page.click(button(page, 'Test Connection'));
    assert.equal(tested, 0);
    page.dom.window.confirm = () => true;
    await page.click(button(page, 'Test Connection'));
    assert.equal(tested, 1);
    assert.match(page.container.textContent, /Test notification delivered/);
  } finally {
    await page.close();
  }
});
test('Configuration save errors preserve input and never show a successful connection', async () => {
  const page = await mounted(
    'components/ConfigurationDialog.tsx',
    { service: 'telegram', onClose: () => {} },
    async (p, init) => {
      if (init?.method === 'PUT') throw Error('Chat ID is required');
      return {
        name: 'Telegram',
        fields: [
          {
            key: 'TELEGRAM_BOT_TOKEN',
            label: 'Bot token',
            type: 'password',
            required: true,
            value: '',
            hasValue: false,
          },
        ],
      };
    },
  );
  try {
    await changeControl(page.container.querySelector('input'), '123:test');
    await page.click(button(page, 'Save Configuration'));
    assert.match(page.container.textContent, /Chat ID is required/);
    assert.equal(page.container.querySelector('input').value, '123:test');
    assert.ok(!page.container.textContent.includes('Configuration saved'));
  } finally {
    await page.close();
  }
});
test('All supported configuration forms expose their fields without showing saved secrets', async () => {
  const { configurationSchemas } = await import('../../api/src/runtime-configuration.js');
  for (const [service, schema] of Object.entries(configurationSchemas)) {
    const page = await mounted('components/ConfigurationDialog.tsx', { service, onClose: () => {} }, async () => ({
      id: service,
      name: schema.name,
      disabled: false,
      fields: schema.fields.map(f => ({
        ...f,
        value: f.type === 'password' ? '' : f.type === 'select' ? 'current' : f.key === 'SMTP_PORT' ? '587' : '',
        hasValue: f.type === 'password',
      })),
    }));
    try {
      for (const f of schema.fields.filter(f => f.key !== 'N8N_WEBHOOK_URL')) {
        const control = page.container.querySelector(`[aria-label="${f.label}"]`);
        assert.ok(control, service + ' ' + f.label);
        if (f.type === 'password') assert.equal(control.value, '');
      }
      assert.ok(button(page, 'Save Configuration'));
      assert.ok(button(page, 'Test Connection'));
      assert.ok(!page.container.textContent.includes('recreate the API'));
    } finally {
      await page.close();
    }
  }
});
test('Provider health Edit opens one credential dialog and closes the health guide', async () => {
  const page = await mounted('components/ConnectionManager.tsx', {}, async p => {
    if (p === '/auth/me') return { user: { role: 'owner' } };
    if (p === '/connections/health')
      return {
        connections: [
          {
            id: 'truenas',
            kind: 'other',
            provider: 'truenas',
            name: 'TrueNAS',
            endpoint: 'https://nas.example.com',
            method: 'Saved integration',
            source: 'saved',
            status: 'online',
            issues: [],
            manage: '/storage',
          },
        ],
      };
    if (p === '/notifications') return { channels: [], history: [] };
    if (p === '/configuration/ai') return { fields: [] };
    if (p.startsWith('/connections/proxmox/guests')) return { guests: [] };
    if (p === '/connections/proxmox') return { cluster: null };
    if (p === '/connections/docker') return { connection: null };
    if (p === '/node-agents') return { nodes: [] };
    if (p === '/docker/hosts') return { hosts: [] };
    if (p === '/configuration/truenas')
      return {
        name: 'TrueNAS',
        fields: [
          {
            key: 'TRUENAS_URL',
            label: 'HTTPS endpoint',
            type: 'url',
            required: true,
            value: 'https://nas.example.com',
            hasValue: true,
          },
        ],
      };
    return {};
  });
  try {
    await page.click(button(page, 'Manage'));
    assert.ok(button(page, 'Edit connection'));
    await page.click(button(page, 'Edit connection'));
    assert.equal(page.container.querySelectorAll('[role=dialog]').length, 1);
    assert.ok(page.container.querySelector('input[aria-label="HTTPS endpoint"]'));
    assert.ok(!button(page, 'Recheck Setup'));
  } finally {
    await page.close();
  }
});

test('Delivery History has five filters, all channels and a link back to Integrations', async () => {
  const page = await mounted('pages/DeliveryHistory.tsx', {}, async () => ({ channels: ['discord'], history: [] }));
  try {
    const history = page.container.querySelector('.notification-embedded');
    assert.ok(history.querySelector('input[aria-label="Search notifications"]'));
    assert.equal(history.querySelectorAll('.notification-toolbar select').length, 4);
    assert.equal(history.querySelector('[aria-label="Notification channel"]').options.length, 10);
    assert.ok(page.container.querySelector('a[href="/settings?tab=Integrations"]'));
    assert.ok(!history.querySelector('.notification-side,.notification-stats'));
  } finally {
    await page.close();
  }
});
test('Settings has one owner for overlapping functions across tabs', async () => {
  const page = await settingsPage();
  try {
    const found = {};
    for (const tab of ['General', 'Notifications', 'Appearance', 'About']) {
      if (tab === 'Notifications') await openNotifications(page);
      else await page.click(button(page, tab));
      found[tab] = [...page.container.querySelectorAll('h2')].map(h => h.textContent);
      if (tab === 'General') {
        assert.equal(page.container.querySelectorAll('input[name=siteName]').length, 1);
        assert.equal(page.container.querySelectorAll('input[role=switch]').length, 7);
        assert.ok(!page.container.querySelector('.appearance-choice'));
      }
      if (tab === 'Security')
        assert.equal(
          [...page.container.querySelectorAll('button')].filter(b => b.textContent.includes('Sign Out This Browser'))
            .length,
          1,
        );
    }
    for (const title of [
      'Site Information',
      'System Information',
      'Network Security',
      'Notification Channels',
      'Dashboard Layout',
      'Version Information',
    ])
      assert.equal(
        Object.values(found)
          .flat()
          .filter(t => t === title).length,
        1,
        title,
      );
  } finally {
    await page.close();
  }
});

test('Theme selection preserves an open sidebar draft and current mode', async () => {
  const page = await settingsPage();
  try {
    await page.click(button(page, 'Appearance'));
    await page.click(
      [...page.container.querySelectorAll('.appearance-choice')].find(
        b => b.querySelector('b')?.textContent === 'Light',
      ),
    );
    await page.click(iconButton(page, 'Edit Sidebar'));
    await changeControl(page.container.querySelector('[aria-label="Sidebar Display"]'), 'collapsed');
    await changeControl(page.container.querySelector('[aria-label="Theme Colour"]'), 'forest');
    assert.equal(JSON.parse(localStorage.getItem('iclusters_appearance')).theme, 'light');
    assert.equal(page.container.querySelector('[aria-label="Sidebar Display"]').value, 'collapsed');
    await page.click(iconButton(page, 'Save Sidebar'));
    assert.equal(localStorage.getItem('iclusters_sidebar'), 'collapsed');
    assert.equal(JSON.parse(localStorage.getItem('iclusters_appearance')).preset, 'forest');
  } finally {
    await page.close();
  }
});

test('Theme dropdown applies complete palettes and failed persistence retains the previous choice', async () => {
  const page = await settingsPage();
  const proto = Object.getPrototypeOf(localStorage),
    original = proto.setItem;
  try {
    await page.click(button(page, 'Appearance'));
    const select = page.container.querySelector('[aria-label="Theme Colour"]');
    assert.ok(
      [...select.options].some(option => option.value === 'midnight-cyan' && option.textContent === 'Midnight Cyan'),
    );
    assert.ok(![...select.options].some(option => option.value === 'midnight-glass'));
    await changeControl(select, 'midnight-cyan');
    assert.equal(document.documentElement.style.getPropertyValue('--app-accent'), '#075bd8');
    assert.equal(document.documentElement.style.getPropertyValue('--app-theme-surface'), '#09243a');
    await changeControl(select, 'warm');
    assert.equal(document.documentElement.dataset.theme, 'light');
    assert.equal(document.documentElement.dataset.preset, 'warm');
    await changeControl(select, 'sunset');
    assert.equal(JSON.parse(localStorage.getItem('iclusters_appearance')).preset, 'sunset');
    assert.equal(document.documentElement.dataset.preset, 'sunset');
    assert.match(document.documentElement.style.getPropertyValue('--app-theme-background'), /gradient/);
    proto.setItem = function () {
      throw Error('Storage unavailable');
    };
    await changeControl(select, 'forest');
    assert.equal(select.value, 'sunset');
    assert.equal(document.documentElement.dataset.preset, 'sunset');
    assert.match(page.container.textContent, /Storage unavailable/);
    assert.ok(!page.calls.some(c => c.init?.method === 'PUT'));
  } finally {
    proto.setItem = original;
    await page.close();
  }
});

test('Automatic sign-out changes directly and restores the previous selection on failure', async () => {
  const page = await securityPage();
  const proto = Object.getPrototypeOf(localStorage),
    original = proto.setItem;
  try {
    const select = page.container.querySelector('#idle-sign-out');
    assert.equal(select.disabled, false);
    assert.equal(iconButton(page, 'Edit automatic sign-out'), null);
    await changeControl(select, '60');
    assert.equal(localStorage.getItem('iclusters_idle_minutes'), '60');
    proto.setItem = function () {
      throw Error('Storage unavailable');
    };
    await changeControl(select, '120');
    assert.equal(select.value, '60');
    assert.match(page.container.textContent, /Storage unavailable/);
    assert.ok(!page.calls.some(c => c.init?.method === 'PUT'));
  } finally {
    proto.setItem = original;
    await page.close();
  }
});

test('Notification severity waits for its own save while notification switches remain immediate', async () => {
  const page = await settingsPage();
  try {
    await openNotifications(page);
    const select = page.container.querySelector('[aria-label="Minimum notification severity"]');
    assert.equal(select.disabled, true);
    await page.click(iconButton(page, 'Edit Notification Preferences'));
    await changeControl(select, 'critical');
    assert.ok(!page.calls.some(c => c.init?.method === 'PUT'));
    await saveSection(page, 'Notification Preferences');
    assert.equal(
      JSON.parse(page.calls.find(c => c.p === '/notifications/preferences' && c.init?.method === 'PUT').init.body)
        .minimumSeverity,
      'critical',
    );
    assert.equal(select.disabled, true);
  } finally {
    await page.close();
  }
});
test('Invalid imports remain uncommitted and dashboard toggle failures preserve the saved preference', async () => {
  const page = await settingsPage();
  const proto = Object.getPrototypeOf(localStorage),
    original = proto.setItem;
  try {
    const toggle = [...page.container.querySelectorAll('.settings-toggle')]
      .find(row => row.textContent.includes('Show Quick Actions'))
      .querySelector('input');
    const previous = toggle.checked;
    proto.setItem = function () {
      throw Error('Storage unavailable');
    };
    await changeControl(toggle, !previous);
    assert.equal(toggle.checked, previous);
    assert.match(page.container.textContent, /Storage unavailable/);
    proto.setItem = original;
    const input = page.container.querySelector('input[type=file]');
    await act(async () => {
      await input[Object.keys(input).find(k => k.startsWith('__reactProps'))].onChange({
        target: {
          files: [
            {
              size: 100,
              text: async () =>
                JSON.stringify({
                  schema: 1,
                  settings: { siteName: 'Bad', description: 'Invalid interval', refresh: 0 },
                }),
            },
          ],
          value: 'fixture',
        },
      });
    });
    assert.match(page.container.textContent, /valid i-Clusters/);
    assert.ok(!page.calls.some(c => c.init?.method === 'PUT'));
  } finally {
    proto.setItem = original;
    await page.close();
  }
});

test('Removed settings URLs redirect to their canonical replacement without restoring removed tabs', async () => {
  for (const old of ['System', 'Advanced', 'Backup & Restore']) {
    const page = await settingsPage(
      'owner',
      false,
      false,
      false,
      false,
      false,
      `/settings?tab=${encodeURIComponent(old)}`,
    );
    try {
      const active = page.container.querySelector('.settings-overview-tabs [aria-current="page"]');
      assert.equal(active.textContent, 'General');
      for (const name of ['System', 'Advanced', 'Backup & Restore']) assert.ok(!button(page, name));
      assert.ok(page.container.querySelector('#backup-restore'));
      assert.ok(!page.calls.some(c => c.init?.method === 'PUT' || c.init?.method === 'POST'));
    } finally {
      await page.close();
    }
  }
});

test('Removed appearance sections and Security Status stay absent', async () => {
  const page = await settingsPage();
  try {
    await page.click(button(page, 'Appearance'));
    assert.deepEqual(
      [...page.container.querySelectorAll('h2')].map(h => h.textContent),
      ['Theme Mode', 'Theme Colour', 'Sidebar', 'Interface Language'],
    );
    assert.equal(page.container.querySelector('[aria-label="Custom appearance colour"]'), null);
    assert.ok(!button(page, 'Security'));
    assert.ok(![...page.container.querySelectorAll('h2')].some(h => h.textContent === 'Security Status'));
  } finally {
    await page.close();
  }
});

const headerFixture = () => ({
  attention: [
    {
      id: 'a',
      title: 'Docker host offline',
      message: 'Media server',
      severity: 'critical',
      status: 'acknowledged',
      time: new Date().toISOString(),
      link: '/alerts',
    },
  ],
  attentionCount: 1,
  activity: [
    {
      id: 'e',
      sequence: 1,
      title: 'VM #106 start: queued',
      message: 'Completion has not been verified.',
      status: 'queued',
      unread: true,
      time: new Date().toISOString(),
      link: '/proxmox',
    },
  ],
  unreadCount: 1,
  badgeCount: 2,
  latestSequence: 1,
});
test('header bell keeps acknowledged alerts after reading activity and supports keyboard dismissal', async () => {
  const calls = [],
    feed = headerFixture();
  const page = await mounted('components/HeaderNotifications.tsx', {}, async (p, init) => {
    calls.push({ p, init });
    if (p.endsWith('/read')) {
      feed.unreadCount = 0;
      feed.badgeCount = 1;
      feed.activity[0].unread = false;
      return { read: true };
    }
    return structuredClone(feed);
  });
  try {
    const bell = () => page.container.querySelector('.notification-bell');
    assert.match(bell().getAttribute('aria-label'), /0 items need attention, 1 acknowledged alerts, 1 unread/);
    await page.click(bell());
    assert.match(page.container.querySelector('[role=dialog]').textContent, /Acknowledged · still unresolved/);
    assert.equal(calls.filter(c => c.init?.method === 'POST').length, 0);
    await page.click(button(page, 'Mark activity read'));
    assert.match(bell().getAttribute('aria-label'), /0 items need attention, 1 acknowledged alerts, 0 unread/);
    assert.ok(page.container.textContent.includes('Docker host offline'));
    const writes = calls.filter(c => c.init?.method === 'POST');
    assert.equal(writes.length, 1);
    assert.equal(writes[0].p, '/header-notifications/read');
    assert.deepEqual(JSON.parse(writes[0].init.body), { sequence: 1 });
    await act(async () =>
      document.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
    );
    assert.equal(page.container.querySelector('[role=dialog]'), null);
    assert.equal(document.activeElement, bell());
  } finally {
    await page.close();
  }
});
test('header bell shows read failures without hiding outstanding warnings and closes outside', async () => {
  const page = await mounted('components/HeaderNotifications.tsx', {}, async p => {
    if (p.endsWith('/read')) throw Error('Read update failed');
    return headerFixture();
  });
  try {
    await page.click(page.container.querySelector('.notification-bell'));
    await page.click(button(page, 'Mark activity read'));
    assert.match(page.container.querySelector('[role=alert]').textContent, /Read update failed/);
    assert.equal(page.container.querySelector('.notification-bell-count'), null);
    assert.match(page.container.textContent, /Docker host offline/);
    await act(async () => document.body.dispatchEvent(new page.dom.window.Event('pointerdown', { bubbles: true })));
    assert.equal(page.container.querySelector('[role=dialog]'), null);
  } finally {
    await page.close();
  }
});
test('header bell exposes failed loading and refresh recovers without issuing mutations', async () => {
  let failed = true;
  const calls = [];
  const page = await mounted('components/HeaderNotifications.tsx', {}, async (p, init) => {
    calls.push({ p, init });
    if (failed) throw Error('Feed unavailable');
    return headerFixture();
  });
  try {
    await page.click(page.container.querySelector('.notification-bell'));
    assert.match(page.container.querySelector('[role=alert]').textContent, /Feed unavailable/);
    assert.equal(button(page, 'Mark activity read').disabled, true);
    failed = false;
    await page.click(button(page, 'Refresh'));
    assert.ok(!page.container.querySelector('[role=alert]'));
    assert.match(page.container.textContent, /Docker host offline/);
    assert.ok(calls.every(c => !c.init?.method));
  } finally {
    await page.close();
  }
});

test('resource host selector verifies the exact Engine before switching and keeps the previous host on failure', async () => {
  let fail = true;
  const calls = [],
    page = await mounted('components/DockerHostSelector.tsx', {}, async (p, init) => {
      calls.push(p);
      if (p === '/docker/hosts')
        return {
          directEnabled: true,
          hosts: [
            { id: 'a:node', node: 'Node A', name: 'Docker', online: true },
            { id: 'b:node', node: 'Node B', name: 'Docker', online: true },
            { id: 'offline:node', name: 'Offline', online: false },
          ],
        };
      if (p.endsWith('/verify')) {
        if (fail) throw Error('Selected Engine timed out');
        return { host: { version: '29' } };
      }
      throw Error('Unexpected ' + p);
    });
  try {
    assert.equal(page.container.querySelector('option[value="a:node"]').textContent, 'Docker');
    localStorage.setItem('iclusters_docker_host', 'a:node');
    await changeControl(page.container.querySelector('select'), 'b:node');
    assert.equal(localStorage.getItem('iclusters_docker_host'), 'a:node');
    assert.match(page.container.querySelector('[role=alert]').textContent, /timed out/);
    assert.ok(calls.includes('/docker/hosts/b%3Anode/verify'));
    assert.equal(page.container.querySelector('option[value="offline:node"]').disabled, true);
    fail = false;
    await changeControl(page.container.querySelector('select'), 'b:node');
    assert.equal(localStorage.getItem('iclusters_docker_host'), 'b:node');
    await changeControl(page.container.querySelector('select'), '');
    assert.ok(calls.includes('/docker/hosts/direct/verify'));
    assert.equal(localStorage.getItem('iclusters_docker_host'), '');
  } finally {
    await page.close();
  }
});
test('AI dialog loads models and tests the entered key, model and API type before saving', async () => {
  const calls = [],
    { configurationSchemas } = await import('../../api/src/runtime-configuration.js'),
    configuration = {
      id: 'ai',
      name: 'AI Assistant',
      disabled: true,
      fields: configurationSchemas.ai.fields.map(f => ({ ...f, value: f.defaultValue || '', hasValue: false })),
    };
  const page = await mounted('components/ConfigurationDialog.tsx', { service: 'ai', onClose() {} }, async (p, init) => {
    calls.push({ p, init });
    if (p.endsWith('/models')) return { result: { models: ['gpt-test', 'o4-mini'] } };
    if (p.endsWith('/test'))
      return {
        result: { message: 'AI connection verified for the entered settings. Save Configuration to apply them.' },
      };
    return configuration;
  });
  try {
    await changeControl(page.container.querySelector('[aria-label="API key"]'), testKey);
    assert.equal(button(page, 'Test Connection').disabled, false);
    await page.click(button(page, 'Load Models'));
    assert.ok(page.container.querySelector('select[aria-label="Model"] option[value="gpt-test"]'));
    await changeControl(page.container.querySelector('[aria-label="Model"]'), 'gpt-test');
    await changeControl(page.container.querySelector('[aria-label="API type"]'), 'chat-completions');
    page.dom.window.confirm = () => false;
    await page.click(button(page, 'Test Connection'));
    assert.ok(!calls.some(c => c.p.endsWith('/test')));
    page.dom.window.confirm = () => true;
    await page.click(button(page, 'Test Connection'));
    const request = JSON.parse(calls.find(c => c.p.endsWith('/test')).init.body);
    assert.deepEqual(request, {
      confirm: true,
      configuration: {
        AI_PROVIDER: 'openai',
        OPENAI_API_TYPE: 'chat-completions',
        OPENAI_API_KEY: testKey,
        OPENAI_MODEL: 'gpt-test',
      },
    });
    assert.ok(!calls.some(c => c.init?.method === 'PUT'));
    assert.match(page.container.querySelector('[role=status]').textContent, /Save Configuration/);
    assert.equal(page.container.querySelector('[aria-label="API key"]').value, testKey);
    assert.equal(button(page, 'Save Configuration').disabled, false);
  } finally {
    await page.close();
  }
});
test('AI custom models retain saved credentials and actionable test failures keep the draft', async () => {
  const calls = [],
    { configurationSchemas } = await import('../../api/src/runtime-configuration.js'),
    configuration = {
      id: 'ai',
      name: 'AI Assistant',
      disabled: false,
      fields: configurationSchemas.ai.fields.map(f => ({
        ...f,
        value: f.defaultValue || '',
        hasValue: f.key === 'OPENAI_API_KEY',
      })),
    };
  const page = await mounted('components/ConfigurationDialog.tsx', { service: 'ai', onClose() {} }, async (p, init) => {
    calls.push({ p, init });
    if (p.endsWith('/test'))
      throw Error('OpenAI API quota is exhausted. Check API billing and project spending limits.');
    if (p.endsWith('/models')) throw Error('OpenAI denied access. Check API key permissions.');
    return configuration;
  });
  try {
    await page.click(button(page, 'Load Models'));
    assert.match(page.container.querySelector('[role=alert]').textContent, /permissions/);
    await changeControl(page.container.querySelector('[aria-label="Model"]'), '__custom');
    await changeControl(page.container.querySelector('[aria-label="Custom model ID"]'), 'ft:gpt-test:org:custom');
    await page.click(button(page, 'Test Connection'));
    const request = JSON.parse(calls.find(c => c.p.endsWith('/test')).init.body);
    assert.equal(request.configuration.OPENAI_MODEL, 'ft:gpt-test:org:custom');
    assert.ok(!Object.hasOwn(request.configuration, 'OPENAI_API_KEY'));
    assert.match(page.container.querySelector('[role=alert]').textContent, /quota/);
    assert.equal(page.container.querySelector('[aria-label="Custom model ID"]').value, 'ft:gpt-test:org:custom');
    assert.equal(button(page, 'Test Connection').disabled, false);
    assert.ok(!calls.some(c => c.init?.method === 'PUT'));
  } finally {
    await page.close();
  }
});

test('header bell keeps recent activity visible without counting it, including older API totals', async () => {
  const feed = { ...headerFixture(), attention: [], attentionCount: 0, badgeCount: 23, unreadCount: 23 };
  const page = await mounted('components/HeaderNotifications.tsx', {}, async () => feed);
  try {
    assert.equal(page.container.querySelector('.notification-bell-count'), null);
    await page.click(page.container.querySelector('.notification-bell'));
    assert.match(page.container.textContent, /Recent activity/);
    assert.match(page.container.textContent, /VM #106 start: queued/);
    assert.equal(button(page, 'Mark activity read').disabled, false);
  } finally {
    await page.close();
  }
});

test('About does not invent metadata for an unbuilt development API', async () => {
  const page = await mounted(
    'components/AboutSettings.tsx',
    { data: { system: { version: '3.0.0' } }, owner: false, search: 'Version' },
    async () => ({}),
  );
  try {
    assert.match(page.container.textContent, /Development build/);
    assert.match(page.container.textContent, /Not embedded in this build/);
    assert.ok(!page.container.textContent.includes('2026-'));
  } finally {
    await page.close();
  }
});

test('Discord, Telegram, SMTP and TrueNAS test entered configuration before saving or enabling', async () => {
  const { configurationSchemas } = await import('../../api/src/runtime-configuration.js'),
    samples = {
      discord: { DISCORD_WEBHOOK_URL: webhookFixture },
      telegram: { TELEGRAM_BOT_TOKEN: testKey, TELEGRAM_CHAT_ID: '-123' },
      email: {
        SMTP_HOST: 'smtp.example.test',
        SMTP_PORT: '587',
        SMTP_USER: '',
        SMTP_PASSWORD: '',
        NOTIFICATION_EMAIL_FROM: 'from@example.test',
        NOTIFICATION_EMAIL_TO: 'to@example.test',
        SMTP_CA_PEM: '',
      },
      truenas: {
        TRUENAS_URL: 'https://nas.example.test',
        TRUENAS_API_KEY: testKey,
        TRUENAS_API_MODE: 'current',
        TRUENAS_CA_PEM: '',
      },
    };
  for (const [service, values] of Object.entries(samples)) {
    const calls = [],
      configuration = {
        id: service,
        name: configurationSchemas[service].name,
        disabled: true,
        fields: configurationSchemas[service].fields.map(f => ({
          ...f,
          value: f.defaultValue || (f.type === 'select' || f.type === 'number' ? values[f.key] : ''),
          hasValue: false,
        })),
      },
      page = await mounted('components/ConfigurationDialog.tsx', { service, onClose() {} }, async (p, init) => {
        calls.push({ p, init });
        return p.endsWith('/test')
          ? { result: { message: 'Draft verified. Save Configuration to apply.' } }
          : configuration;
      });
    try {
      for (const field of configuration.fields.filter(f => values[f.key] && f.type !== 'select'))
        await changeControl(page.container.querySelector(`[aria-label="${field.label}"]`), values[field.key]);
      assert.equal(button(page, 'Test Connection').disabled, false);
      if (service !== 'truenas') {
        page.dom.window.confirm = () => false;
        await page.click(button(page, 'Test Connection'));
        assert.ok(!calls.some(c => c.p.endsWith('/test')));
        page.dom.window.confirm = () => true;
      }
      await page.click(button(page, 'Test Connection'));
      const request = JSON.parse(calls.find(c => c.p.endsWith('/test')).init.body);
      assert.equal(request.confirm, service !== 'truenas');
      for (const [key, value] of Object.entries(values)) if (value) assert.equal(request.configuration[key], value);
      assert.ok(!calls.some(c => c.init?.method === 'PUT' || c.init?.method === 'DELETE'));
      assert.match(page.container.querySelector('[role=status]').textContent, /Save Configuration/);
      assert.equal(button(page, 'Save Configuration').disabled, false);
    } finally {
      await page.close();
    }
  }
});
test('configuration tests validate missing inputs and preserve changed secrets on failure', async () => {
  const calls = [],
    page = await mounted(
      'components/ConfigurationDialog.tsx',
      { service: 'discord', onClose() {} },
      async (p, init) => {
        calls.push({ p, init });
        if (p.endsWith('/test')) throw Error('Discord endpoint was not found. Check that the webhook is still valid.');
        return {
          name: 'Discord',
          disabled: false,
          fields: [
            {
              key: 'DISCORD_WEBHOOK_URL',
              label: 'Webhook URL',
              type: 'password',
              required: true,
              value: '',
              hasValue: false,
            },
          ],
        };
      },
    );
  try {
    await page.click(button(page, 'Test Connection'));
    assert.ok(!calls.some(c => c.p.endsWith('/test')));
    await changeControl(page.container.querySelector('input'), webhookFixture);
    await page.click(button(page, 'Test Connection'));
    assert.match(page.container.querySelector('[role=alert]').textContent, /endpoint was not found/);
    assert.equal(page.container.querySelector('input').value, webhookFixture);
    assert.equal(button(page, 'Test Connection').disabled, false);
    assert.equal(button(page, 'Save Configuration').disabled, false);
  } finally {
    await page.close();
  }
});

test('new notification setup dialogs retain encrypted secrets and stage per-channel delivery selectors', async () => {
  const { configurationSchemas } = await import('../../api/src/runtime-configuration.js'),
    samples = {
      slack: { SLACK_WEBHOOK_URL: webhookFixture },
      teams: { TEAMS_WEBHOOK_URL: webhookFixture },
      pushover: { PUSHOVER_APP_TOKEN: testKey, PUSHOVER_USER_KEY: alternateKey },
      gotify: { GOTIFY_URL: 'https://gotify.example.test', GOTIFY_APP_TOKEN: testKey },
      webhook: { WEBHOOK_URL: webhookFixture, WEBHOOK_BEARER_TOKEN: testKey },
      ifttt: { IFTTT_EVENT: 'iclusters_alert', IFTTT_WEBHOOK_KEY: testKey },
    };
  for (const [service, values] of Object.entries(samples)) {
    const calls = [],
      schema = configurationSchemas[service];
    let configuration = {
      id: service,
      name: schema.name,
      disabled: false,
      fields: schema.fields.map(f => ({ ...f, value: f.defaultValue || '', hasValue: false })),
    };
    const page = await mounted('components/ConfigurationDialog.tsx', { service, onClose() {} }, async (p, init) => {
      calls.push({ p, init });
      if (p.endsWith('/test'))
        return { result: { message: 'Test notification delivered. Save Configuration to apply.' } };
      if (init?.method === 'PUT') {
        const body = JSON.parse(init.body);
        configuration = {
          ...configuration,
          fields: schema.fields.map(f => ({
            ...f,
            value: f.type === 'password' ? '' : body[f.key] || '',
            hasValue: !!body[f.key],
          })),
        };
        return { result: configuration };
      }
      return configuration;
    });
    try {
      for (const [key, value] of Object.entries(values)) {
        const label = schema.fields.find(f => f.key === key).label;
        await changeControl(page.container.querySelector(`[aria-label="${label}"]`), value);
      }
      const picker = page.container.querySelector('.notification-filter-picker');
      assert.equal(picker.querySelectorAll('input[type=checkbox]').length, 6);
      await page.click(picker.querySelector('.notification-filter-all input'));
      for (const label of ['Critical', 'Warning', 'Recoveries'])
        await page.click(
          [...picker.querySelectorAll('label')].find(l => l.textContent === label).querySelector('input'),
        );
      assert.ok(!calls.some(c => c.init?.method === 'PUT'));
      await page.click(button(page, 'Test Connection'));
      assert.equal(
        JSON.parse(calls.find(c => c.p.endsWith('/test')).init.body).configuration[
          service.toUpperCase() + '_NOTIFICATION_FILTER'
        ],
        'critical,warning,resolved',
      );
      await page.click(button(page, 'Save Configuration'));
      assert.equal(
        JSON.parse(calls.find(c => c.init?.method === 'PUT').init.body)[service.toUpperCase() + '_NOTIFICATION_FILTER'],
        'critical,warning,resolved',
      );
      assert.match(page.container.querySelector('.connection-success').textContent, /verified and configuration saved/);
      assert.equal(page.container.querySelectorAll('input[type=password]').length, 0);
    } finally {
      await page.close();
    }
  }
});
test('notification channels include all nine setup entries and corresponding history filters', async () => {
  const page = await settingsPage();
  try {
    await openNotifications(page);
    const rows = page.container.querySelectorAll('.notification-settings-channel');
    assert.equal(rows.length, 9);
    for (const name of ['Slack', 'Microsoft Teams', 'Pushover', 'Gotify', 'Custom Webhook', 'IFTTT'])
      assert.ok([...rows].some(r => r.textContent.includes(name)));
    for (const row of rows) assert.ok(row.querySelector('img[src]'));
  } finally {
    await page.close();
  }
});

test('notification checkboxes preserve a legacy selection and block empty saves and tests', async () => {
  const { configurationSchemas } = await import('../../api/src/runtime-configuration.js'),
    calls = [],
    schema = configurationSchemas.discord,
    page = await mounted(
      'components/ConfigurationDialog.tsx',
      { service: 'discord', onClose() {} },
      async (p, init) => {
        calls.push({ p, init });
        return {
          id: 'discord',
          name: 'Discord',
          fields: schema.fields.map(f => ({ ...f, value: f.type === 'password' ? '' : 'critical', hasValue: true })),
        };
      },
    );
  try {
    const options = () => [...page.container.querySelectorAll('.notification-filter-options input')];
    assert.deepEqual(
      options().map(i => i.checked),
      [true, false, false, false, false],
    );
    await page.click(options()[0]);
    await page.click(button(page, 'Save Configuration'));
    await page.click(button(page, 'Test Connection'));
    assert.match(page.container.querySelector('[role=alert]').textContent, /Select at least one/);
    assert.ok(!calls.some(c => ['PUT', 'POST'].includes(c.init?.method)));
    await page.click(page.container.querySelector('.notification-filter-all input'));
    assert.ok(options().every(i => i.checked));
    assert.equal(page.container.querySelector('.notification-filter-all input').indeterminate, false);
  } finally {
    await page.close();
  }
});

test('connector update popup targets one paired node and clears credentials after queued maintenance', async () => {
  const calls = [],
    revision = 'f'.repeat(64),
    page = await mounted(
      'components/ConnectorUpdateDialog.tsx',
      {
        node: { id: 'paired', name: 'Node01', hostname: 'node01', update: { version: 5, revision, available: true } },
        onClose() {},
        onUpdated() {},
      },
      async (p, init) => {
        calls.push({ p, init });
        if (p === '/ssh/fingerprint') return { fingerprint: 'SHA256:' + 'a'.repeat(43) };
        return {
          update:
            init?.method === 'POST'
              ? { state: 'connecting', revision, message: 'Connecting to selected paired host.' }
              : null,
        };
      },
    );
  try {
    const address = page.container.querySelector('[aria-label="Paired host SSH address"]');
    assert.equal(address.value, '');
    await changeControl(address, '192.0.2.15');
    await act(async () => {
      await new Promise(r => setTimeout(r, 350));
    });
    await changeControl(page.container.querySelector('[aria-label="SSH / sudo password"]'), testKey);
    for (const check of page.container.querySelectorAll('input[type=checkbox][required]')) await page.click(check);
    await act(async () => {
      page.container
        .querySelector('form')
        .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    const write = calls.find(c => c.p === '/node-agents/paired/update' && c.init?.method === 'POST');
    assert.ok(write);
    const body = JSON.parse(write.init.body);
    assert.equal(body.revision, revision);
    assert.equal(body.confirm, true);
    assert.equal(body.host, '192.0.2.15');
    assert.equal(page.container.querySelector('[aria-label="SSH / sudo password"]').value, '');
    assert.match(page.container.textContent, /Connecting to selected/);
    assert.ok(!JSON.stringify(localStorage).includes(testKey));
    assert.ok(!calls.some(c => c.p.includes('/guest/')));
  } finally {
    await page.close();
  }
});

test('Connections offers one update notice per paired node and opens its update flow', async () => {
  const revision = 'a'.repeat(64),
    node = {
      id: 'paired',
      name: 'Node01',
      hostname: 'node01',
      kind: 'proxmox',
      online: true,
      version: 5,
      update: { version: 5, revision, available: true },
      hosts: [],
    },
    page = await mounted('components/ConnectionManager.tsx', {}, async p => {
      if (p === '/auth/me') return { user: { role: 'owner' } };
      if (p === '/node-agents') return { nodes: [node] };
      if (p === '/connections/health')
        return {
          connections: [
            {
              id: 'paired',
              agentId: 'paired',
              kind: 'proxmox',
              provider: 'proxmox',
              name: 'Node01',
              endpoint: 'node01',
              method: 'Paired Proxmox node',
              status: 'online',
              issues: [],
            },
            {
              id: 'paired:qemu/101',
              agentId: 'paired',
              kind: 'docker',
              provider: 'docker',
              name: 'Guest',
              endpoint: 'node01',
              status: 'online',
              issues: [],
            },
          ],
        };
      if (p === '/notifications') return { channels: [], history: [] };
      if (p === '/configuration/ai') return { fields: [] };
      if (p.startsWith('/connections/proxmox/guests')) return { guests: [] };
      if (p === '/connections/proxmox') return { cluster: null };
      if (p === '/connections/docker') return { connection: null };
      if (p === '/docker/hosts') return { hosts: [] };
      if (p.endsWith('/update')) return { update: null };
      if (p === '/ssh/fingerprint') return { fingerprint: 'SHA256:' + 'a'.repeat(43) };
      return {};
    });
  try {
    assert.equal(page.container.querySelectorAll('.connector-update-notice .btn').length, 1);
    await page.click(button(page, 'Update connector · Node01'));
    assert.match(page.container.querySelector('[role=dialog]').textContent, /Update connector · Node01/);
    assert.equal(page.container.querySelector('[aria-label="Paired host SSH address"]').value, '');
  } finally {
    await page.close();
  }
});

test('connector popup automatically checks the Proxmox IP and retries lookup failures without manual verification', async () => {
  const calls = [],
    page = await mounted(
      'components/ConnectorUpdateDialog.tsx',
      {
        node: { id: 'paired', name: 'Node01', hostname: 'node01', update: { version: 5, revision: 'a'.repeat(64) } },
        onClose() {},
        onUpdated() {},
      },
      async (p, init) => {
        calls.push({ p, init });
        if (p.endsWith('/ssh-target')) return { host: '192.0.2.10', source: 'proxmox' };
        if (p === '/ssh/fingerprint') {
          if (calls.filter(c => c.p === p).length === 1)
            throw Error('SSH connection failed: getaddrinfo EAI_AGAIN node01');
          return { fingerprint: 'SHA256:' + 'a'.repeat(43) };
        }
        return { update: null };
      },
    );
  try {
    await act(async () => new Promise(r => setTimeout(r, 350)));
    assert.equal(page.container.querySelector('[aria-label="Paired host SSH address"]').value, '192.0.2.10');
    assert.match(page.container.querySelector('[role=alert]').textContent, /Enter the paired host’s IP address/);
    assert.equal(page.container.querySelector('.ssh-fingerprint'), null);
    assert.match(page.container.querySelector('.ssh-host-status').textContent, /required/);
    await page.click(page.container.querySelector('[aria-label="Retry SSH verification"]'));
    await act(async () => new Promise(r => setTimeout(r, 350)));
    assert.match(page.container.querySelector('.ssh-host-status').textContent, /checked automatically/);
    assert.equal(page.container.querySelector('[role=alert]'), null);
    assert.equal(JSON.parse(calls.filter(c => c.p === '/ssh/fingerprint').at(-1).init.body).host, '192.0.2.10');
    await changeControl(page.container.querySelector('[aria-label="Paired host SSH address"]'), '192.0.2.11');
    assert.doesNotMatch(page.container.querySelector('.ssh-host-status').textContent, /checked automatically/);
  } finally {
    await page.close();
  }
});

test('successful saved connection tests show a message then close, while failures stay open', async () => {
  for (const failure of [false, true]) {
    let closed = 0;
    const page = await mounted(
      'components/ConfigurationDialog.tsx',
      {
        service: 'discord',
        onClose() {
          closed++;
        },
      },
      async p => {
        if (p.endsWith('/test')) {
          if (failure) throw Error('Provider unavailable');
          return { result: { message: 'Verified' } };
        }
        return {
          id: 'discord',
          name: 'Discord',
          disabled: false,
          fields: [
            {
              key: 'DISCORD_WEBHOOK_URL',
              label: 'Webhook URL',
              type: 'password',
              required: true,
              value: '',
              hasValue: true,
            },
          ],
        };
      },
    );
    try {
      await page.click(button(page, 'Test Connection'));
      if (failure) {
        assert.equal(page.container.querySelector('.connection-success'), null);
        assert.match(page.container.querySelector('[role=alert]').textContent, /Provider unavailable/);
      } else {
        assert.match(page.container.querySelector('.connection-success').textContent, /delivered successfully/);
        assert.equal(closed, 0);
      }
      await act(async () => {
        await new Promise(r => setTimeout(r, 2100));
      });
      assert.equal(closed, failure ? 0 : 1);
    } finally {
      await page.close();
    }
  }
});
test('draft tests keep the configuration form open until the verified draft is saved', async () => {
  let closed = 0,
    saved = false;
  const config = () => ({
    id: 'discord',
    name: 'Discord',
    disabled: false,
    fields: [
      {
        key: 'DISCORD_WEBHOOK_URL',
        label: 'Webhook URL',
        type: 'password',
        required: true,
        value: '',
        hasValue: saved,
      },
    ],
  });
  const page = await mounted(
    'components/ConfigurationDialog.tsx',
    {
      service: 'discord',
      onClose() {
        closed++;
      },
    },
    async (p, init) => {
      if (p.endsWith('/test')) return { result: { message: 'Connection test successful.' } };
      if (init?.method === 'PUT') {
        saved = true;
        return { result: config() };
      }
      return config();
    },
  );
  try {
    await changeControl(page.container.querySelector('input'), webhookFixture);
    await page.click(button(page, 'Test Connection'));
    assert.equal(page.container.querySelector('.connection-success'), null);
    assert.match(page.container.textContent, /Save Configuration to apply/);
    await act(async () => {
      await new Promise(r => setTimeout(r, 2100));
    });
    assert.equal(closed, 0);
    await page.click(button(page, 'Save Configuration'));
    assert.ok(page.container.querySelector('.connection-success'));
    await act(async () => {
      await new Promise(r => setTimeout(r, 2100));
    });
    assert.equal(closed, 1);
  } finally {
    await page.close();
  }
});
test('success timer is cancelled on unmount and uses the latest close callback', async () => {
  let closed = 0;
  const page = await mounted(
    'components/UI.tsx',
    {
      message: 'Connected.',
      onDone() {
        closed++;
      },
    },
    async () => ({}),
    true,
    false,
    'ConnectionSuccess',
  );
  try {
    await page.render({
      message: 'Connected.',
      onDone() {
        closed += 2;
      },
    });
    await act(async () => {
      await new Promise(r => setTimeout(r, 2100));
    });
    assert.equal(closed, 2);
  } finally {
    await page.close();
  }
  let cancelled = 0;
  const other = await mounted(
    'components/UI.tsx',
    {
      message: 'Connected.',
      onDone() {
        cancelled++;
      },
    },
    async () => ({}),
    true,
    false,
    'ConnectionSuccess',
  );
  await other.close();
  await new Promise(r => setTimeout(r, 2100));
  assert.equal(cancelled, 0);
});

test('configuration saves show success and close without a prior test, while failed saves retain the draft', async () => {
  for (const failure of [false, true]) {
    let closed = 0;
    const writes = [];
    const configuration = {
      id: 'truenas',
      name: 'TrueNAS',
      disabled: false,
      fields: [
        { key: 'TRUENAS_URL', label: 'HTTPS endpoint', type: 'url', required: true, value: 'https://old.example.test' },
      ],
    };
    const page = await mounted(
      'components/ConfigurationDialog.tsx',
      {
        service: 'truenas',
        onClose() {
          closed++;
        },
      },
      async (p, init) => {
        if (init?.method === 'PUT') {
          writes.push(JSON.parse(init.body));
          if (failure) throw Error('Configuration could not be saved');
          return { result: configuration };
        }
        assert.ok(!p.endsWith('/test'));
        return configuration;
      },
    );
    try {
      await changeControl(page.container.querySelector('input'), 'https://new.example.test');
      await page.click(button(page, 'Save Configuration'));
      assert.equal(writes[0].TRUENAS_URL, 'https://new.example.test');
      assert.equal(closed, 0);
      if (failure) {
        assert.equal(page.container.querySelector('.connection-success'), null);
        assert.equal(page.container.querySelector('input').value, 'https://new.example.test');
        assert.match(page.container.querySelector('[role=alert]').textContent, /could not be saved/);
      } else {
        assert.match(
          page.container.querySelector('.connection-success').textContent,
          /Configuration saved successfully/,
        );
        assert.ok(!page.container.textContent.includes('Connection verified and'));
      }
      await act(async () => {
        await new Promise(r => setTimeout(r, 2100));
      });
      assert.equal(closed, failure ? 0 : 1);
    } finally {
      await page.close();
    }
  }
});

test('central guest setup lists only unresolved VMs and installs the selected agent without Docker', async () => {
  const calls = [];
  let complete = false,
    changed = 0;
  const guest = {
    id: '101',
    node: 'n1',
    name: 'Target VM',
    power: 'running',
    status: 'disabled',
    detail: 'Agent disabled',
  };
  const page = await mounted(
    'components/GuestConnections.tsx',
    { section: 'setup', hasCluster: true, onChanged: () => changed++ },
    async (p, init) => {
      calls.push({ p, init });
      if (p === '/node-agents') return { nodes: [] };
      if (p.startsWith('/connections/proxmox/guests'))
        return {
          guests: [
            { id: '100', node: 'n1', name: 'Verified VM', status: 'connected' },
            { ...guest, status: complete ? 'connected' : 'disabled' },
          ],
        };
      if (p === '/ssh/fingerprint') return { fingerprint: 'SHA256:' + 'a'.repeat(43) };
      if (p === '/node-agents/guest/agent') {
        complete = true;
        return {
          result: {
            agentVerified: true,
            requiresPowerCycle: false,
            message: 'QEMU Guest Agent installed, enabled and verified successfully.',
          },
        };
      }
      throw Error('Unexpected ' + p);
    },
  );
  try {
    assert.equal(page.container.querySelector('[data-vm-id="100"]'), null);
    await page.click(button(page, 'Set Up Guest Agent'));
    assert.match(page.container.querySelector('[role=dialog]').textContent, /Target VM/);
    assert.match(page.container.querySelector('[role=dialog]').textContent, /Docker is not installed/);
    const host = page.container.querySelector('input[name=host]');
    await changeControl(host, '192.0.2.101');
    await act(async () => new Promise(r => setTimeout(r, 300)));
    page.container.querySelector('input[name=password]').value = testPassword;
    await act(async () => {
      page.container
        .querySelector('.modal form')
        .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    const body = JSON.parse(calls.find(c => c.p === '/node-agents/guest/agent').init.body);
    assert.equal(body.purpose, 'guest-agent');
    assert.equal(body.vmid, '101');
    assert.equal(body.node, 'n1');
    assert.ok(page.container.querySelector('.connection-success'));
    assert.equal(page.container.querySelector('input[name=password]'), null);
    assert.equal(changed, 0);
    await act(async () => new Promise(r => setTimeout(r, 2100)));
    assert.equal(page.container.querySelector('[role=dialog]'), null);
    assert.equal(page.container.querySelector('[data-vm-id="101"]'), null);
    assert.equal(changed, 1);
  } finally {
    await page.close();
  }
});
test('guest power-cycle requirement stays pending until this VM verifies, and recheck errors are shown', async () => {
  let state = 'disabled',
    fail = false;
  const page = await mounted(
    'components/GuestConnections.tsx',
    { section: 'setup', hasCluster: true, onChanged() {} },
    async p => {
      if (p === '/node-agents') return { nodes: [] };
      if (p.startsWith('/connections/proxmox/guests')) {
        if (fail) throw Error('Fixture API unavailable');
        return {
          guests: [{ id: '101', node: 'n1', name: 'Needs channel', status: state, detail: 'Channel disabled' }],
        };
      }
      if (p === '/ssh/fingerprint') return { fingerprint: 'SHA256:' + 'a'.repeat(43) };
      return {
        result: { agentVerified: false, requiresPowerCycle: true, message: 'Full shutdown and start required.' },
      };
    },
  );
  try {
    await page.click(button(page, 'Set Up Guest Agent'));
    await changeControl(page.container.querySelector('input[name=host]'), '192.0.2.101');
    await act(async () => new Promise(r => setTimeout(r, 300)));
    page.container.querySelector('input[name=password]').value = testPassword;
    await act(async () => {
      page.container
        .querySelector('.modal form')
        .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    assert.ok(page.container.querySelector('[data-vm-id="101"]'));
    assert.equal(page.container.querySelector('.connection-success'), null);
    assert.match([...document.body.querySelectorAll('[role=dialog]')].at(-1).textContent, /Restart VM/);
    await page.click([...document.body.querySelectorAll('button')].find(b => b.textContent === 'Later'));
    assert.match(page.container.querySelector('.connection-next-step').textContent, /Shutdown and start required/);
    fail = true;
    await page.click(button(page, 'Recheck Guest Agent'));
    assert.match(page.container.querySelector('.modal [role=alert]').textContent, /Fixture API unavailable/);
    fail = false;
    state = 'connected';
    await page.click(button(page, 'Recheck Guest Agent'));
    assert.ok(page.container.querySelector('.connection-success'));
  } finally {
    await page.close();
  }
});
test('Docker guest installation verifies the exact host before success and defers host selection until closing', async () => {
  let installed = false;
  const calls = [];
  const node = { id: 'n', name: 'node01', version: 5, online: true, hosts: [] };
  const page = await mounted(
    'components/GuestConnections.tsx',
    { section: 'setup', hasCluster: false, onChanged() {} },
    async (p, init) => {
      calls.push({ p, init });
      if (p === '/node-agents')
        return {
          nodes: [
            { ...node, hosts: installed ? [] : [{ id: 'lxc/133', name: 'Container 133', setup: true, online: false }] },
          ],
        };
      if (p === '/node-agents/guest/setup') {
        installed = true;
        return { result: { message: 'Installed' } };
      }
      if (p === '/docker/hosts')
        return {
          hosts: [
            { id: 'other', online: true },
            { id: 'n:lxc/133', online: true },
          ],
        };
      if (p === '/docker/hosts/n%3Alxc%2F133/verify') return { host: { version: '29' } };
      throw Error('Unexpected ' + p);
    },
  );
  try {
    await page.click(button(page, 'Set Up Docker'));
    assert.match(page.container.querySelector('[role=dialog]').textContent, /Linux SSH account password/);
    await page.click(button(page, 'Install Docker & Verify'));
    assert.equal(JSON.parse(calls.find(c => c.p === '/node-agents/guest/setup').init.body).host, 'n:lxc/133');
    assert.ok(page.container.querySelector('.connection-success'));
    assert.equal(localStorage.getItem('iclusters_docker_host'), null);
    await act(async () => new Promise(r => setTimeout(r, 2100)));
    assert.equal(localStorage.getItem('iclusters_docker_host'), 'n:lxc/133');
    assert.equal(page.container.querySelector('[data-guest-host="n:lxc/133"]'), null);
    assert.ok(!calls.some(c => c.p.includes('other/verify')));
  } finally {
    await page.close();
  }
});
test('legacy notification settings open the central workspace without duplicate settings forms', async () => {
  const calls = [];
  const page = await mounted(
    'pages/Settings.tsx',
    {},
    async p => {
      calls.push(p);
      if (p === '/settings') return { settings: {}, system: {} };
      if (p === '/auth/me') return { user: { role: 'owner' } };
      if (p === '/connections/proxmox') return { cluster: null };
      if (p === '/connections/docker') return { connection: null };
      if (p === '/node-agents') return { nodes: [] };
      if (p === '/connections/health') return { connections: [] };
      if (p === '/configuration/ai') return { fields: [] };
      if (p === '/notifications')
        return {
          channels: [],
          history: [],
          preferences: { enabled: false, channels: {}, notifyResolved: true, minimumSeverity: 'info' },
        };
      throw Error('Unexpected ' + p);
    },
    true,
    false,
    'default',
    '/settings?tab=Notifications',
  );
  try {
    assert.ok(page.container.querySelector('.notification-settings-channels'));
    assert.equal(page.container.querySelector('#iclusters-settings-form'), null);
    assert.equal(page.container.querySelectorAll('.settings-overview-tabs button').length, 5);
    assert.ok(
      ![...page.container.querySelectorAll('.settings-overview-tabs button')].some(
        b => b.textContent === 'Notifications',
      ),
    );
    assert.ok(calls.includes('/notifications'));
  } finally {
    await page.close();
  }
});
test('per-VM permission repair starts with only the affected pending VM selected', async () => {
  const data = {
    endpoint: 'https://pve.test:8006',
    trustedTls: true,
    connectionId: 'fixture',
    guests: [
      { id: '100', name: 'Other VM', node: 'n1' },
      { id: '101', name: 'Affected VM', node: 'n1' },
    ],
  };
  const page = await mounted(
    'components/GuestPermissionRepair.tsx',
    { initialVmId: '101', onClose() {}, onRepaired() {} },
    async () => data,
  );
  try {
    assert.equal(page.container.querySelector('[aria-label="Allow discovery for Other VM (100)"]').checked, false);
    assert.equal(page.container.querySelector('[aria-label="Allow discovery for Affected VM (101)"]').checked, true);
    assert.equal(page.container.querySelector('[aria-label="Approve selected guest permissions"]').checked, false);
  } finally {
    await page.close();
  }
});

test('acknowledging an alert clears its bell count immediately while keeping the unresolved issue visible', async () => {
  const feed = headerFixture();
  feed.attention[0].status = 'active';
  feed.acknowledgedCount = 0;
  feed.badgeCount = 1;
  const page = await mounted('components/HeaderNotifications.tsx', {}, async () => structuredClone(feed));
  try {
    assert.equal(page.container.querySelector('.notification-bell-count').textContent, '1');
    await page.click(page.container.querySelector('.notification-bell'));
    feed.attention[0].status = 'acknowledged';
    feed.acknowledgedCount = 1;
    feed.badgeCount = 0;
    await act(async () => {
      window.dispatchEvent(new page.dom.window.Event('iclusters-api-write'));
      await new Promise(r => setTimeout(r, 0));
    });
    assert.equal(page.container.querySelector('.notification-bell-count'), null);
    assert.equal(page.container.querySelector('.notification-bell').classList.contains('needs-attention'), false);
    assert.match(page.container.querySelector('[role=dialog]').textContent, /Acknowledged · still unresolved/);
    assert.match(
      page.container.querySelector('.header-notification-summary').textContent,
      /0 need attention · 1 acknowledged/,
    );
  } finally {
    await page.close();
  }
});

test('Docker pending inventory never claims the host is disconnected and recovers after the read', async () => {
  let release;
  const pending = new Promise(resolve => (release = resolve)),
    data = {
      host: { hostname: 'test-engine', version: '28', cores: 2, memoryTotal: 1024 ** 3 },
      containers: [],
      images: [],
      volumes: [],
      networks: [],
      stacks: [],
    };
  const page = await mounted('pages/Docker.tsx', {}, async p =>
    p === '/docker' ? pending : p === '/auth/me' ? { user: { role: 'owner' } } : { hosts: [], directEnabled: true },
  );
  try {
    assert.ok(page.container.querySelector('h1 [role=status] .report-loading-circle'));
    assert.ok(!page.container.querySelector('h1').textContent.includes('Not connected'));
    assert.ok(!page.container.querySelector('h1').textContent.includes('Unavailable'));
    await act(async () => {
      release(data);
      await new Promise(r => setTimeout(r, 0));
    });
    assert.match(page.container.querySelector('h1').textContent, /test-engine/);
    assert.equal(page.container.querySelector('.docker-host-heading>.badge').textContent, 'Connected');
  } finally {
    await page.close();
  }
});

test('Site information exposes no change handler or autosave form for owners', async () => {
  const page = await settingsPage();
  try {
    const input = page.container.querySelector('input[name=siteName]');
    assert.equal(input.readOnly, true);
    const props = input[Object.keys(input).find(k => k.startsWith('__reactProps'))];
    assert.equal(props.onChange, undefined);
    await leaveField(page, 'input[name=siteName]');
    assert.ok(!page.calls.some(c => c.init?.method === 'PUT'));
    assert.equal(iconButton(page, 'Edit Site Information'), null);
  } finally {
    await page.close();
  }
});

test('Refresh saves retain site information changed on the server', async () => {
  const page = await settingsPage(),
    original = globalThis.__auditApi;
  try {
    await changeControl(page.container.querySelector('input[name=refresh]'), '90');
    globalThis.__auditApi = async (p, init) => {
      const result = await original(p, init);
      if (p === '/settings' && !init?.method)
        return {
          ...result,
          settings: { ...result.settings, siteName: 'Server name', description: 'New server description' },
        };
      return result;
    };
    await leaveField(page, 'input[name=refresh]');
    const submitted = JSON.parse(page.calls.find(c => c.init?.method === 'PUT').init.body);
    assert.equal(submitted.siteName, 'Server name');
    assert.equal(submitted.description, 'New server description');
    assert.equal(submitted.refresh, 90);
  } finally {
    globalThis.__auditApi = original;
    await page.close();
  }
});

test('Provider diagnostics can target one Docker host and display incomplete results truthfully', async () => {
  const calls = [],
    page = await mounted('components/IntegrationChecks.tsx', {}, async p => {
      calls.push(p);
      if (p === '/docker/hosts') return { hosts: [{ id: 'a:qemu/1', node: 'Node A', name: 'Engine' }] };
      return {
        checks: [
          { provider: 'docker:a:qemu/1', method: '/networks', status: 'not-checked', message: 'Time budget reached' },
        ],
        complete: false,
        versions: {},
        note: 'Read-only checks',
      };
    });
  try {
    await changeControl(page.container.querySelector('[aria-label="Diagnostic scope"]'), 'a:qemu/1');
    await page.click(button(page, 'Run read-only checks'));
    assert.ok(calls.includes('/diagnostics?dockerHost=a%3Aqemu%2F1'));
    assert.match(page.container.textContent, /Some reads were not run/);
    assert.match(page.container.textContent, /not-checked/);
  } finally {
    await page.close();
  }
});

test('unconfirmed VM power exposes provider review without installation or start advice', async () => {
  const calls = [];
  const page = await mounted(
    'components/GuestConnections.tsx',
    { section: 'setup', hasCluster: true, onChanged() {} },
    async (p, init) => {
      calls.push({ p, init });
      if (p === '/node-agents') return { nodes: [] };
      if (p === '/connections/proxmox/guests')
        return {
          guests: [
            {
              id: '201',
              node: 'node02',
              name: 'media-server',
              power: 'unknown',
              status: 'power_unknown',
              detail: 'Verify the VM and its node in Proxmox.',
            },
          ],
        };
      throw Error('Unexpected ' + p);
    },
  );
  try {
    assert.match(page.container.textContent, /Power state unconfirmed/);
    assert.ok(page.container.querySelector('a[href="/proxmox?tab=Virtual%20Machines"]'));
    assert.equal(button(page, 'Install / Start Guest Agent'), undefined);
    assert.ok(!page.container.textContent.includes('VM stopped'));
    assert.ok(calls.every(c => !c.init?.method));
  } finally {
    await page.close();
  }
});

test('notification refresh failure does not present cached badge counts as current and labels retained observations', async () => {
  let failed = false;
  const feed = headerFixture();
  feed.attention[0].status = 'active';
  feed.attention[0].verification = 'unverified';
  feed.attention[0].details = 'The last check timed out.';
  feed.attention[0].lastVerified = '2026-10-20T10:00:00Z';
  const page = await mounted('components/HeaderNotifications.tsx', {}, async () => {
    if (failed) throw Error('Feed unavailable');
    return structuredClone(feed);
  });
  try {
    await page.click(page.container.querySelector('.notification-bell'));
    assert.match(page.container.textContent, /Current condition unverified/);
    assert.match(page.container.textContent, /Last confirmed:/);
    assert.match(page.container.textContent, /First reported:/);
    assert.match(page.container.textContent, /The last check timed out/);
    assert.equal(page.container.querySelector('.notification-bell-count').textContent, '1');
    failed = true;
    await page.click(button(page, 'Refresh'));
    assert.equal(page.container.querySelector('.notification-bell-count'), null);
    assert.match(page.container.querySelector('.header-notification-summary').textContent, /status unavailable/);
    assert.match(page.container.textContent, /Docker host offline/);
    failed = false;
    await page.click(button(page, 'Refresh'));
    assert.equal(page.container.querySelector('.notification-bell-count').textContent, '1');
  } finally {
    await page.close();
  }
});

test('Proxmox Save verifies full management in one request without a power popup', async () => {
  const calls = [],
    page = await mounted(
      'components/ClusterConnection.tsx',
      { compact: true, label: 'Connect Proxmox' },
      async (p, init) => {
        calls.push({ p, init });
        if (p === '/auth/me') return { user: { role: 'owner' } };
        if (p === '/connections/proxmox' && init?.method === 'PUT')
          return {
            nodes: [{ name: 'pve', status: 'online' }],
            management: { verified: true, power: true, configuration: true },
          };
        if (p === '/connections/proxmox') return { cluster: null };
        throw Error('Unexpected ' + p);
      },
      true,
      false,
      'ClusterConnection',
    );
  try {
    await page.click(button(page, 'Connect Proxmox'));
    assert.equal(page.container.querySelector('[aria-label="Proxmox connection access"]'), null);
    const form = page.container.querySelector('.cluster-form');
    assert.equal(form.querySelector('[name=verifyTls]').checked, true);
    assert.equal(form.querySelectorAll('details').length, 1);
    assert.equal(form.querySelector('details').open, false);
    assert.match(form.querySelector('summary').textContent, /Create your Proxmox user/);
    assert.ok(!form.textContent.includes('Advanced certificate settings'));
    assert.ok(!form.textContent.includes('What loads automatically'));
    assert.match(form.textContent, /API Token Permission/);
    assert.match(form.textContent, /User Permission/);
    assert.match(form.textContent, /PVEAdmin/);
    assert.equal(button(page, 'Save').textContent, 'Save');
    for (const [name, value] of Object.entries({
      name: 'Lab',
      host: 'pve.test',
      tokenId: 'hub@pve!controller',
      tokenSecret: testKey,
    }))
      form.querySelector(`[name=${name}]`).value = value;
    await act(async () => {
      form.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    const writes = calls.filter(c => c.init?.method === 'PUT');
    assert.equal(writes.length, 1);
    const body = JSON.parse(writes[0].init.body);
    assert.equal(body.verifyTls, true);
    assert.equal(body.management, true);
    assert.ok(page.container.querySelector('.connection-success'));
    assert.match(page.container.textContent, /power and configuration access verified/);
    assert.equal(page.container.querySelector('[aria-label="Proxmox administrator password"]'), null);
    assert.ok(!calls.some(c => c.p.includes('power-permissions')));
  } finally {
    await page.close();
  }
});

test('Proxmox spins only the active connection action while blocking other buttons', async () => {
  let pending;
  const page = await mounted(
    'components/ClusterConnection.tsx',
    { compact: true, label: 'Connect Proxmox' },
    async (path, options) => {
      if (path === '/auth/me') return { user: { role: 'owner' } };
      if (path === '/connections/proxmox' && !options?.method) return { cluster: null };
      if (path === '/connections/proxmox/test' || (path === '/connections/proxmox' && options.method === 'PUT'))
        return pending.promise;
      assert.fail('Unexpected request: ' + path);
    },
    true,
    false,
    'ClusterConnection',
  );
  try {
    await page.click(button(page, 'Connect Proxmox'));
    const form = page.container.querySelector('.cluster-form');
    for (const [name, value] of Object.entries({
      name: 'Lab',
      host: 'pve.test',
      tokenId: 'hub@pve!controller',
      tokenSecret: testKey,
    }))
      form.elements[name].value = value;
    const actions = [...form.querySelectorAll('.modal-actions button')];
    for (const [control, label] of [
      [actions[1], 'Testing Connection…'],
      [actions[2], 'Connecting…'],
    ]) {
      pending = Promise.withResolvers();
      await page.click(control);
      assert.deepEqual([...page.container.querySelectorAll('button[aria-busy=true]')], [control]);
      assert.equal(control.textContent, label);
      assert.ok(actions.every(action => action.disabled));
      await act(async () => {
        pending.resolve({ nodes: [], management: { verified: true } });
      });
      assert.equal(page.container.querySelector('button[aria-busy=true]'), null);
    }
    assert.ok(page.container.querySelector('.connection-success'));
  } finally {
    await page.close();
  }
});

test('Proxmox permission failure stays in the form and retains saved certificate policy', async () => {
  let submitted,
    fail = true;
  const page = await mounted(
    'components/ClusterConnection.tsx',
    { compact: true, label: 'Edit' },
    async (p, init) => {
      if (p === '/auth/me') return { user: { role: 'owner' } };
      if (p === '/connections/proxmox' && !init?.method)
        return {
          cluster: { name: 'Lab', host: 'pve.test', port: 8006, tokenId: 'app@pve!hub', verifyTls: true, hasCa: true },
        };
      submitted = JSON.parse(init.body);
      if (fail)
        throw Error(
          'Proxmox management access is incomplete at /: Sys.Audit, VM.Audit. Assign PVEAdmin to both the user and token.',
        );
      return { nodes: [], management: { verified: true } };
    },
    true,
    false,
    'ClusterConnection',
  );
  try {
    await page.click(button(page, 'Edit'));
    const form = page.container.querySelector('.cluster-form');
    form.querySelector('[name=tokenSecret]').value = testPassword;
    const submit = () =>
      act(async () => {
        form.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
        await new Promise(r => setTimeout(r, 0));
      });
    await submit();
    assert.equal(submitted.verifyTls, true);
    assert.equal(submitted.ca, undefined);
    assert.match(form.querySelector('[role=alert]').textContent, /PVEAdmin/);
    const checklist = form.querySelector('.cluster-access-checklist');
    assert.equal(checklist.querySelectorAll('li').length, 4);
    assert.match(checklist.querySelector('p').textContent, /all four Proxmox settings/);
    assert.doesNotMatch(checklist.querySelector('p').textContent, /Sys.Audit/);
    assert.equal(checklist.querySelector('details').open, false);
    assert.match(checklist.querySelector('details').textContent, /Sys.Audit/);
    assert.equal(form.querySelector('[name=tokenSecret]').value, testPassword);
    assert.equal(page.container.querySelector('.connection-success'), null);
    fail = false;
    await submit();
    assert.ok(page.container.querySelector('.connection-success'));
  } finally {
    await page.close();
  }
});

test('power setup applies only the selected guests and clears temporary administrator credentials', async () => {
  let submitted;
  const page = await mounted(
    'components/GuestPermissionRepair.tsx',
    { mode: 'power', onClose() {}, onRepaired() {} },
    async (p, init) => {
      assert.equal(p, '/connections/proxmox/power-permissions');
      if (init?.method === 'POST') {
        submitted = JSON.parse(init.body);
        return { verified: true, vmids: ['101'], changed: true };
      }
      return {
        trustedTls: false,
        endpoint: 'https://pve.test:8006',
        user: 'hub@pve',
        tokenId: 'hub@pve!controller',
        connectionId: 'power-bound',
        totalCount: 2,
        guests: [
          { id: '101', name: 'VM', kind: 'VM', node: 'pve' },
          { id: '200', name: 'CT', kind: 'CT', node: 'pve' },
        ],
      };
    },
  );
  try {
    const checkbox = page.container.querySelector('[aria-label="Allow power control for CT (200)"]');
    await changeControl(checkbox, false);
    await changeControl(page.container.querySelector('[aria-label="Proxmox administrator password"]'), testPassword);
    await changeControl(page.container.querySelector('[aria-label="Approve selected guest permissions"]'), true);
    await act(async () => {
      page.container
        .querySelector('form')
        .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    assert.deepEqual(submitted.vmids, ['101']);
    assert.equal(submitted.connectionId, 'power-bound');
    assert.equal(submitted.confirm, true);
    assert.match(page.container.textContent, /Power management access successfully verified/);
    assert.ok(!page.container.querySelector('[aria-label="Proxmox administrator password"]')?.value);
    assert.equal(localStorage.getItem(testPassword), null);
  } finally {
    await page.close();
  }
});

test('TrueNAS connects with endpoint and API key while certificate settings remain optional', async () => {
  const { configurationSchemas } = await import('../../api/src/runtime-configuration.js'),
    calls = [],
    schema = configurationSchemas.truenas;
  const config = {
    id: 'truenas',
    name: 'TrueNAS',
    disabled: false,
    fields: schema.fields.map(f => ({ ...f, value: f.defaultValue || '', hasValue: false })),
  };
  const page = await mounted(
    'components/ConfigurationDialog.tsx',
    { service: 'truenas', onClose() {} },
    async (p, init) => {
      if (!init?.method) return config;
      const body = JSON.parse(init.body);
      calls.push({ p, body });
      return p.endsWith('/test') ? { result: { message: 'TrueNAS connection verified.' } } : { result: config };
    },
  );
  try {
    const advanced = [...page.container.querySelectorAll('details')].find(
      d => d.querySelector('summary')?.textContent === 'Advanced certificate settings (optional)',
    );
    assert.ok(advanced);
    assert.equal(advanced.open, false);
    const main = page.container.querySelector('.configuration-fields');
    assert.equal(main.querySelectorAll('input,select,textarea').length, 3);
    assert.equal(main.querySelector('textarea'), null);
    assert.equal(advanced.querySelector('[aria-label="Verify server certificate"]').value, 'true');
    await changeControl(page.container.querySelector('[aria-label="HTTPS endpoint"]'), 'https://nas.test');
    await changeControl(page.container.querySelector('[aria-label="API key"]'), testKey);
    await page.click(button(page, 'Test Connection'));
    assert.equal(calls[0].body.configuration.TRUENAS_VERIFY_TLS, 'true');
    assert.equal(calls[0].body.configuration.TRUENAS_CA_PEM, '');
    assert.match(page.container.textContent, /Connection test successful/);
    await page.click(button(page, 'Save Configuration'));
    assert.equal(calls[1].body.TRUENAS_VERIFY_TLS, 'true');
    assert.equal(calls[1].body.TRUENAS_API_KEY, testKey);
    assert.ok(page.container.querySelector('.connection-success'));
  } finally {
    await page.close();
  }
});

test('SSH fingerprints are masked until explicitly revealed and can be hidden again', async () => {
  const fingerprint = 'SHA256:private-screen-fingerprint',
    page = await mounted('components/SSHFingerprintValue.tsx', { fingerprint, pending: 'Loading' }, async () => ({}));
  try {
    assert.ok(!page.container.textContent.includes(fingerprint));
    assert.equal(page.container.querySelector('code').textContent, 'SHA256:••••••••••••••••');
    await page.click(page.container.querySelector('[aria-label="Show SSH fingerprint"]'));
    assert.ok(page.container.textContent.includes(fingerprint));
    assert.equal(
      page.container.querySelector('[aria-label="Hide SSH fingerprint"]').getAttribute('aria-expanded'),
      'true',
    );
    await page.click(page.container.querySelector('[aria-label="Hide SSH fingerprint"]'));
    assert.ok(!page.container.textContent.includes(fingerprint));
    assert.equal(page.container.querySelector('input'), null);
  } finally {
    await page.close();
  }
});

test('Proxmox node selection opens automatic SSH without generating a manual code', async () => {
  const calls = [],
    page = await mounted('components/PairConnector.tsx', { kind: 'proxmox' }, async (p, init) => {
      calls.push({ p, init });
      if (p === '/node-agents/pairing-targets?kind=proxmox')
        return {
          targets: [
            { id: 'node:n1', name: 'n1', label: 'n1 · Proxmox node' },
            { id: 'node:n2', name: 'n2', label: 'n2 · Proxmox node' },
          ],
        };
      if (p.startsWith('/node-agents/automatic-pairing/target')) return { host: '192.0.2.2', connectionId: 'fixture' };
      throw Error('Unexpected ' + p);
    });
  try {
    assert.equal(button(page, 'Generate Pairing Code'), undefined);
    assert.equal(button(page, 'Connect Automatically with SSH').disabled, true);
    await changeControl(page.container.querySelector('[aria-label="Proxmox node"]'), 'node:n2');
    await page.click(button(page, 'Connect Automatically with SSH'));
    assert.ok(calls.some(c => c.p === '/node-agents/automatic-pairing/target?node=n2'));
    assert.ok(!calls.some(c => c.p === '/node-agents/pairing'));
    assert.ok(page.dom.window.document.querySelector('.ssh-pairing-popup .automatic-node-pairing'));
    assert.equal(page.container.querySelector('.automatic-node-pairing'), null);
    assert.ok(
      [...page.dom.window.document.querySelectorAll('.ssh-pairing-popup button')].some(
        b => b.textContent === 'Back to host selection',
      ),
    );
  } finally {
    await page.close();
  }
});

test('automatic node pairing resolves the selected IP, requires approvals, clears credentials and verifies by polling', async () => {
  const calls = [];
  let done = 0;
  const fingerprint = 'SHA256:' + 'a'.repeat(43);
  const page = await mounted(
    'components/AutomaticNodePairing.tsx',
    {
      node: 'node01',
      onBusy() {},
      onComplete() {
        done++;
      },
    },
    async (p, init) => {
      calls.push({ p, init });
      if (p.startsWith('/node-agents/automatic-pairing/target'))
        return {
          node: 'node01',
          host: '192.0.2.10',
          port: 22,
          connectionId: 'bound',
          controller: 'https://controller.test:6002',
        };
      if (p === '/ssh/fingerprint') return { fingerprint };
      if (p === '/node-agents/automatic-pairing')
        return { job: { id: 'install-job', state: 'connecting', message: 'Connecting' } };
      if (p === '/node-agents/automatic-pairing/install-job')
        return {
          job: {
            id: 'install-job',
            state: 'completed',
            message: 'Node connector installed, paired and fresh heartbeat verified.',
          },
        };
      throw Error('Unexpected ' + p);
    },
  );
  try {
    await act(async () => new Promise(r => setTimeout(r, 350)));
    assert.equal(page.container.querySelector('[aria-label="Node SSH address"]').value, '192.0.2.10');
    assert.equal(page.container.querySelector('[aria-label="Node SSH address"]').readOnly, true);
    assert.ok(!page.container.textContent.includes(fingerprint));
    assert.equal(button(page, 'Install, Pair & Verify Automatically').disabled, true);
    await changeControl(page.container.querySelector('[aria-label="SSH / sudo password"]'), testPassword);
    await changeControl(page.container.querySelector('[aria-label="Approve automatic node pairing"]'), true);
    await act(async () => {
      page.container
        .querySelector('form')
        .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    const request = JSON.parse(calls.find(c => c.p === '/node-agents/automatic-pairing').init.body);
    assert.equal(request.node, 'node01');
    assert.equal(request.host, '192.0.2.10');
    assert.equal(request.connectionId, 'bound');
    assert.equal(request.password, testPassword);
    assert.equal(request.confirm, true);
    assert.equal(request.verified, true);
    assert.equal(page.container.querySelector('[aria-label="SSH / sudo password"]').value, '');
    assert.equal(done, 0);
    await act(async () => new Promise(r => setTimeout(r, 1200)));
    assert.ok(page.container.querySelector('.connection-success'));
    assert.ok(!page.container.textContent.includes(testPassword));
  } finally {
    await page.close();
  }
});

test('AI provider selection changes model and API type and never reuses another provider key', async () => {
  const { configurationSchemas } = await import('../../api/src/runtime-configuration.js'),
    { publicAIProviders } = await import('../../api/src/ai-providers.js'),
    providers = publicAIProviders(),
    calls = [];
  const configuration = {
    id: 'ai',
    name: 'AI Assistant',
    disabled: false,
    providers,
    fields: configurationSchemas.ai.fields.map(f => ({
      ...f,
      value: f.defaultValue || '',
      hasValue: f.key === 'OPENAI_API_KEY',
    })),
  };
  const page = await mounted('components/ConfigurationDialog.tsx', { service: 'ai', onClose() {} }, async (p, init) => {
    calls.push({ p, init });
    if (p.endsWith('/models')) return { result: { models: ['claude-listed'] } };
    if (p.endsWith('/test')) return { result: { message: 'Claude verified.' } };
    return configuration;
  });
  try {
    assert.equal(
      page.container.querySelectorAll('[aria-label="AI provider"] option').length,
      Object.keys(providers).length + 1,
    );
    await changeControl(page.container.querySelector('[aria-label="API key"]'), testKey);
    await changeControl(page.container.querySelector('[aria-label="AI provider"]'), 'anthropic');
    const key = page.container.querySelector('[aria-label="API key"]');
    assert.equal(key.value, '');
    assert.equal(key.required, true);
    assert.equal(key.placeholder, '');
    assert.equal(page.container.querySelector('[aria-label="API type"]').value, 'messages');
    assert.equal(page.container.querySelector('[aria-label="Model"]').value, providers.anthropic.defaultModel);
    await page.click(button(page, 'Load Models'));
    assert.ok(!calls.some(c => c.p.endsWith('/models')));
    await changeControl(key, alternateKey);
    await page.click(button(page, 'Load Models'));
    await act(async () => {
      window.dispatchEvent(new Event('iclusters-api-write'));
      await new Promise(r => setTimeout(r, 0));
    });
    assert.equal(page.container.querySelector('[aria-label="API key"]').value, alternateKey);
    assert.equal(page.container.querySelector('[aria-label="AI provider"]').value, 'anthropic');
    assert.ok(page.container.querySelector('option[value="claude-listed"]'));
    await changeControl(page.container.querySelector('[aria-label="Model"]'), 'claude-listed');
    await page.click(button(page, 'Test Connection'));
    const body = JSON.parse(calls.find(c => c.p.endsWith('/test')).init.body).configuration;
    assert.equal(body.AI_PROVIDER, 'anthropic');
    assert.equal(body.OPENAI_API_KEY, alternateKey);
    assert.equal(body.OPENAI_MODEL, 'claude-listed');
    assert.equal(body.OPENAI_API_TYPE, 'messages');
    assert.ok(!JSON.stringify(body).includes(testKey));
    for (const id of ['gemini', 'deepseek', 'groq', 'mistral']) {
      await changeControl(page.container.querySelector('[aria-label="AI provider"]'), id);
      assert.equal(page.container.querySelector('[aria-label="Model"]').value, providers[id].defaultModel);
      assert.equal(page.container.querySelector('[aria-label="API type"]').value, providers[id].types[0]);
      assert.equal(page.container.querySelector('option[value="claude-listed"]'), null);
    }
  } finally {
    await page.close();
  }
});

test('Docker discovered guests show only automatic SSH and do not create pairing codes', async () => {
  const calls = [],
    page = await mounted('components/PairConnector.tsx', { kind: 'docker' }, async (p, init) => {
      calls.push({ p, init });
      if (p.includes('pairing-targets')) return { targets: [{ id: 'n1:qemu/100', name: 'App VM', label: 'App VM' }] };
      if (p.includes('automatic-docker-pairing/target')) return { host: '192.0.2.100', connectionId: 'fixture' };
      throw Error('Unexpected ' + p);
    });
  try {
    await changeControl(page.container.querySelector('[aria-label="Docker host"]'), 'n1:qemu/100');
    assert.equal(button(page, 'Generate Pairing Code'), undefined);
    assert.equal(button(page, 'Prepare Manual Installer'), undefined);
    await page.click(button(page, 'Connect Automatically with SSH'));
    assert.ok(page.dom.window.document.querySelector('.ssh-pairing-popup .automatic-node-pairing'));
    assert.equal(page.container.querySelector('.automatic-node-pairing'), null);
    assert.ok(!calls.some(c => c.p === '/node-agents/pairing'));
  } finally {
    await page.close();
  }
});

for (const kind of ['docker', 'proxmox'])
  test(`${kind} automatic SSH opens a separate popup and clears credentials on close`, async () => {
    const calls = [],
      id = kind === 'docker' ? 'node01:qemu/100' : 'node:node01',
      endpoint = '/node-agents/' + (kind === 'docker' ? 'automatic-docker-pairing' : 'automatic-pairing'),
      page = await mounted('components/PairConnector.tsx', { kind }, async (p, init) => {
        calls.push({ p, init });
        if (p.includes('pairing-targets')) return { targets: [{ id, name: 'node01', label: 'Selected Host' }] };
        if (p.startsWith(endpoint + '/target'))
          return { host: '192.0.2.100', controller: 'https://controller.test', connectionId: 'fixture' };
        if (p === '/ssh/fingerprint') return { fingerprint: 'SHA256:fixture' };
        throw Error('Unexpected ' + p);
      });
    try {
      await changeControl(page.container.querySelector('select'), id);
      const opener = button(page, 'Connect Automatically with SSH');
      opener.focus();
      await page.click(opener);
      const doc = page.dom.window.document,
        dialog = doc.querySelector('[role=dialog]');
      assert.ok(dialog);
      assert.equal(dialog.closest('.modal-backdrop').parentElement, doc.body);
      assert.match(dialog.querySelector('h3').textContent, /with SSH/);
      assert.equal(page.container.querySelector('.automatic-node-pairing'), null);
      const password = dialog.querySelector('[name=password],input[type=password]');
      await changeControl(password, testPassword);
      await act(async () => {
        doc.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await new Promise(r => setTimeout(r, 0));
      });
      assert.equal(doc.querySelector('[role=dialog]'), null);
      assert.equal(page.container.querySelector('select').value, id);
      assert.equal(doc.activeElement, opener);
      await page.click(opener);
      assert.equal(doc.querySelector('.automatic-node-pairing input[type=password]').value, '');
      assert.equal(calls.filter(c => c.p.startsWith(endpoint + '/target')).length, 2);
      assert.ok(!calls.some(c => c.p === endpoint && c.init?.method === 'POST'));
      await page.click(doc.querySelector('[role=dialog] [aria-label="Close dialog"]'));
      assert.equal(doc.querySelector('[role=dialog]'), null);
    } finally {
      await page.close();
    }
  });

test('an active SSH installation can disable all popup dismissal methods', async () => {
  let closed = 0;
  const props = {
      open: true,
      title: 'SSH setup',
      closeDisabled: true,
      onClose: () => closed++,
      children: React.createElement('button', null, 'Inside'),
    },
    page = await mounted('components/UI.tsx', props, async () => ({}), true, false, 'Modal');
  try {
    const close = page.container.querySelector('[aria-label="Close dialog"]');
    assert.equal(close.disabled, true);
    await act(async () => {
      document.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      page.container
        .querySelector('.modal-backdrop')
        .dispatchEvent(new page.dom.window.MouseEvent('mousedown', { bubbles: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    assert.equal(closed, 0);
    await page.render({ ...props, closeDisabled: false });
    await page.click(page.container.querySelector('[aria-label="Close dialog"]'));
    assert.equal(closed, 1);
  } finally {
    await page.close();
  }
});

for (const [state, action, label] of [
  ['failed', undefined, 'Retry pairing'],
  ['failed', 'docker-missing', 'Install Docker and retry'],
  ['failed', 'docker-start', 'Start Docker and retry'],
  ['interrupted', undefined, 'Resume setup'],
])
  test(label + ' requires fresh SSH verification, password and consent', async () => {
    const endpoint = '/node-agents/automatic-docker-pairing',
      node = 'node01:qemu/108',
      starts = [];
    let reads = 0,
      keys = 0;
    const page = await mounted(
      'components/AutomaticNodePairing.tsx',
      { node, kind: 'docker', onBusy() {}, onComplete() {} },
      async (path, init) => {
        const job = { id: 'job-1', state, action, message: 'Docker Engine unavailable' };
        if (path.startsWith(endpoint + '/target?'))
          return {
            host: '192.0.2.108',
            connectionId: 'binding-' + ++reads,
            job: reads > 1 && state === 'interrupted' ? job : undefined,
          };
        if (path === '/ssh/fingerprint') {
          keys++;
          return { fingerprint: 'key-' + keys };
        }
        if (path === endpoint) {
          starts.push(JSON.parse(init.body));
          return { job: { id: 'job-1', state: 'connecting' } };
        }
        if (path === endpoint + '/job-1') return { job };
        throw Error('Unexpected request ' + path);
      },
    );
    const field = name => page.container.querySelector('[aria-label="' + name + '"]');
    try {
      await act(async () => new Promise(r => setTimeout(r, 320)));
      await changeControl(field('SSH / sudo password'), testPassword);
      await changeControl(field('Approve automatic node pairing'), true);
      await page.click(button(page, 'Install, Pair & Verify Automatically'));
      await act(async () => new Promise(r => setTimeout(r, 1200)));
      assert.match(page.container.textContent, /Docker Engine unavailable/);
      assert.equal(field('Retry SSH verification'), null);
      await page.click(button(page, label));
      await act(async () => new Promise(r => setTimeout(r, 320)));
      assert.equal(reads, 2);
      assert.equal(keys, 2);
      assert.equal(starts.length, 1);
      assert.equal(field('SSH / sudo password').value, '');
      assert.equal(field('Approve automatic node pairing').checked, false);
      assert.equal(button(page, 'Install, Pair & Verify Automatically').disabled, true);
      await changeControl(field('SSH / sudo password'), replacementPassword);
      await changeControl(field('Approve automatic node pairing'), true);
      await page.click(button(page, 'Install, Pair & Verify Automatically'));
      assert.equal(starts[1].resumeJob, state === 'interrupted' ? 'job-1' : '');
      assert.equal(starts[1].installDocker, !!action);
      assert.equal(starts[1].connectionId, 'binding-2');
      assert.equal(starts[1].fingerprint, 'key-2');
    } finally {
      await page.close();
    }
  });

test('Needs Setup shows only the guest panels for the selected provider', async () => {
  const page = await connectionPage();
  const headings = () => Array.from(page.container.querySelectorAll('.guest-connection-panel h3'), h => h.textContent);
  try {
    for (const [filter, expected] of [
      ['Docker (1)', ['Optional Docker guest setup']],
      ['Proxmox (1)', ['VM guest access']],
      ['Services (1)', []],
      ['All (3)', ['VM guest access', 'Optional Docker guest setup']],
    ]) {
      await page.click(button(page, filter));
      assert.deepEqual(headings(), expected);
    }
  } finally {
    await page.close();
  }
});

test('Integrations links to history and places preferences directly under events', async () => {
  const page = await settingsPage();
  try {
    await openNotifications(page);
    assert.equal(
      page.container.querySelector(
        'input[aria-label="Search settings"],.notification-embedded,.notification-settings-test',
      ),
      null,
    );
    assert.ok(!button(page, 'Configure AI Assistant'));
    assert.ok(page.container.querySelector('a[href="/settings/delivery-history"]'));
    assert.deepEqual(
      [...page.container.querySelectorAll('.notification-settings-options h2')].map(h => h.textContent),
      ['Notification Events', 'Notification Preferences'],
    );
  } finally {
    await page.close();
  }
});

test('saved assistant tests the stored connection and revokes it without exposing the key', async () => {
  const config = {
    name: 'AI Assistant',
    disabled: false,
    fields: [
      { key: 'AI_PROVIDER', value: 'openai' },
      { key: 'OPENAI_MODEL', value: 'fixture-model' },
      { key: 'OPENAI_API_KEY', hasValue: true, value: '' },
    ],
  };
  const calls = [];
  const page = await mounted('components/SavedAssistant.tsx', { close() {}, configure() {} }, async (path, options) => {
    if (!options?.method) return config;
    calls.push(options.method);
    return { result: options.method === 'POST' ? { message: 'Test passed' } : { ...config, disabled: true } };
  });
  try {
    assert.match(page.container.textContent, /fixture-model/);
    await page.click(button(page, 'Test Connection'));
    assert.match(page.container.textContent, /Test passed/);
    await page.click(button(page, 'Revoke'));
    assert.match(page.container.textContent, /Assistant connection revoked/);
    assert.deepEqual(calls, ['POST', 'DELETE']);
  } finally {
    await page.close();
  }
});

test('loading AI models marks only the models button busy', async () => {
  let finish;
  const page = await mounted('components/ConfigurationDialog.tsx', { service: 'ai', onClose() {} }, async path => {
    if (path.endsWith('/models'))
      return new Promise(resolve => {
        finish = resolve;
      });
    return { name: 'AI Assistant', fields: [], disabled: false };
  });
  try {
    await page.click(button(page, 'Load Models'));
    assert.deepEqual(
      [...page.container.querySelectorAll('button[aria-busy="true"]')].map(b => b.textContent),
      ['Loading Models…'],
    );
    await act(async () => finish({ result: { models: ['fixture'] } }));
    assert.equal(page.container.querySelector('button[aria-busy="true"]'), null);
  } finally {
    await page.close();
  }
});

test('profile time zone uses a dropdown and saves a selected zone', async () => {
  const calls = [],
    user = { id: 'alice', name: 'Alice', username: 'alice', role: 'owner', profile: { timeZone: 'Europe/London' } };
  const page = await mounted(
    'components/ProfilePanels.tsx',
    { user, self: true, role: 'Owner', onSaved() {} },
    async (path, init) => {
      calls.push({ path, body: JSON.parse(init.body) });
      return { user };
    },
    true,
    false,
    'ProfileForm',
  );
  try {
    const select = page.container.querySelector('select');
    assert.ok(select);
    assert.equal(select.getAttribute('aria-label'), 'Time zone');
    assert.equal(select.value, 'Europe/London');
    assert.equal(select.disabled, true);
    await page.click(button(page, 'Edit profile'));
    assert.equal(select.disabled, false);
    await changeControl(select, 'UTC');
    await page.click(button(page, 'Save'));
    assert.equal(calls[0].path, '/account/profile');
    assert.equal(calls[0].body.timeZone, 'UTC');
  } finally {
    await page.close();
  }
});

test('SFTP requests its own credentials and requires a password when only Shell details exist', async () => {
  const calls = [];
  const page = await mounted('pages/Shell.tsx', { mode: 'sftp' }, async (path, init) => {
    calls.push({ path, body: init?.body && JSON.parse(init.body) });
    if (path === '/proxmox') return { nodes: [{ name: 'node01', status: 'online', ip: '192.0.2.10' }] };
    if (path === '/ssh/connections?mode=sftp') return {};
    if (path === '/ssh/fingerprint') return { fingerprint: 'SHA256:fixture' };
    if (path === '/ssh/connect') throw Object.assign(Error('No saved connection'), { status: 404 });
    throw Error('Unexpected ' + path);
  });
  try {
    localStorage.setItem('iclusters-ssh-node:node01', JSON.stringify({ host: '192.0.2.99', username: 'shell-user' }));
    await page.click(page.container.querySelector('[aria-label="Connect to node01"]'));
    assert.equal(calls.find(c => c.path === '/ssh/connect').body.mode, 'sftp');
    assert.equal(page.container.querySelector('input[name=host]').value, '192.0.2.10');
    assert.equal(page.container.querySelector('input[name=username]').value, 'root');
    assert.equal(page.container.querySelector('input[name=password]').value, '');
    assert.equal(page.container.querySelector('input[name=password]').required, true);
    assert.equal(localStorage.getItem('iclusters-ssh-node:node01'), null);
    assert.ok(!calls.some(c => c.path === '/ssh/connections'));
  } finally {
    await page.close();
  }
});

for (const outcome of ['verified', 'deferred', 'unverified'])
  test('Docker host pairing handles a ' + outcome + ' VM guest-agent installation', async () => {
    const node = 'node02:qemu/200',
      reads = [],
      writes = [];
    let reachable = false;
    const page = await mounted(
      'components/AutomaticNodePairing.tsx',
      { kind: 'docker', node, onBusy() {}, onComplete() {} },
      async (path, init) => {
        if (path.includes('/target?')) {
          reads.push(path);
          return reachable
            ? { host: '192.0.2.200', sshTarget: 'vm:node02:200', connectionId: 'fixture' }
            : { guestAgentSetup: { node: 'node02', vmid: '200', name: 'Media' } };
        }
        if (path === '/ssh/fingerprint') return { fingerprint: 'SHA256:' + 'a'.repeat(43) };
        assert.equal(path, '/node-agents/guest/agent');
        writes.push(JSON.parse(init.body));
        reachable = outcome === 'verified';
        return {
          result: { requiresPowerCycle: outcome === 'deferred', agentVerified: reachable, message: 'Setup result' },
        };
      },
    );
    try {
      assert.equal(button(page, 'Install, Pair & Verify Automatically'), undefined);
      assert.equal(page.container.querySelector('a').getAttribute('href'), '/settings?tab=Connections&setup=direct');
      await page.click(button(page, 'Install QEMU Guest Agent'));
      await changeControl(page.container.querySelector('input[name=host]'), '192.0.2.200');
      await act(async () => new Promise(r => setTimeout(r, 320)));
      page.container.querySelector('input[name=password]').value = testPassword;
      await page.click(button(page, 'Install / Start & Verify'));
      assert.equal(writes.length, 1);
      assert.equal(writes[0].purpose, 'guest-agent');
      assert.equal(writes[0].vmid, '200');
      assert.equal(writes[0].node, 'node02');
      if (outcome !== 'verified') {
        if (outcome === 'deferred')
          await page.click([...document.body.querySelectorAll('button')].find(b => b.textContent === 'Later'));
        assert.equal(button(page, 'Install, Pair & Verify Automatically'), undefined);
        assert.equal(reads.length, 1);
        await page.click(button(page, 'Recheck Guest Agent'));
        if (outcome === 'deferred') assert.ok(button(page, 'Restart & Verify'));
        reachable = true;
        await act(async () => new Promise(r => setTimeout(r, 370)));
        await page.click(button(page, 'Recheck Guest Agent'));
      }
      assert.ok(reads.every(p => p.endsWith(encodeURIComponent(node))));
      assert.equal(page.container.querySelector('[aria-label="Node SSH address"]').value, '192.0.2.200');
      assert.equal(page.container.querySelector('[aria-label="SSH / sudo password"]').value, '');
      assert.equal(button(page, 'Install, Pair & Verify Automatically').disabled, true);
    } finally {
      await page.close();
    }
  });

test('already paired guests and matching standalone addresses cannot start another pairing', async () => {
  const calls = [],
    page = await mounted('components/PairConnector.tsx', { kind: 'docker' }, async path => {
      calls.push(path);
      return {
        targets: [
          {
            id: 'n1:qemu/100',
            name: 'Web',
            label: 'Web · VM 100 · n1',
            paired: true,
            aliases: ['web.lan', '192.0.2.11'],
          },
        ],
      };
    });
  try {
    const select = page.container.querySelector('select'),
      option = select.querySelector('[value="n1:qemu/100"]');
    assert.equal(option.disabled, true);
    assert.match(option.textContent, /Paired/);
    await changeControl(select, '__standalone');
    await changeControl(page.container.querySelector('input'), 'WEB.LAN');
    assert.equal(button(page, 'Connect Automatically with SSH').disabled, true);
    assert.equal(button(page, 'Prepare Manual Installer').disabled, true);
    assert.ok(calls.every(path => path.includes('pairing-targets')));
  } finally {
    await page.close();
  }
});

test('stale Proxmox connector replacement requires fresh credentials and independent host verification', async () => {
  const endpoint = '/node-agents/automatic-pairing',
    starts = [],
    fingerprint = 'SHA256:' + 'a'.repeat(43);
  const page = await mounted(
    'components/AutomaticNodePairing.tsx',
    { node: 'node02', onBusy() {}, onComplete() {} },
    async (path, init) => {
      if (path.startsWith(endpoint + '/target?'))
        return { host: '192.0.2.11', connectionId: 'binding', controller: 'https://new.test:6002' };
      if (path === '/ssh/fingerprint') return { fingerprint };
      if (path === endpoint) {
        starts.push(JSON.parse(init.body));
        return { job: { id: 'inspection', state: 'connecting' } };
      }
      if (path === endpoint + '/inspection')
        return {
          job: {
            id: 'inspection',
            state: 'failed',
            action: 'replace-connector',
            message: 'Old connector found.',
            oldController: 'https://old.test:6002',
          },
        };
      throw Error('Unexpected request ' + path);
    },
  );
  const field = name => page.container.querySelector('[aria-label="' + name + '"]');
  try {
    await act(async () => new Promise(r => setTimeout(r, 320)));
    await changeControl(field('SSH / sudo password'), testPassword);
    await changeControl(field('Approve automatic node pairing'), true);
    await page.click(button(page, 'Install, Pair & Verify Automatically'));
    await act(async () => new Promise(r => setTimeout(r, 1200)));
    assert.equal(starts.length, 1);
    assert.equal(starts[0].replaceConfirmed, undefined);
    await page.click(button(page, 'Revoke Old Connector & Pair Again'));
    await act(async () => new Promise(r => setTimeout(r, 320)));
    assert.match(page.container.textContent, /https:\/\/old\.test:6002/);
    assert.equal(field('SSH / sudo password').value, '');
    assert.equal(field('Approve automatic node pairing').checked, false);
    const replacement = button(page, 'Revoke Old Connector & Pair Again');
    assert.equal(replacement.disabled, true);
    await changeControl(field('SSH / sudo password'), replacementPassword);
    await changeControl(field('Approve automatic node pairing'), true);
    assert.equal(replacement.disabled, true);
    await changeControl(page.container.querySelector('input[placeholder="SHA256:…"]'), fingerprint);
    await changeControl(field('Approve automatic node pairing'), true);
    assert.equal(replacement.disabled, false);
    await page.click(replacement);
    assert.equal(starts.length, 2);
    assert.equal(starts[1].replaceJob, 'inspection');
    assert.equal(starts[1].replaceConfirmed, true);
    assert.equal(starts[1].replaceFingerprint, fingerprint);
  } finally {
    await page.close();
  }
});
