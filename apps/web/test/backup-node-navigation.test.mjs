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
async function mounted(file, props, api, mobile = true) {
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
  const Component = built.module.default;
  const render = async values => {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: [props.initialEntry || '/'] },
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
test('node backup action scopes destinations before shared-store deduplication and can clear the node filter', async () => {
  const page = await mounted(
    'pages/BackupDestinations.tsx',
    { initialEntry: '/backups?tab=Destinations&node=n2' },
    destinationApi,
  );
  try {
    assert.equal(page.container.querySelectorAll('.destination-table tbody tr').length, 1);
    assert.ok(!page.container.querySelector('.destination-identity'));
    await page.click(page.container.querySelector('button[aria-label^="Actions for destination"]'));
    assert.match(page.container.querySelector('.destination-identity').textContent, /n2/);
    await page.click(page.container.querySelector('[aria-label="Close dialog"]'));
    assert.ok(!page.container.querySelector('.destination-table tbody').textContent.includes('local'));
    await page.click(button(page.container, 'Check availability'));
    assert.equal(page.container.querySelectorAll('.destination-checks>div').length, 1);
    await page.click(
      page.container.querySelector('.modal [aria-label="Close dialog"]') ||
        page.container.querySelector('.modal-close'),
    );
    await page.click(button(page.container, 'Show all nodes'));
    assert.equal(page.container.querySelectorAll('.destination-table tbody tr').length, 2);
    assert.equal(
      page.container.querySelector('[data-location]').getAttribute('data-location'),
      '/backups?tab=Destinations',
    );
  } finally {
    await page.close();
  }
});

test('node02 shared archive stays selected through refresh and Back preserves guest search', async () => {
  const calls = [];
  const points = ['node01', 'node02'].map(node => ({
    id: node,
    node,
    type: 'qemu',
    vmid: 200,
    shared: true,
    storage: 'nas',
    volid: 'nas:backup/200.vma.zst',
    created: '2026-11-01',
    size: 1024 ** 3,
  }));
  const api = async (path, init) => {
    calls.push(init?.method || 'GET');
    if (path.split('?')[0] === '/restore')
      return {
        points,
        errors: [],
        archiveInventory: { configured: true, complete: true, completeNodes: ['node01', 'node02'] },
      };
    if (path === '/dashboard') return { guests: [{ node: 'node02', type: 'qemu', id: 200, name: 'ZimaOS' }] };
    return { user: { role: 'viewer' }, tasks: [] };
  };
  const page = await mounted(
    'pages/Restore.tsx',
    { initialEntry: '/backups?tab=Restore%20Points&node=node02&type=archive' },
    api,
  );
  try {
    const search = page.container.querySelector('[aria-label="Search restore points"]');
    await act(async () => {
      search.value = 'ZimaOS';
      search.dispatchEvent(new page.dom.window.Event('input', { bubbles: true }));
    });
    const row = page.container.querySelector('.restore-table tbody tr');
    assert.match(row.textContent, /ZimaOS/);
    await page.click(row);
    assert.match(page.container.querySelector('[role="dialog"]').textContent, /node02/);
    assert.equal(page.container.querySelector('.restore-detail-actions button').disabled, true);
    await act(async () => {
      const requests = [];
      page.dom.window.dispatchEvent(
        new page.dom.window.CustomEvent('iclusters-resource-refresh', { detail: { prefixes: ['/restore'], requests } }),
      );
      await Promise.all(requests);
    });
    assert.match(page.container.querySelector('[role="dialog"]').textContent, /200/);
    await page.click(page.container.querySelector('[aria-label="Close dialog"]'));
    assert.equal(page.container.querySelector('[role="dialog"]'), null);
    assert.equal(search.value, 'ZimaOS');
    assert.equal(page.container.querySelector('.restore-table tbody tr.selected'), row);
    assert.ok(!page.container.querySelector('[data-location]').dataset.location.includes('inspect='));
    assert.ok(calls.every(method => method === 'GET'));
  } finally {
    await page.close();
  }
});

test('Restore Points returns from destination inspection to the same scoped search and scroll', async () => {
  const calls = [],
    checkedAt = '2026-11-08T05:00:00Z';
  const coverage = {
    configured: true,
    complete: false,
    checkedAt,
    completeNodes: ['node01'],
    destinations: [{ node: 'node01', storage: 'nas', count: 0 }],
    issues: [{ node: 'node02', storage: 'nas', message: 'node02/nas: 403 Permission denied' }],
  };
  const resources = ['node01', 'node02'].map(node => ({
    id: node + '/nas',
    node,
    name: 'nas',
    type: 'nfs',
    content: 'backup',
    shared: true,
    status: 'online',
    capacity: 2 * 1024 ** 3,
    available: 1024 ** 3,
  }));
  const api = async (path, init) => {
    calls.push(init?.method || 'GET');
    if (path.startsWith('/restore') || path === '/backups')
      return { points: [], archiveInventory: coverage, errors: [coverage.issues[0].message] };
    if (path.startsWith('/proxmox/storage?') || path === '/proxmox/storage') return { resources, errors: [] };
    return { status: { active: 1 }, user: { role: 'viewer' }, tasks: [] };
  };
  const page = await mounted(
    'pages/Backups.tsx',
    { initialEntry: '/backups?tab=Restore%20Points&node=node02&type=archive' },
    api,
  );
  try {
    const search = page.container.querySelector('[aria-label="Search restore points"]');
    await act(async () => {
      search.value = 'ZimaOS';
      search.dispatchEvent(new page.dom.window.Event('input', { bubbles: true }));
    });
    let top = 630;
    Object.defineProperty(page.dom.window, 'scrollY', { get: () => top });
    page.dom.window.scrollTo = (_, value) => {
      top = value;
    };
    await page.click(
      [...page.container.querySelectorAll('a')].find(a => a.textContent === 'Check backup destinations'),
    );
    top = 0;
    const row = page.container.querySelector('.destination-table tbody tr');
    assert.match(row.textContent, /Archives · Permissions/);
    assert.match(row.textContent, /1.0 GiB/);
    await page.click(row);
    const dialog = () => page.container.querySelector('[role="dialog"]');
    assert.match(dialog().textContent, /403 Permission denied/);
    assert.match(dialog().textContent, /Last checked/);
    const browse = [...dialog().querySelectorAll('a')].find(a => a.textContent.includes('Browse Archives'));
    assert.match(browse.href, /storage=nas/);
    assert.match(browse.href, /node=node02/);
    await act(async () => {
      const requests = [];
      page.dom.window.dispatchEvent(
        new page.dom.window.CustomEvent('iclusters-resource-refresh', {
          detail: { prefixes: ['/restore', '/proxmox/storage'], requests },
        }),
      );
      await Promise.all(requests);
    });
    assert.match(dialog().textContent, /node02/);
    await page.click(browse);
    assert.match(page.container.querySelector('.backup-archive-scope').textContent, /node02 \/ nas/);
    assert.match(page.container.querySelector('.vm-list-card').textContent, /403 Permission denied/);
    await page.click(button(page.container, 'Back'));
    assert.match(dialog().textContent, /403 Permission denied/);
    await page.click(button(dialog(), 'Back'));
    assert.equal(page.container.querySelector('[aria-label="Search restore points"]').value, 'ZimaOS');
    assert.equal(page.container.querySelector('[aria-label="Restore point node"]').value, 'node02');
    assert.equal(top, 630);
    assert.ok(calls.every(method => method === 'GET'));
  } finally {
    await page.close();
  }
  const other = await mounted(
    'pages/BackupDestinations.tsx',
    { initialEntry: '/backups?tab=Destinations&node=node01' },
    api,
  );
  try {
    assert.match(other.container.querySelector('.destination-table tbody tr').textContent, /Archives · 0/);
  } finally {
    await other.close();
  }
});

test('Archive list distinguishes a verified empty destination, search miss and a readable archive', async () => {
  const asset = {
    id: 'a',
    node: 'node02',
    storage: 'nas',
    type: 'qemu',
    vmid: 200,
    guestName: 'ZimaOS',
    volid: 'nas:backup/2026-11-07.vma.zst',
    size: 1024 ** 3,
    protected: true,
  };
  for (const points of [[], [asset]]) {
    const calls = [],
      page = await mounted(
        'pages/Backups.tsx',
        { initialEntry: '/backups?tab=Backup%20Archives&node=node02&storage=nas' },
        async (p, init) => {
          calls.push(init?.method || 'GET');
          if (p === '/backups')
            return {
              points,
              archiveInventory: {
                configured: true,
                complete: false,
                destinations: [{ node: 'node02', storage: 'nas', count: points.length }],
              },
              errors: ['other node unavailable'],
            };
          return { user: { role: 'viewer' } };
        },
      );
    try {
      assert.match(page.container.querySelector('.backup-archive-scope').textContent, /node02 \/ nas/);
      const card = page.container.querySelector('.vm-list-card');
      if (!points.length) {
        assert.match(card.textContent, /No archives returned/);
        continue;
      }
      const input = card.querySelector('[aria-label="Search backups"]');
      async function search(value) {
        await act(async () => {
          input.value = value;
          input.dispatchEvent(new page.dom.window.Event('input', { bubbles: true }));
        });
      }
      await search('missing');
      assert.match(card.textContent, /No matching backups/);
      await search('zimaos');
      const row = card.querySelector('tbody tr');
      assert.match(row.textContent, /VM · 200 · ZimaOS/);
      assert.match(row.textContent, /Protected/);
      assert.ok(!row.textContent.includes(asset.volid));
      await page.click(row);
      assert.ok(page.container.querySelector('[role=dialog]').textContent.includes(asset.volid));
      assert.ok(calls.every(method => method === 'GET'));
    } finally {
      await page.close();
    }
  }
});

test('job inspection shows guest scope and only the result tied to the job', async () => {
  const job = { id: 'nightly', node: 'node02', all: 1, exclude: '201', storage: 'nas', 'last-run-upid': 'exact' };
  const writes = [];
  const page = await mounted('pages/Backups.tsx', {}, async (p, init) => {
    if (init?.method && init.method !== 'GET') writes.push(p);
    if (p === '/auth/me') return { user: { role: 'viewer' } };
    if (p === '/backups/jobs') return { jobs: [job] };
    if (p.startsWith('/proxmox/tasks'))
      return {
        tasks: ['unrelated', 'exact'].map(upid => ({
          upid,
          node: 'node02',
          type: 'vzdump',
          exitstatus: upid === 'exact' ? 'OK' : 'error',
        })),
      };
    return {};
  });
  try {
    await page.click(page.container.querySelector('.backup-table tbody tr'));
    const details = page.container.querySelector('[role=dialog]');
    assert.match(details.textContent, /All guests − 201/);
    assert.match(details.textContent, /nas/);
    assert.match(details.textContent, /ResultOK/);
    assert.deepEqual(writes, []);
  } finally {
    await page.close();
  }
});

test('deleting a schedule uses the selected details and requires confirmation on both schedules routes', async () => {
  for (const initialEntry of ['/backups?tab=Schedules', '/schedules']) {
    const writes = [];
    const api = async (path, init) => {
      if (init?.method === 'DELETE') {
        writes.push(path);
        return {};
      }
      if (path === '/schedules')
        return {
          items: [
            { id: 'first', node: 'n1' },
            { id: 'second', node: 'n2' },
          ],
        };
      if (path === '/auth/me') return { user: { role: 'owner' } };
      return { nodes: [], tasks: [] };
    };
    const page = await mounted('pages/Schedules.tsx', { initialEntry }, api);
    try {
      await page.click(page.container.querySelector('[aria-label="Details proxmox:second"]'));
      const details = page.container.querySelector('.schedule-inline-details');
      assert.equal(details.open, true);
      await page.click(button(details, 'Delete Schedule'));
      const dialog = page.container.querySelector('[role="dialog"]');
      assert.match(dialog.textContent, /Delete second\?/);
      assert.deepEqual(writes, []);
      await page.click(button(dialog, 'Delete Schedule'));
      assert.deepEqual(writes, ['/schedules/second']);
    } finally {
      await page.close();
    }
  }
});
