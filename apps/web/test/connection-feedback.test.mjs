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

const button = (page, label) =>
  [...page.container.querySelectorAll('button')].find(b => b.textContent.trim() === label);
const fields = [
  { key: 'TRUENAS_URL', label: 'HTTPS endpoint', type: 'url', required: true, value: 'https://nas.example.com' },
  { key: 'TRUENAS_API_KEY', label: 'API key', type: 'password', required: true, hasValue: true, value: '' },
  {
    key: 'TRUENAS_API_MODE',
    label: 'API protocol',
    type: 'select',
    required: true,
    value: 'current',
    options: ['current', 'legacy'],
  },
];
async function change(page, label, value) {
  const input = page.container.querySelector(`[aria-label="${label}"]`);
  await act(async () =>
    input[Object.keys(input).find(k => k.startsWith('__reactProps'))].onChange({ target: { value } }),
  );
}
test('TrueNAS tests show a visible success result beside the actions without saving a draft', async () => {
  let tested;
  const page = await mounted(
    'components/ConfigurationDialog.tsx',
    { service: 'truenas', onClose() {} },
    async (p, init) => {
      if (p.endsWith('/test')) {
        tested = JSON.parse(init.body);
        return { result: { message: 'Read-only check passed.' } };
      }
      return { id: 'truenas', name: 'TrueNAS', fields, disabled: false };
    },
  );
  try {
    await change(page, 'HTTPS endpoint', 'https://other-nas.example.com');
    await page.click(button(page, 'Test Connection'));
    assert.equal(tested.configuration.TRUENAS_API_MODE, 'current');
    assert.match(
      page.container.querySelector('.configuration-feedback [role=status]').textContent,
      /Connection test successful/,
    );
    assert.match(page.container.querySelector('.configuration-feedback').textContent, /Save Configuration/);
    assert.equal(page.container.querySelector('.connection-success'), null);
    assert.equal(page.dom.window.document.activeElement, page.container.querySelector('.configuration-feedback'));
    assert.ok(
      page.container
        .querySelector('.configuration-feedback')
        .compareDocumentPosition(page.container.querySelector('.configuration-actions')) & 4,
    );
  } finally {
    await page.close();
  }
});
test('failed TrueNAS tests display the failure clearly and keep the entered settings', async () => {
  const page = await mounted('components/ConfigurationDialog.tsx', { service: 'truenas', onClose() {} }, async p => {
    if (p.endsWith('/test')) throw Error('Connection test failed. Certificate hostname mismatch');
    return { id: 'truenas', name: 'TrueNAS', fields, disabled: false };
  });
  try {
    await change(page, 'HTTPS endpoint', 'https://other-nas.example.com');
    await page.click(button(page, 'Test Connection'));
    assert.match(
      page.container.querySelector('.configuration-feedback [role=alert]').textContent,
      /Connection test failed.*Certificate hostname mismatch/,
    );
    assert.equal(
      (
        page.container
          .querySelector('.configuration-feedback [role=alert]')
          .textContent.match(/Connection test failed/g) || []
      ).length,
      1,
    );
    assert.equal(page.container.querySelector('[aria-label="HTTPS endpoint"]').value, 'https://other-nas.example.com');
    assert.equal(button(page, 'Test Connection').disabled, false);
  } finally {
    await page.close();
  }
});
test('unsupported protocol values display a required choice rather than silently displaying current', async () => {
  let tests = 0;
  const page = await mounted('components/ConfigurationDialog.tsx', { service: 'truenas', onClose() {} }, async p => {
    if (p.endsWith('/test')) {
      tests++;
      return {};
    }
    return {
      id: 'truenas',
      name: 'TrueNAS',
      fields: fields.map(f => (f.key === 'TRUENAS_API_MODE' ? { ...f, value: 'unsupported' } : f)),
      disabled: false,
    };
  });
  try {
    assert.equal(page.container.querySelector('[aria-label="API protocol"]').value, '');
    await page.click(button(page, 'Test Connection'));
    assert.equal(tests, 0);
    assert.match(page.container.querySelector('.configuration-feedback').textContent, /required fields/);
  } finally {
    await page.close();
  }
});
