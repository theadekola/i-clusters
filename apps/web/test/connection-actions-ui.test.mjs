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
const fp = 'SHA256:' + 'a'.repeat(43),
  node = { id: 'paired', name: 'node01', hostname: 'node01', kind: 'proxmox' },
  row = {
    id: 'paired:qemu/106',
    agentId: 'paired',
    kind: 'docker',
    name: 'cda-turn',
    endpoint: 'node01',
    method: 'Through paired node',
    manage: '/docker',
    connector: node,
    issues: [],
    version: 5,
  };
const guide = { row, busy: false, onClose() {}, onRecheck() {}, onSetup() {} };
async function field(page, label, value) {
  const el = page.container.querySelector(`[aria-label="${label}"]`);
  assert.ok(el);
  await act(async () => el[Object.keys(el).find(k => k.startsWith('__reactProps'))].onChange({ target: { value } }));
}
async function ready(page) {
  await act(async () => {
    await new Promise(r => setTimeout(r, 350));
  });
  await field(page, 'SSH / sudo password', 'private-password');
}
async function submit(page) {
  await act(async () => {
    page.container
      .querySelector('form')
      .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 0));
  });
}
test('connection health replaces every command block with correctly scoped connector and Docker buttons', async () => {
  const calls = [],
    page = await mounted('components/ConnectionHealthGuide.tsx', guide, async p => {
      calls.push(p);
      return { host: '192.0.2.10', fingerprint: fp };
    });
  try {
    assert.equal(page.container.querySelector('pre'), null);
    assert.equal(button(page.container, 'Copy command'), undefined);
    for (const label of [
      'Check Installed Connector',
      'Check Connector & Logs',
      'Start Connector',
      'Check Docker',
      'Start Docker',
    ])
      assert.ok(button(page.container, label));
    await page.click(button(page.container, 'Check Docker'));
    assert.match(page.container.querySelector('.modal h3').textContent, /Check Docker · cda-turn/);
    assert.match(page.container.querySelector('form').textContent, /qemu\/106/);
    await page.click(button(page.container, 'Close'));
    await page.click(button(page.container, 'Check Connector & Logs'));
    assert.match(page.container.querySelector('.modal h3').textContent, /Check Connector · node01/);
    assert.ok(!page.container.querySelector('form').textContent.includes('qemu/106'));
    assert.ok(calls.includes('/node-agents/paired/ssh-target'));
  } finally {
    await page.close();
  }
});
test('diagnostic actions send the exact guest identity and clear credentials while keeping real results visible', async () => {
  let body,
    changed = 0;
  const page = await mounted(
    'components/ConnectionActionDialog.tsx',
    {
      node,
      target: 'qemu/106',
      targetName: 'cda-turn',
      action: 'docker-check',
      onClose() {},
      onChanged() {
        changed++;
      },
    },
    async (p, init) => {
      if (p.endsWith('/maintenance')) {
        body = JSON.parse(init.body);
        return {
          result: {
            action: 'docker-check',
            target: 'qemu/106',
            active: false,
            message: 'Docker diagnostics completed.',
            service: { ActiveState: 'inactive', SubState: 'dead', LoadState: 'loaded' },
            docker: { ready: false, total: null },
          },
        };
      }
      return { host: '192.0.2.10', fingerprint: fp };
    },
  );
  try {
    await ready(page);
    assert.equal(button(page.container, 'Check Docker').disabled, false);
    await submit(page);
    assert.equal(body.target, 'qemu/106');
    assert.equal(body.action, 'docker-check');
    assert.equal(body.host, '192.0.2.10');
    assert.equal(body.password, 'private-password');
    assert.equal(changed, 1);
    assert.match(page.container.querySelector('.connection-action-results').textContent, /inactive/);
    assert.match(page.container.querySelector('.connection-action-results').textContent, /Unavailable/);
    assert.ok(!page.container.textContent.includes('private-password'));
    assert.ok(page.container.querySelector('.modal'));
  } finally {
    await page.close();
  }
});
test('start requires service consent and shows verified success before automatically closing', async () => {
  let closed = 0,
    body;
  const page = await mounted(
    'components/ConnectionActionDialog.tsx',
    {
      node,
      target: 'node',
      targetName: 'node01',
      action: 'connector-start',
      onClose() {
        closed++;
      },
      onChanged() {},
    },
    async (p, init) => {
      if (p.endsWith('/maintenance')) {
        body = JSON.parse(init.body);
        return {
          result: {
            active: true,
            connected: true,
            message: 'Connector service started and fresh connection verified.',
          },
        };
      }
      return { host: '192.0.2.10', fingerprint: fp };
    },
  );
  try {
    await ready(page);
    assert.equal(button(page.container, 'Start Connector').disabled, true);
    await page.click([...page.container.querySelectorAll('input[type=checkbox]')].at(-1));
    assert.equal(button(page.container, 'Start Connector').disabled, false);
    await submit(page);
    assert.equal(body.target, 'node');
    assert.equal(body.action, 'connector-start');
    assert.match(page.container.querySelector('.connection-success').textContent, /fresh connection verified/);
    await act(async () => {
      await new Promise(r => setTimeout(r, 2100));
    });
    assert.equal(closed, 1);
  } finally {
    await page.close();
  }
});
test('failed service actions never show success or reuse credentials and do not refresh connection health', async () => {
  let changed = 0;
  const page = await mounted(
    'components/ConnectionActionDialog.tsx',
    {
      node,
      target: 'qemu/106',
      targetName: 'cda-turn',
      action: 'docker-start',
      onClose() {},
      onChanged() {
        changed++;
      },
    },
    async p => {
      if (p.endsWith('/maintenance')) throw Error('Service readiness was not verified');
      return { host: '192.0.2.10', fingerprint: fp };
    },
  );
  try {
    await ready(page);
    await page.click([...page.container.querySelectorAll('input[type=checkbox]')].at(-1));
    await submit(page);
    assert.equal(page.container.querySelector('.connection-success'), null);
    assert.match(page.container.querySelector('[role=alert]').textContent, /not verified/);
    assert.equal(page.container.querySelector('[aria-label="SSH / sudo password"]').value, '');
    assert.equal(changed, 0);
    assert.ok(page.container.querySelector('.modal'));
  } finally {
    await page.close();
  }
});
test('unpaired direct Docker connections use API checks and offer pairing instead of fake service actions', async () => {
  const page = await mounted(
    'components/ConnectionHealthGuide.tsx',
    { ...guide, row: { ...row, id: 'direct', agentId: null, connector: null, name: 'Direct Docker API' } },
    async () => ({}),
  );
  try {
    assert.ok(button(page.container, 'Check Docker Connection'));
    assert.equal(button(page.container, 'Start Docker'), undefined);
    assert.equal(page.container.querySelector('pre'), null);
    assert.ok(
      [...page.container.querySelectorAll('a')].some(
        a => a.getAttribute('href') === '/settings?tab=Connections&setup=docker',
      ),
    );
  } finally {
    await page.close();
  }
});
test('monitoring tools uses connector-style SSH fields and explicit host consent, without a typed phrase', async () => {
  let sent,
    changed = 0;
  const page = await mounted(
    'components/ConnectionActionDialog.tsx',
    {
      node,
      target: 'node',
      targetName: 'node01',
      action: 'monitoring-tools',
      onClose() {},
      onChanged() {
        changed++;
      },
    },
    async (p, init) => {
      if (p === '/operations/paired/tools') {
        sent = JSON.parse(init.body);
        return { result: { installed: true, message: 'Monitoring tools installed and verified.' } };
      }
      return { host: '192.0.2.10', fingerprint: fp };
    },
  );
  try {
    assert.match(page.container.querySelector('[role=dialog] h3').textContent, /Install Monitoring Tools · node01/);
    assert.ok(page.container.querySelector('form.form-grid.connector-update-dialog'));
    assert.equal(page.container.querySelector('input[aria-label="Confirmation"]'), null);
    assert.doesNotMatch(page.container.textContent, /Type the following confirmation/);
    await ready(page);
    assert.equal(button(page.container, 'Install Monitoring Tools').disabled, true);
    await submit(page);
    assert.equal(sent, undefined);
    await page.click([...page.container.querySelectorAll('input[type=checkbox]')].at(-1));
    assert.equal(button(page.container, 'Install Monitoring Tools').disabled, false);
    await submit(page);
    assert.equal(sent.target, 'node');
    assert.equal(sent.action, 'monitoring-tools');
    assert.equal(sent.password, 'private-password');
    assert.equal(sent.fingerprint, fp);
    assert.equal(sent.confirm, true);
    assert.equal(changed, 1);
    assert.match(page.container.querySelector('.connection-success').textContent, /installed and verified/);
  } finally {
    await page.close();
  }
});
test('hardware install button opens SSH popup and closing it never installs packages', async () => {
  const writes = [],
    data = { nodes: [{ ...node, status: 'current', version: 8, report: { disks: [], ups: [], errors: [] } }] };
  let closed = 0;
  const page = await mounted('components/OperationsHealth.tsx', {}, async (p, init) => {
    if (init?.method && p !== '/ssh/fingerprint') writes.push(p);
    if (p === '/operations/health') return data;
    if (p === '/auth/me') return { user: { role: 'owner' } };
    return { host: '192.0.2.10', fingerprint: fp };
  });
  try {
    await page.click(button(page.container, 'Install Monitoring Tools'));
    assert.match(page.container.querySelector('[role=dialog] h3').textContent, /Install Monitoring Tools · node01/);
    for (const label of ['Paired host SSH address', 'SSH port', 'SSH username', 'SSH / sudo password'])
      assert.ok(page.container.querySelector(`[aria-label="${label}"]`));
    assert.ok(page.container.querySelector('.ssh-host-status'));
    await page.click(button(page.container, 'Close'));
    assert.equal(page.container.querySelector('[role=dialog]'), null);
    assert.deepEqual(writes, []);
  } finally {
    await page.close();
  }
});
test('container SSH approval matches maintenance form and cannot approve without credentials, fingerprint and consent', async () => {
  let approved, body;
  const request = {
    target: 'vm:node01:100',
    path: '/actions/docker/container/container-a/restart',
    method: 'POST',
    body: {},
    dockerHost: 'host-a',
    description: 'Restart app-a on engine-a.',
  };
  const page = await mounted(
    'components/ContainerSSHApproval.tsx',
    { request, connection: { host: '192.0.2.10' }, onApproved: t => (approved = t), onCancel() {} },
    async (p, init) => {
      if (p === '/ssh/connect') {
        body = JSON.parse(init.body);
        return { token: 'single-use-token' };
      }
      return { host: '192.0.2.10', fingerprint: fp };
    },
  );
  try {
    assert.ok(page.container.querySelector('form.form-grid.connector-update-dialog'));
    assert.match(page.container.textContent, /app-a on engine-a/);
    await ready(page);
    assert.equal(button(page.container, 'Confirm Action').disabled, true);
    await submit(page);
    assert.equal(body, undefined);
    await page.click([...page.container.querySelectorAll('input[type=checkbox]')].at(-1));
    assert.equal(button(page.container, 'Confirm Action').disabled, false);
    await submit(page);
    assert.equal(body.target, request.target);
    assert.equal(body.path, request.path);
    assert.equal(body.dockerHost, 'host-a');
    assert.equal(body.mode, 'authorize');
    assert.equal(body.password, 'private-password');
    assert.equal(body.saved, undefined);
    assert.equal(approved, undefined);
    await act(async () => {
      await new Promise(r => setTimeout(r, 2100));
    });
    assert.equal(approved, 'single-use-token');
  } finally {
    await page.close();
  }
});
test('closing container SSH approval does not authenticate or approve an action', async () => {
  let closed = 0,
    writes = 0;
  const page = await mounted(
    'components/ContainerSSHApproval.tsx',
    {
      request: {
        target: 'vm:node01:100',
        path: '/actions/docker/container/c/remove',
        method: 'POST',
        body: {},
        dockerHost: 'host-a',
      },
      onApproved() {
        assert.fail('Cancelled action must not receive a grant');
      },
      onCancel() {
        closed++;
      },
    },
    async p => {
      if (p === '/ssh/connect') writes++;
      return { host: '192.0.2.10', fingerprint: fp };
    },
  );
  try {
    await page.click(button(page.container, 'Cancel'));
    assert.equal(closed, 1);
    assert.equal(writes, 0);
  } finally {
    await page.close();
  }
});
test('package failures retain verified fingerprint, explain credential clearing and require a fresh password', async () => {
  let fingerprintReads = 0,
    writes = 0;
  const page = await mounted(
    'components/ConnectionActionDialog.tsx',
    { node, target: 'node', targetName: 'node01', action: 'monitoring-tools', onClose() {}, onChanged() {} },
    async p => {
      if (p === '/operations/paired/tools') {
        writes++;
        throw Error(
          'Package list refresh failed. SSH login succeeded, but a configured package repository rejected access (401/403).',
        );
      }
      if (p === '/ssh/fingerprint') fingerprintReads++;
      return { host: '192.0.2.10', fingerprint: fp };
    },
  );
  try {
    await ready(page);
    await page.click([...page.container.querySelectorAll('input[type=checkbox]')].at(-1));
    await submit(page);
    await act(async () => {
      await new Promise(r => setTimeout(r, 350));
    });
    assert.equal(writes, 1);
    assert.equal(fingerprintReads, 1);
    assert.match(page.container.querySelector('.ssh-host-status').textContent, /checked automatically/);
    assert.match(page.container.querySelector('[role=alert]').textContent, /repository rejected access/);
    assert.match(page.container.textContent, /clearing it does not mean it was rejected/);
    assert.equal(button(page.container, 'Install Monitoring Tools').disabled, true);
    assert.equal(page.container.querySelector('[aria-label="SSH / sudo password"]').value, '');
  } finally {
    await page.close();
  }
});

test('SSH approval forms load fingerprints automatically and use an icon only to recover failed reads', async () => {
  for (const file of ['ContainerSSHApproval', 'ConnectionActionDialog']) {
    let reads = 0,
      writes = 0;
    const props =
      file === 'ContainerSSHApproval'
        ? {
            request: {
              target: 'docker:paired',
              path: '/actions/docker/container/a/restart',
              method: 'POST',
              body: {},
              dockerHost: 'paired',
            },
            connection: { host: '192.0.2.10' },
            onApproved() {
              assert.fail('No action approved');
            },
            onCancel() {},
          }
        : { node, target: 'node', targetName: 'node01', action: 'docker-check', onClose() {}, onChanged() {} };
    const page = await mounted(`components/${file}.tsx`, props, async p => {
      if (p === '/ssh/fingerprint') {
        reads++;
        if (reads === 1) throw Error('SSH temporarily unavailable');
        return { host: '192.0.2.10', fingerprint: fp };
      }
      if (p.endsWith('/ssh-target')) return { host: '192.0.2.10' };
      writes++;
      return {};
    });
    try {
      await act(async () => {
        await new Promise(r => setTimeout(r, 350));
      });
      assert.equal(reads, 1);
      assert.equal(button(page.container, 'Read SSH Fingerprint'), undefined);
      assert.match(page.container.querySelector('.ssh-host-status').textContent, /required/);
      assert.match(page.container.querySelector('[role=alert]').textContent, /temporarily unavailable/);
      await page.click(page.container.querySelector('[aria-label="Retry SSH verification"]'));
      await act(async () => {
        await new Promise(r => setTimeout(r, 350));
      });
      assert.equal(reads, 2);
      assert.equal(page.container.querySelector('[aria-label="Retry SSH verification"]'), null);
      assert.equal(page.container.querySelector('.ssh-fingerprint'), null);
      assert.match(page.container.querySelector('.ssh-host-status').textContent, /checked automatically/);
      await field(page, file === 'ContainerSSHApproval' ? 'SSH host address' : 'Paired host SSH address', '192.0.2.11');
      assert.equal(page.container.querySelector('.ssh-fingerprint'), null);
      assert.equal(writes, 0);
    } finally {
      await page.close();
    }
  }
});
