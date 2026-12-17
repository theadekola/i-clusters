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
            contents: `export class Terminal {options={};cols=100;rows=28;loadAddon(){}open(){}onData(fn){globalThis.__terminalInput=fn;return {dispose(){}}}write(text){globalThis.__terminalWrites?.push(text)}dispose(){}focus(){}getSelection(){return globalThis.__terminalSelection??'selected'}selectAll(){globalThis.__terminalSelection='all terminal output'}attachCustomKeyEventHandler(fn){globalThis.__terminalKey=fn}clear(){}paste(text){globalThis.__terminalInput(text)}}export class FitAddon{fit(){}}`,
          }));
          b.onResolve({ filter: /\/components\/Layout$/ }, () => ({ path: 'layout', namespace: 'layout' }));
          b.onLoad({ filter: /.*/, namespace: 'layout' }, () => ({
            contents:
              'import React from "react";import {Outlet} from "react-router-dom";export default function Layout(){return <Outlet/>}',
            loader: 'tsx',
            resolveDir: rootPath,
          }));
          b.onResolve({ filter: /\/pages\/Docker$/ }, () => ({ path: 'docker', namespace: 'docker' }));
          b.onLoad({ filter: /.*/, namespace: 'docker' }, () => ({
            contents: `import React from 'react';import {Modal} from '${path.join(rootPath, 'src/components/UI.tsx')}';export default function Docker(){return <Modal open title="Install image update" onClose={()=>globalThis.__routeClosed++}><p>Pending installation</p></Modal>}`,
            loader: 'tsx',
            resolveDir: rootPath,
          }));
          b.onResolve({ filter: /\/api$/ }, () => ({ path: 'fixture-api', namespace: 'fixture' }));
          b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents: `export const getAccessToken=()=>"fixture";export const setTokens=()=>{};export const clearTokens=()=>{};export const api=(...a)=>globalThis.__auditApi(...a);export const confirmedApi=(...a)=>globalThis.__auditConfirmed(...a);export function setDockerHost(id){localStorage.setItem('iclusters_docker_host',id);window.dispatchEvent(new Event('iclusters-connection'));}`,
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
async function mounted(
  file,
  props,
  api,
  mobile = true,
  strict = false,
  initialEntries = ['/'],
  exportName = 'default',
  setup = () => {},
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
    'sessionStorage',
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
  dom.window.scrollTo = () => {};
  dom.window.HTMLElement.prototype.attachEvent = () => {};
  dom.window.HTMLElement.prototype.detachEvent = () => {};
  setup(dom.window);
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
          React.createElement(MemoryRouter, { initialEntries }, React.createElement(Component, values)),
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

test('host authentication overlays routed dialogs and Escape cancels only the top prompt', async () => {
  globalThis.__routeClosed = 0;
  let cancelled = 0;
  const page = await mounted(
    'App.tsx',
    {},
    async p =>
      p === '/auth/me'
        ? { user: { role: 'owner' } }
        : p === '/ssh/connections'
          ? {}
          : { host: '192.0.2.5', fingerprint: 'SHA256:' + 'a'.repeat(43) },
    true,
    false,
    ['/docker'],
  );
  try {
    assert.match(page.container.querySelector('[role=dialog]').textContent, /Install image update/);
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('iclusters-ssh-approval', {
          detail: {
            target: 'vm:node01:100',
            path: '/docker/updates/id/install',
            body: {},
            method: 'POST',
            resolve() {},
            reject() {
              cancelled++;
            },
          },
        }),
      );
      await new Promise(r => setTimeout(r, 0));
    });
    const dialogs = [...page.container.querySelectorAll('[role=dialog]')];
    assert.equal(dialogs.length, 2);
    assert.match(dialogs.at(-1).textContent, /Authenticate vm:node01:100/);
    assert.ok(dialogs.at(-1).contains(document.activeElement));
    await act(async () =>
      document.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
    );
    assert.equal(cancelled, 1);
    assert.equal(globalThis.__routeClosed, 0);
    assert.equal(page.container.querySelectorAll('[role=dialog]').length, 1);
    assert.match(page.container.querySelector('[role=dialog]').textContent, /Install image update/);
  } finally {
    await page.close();
    delete globalThis.__routeClosed;
  }
});
