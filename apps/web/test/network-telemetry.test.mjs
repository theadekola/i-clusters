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
  for (const k of ['window', 'document', 'localStorage', 'Event', 'CustomEvent', 'HTMLElement', 'ResizeObserver']) {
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
const rows = [
  {
    id: 'a/nic0',
    name: 'nic0',
    node: 'a',
    type: 'eth',
    status: 'up',
    cidr: '192.0.2.1/24',
    configuredAddresses: ['192.0.2.1/24'],
    displayAddresses: ['192.0.2.1/24', '2001:db8::1/64'],
    liveAddresses: ['2001:db8::1/64'],
    liveAddressesReported: true,
    speed: 1000,
    rxMbps: 8,
    txMbps: 0,
    telemetryStatus: 'ok',
    networkSampledAt: '2026-10-14T10:00:00Z',
  },
  {
    id: 'a/vmbr0',
    name: 'vmbr0',
    node: 'a',
    type: 'bridge',
    status: 'up',
    displayAddresses: [],
    liveAddressesReported: true,
    speed: null,
    speedReason: 'Not applicable to a virtual interface',
    rxMbps: null,
    rxReason: 'Collecting two samples',
    telemetryStatus: 'ok',
  },
];
const fixture = async p =>
  p === '/proxmox/network'
    ? {
        nodes: [{ node: 'a', status: 'online' }],
        interfaces: rows,
        errors: [],
        telemetry: [{ node: 'a', status: 'ok' }],
      }
    : { node: 'a', history: [], errors: [] };
test('Proxmox and Network interface views display IPv6, measured speed, rates and real zero', async () => {
  for (const interfaceView of [false, true]) {
    const page = await mounted('pages/ProxmoxNetworks.tsx', { role: 'viewer', interfaceView }, fixture);
    try {
      const row = page.container.querySelector('.network-table tbody tr');
      assert.ok(row.textContent.includes('2001:db8::1/64'));
      assert.ok(row.textContent.includes('1000 Mbps'));
      assert.ok(row.textContent.includes('8.00 Mbps'));
      assert.ok(row.textContent.includes('0.00 Mbps'));
      const bridge = page.container.querySelectorAll('.network-table tbody tr')[1];
      assert.ok(bridge.textContent.includes('Not applicable'));
      assert.ok(bridge.textContent.includes('Collecting samples'));
      assert.ok(bridge.textContent.includes('Not assigned'));
      assert.equal(page.container.querySelector('[aria-label="Edit nic0 on a"]'), null);
    } finally {
      await page.close();
    }
  }
});
test('missing connector readings explain pairing, updates and stale data without asserting no live IP', async () => {
  for (const [state, label, message] of [
    ['unpaired', 'Pair node', 'Pair this node'],
    ['update-required', 'Update connector', 'Update this connector'],
    ['offline', 'Connector offline', 'Connector is offline'],
    ['stale', 'Stale reading', 'Readings are stale'],
  ]) {
    const page = await mounted('pages/ProxmoxNetworks.tsx', { role: 'viewer' }, async p =>
      p === '/proxmox/network'
        ? {
            nodes: [{ node: 'a' }],
            interfaces: [
              {
                ...rows[0],
                displayAddresses: [],
                address: null,
                liveAddressesReported: false,
                speed: null,
                rxMbps: null,
                txMbps: null,
                telemetryStatus: state,
                telemetryMessage: message,
              },
            ],
            errors: [],
            telemetry: [{ node: 'a', status: state, message }],
          }
        : { node: 'a', history: [] },
    );
    try {
      const row = page.container.querySelector('.network-table tbody tr');
      assert.ok(row.textContent.includes(label));
      assert.ok(row.textContent.includes('Not configured'));
      assert.ok(page.container.textContent.includes(message));
      assert.ok(!row.textContent.includes('0.00 Mbps'));
    } finally {
      await page.close();
    }
  }
});
test('runtime address and rate updates do not invalidate an open network configuration editor', async () => {
  let interfaces = rows;
  const page = await mounted('pages/ProxmoxNetworks.tsx', { role: 'owner' }, async p =>
    p === '/proxmox/network'
      ? { nodes: [{ node: 'a' }], interfaces, errors: [], telemetry: [] }
      : { node: 'a', history: [] },
  );
  try {
    await page.click(page.container.querySelector('[aria-label="Edit nic0 on a"]'));
    assert.equal(button(page.container, 'Save Configuration').disabled, false);
    interfaces = [{ ...rows[0], displayAddresses: ['2001:db8::2/64'], rxMbps: 10 }, rows[1]];
    await act(async () => {
      const detail = { prefixes: ['/proxmox/network'], requests: [] };
      window.dispatchEvent(new CustomEvent('iclusters-resource-refresh', { detail }));
      await Promise.all(detail.requests);
    });
    assert.equal(button(page.container, 'Save Configuration').disabled, false);
    assert.equal(page.container.querySelector('input[name=cidr]').value, '192.0.2.1/24');
  } finally {
    await page.close();
  }
});
