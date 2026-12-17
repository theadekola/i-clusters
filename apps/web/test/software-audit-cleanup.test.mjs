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
function Location() {
  const location = useLocation(),
    navigate = useNavigate();
  return React.createElement(
    React.Fragment,
    null,
    React.createElement('output', { 'data-location': location.pathname + location.search, hidden: true }),
    React.createElement('button', { onClick: () => navigate(-1) }, 'Back'),
    React.createElement('button', { onClick: () => navigate(1) }, 'Forward'),
  );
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
    loader: { '.css': 'empty' },
    jsx: 'automatic',
    write: false,
    plugins: [
      {
        name: 'fixture-api',
        setup(b) {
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
async function mounted(file, props, api, mobile = true, initialEntries = ['/storage?filter=keep']) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://iclusters.test' });
  const originals = {};
  for (const k of [
    'window',
    'document',
    'localStorage',
    'Event',
    'CustomEvent',
    'HTMLElement',
    'ResizeObserver',
    'FormData',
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
  const Component = built.module.default;
  const render = async values => {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries },
          React.createElement(Location),
          React.createElement(Component, values),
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
test('snapshot dialogs pin the original VM and CT and block a migrated target', async () => {
  for (const [file, key] of [
    ['VirtualMachines', 'vms'],
    ['LxcContainers', 'lxc'],
  ]) {
    const guest = { id: '101', name: 'guest-a', node: 'node-a', status: 'running' },
      data = { errors: [], [key]: [guest], nodes: [{ name: 'node-a' }, { name: 'node-b' }], storage: [] },
      writes = [];
    const page = await mounted(
      'pages/' + file + '.tsx',
      { data, role: 'operator', refresh: async () => {} },
      async (p, options) => {
        if (options?.method) writes.push(p);
        return { config: {}, history: [], errors: [] };
      },
    );
    try {
      await page.click(button(page.container, 'Details'));
      await page.click(button(page.container, 'Snapshot'));
      assert.match(page.container.querySelector('[role=dialog] form').textContent, /guest-a.*node-a/);
      await page.render({
        data: { ...data, [key]: [{ ...guest, node: 'node-b' }] },
        role: 'operator',
        refresh: async () => {},
      });
      const form = page.container.querySelector('[role=dialog] form');
      await act(async () =>
        form.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true })),
      );
      assert.equal(writes.length, 0);
      assert.match(page.container.textContent, /no longer available on this node/);
    } finally {
      await page.close();
    }
  }
});
test('integrations omit the suspended assistant and continue to display alert rules', async () => {
  const calls = [],
    page = await mounted('components/IntegrationsSettings.tsx', { owner: true, search: '' }, async p => {
      calls.push(p);
      return { rules: [] };
    });
  try {
    assert.equal(page.container.querySelector('a[href^="/ai"]'), null);
    assert.ok(page.container.textContent.includes('Automation & Workflows'));
    assert.equal(page.container.querySelector('[role=dialog]'), null);
    assert.ok(!calls.includes('/configuration/ai'));
  } finally {
    await page.close();
  }
});

test('provider jobs show failed permissions outcomes rather than completed requests', async () => {
  const page = await mounted('components/ProviderJobs.tsx', { tasksOpen: true, closeTasks: () => {} }, async () => ({
    truenas: [
      { id: 12, method: 'filesystem.setperm', state: 'FAILED', error: 'ACL conflict', progress: { percent: 10 } },
    ],
    proxmox: [{ upid: 'task-1', node: 'node01', type: 'qmstart', id: 101, status: 'OK', starttime: 100 }],
    errors: [],
  }));
  try {
    assert.match(page.container.textContent, /filesystem.setperm/);
    assert.match(page.container.textContent, /FAILED/);
    assert.match(page.container.textContent, /ACL conflict/);
    assert.match(page.container.textContent, /10%/);
    assert.match(page.container.textContent, /VM Start 101/);
    assert.match(page.container.textContent, /Completed/);
  } finally {
    await page.close();
  }
});
test('bell deep links open acknowledged alerts and closing clears the link', async () => {
  const alert = {
      id: 'ack-1',
      title: 'Needs attention',
      status: 'acknowledged',
      severity: 'warning',
      details: 'Still unresolved',
    },
    page = await mounted(
      'pages/Alerts.tsx',
      {},
      async p => (p === '/auth/me' ? { user: { role: 'viewer' } } : { alerts: [alert], rules: [] }),
      true,
      ['/alerts?alert=ack-1'],
    );
  try {
    assert.match(page.container.querySelector('[role=dialog]').textContent, /Still unresolved/);
    await page.click(page.container.querySelector('[role=dialog] [aria-label="Close dialog"]'));
    assert.equal(page.container.querySelector('[data-location]').getAttribute('data-location'), '/alerts');
    assert.equal(page.container.querySelector('[role=dialog]'), null);
  } finally {
    await page.close();
  }
});
test('network Interfaces tab remains available after map preview removal', async () => {
  const page = await mounted(
    'pages/Network.tsx',
    {},
    async p =>
      p === '/auth/me'
        ? { user: { role: 'viewer' } }
        : { interfaces: [], networks: [], services: [], resources: [], errors: [] },
    true,
    ['/network'],
  );
  try {
    await page.click(button(page.container, 'Interfaces'));
    assert.match(page.container.querySelector('[data-location]').getAttribute('data-location'), /tab=Interfaces/);
  } finally {
    await page.close();
  }
});
test('shared storage registration preserves NFS fields and backup-only content', async () => {
  const writes = [],
    page = await mounted(
      'components/StorageRegistration.tsx',
      { backup: true, initialType: 'nfs', onBusy() {}, onSaved() {} },
      async (p, options) => {
        writes.push({ p, body: JSON.parse(options.body) });
        return {};
      },
    );
  try {
    for (const [name, value] of [
      ['storage', 'backup-nfs'],
      ['server', 'nas.test'],
      ['export', '/backups'],
    ])
      page.container.querySelector(`[name=${name}]`).value = value;
    await act(async () =>
      page.container
        .querySelector('form')
        .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true })),
    );
    assert.deepEqual(writes, [
      {
        p: '/proxmox/storage',
        body: {
          storage: 'backup-nfs',
          server: 'nas.test',
          export: '/backups',
          nodes: '',
          type: 'nfs',
          content: 'backup',
        },
      },
    ]);
    assert.equal(page.container.querySelector('select option[value=lvm]'), null);
  } finally {
    await page.close();
  }
});
test('TrueNAS snapshot schedule shortcuts open the canonical editor with dataset prefill', async () => {
  const page = await mounted(
    'pages/Schedules.tsx',
    {},
    async p =>
      p === '/auth/me'
        ? { user: { role: 'owner' } }
        : { nodes: [], vms: [], lxc: [], resources: [], tasks: [], items: [], truenas: [], errors: [] },
    true,
    ['/backups?tab=Schedules&action=create&provider=truenas&dataset=tank%2Fdata'],
  );
  try {
    assert.equal(page.container.querySelector('[role=dialog] [name=dataset]').value, 'tank/data');
    assert.equal(
      page.container.querySelector('[data-location]').getAttribute('data-location'),
      '/backups?tab=Schedules',
    );
  } finally {
    await page.close();
  }
});
test('VM and CT OS panels show reported Ubuntu and Debian logos, keeping unknown OS neutral', async () => {
  for (const [file, key, details, expected] of [
    [
      'VirtualMachines',
      'vms',
      { config: { ostype: 'l26' }, os: { result: { id: 'ubuntu', 'pretty-name': 'Ubuntu 26.04.1 LTS' } } },
      'ubuntu',
    ],
    ['LxcContainers', 'lxc', { config: { ostype: 'debian' } }, 'debian'],
    ['VirtualMachines', 'vms', { config: { ostype: 'other' } }, 'unknown'],
  ]) {
    const data = {
        errors: [],
        [key]: [{ id: '101', name: 'Ubuntu-labelled name is not OS evidence', node: 'pve', status: 'running' }],
        nodes: [{ name: 'pve' }],
        storage: [],
      },
      page = await mounted('pages/' + file + '.tsx', { data, role: 'viewer', refresh: async () => {} }, async () => ({
        ...details,
        status: {},
        history: [],
        interfaces: [],
        errors: [],
      }));
    try {
      await page.click(button(page.container, 'Details'));
      const icon = page.container.querySelector('.vm-os-preview .brand-mark');
      assert.equal(icon.dataset.brand, expected);
      assert.equal(icon.getAttribute('aria-hidden'), 'true');
      if (expected !== 'unknown')
        assert.match(icon.querySelector('img').getAttribute('src'), /^data:image\/png;base64,/);
      else assert.ok(icon.querySelector('svg'));
    } finally {
      await page.close();
    }
  }
});
test('failed brand images fall back safely and a new identity can still load', async () => {
  const page = await mounted('components/BrandIcon.tsx', { brand: 'ubuntu', decorative: false }, async () => ({}));
  try {
    assert.equal(page.container.querySelector('[role=img]').getAttribute('aria-label'), 'Ubuntu');
    await act(async () => page.container.querySelector('img').dispatchEvent(new page.dom.window.Event('error')));
    assert.equal(page.container.querySelector('img'), null);
    assert.ok(page.container.querySelector('.brand-mark svg'));
    await page.render({ brand: 'debian', decorative: false });
    assert.match(page.container.querySelector('img').getAttribute('src'), /^data:image\/png;base64,/);
  } finally {
    await page.close();
  }
});

test('About reports the verified update channel rather than a hardcoded source release', async () => {
  const cases = [
    [
      { updateChannel: 'development', updateBranch: 'staging' },
      'Development / Staging',
      'Configured Git upstream (staging)',
    ],
    [{ updateChannel: 'stable' }, 'Stable', 'GitHub Releases'],
    [{ updateChannel: 'development', updateBranch: 'develop' }, 'Development', 'Configured Git upstream (develop)'],
    [{ updateChannel: 'stable', updatePinned: true }, 'Source release', 'Pinned revision'],
    [{}, 'Not reported', 'Not reported'],
  ];
  for (const [system, channel, source] of cases) {
    const calls = [],
      page = await mounted('components/AboutSettings.tsx', { data: { system }, owner: false, search: '' }, async p => {
        calls.push(p);
        return {};
      });
    try {
      const facts = Object.fromEntries(
        [...page.container.querySelectorAll('.settings-fact')].map(row => [
          row.querySelector('span').textContent,
          row.querySelector('b').textContent,
        ]),
      );
      assert.equal(facts['Release channel'], channel);
      assert.equal(facts['Update source'], source);
      assert.ok(!calls.includes('/updates'));
    } finally {
      await page.close();
    }
  }
});
