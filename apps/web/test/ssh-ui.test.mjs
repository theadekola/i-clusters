import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Link } from 'react-router-dom';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';
const rootPath = fileURLToPath(new URL('../', import.meta.url));
async function component(file) {
  const directory = fs.mkdtempSync(path.join(rootPath, 'node_modules', 'audit-ui-'));
  // Bind timers to this mounted browser. Closing it must cancel delayed SSH
  // disconnect retries before another test installs its own API handler.
  const timers = 'const setTimeout=window.setTimeout.bind(window),clearTimeout=window.clearTimeout.bind(window);';
  const result = await build({
    banner: { js: timers },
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
            contents: `export class Terminal {options={};cols=100;rows=28;loadAddon(){}open(el){el.testTerminal=this}onData(fn){globalThis.__terminalInput=fn;return {dispose(){}}}write(text){globalThis.__terminalWrites?.push(text)}dispose(){}focus(){}getSelection(){return globalThis.__terminalSelection??'selected'}selectAll(){globalThis.__terminalSelection='all terminal output'}attachCustomKeyEventHandler(fn){globalThis.__terminalKey=fn}clear(){}paste(text){globalThis.__terminalInput(text)}}export class FitAddon{fit(){}}`,
          }));
          b.onResolve({ filter: /\/api$/ }, () => ({ path: 'fixture-api', namespace: 'fixture' }));
          b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents: `export const setTokens=()=>{};export const clearTokens=()=>{};export const api=(...a)=>globalThis.__auditApi(...a);export const confirmedApi=(...a)=>globalThis.__auditConfirmed(...a);export function setDockerHost(id){localStorage.setItem('iclusters_docker_host',id);window.dispatchEvent(new Event('iclusters-connection'));}`,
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
    'sessionStorage',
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
          React.createElement(
            MemoryRouter,
            { initialEntries },
            React.createElement(
              React.Fragment,
              null,
              ...(file === 'components/PersistentShell.tsx'
                ? [
                    React.createElement(Link, { key: 'dashboard', to: '/' }, 'Test dashboard'),
                    React.createElement(Link, { key: 'shell', to: '/tools/shell' }, 'Test shell'),
                  ]
                : []),
              React.createElement(Component, values),
            ),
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

const tick = () => new Promise(r => setTimeout(r, 10));
test('StrictMode replay retains SFTP session and real unmount releases it exactly once', async () => {
  const calls = [];
  const page = await mounted(
    'components/SFTPBrowser.tsx',
    { sessionId: 'fixture', name: 'Fixture', active: true, onDisconnect() {} },
    async (p, init) => {
      calls.push({ p, init });
      return { path: '/', entries: [] };
    },
    true,
    true,
  );
  await tick();
  assert.equal(calls.filter(c => c.init?.method === 'DELETE').length, 0);
  await page.close();
  await tick();
  assert.equal(calls.filter(c => c.init?.method === 'DELETE').length, 1);
});
test('SFTP permission errors appear inside the operation dialog and retry remains available', async () => {
  const page = await mounted(
    'components/SFTPBrowser.tsx',
    { sessionId: 'fixture', name: 'Fixture', active: true, onDisconnect() {} },
    async (p, init) => {
      if (init?.method === 'DELETE') return {};
      const b = JSON.parse(init.body);
      if (b.action === 'list')
        return { path: '/', entries: [{ name: 'protected', directory: false, size: 0, mode: 0o100644, modified: 1 }] };
      throw Error('Permission denied');
    },
  );
  try {
    await page.click(page.container.querySelector('button[aria-label="Delete protected"]'));
    await act(async () => {
      page.container
        .querySelector('.modal form')
        .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await tick();
    });
    assert.equal(page.container.querySelector('.modal [role=alert]').textContent, 'protected · Permission denied');
    assert.equal(page.container.querySelector('.modal button.btn').disabled, false);
  } finally {
    await page.close();
    await tick();
  }
});
test('terminal preserves long paste order, reports unsupported controls and survives StrictMode', async () => {
  const calls = [];
  const page = await mounted(
    'components/SSHAccess.tsx',
    { target: 'node:fixture', sessionId: 'fixture', name: 'Fixture' },
    async (p, init) => {
      calls.push({ p, init });
      return { output: '', closed: false };
    },
    true,
    true,
  );
  try {
    await tick();
    assert.equal(calls.filter(c => c.init?.method === 'DELETE').length, 0);
    const text = 'a'.repeat(8191) + '😀' + 'b'.repeat(9000);
    await act(async () => {
      globalThis.__terminalInput(text);
      globalThis.__terminalInput('last');
      await tick();
    });
    const chunks = calls
      .filter(c => c.init?.body)
      .map(c => JSON.parse(c.init.body).input)
      .filter(x => x !== undefined);
    assert.equal(chunks.join(''), text + 'last');
    assert.ok(chunks.every(x => x.length <= 8192));
    const buttons = [...page.container.querySelectorAll('.shell-session-toolbar button')];
    assert.equal(buttons.length, 3);
    assert.ok(buttons.every(b => b.getAttribute('aria-label') && b.textContent.trim() === ''));
    const terminal = page.container.querySelector('.ssh-terminal');
    await page.click(page.container.querySelector('[aria-label="Fullscreen terminal"]'));
    assert.ok(page.container.querySelector('.terminal-expanded'));
    assert.equal(page.container.querySelector('.ssh-terminal'), terminal);
    await page.click(page.container.querySelector('[aria-label="Exit fullscreen terminal"]'));
    assert.equal(page.container.querySelector('.terminal-expanded'), null);
    assert.equal(page.container.querySelector('.ssh-terminal'), terminal);
  } finally {
    await page.close();
    await tick();
    delete globalThis.__terminalInput;
  }
  assert.equal(calls.filter(c => c.init?.method === 'DELETE').length, 1);
});
test('SFTP retry UI excludes completed uploads and keeps destination after folder navigation', async () => {
  const writes = [];
  const page = await mounted(
    'components/SFTPBrowser.tsx',
    { sessionId: 'fixture', name: 'Fixture', active: true, onDisconnect() {} },
    async (p, init) => {
      if (init?.method === 'DELETE') return {};
      const b = JSON.parse(init.body);
      if (b.action === 'list')
        return { path: b.path, entries: [{ name: 'other', directory: true, size: 0, mode: 0o040755, modified: 1 }] };
      if (b.action === 'write') {
        writes.push(b);
        if (b.path === '/conflict.txt' && !b.replace) throw Error('Already exists');
      }
      return {};
    },
  );
  try {
    const files = ['success.txt', 'conflict.txt'].map(name => ({
      name,
      size: 1,
      slice: () => ({ arrayBuffer: async () => new Uint8Array([65]).buffer }),
    }));
    const input = page.container.querySelector('input[type=file]');
    Object.defineProperty(input, 'files', { value: files });
    await act(async () => {
      input.dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
      await tick();
    });
    await page.click([...page.container.querySelectorAll('.sftp-entry')].find(b => b.textContent === 'other'));
    await page.click(
      [...page.container.querySelectorAll('button')].find(b => b.textContent.includes('Retry and replace')),
    );
    assert.ok(!page.container.querySelector('.modal').textContent.includes('success.txt'));
    await act(async () => {
      page.container
        .querySelector('.modal form')
        .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await tick();
    });
    assert.equal(writes.filter(b => b.path === '/success.txt').length, 1);
    assert.ok(writes.some(b => b.path === '/conflict.txt' && b.replace));
    assert.ok(!writes.some(b => b.path.startsWith('/other/')));
  } finally {
    await page.close();
  }
});

test('Shell target links open a login dialog for the exact node VM or CT', async () => {
  for (const [target, lookup, host] of [
    ['node:pve', null, '192.0.2.10'],
    ['vm:pve:100', '/proxmox/vm/pve/100/details?view=ssh', '192.0.2.100'],
    ['lxc:pve:130', '/proxmox/lxc/pve/130/details?view=ssh', '192.0.2.130'],
  ]) {
    const calls = [];
    const page = await mounted(
      'pages/Shell.tsx',
      {},
      async path => {
        calls.push(path);
        if (path === '/proxmox')
          return {
            nodes: [{ name: 'pve', ip: '192.0.2.10' }],
            vms: [{ id: '100', name: 'vm-fixture', node: 'pve' }],
            lxc: [{ id: '130', name: 'ct-fixture', node: 'pve' }],
          };
        if (path === lookup) return { host };
        return {};
      },
      true,
      false,
      ['/tools/shell?target=' + encodeURIComponent(target)],
    );
    try {
      assert.equal(calls.includes('/ssh/connect'), false);
      assert.equal(
        calls.some(path => path.startsWith('/docker')),
        false,
      );
      if (lookup) assert.ok(calls.includes(lookup));
      const dialog = page.container.querySelector('[role=dialog]');
      assert.match(dialog.textContent, new RegExp(target));
      assert.equal(dialog.querySelector('[name=save]').checked, false);
      assert.equal(dialog.querySelector('[name=host]').value, host);
    } finally {
      await page.close();
    }
  }
});

test('Shell saves a password, reconnects without a popup, and keeps settings editable', async () => {
  let metadata = {},
    serial = 0;
  const requests = [];
  const target = 'node:pve',
    host = '192.0.2.10',
    fingerprint = 'SHA256:fixture';
  const page = await mounted('pages/Shell.tsx', {}, async (path, options) => {
    if (path === '/proxmox') return { nodes: [{ name: 'pve', status: 'online', ip: host }] };
    if (path === '/ssh/connections?mode=shell') return metadata;
    if (path === '/ssh/fingerprint') return { fingerprint };
    if (path === '/ssh/connect') {
      const body = JSON.parse(options.body);
      requests.push(body);
      if (body.save) metadata = { [target]: { host, port: 22, username: 'root', hasPassword: true, fingerprint } };
      return { id: 'fixture-' + ++serial, host };
    }
    if (path === '/ssh/connections' && options?.method === 'DELETE') {
      assert.deepEqual(JSON.parse(options.body), { target, mode: 'shell' });
      metadata = {};
      return {};
    }
    if (path.startsWith('/ssh/session/')) return { output: '', closed: false };
    throw Error('Unexpected ' + path);
  });
  const form = () => page.container.querySelector('form[aria-label="SSH"]');
  const control = name => form().querySelector(`input[name="${name}"]`);
  const button = name => [...page.container.querySelectorAll('button')].find(b => b.textContent.trim() === name);
  const open = async () => {
    await page.click(page.container.querySelector('[aria-label="Connect to pve"]'));
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 300));
    });
  };
  const submit = () => page.click(button('Connect'));
  const close = () => page.click(page.container.querySelector('[aria-label="Close pve session"]'));
  const settings = () => page.click(page.container.querySelector('[aria-label="Connection settings for pve"]'));
  try {
    await open();
    assert.equal(control('save').checked, false);
    assert.equal(control('password').required, true);
    control('password').value = 'fixture-secret';
    await page.click(control('save'));
    await submit();
    assert.equal(requests[0].password, 'fixture-secret');
    assert.equal(requests[0].save, true);
    assert.equal(requests[0].useSavedPassword, false);
    assert.ok(page.container.querySelector('[role=tab]'));
    await close();
    await open();
    assert.ok(page.container.querySelector('[role=tab]'));
    assert.equal(form(), null);
    assert.deepEqual(requests[1], { saved: true, mode: 'shell', target });
    await close();
    await settings();
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 300));
    });
    assert.equal(control('password').value, '');
    assert.equal(control('password').required, false);
    await change(page, control('username'), 'someone-else');
    assert.equal(control('password').required, true);
    await change(page, control('username'), 'root');
    assert.equal(control('password').required, false);
    await page.click(button('Forget saved connection'));
    assert.equal(control('password').required, true);
    assert.equal(control('save').checked, false);
    assert.equal(button('Forget saved connection'), undefined);
    assert.deepEqual(metadata, {});
    assert.equal(requests.length, 2);
  } finally {
    await page.close();
  }
});

test('saved VM and LXC connections use direct SSH and rejected LXC credentials reopen the popup', async () => {
  for (const fail of [false, true]) {
    const target = fail ? 'lxc:pve:210' : 'vm:pve:100',
      host = '192.0.2.21';
    const requests = [];
    const page = await mounted('pages/Shell.tsx', {}, async (path, options) => {
      requests.push({ path, body: options?.body && JSON.parse(options.body) });
      if (path === '/proxmox')
        return {
          vms: [{ id: '100', name: 'vm', node: 'pve', status: 'running' }],
          lxc: [{ id: '210', name: 'ct', node: 'pve', status: 'running' }],
        };
      if (path === '/ssh/connections?mode=shell')
        return { [target]: { host, port: 22, username: 'root', hasPassword: true } };
      if (path === `/proxmox/${fail ? 'lxc/pve/210' : 'vm/pve/100'}/details?view=ssh`) return { host, runtime: true };
      if (path === '/ssh/connect') {
        if (fail)
          throw Object.assign(Error('SSH login failed.'), { status: 422, body: { code: 'ssh_authentication_failed' } });
        return { id: 'saved-guest', host };
      }
      if (path === '/ssh/fingerprint') return { fingerprint: 'SHA256:fixture' };
      if (path.startsWith('/ssh/session/')) return { output: '', closed: false };
      assert.fail('Unexpected lookup: ' + path);
    });
    try {
      await page.click(page.container.querySelector('[aria-label="Connect to ' + (fail ? 'ct' : 'vm') + '"]'));
      assert.deepEqual(
        requests.filter(r => r.path === '/ssh/connect').map(r => r.body),
        [{ saved: true, mode: 'shell', target }],
      );
      if (fail) {
        const dialog = page.container.querySelector('[role=dialog]');
        assert.match(dialog.textContent, /SSH login failed/);
        const openConsole = [...dialog.querySelectorAll('.ssh-dialog-footer button')].find(
          button => button.textContent === 'Open Proxmox Console',
        );
        assert.ok(openConsole);
        assert.equal(dialog.querySelector('[name=host]').value, host);
        assert.equal(dialog.querySelector('[name=password]').value, '');
        assert.equal(dialog.querySelector('[name=password]').required, true);
        await page.click(openConsole);
        assert.equal(page.container.querySelector('[role=dialog]'), null);
        assert.equal(page.container.querySelector('[role=tab][aria-selected=true]').textContent, 'ct');
        assert.match(page.container.querySelector('.guest-console').textContent, /CT 210/);
      } else {
        assert.ok(page.container.querySelector('[role=tab]'));
        assert.equal(page.container.querySelector('[role=dialog]'), null);
        assert.equal(
          requests.some(r => r.path === '/ssh/fingerprint'),
          false,
        );
      }
    } finally {
      await page.close();
    }
  }
});

test('changed runtime guest IP opens the form without using the saved password', async () => {
  const calls = [];
  const page = await mounted('pages/Shell.tsx', {}, async path => {
    calls.push(path);
    if (path === '/proxmox') return { vms: [{ id: '101', name: 'guest', node: 'pve', status: 'running' }] };
    if (path === '/ssh/connections?mode=shell')
      return { 'vm:pve:101': { host: '192.0.2.1', port: 22, username: 'root', hasPassword: true } };
    if (path === '/proxmox/vm/pve/101/details?view=ssh') return { host: '192.0.2.2', runtime: true };
    return {};
  });
  try {
    await page.click(page.container.querySelector('[aria-label="Connect to guest"]'));
    const dialog = page.container.querySelector('[role=dialog]');
    assert.equal(dialog.querySelector('[name=host]').value, '192.0.2.2');
    assert.equal(dialog.querySelector('[name=password]').required, true);
    assert.equal(calls.includes('/ssh/connect'), false);
  } finally {
    await page.close();
  }
});

test('VM console shortcut appears after a user login failure or an unreachable SSH service', async () => {
  for (const blockedAt of ['fingerprint', 'connect']) {
    const target = 'vm:pve:100';
    const vm = { id: '100', name: 'Fixture VM', node: 'pve', status: 'running' };
    const page = await mounted('pages/Shell.tsx', {}, async path => {
      if (path === '/proxmox') return { vms: [vm] };
      if (path === '/ssh/connections?mode=shell') return {};
      if (path.startsWith('/proxmox/vm/pve/100/details')) return { host: '192.0.2.100' };
      if (path === '/ssh/' + blockedAt)
        throw Object.assign(Error('SSH unavailable'), {
          status: 422,
          body: { code: blockedAt === 'fingerprint' ? 'ssh_connection_unavailable' : 'ssh_authentication_failed' },
        });
      if (path === '/ssh/fingerprint') return { fingerprint: 'SHA256:fixture' };
      assert.fail('Unexpected lookup: ' + path);
    });
    try {
      await page.click(page.container.querySelector('[aria-label="Connect to Fixture VM"]'));
      const form = page.container.querySelector('form[aria-label="SSH"]');
      const shortcut = () =>
        [...form.querySelectorAll('.ssh-dialog-footer button')].find(
          button => button.textContent === 'Open Proxmox Console',
        );
      assert.equal(shortcut(), undefined);
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 300));
      });
      if (blockedAt === 'connect') {
        assert.equal(shortcut(), undefined);
        form.querySelector('[name=password]').value = 'fixture-password';
        await act(async () => {
          form.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
        });
      }
      assert.ok(shortcut());
      assert.equal(shortcut().nextElementSibling.textContent, 'Connect');
      await page.click(shortcut());
      assert.equal(page.container.querySelector('[role=dialog]'), null);
      assert.equal(page.container.querySelector('[role=tab][aria-selected=true]').textContent, 'Fixture VM');
      assert.match(page.container.querySelector('.guest-console').textContent, /VM 100/);
    } finally {
      await page.close();
    }
  }
});

test('Shell switches to a console picker with inline tabs for nodes, VMs and containers', async () => {
  const calls = [];
  const page = await mounted('pages/Shell.tsx', {}, async path => {
    calls.push(path);
    if (path === '/proxmox')
      return {
        nodes: [{ name: 'node', status: 'online' }],
        vms: [{ id: '100', node: 'node', name: 'VM', status: 'running' }],
        lxc: [{ id: '210', node: 'node', name: 'LXC', status: 'running' }],
      };
    return {};
  });
  const button = name =>
    Array.from(page.container.querySelectorAll('button')).find(
      b => b.textContent.trim() === name && !b.closest('[hidden]'),
    );
  try {
    await page.click(button('Switch to Proxmox Console'));
    assert.equal(page.container.querySelector('h1').textContent, 'Proxmox Console');
    assert.equal(page.container.querySelectorAll('.shell-saved').length, 0);
    for (const name of ['node', 'VM', 'LXC']) {
      await page.click(page.container.querySelector(`[aria-label="Open console for ${name}"]`));
      assert.equal(page.container.querySelector('[role=tab][aria-selected=true]').textContent, name);
      assert.equal(page.container.querySelector('[role=dialog]'), null);
      assert.match(
        page.container.querySelector('[role=tabpanel][style="display: block;"]').textContent,
        /Proxmox|VM 100|CT 210/,
      );
      await page.click(page.container.querySelector('[aria-label="Open new connection tab"]'));
    }
    assert.equal(page.container.querySelectorAll('[role=tab]').length, 3);
    await page.click(button('Switch to SSH'));
    assert.equal(page.container.querySelector('h1').textContent, 'Shell');
    assert.ok(page.container.querySelector('[aria-label="Connect to node"]'));
    await page.click(button('Switch to Proxmox Console'));
    assert.equal(page.container.querySelectorAll('[role=tab]').length, 3);
    assert.deepEqual(
      calls.filter(path => path.startsWith('/ssh/')),
      ['/ssh/connections?mode=shell'],
    );
  } finally {
    await page.close();
  }
});

test('operator console deep links never open SSH or request saved credentials', async () => {
  const calls = [];
  const page = await mounted(
    'pages/Shell.tsx',
    { consoleOnly: true },
    async path => {
      calls.push(path);
      return {
        nodes: [{ name: 'node', status: 'online' }],
        vms: [{ id: '100', node: 'node', name: 'VM', status: 'running' }],
      };
    },
    true,
    false,
    ['/tools/shell?mode=console&target=vm%3Anode%3A100'],
  );
  try {
    assert.equal(page.container.querySelector('[role=tab][aria-selected=true]').textContent, 'VM');
    assert.equal(page.container.querySelector('[role=dialog]'), null);
    await page.click(page.container.querySelector('[aria-label="Open new connection tab"]'));
    assert.equal(page.container.querySelector('[aria-label="Open console for node"]').disabled, true);
    assert.equal(page.container.textContent.includes('Switch to SSH'), false);
    assert.ok(calls.every(path => !path.startsWith('/ssh/')));
  } finally {
    await page.close();
  }
});

test('node VM and CT terminal views render streamed output immediately and abort readers on unmount', async () => {
  for (const target of ['node:a', 'vm:a:100', 'lxc:a:101']) {
    const calls = [];
    let controller,
      aborted = false;
    globalThis.__terminalWrites = [];
    const page = await mounted(
      'components/SSHAccess.tsx',
      { target, sessionId: 'fixture', name: 'Fixture' },
      async (p, init) => {
        calls.push({ p, init });
        if (p.endsWith('/output')) {
          const body = new ReadableStream({
            start(c) {
              controller = c;
            },
          });
          init.signal.addEventListener('abort', () => {
            aborted = true;
            controller.error(new DOMException('Aborted', 'AbortError'));
          });
          return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson' } });
        }
        return {};
      },
    );
    try {
      await act(async () => {
        controller.enqueue(new TextEncoder().encode('{"output":"immediate echo","closed":false}\n'));
        await tick();
      });
      assert.ok(globalThis.__terminalWrites.includes('immediate echo'));
      assert.ok(!calls.some(c => c.p === '/ssh/session/fixture' && !c.init?.method));
    } finally {
      await page.close();
      assert.equal(aborted, true);
      delete globalThis.__terminalWrites;
      delete globalThis.__terminalInput;
    }
  }
});

test('shell resumes only fresh input after checking the existing channel', async () => {
  const writes = [];
  let failInput = true,
    probeStatus = 503;
  const page = await mounted(
    'components/SSHAccess.tsx',
    { target: 'vm:lab:101', sessionId: 'vm' },
    async (path, init) => {
      if (path.endsWith('/output'))
        return new Response(
          new ReadableStream({
            start(c) {
              init.signal.addEventListener('abort', () => c.error(Error('aborted')));
            },
          }),
        );
      const body = JSON.parse(init?.body || '{}');
      if (body.input) {
        writes.push(body.input);
        if (failInput) {
          failInput = false;
          throw Error('Acknowledgement lost');
        }
      }
      if (body.presence === 'active' && probeStatus)
        throw Object.assign(Error('Probe failed'), { status: probeStatus });
      return { ok: true };
    },
  );
  const resume = () => page.container.querySelector('.shell-input-recovery button');
  try {
    await act(async () => {
      globalThis.__terminalInput('first');
      globalThis.__terminalInput('queued');
      await tick();
    });
    assert.ok(resume());
    assert.deepEqual(writes, ['first']);
    await page.click(resume());
    assert.ok(resume());
    globalThis.__terminalInput('paused');
    assert.deepEqual(writes, ['first']);
    probeStatus = 0;
    await page.click(resume());
    assert.equal(resume(), null);
    await act(async () => {
      globalThis.__terminalInput('fresh');
      await tick();
    });
    assert.deepEqual(writes, ['first', 'fresh']);
    failInput = true;
    await act(async () => {
      globalThis.__terminalInput('last');
      await tick();
    });
    probeStatus = 403;
    await page.click(resume());
    assert.equal(resume(), null);
    globalThis.__terminalInput('forbidden');
    assert.deepEqual(writes, ['first', 'fresh', 'last']);
  } finally {
    await page.close();
    delete globalThis.__terminalInput;
  }
});

test('a stale output reader is replaced on foregrounding the same shell', async () => {
  const readers = [],
    originalNow = Date.now;
  const page = await mounted(
    'components/SSHAccess.tsx',
    { target: 'lxc:lab:102', sessionId: 'ct' },
    async (path, init) => {
      if (!path.endsWith('/output')) return {};
      readers.push(init.signal);
      return new Response(
        new ReadableStream({
          start(c) {
            init.signal.addEventListener('abort', () => c.error(Error('aborted')));
          },
        }),
      );
    },
  );
  try {
    assert.equal(readers.length, 1);
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    Date.now = () => originalNow() + 21000;
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await tick();
    });
    assert.equal(readers[0].aborted, true);
    assert.equal(readers.length, 2);
    assert.ok(!readers[1].aborted);
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      await tick();
    });
    assert.equal(readers.length, 2);
  } finally {
    Date.now = originalNow;
    await page.close();
  }
});

test('shell reports suspension and visible resume separately from user activity', async () => {
  const calls = [];
  const page = await mounted(
    'components/SSHAccess.tsx',
    { target: 'node:fixture', sessionId: 'fixture' },
    async (p, init) => {
      calls.push({ p, init });
      return {};
    },
  );
  const presence = () =>
    calls
      .filter(c => c.init?.body)
      .map(c => ({ body: JSON.parse(c.init.body), keepalive: c.init.keepalive }))
      .filter(c => c.body.presence);
  try {
    let hidden = false;
    Object.defineProperty(page.dom.window.document, 'hidden', { get: () => hidden, configurable: true });
    calls.length = 0;
    hidden = true;
    page.dom.window.document.dispatchEvent(new page.dom.window.Event('visibilitychange'));
    page.dom.window.dispatchEvent(new page.dom.window.Event('keydown'));
    assert.deepEqual(
      presence().map(c => c.body.presence),
      ['hidden'],
    );
    hidden = false;
    page.dom.window.document.dispatchEvent(new page.dom.window.Event('visibilitychange'));
    assert.deepEqual(
      presence().map(c => c.body.presence),
      ['hidden', 'visible'],
    );
    assert.ok(presence().every(c => c.keepalive));
  } finally {
    await page.close();
    delete globalThis.__terminalInput;
  }
});

test('password approvals queue requests, include PUT/DELETE metadata and reset passwords between actions', async () => {
  const calls = [],
    approved = [],
    cancelled = [];
  const api = async (p, init) => {
    calls.push({ p, init });
    if (p === '/ssh/connections')
      return { 'node:pve': { host: '192.0.2.1', port: 22, username: 'ubuntu', hasPassword: true } };
    if (p === '/ssh/fingerprint') return { host: '192.0.2.1', fingerprint: 'SHA256:fixture' };
    if (p === '/ssh/connect') return { token: 'verified target grant' };
    return {};
  };
  const page = await mounted('components/SSHAccess.tsx', {}, api, true, false, ['/'], 'SSHApproval');
  try {
    await act(async () => {
      for (const method of ['PUT', 'DELETE'])
        window.dispatchEvent(
          new CustomEvent('iclusters-ssh-approval', {
            detail: {
              target: 'node:pve',
              path: '/network/dns/pve',
              method,
              body: { dns1: '192.0.2.1' },
              dockerHost: 'pinned-host',
              resolve: token => approved.push({ method, token }),
              reject: error => cancelled.push(error.message),
            },
          }),
        );
      await tick();
    });
    await act(async () => {
      await new Promise(r => setTimeout(r, 300));
    });
    const form = page.container.querySelector('form');
    assert.ok(form);
    assert.equal(form.querySelector('[name=username]').value, 'ubuntu');
    assert.equal(form.querySelector('[name=password]').type, 'password');
    form.querySelector('[name=password]').value = 'actual target password';
    await act(async () => {
      form.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await tick();
    });
    assert.match(page.container.querySelector('.connection-success').textContent, /authentication successful/);
    assert.deepEqual(approved, []);
    await act(async () => {
      await new Promise(r => setTimeout(r, 2100));
    });
    assert.deepEqual(approved, [{ method: 'PUT', token: 'verified target grant' }]);
    assert.equal(page.container.querySelector('[name=password]').value, '');
    const submitted = JSON.parse(calls.find(c => c.p === '/ssh/connect').init.body);
    assert.equal(submitted.password, 'actual target password');
    assert.equal(submitted.method, 'PUT');
    assert.equal(submitted.dockerHost, 'pinned-host');
    assert.equal(submitted.useSavedPassword, false);
    const probe = JSON.parse(calls.find(c => c.p === '/ssh/fingerprint').init.body);
    assert.equal(probe.path, '/network/dns/pve');
    assert.equal(probe.method, 'PUT');
    assert.equal(probe.dockerHost, 'pinned-host');
    await page.click(page.container.querySelector('.modal-head>.icon-btn'));
    assert.deepEqual(cancelled, ['Authentication cancelled']);
  } finally {
    await page.close();
  }
});

test('late password response from a cancelled dialog cannot approve the next identical request', async () => {
  let finish;
  const approved = [],
    cancelled = [];
  const api = async (p, init) =>
    p === '/ssh/connections'
      ? { 'node:pve': { host: '192.0.2.1', username: 'root' } }
      : p === '/ssh/fingerprint'
        ? { host: '192.0.2.1', fingerprint: 'SHA256:fixture' }
        : p === '/ssh/connect'
          ? new Promise(resolve => (finish = resolve))
          : {};
  const page = await mounted('components/SSHAccess.tsx', {}, api, true, false, ['/'], 'SSHApproval');
  try {
    await act(async () => {
      for (const id of [1, 2])
        window.dispatchEvent(
          new CustomEvent('iclusters-ssh-approval', {
            detail: {
              target: 'node:pve',
              path: '/network/dns/pve',
              method: 'PUT',
              body: { dns1: '192.0.2.1' },
              resolve: token => approved.push({ id, token }),
              reject: () => cancelled.push(id),
            },
          }),
        );
      await tick();
    });
    await act(async () => {
      await new Promise(r => setTimeout(r, 300));
    });
    page.container.querySelector('[name=password]').value = 'fresh password';
    await act(async () => {
      page.container
        .querySelector('form')
        .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await tick();
    });
    assert.equal(typeof finish, 'function');
    await page.click(page.container.querySelector('.modal-head>.icon-btn'));
    assert.deepEqual(cancelled, [1]);
    assert.equal(page.container.querySelector('[name=password]').value, '');
    await act(async () => {
      finish({ token: 'late grant' });
      await tick();
    });
    assert.deepEqual(approved, []);
    assert.ok(page.container.querySelector('form'));
    await page.click(page.container.querySelector('.modal-head>.icon-btn'));
    assert.deepEqual(cancelled, [1, 2]);
  } finally {
    await page.close();
  }
});

test('SSH login failures stay visible beside the submit control and allow retry', async () => {
  const page = await mounted(
    'components/SSHAccess.tsx',
    {
      target: 'vm:pve:106',
      host: '192.0.2.106',
      onConnected() {
        assert.fail('Failed login cannot connect');
      },
    },
    async p => {
      if (p === '/ssh/fingerprint') return { fingerprint: 'SHA256:fixture' };
      throw Error(
        'SSH login failed. Check the username and password for this target. The account must allow SSH password login.',
      );
    },
    true,
    false,
    ['/'],
    'SSHLogin',
  );
  try {
    await act(async () => {
      await new Promise(r => setTimeout(r, 300));
    });
    const form = page.container.querySelector('form');
    form.querySelector('[name=username]').value = 'ubuntu';
    form.querySelector('[name=password]').value = 'fixture-secret';
    await act(async () => {
      form.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await tick();
    });
    const error = form.querySelector('[role=alert]');
    assert.match(error.textContent, /Check the username and password/);
    assert.ok(
      form.querySelector('.ssh-host-status').compareDocumentPosition(error) &
        page.dom.window.Node.DOCUMENT_POSITION_FOLLOWING,
    );
    assert.ok(
      error.compareDocumentPosition(form.querySelector('.ssh-dialog-footer')) &
        page.dom.window.Node.DOCUMENT_POSITION_FOLLOWING,
    );
    assert.equal(form.querySelector('button.btn').disabled, false);
    assert.match(form.textContent, /Linux account with SSH access/);
  } finally {
    await page.close();
  }
});

test('Alerts overview counts active conditions instead of stored history and exposes scrollable tables', async () => {
  const alerts = [
    {
      id: 'active',
      title: 'Current condition',
      severity: 'warning',
      status: 'active',
      source: 'Active host',
      triggered: new Date().toISOString(),
    },
    {
      id: 'old',
      title: 'Old condition',
      severity: 'critical',
      status: 'resolved',
      source: 'Historical host',
      triggered: new Date().toISOString(),
    },
  ];
  const page = await mounted('pages/Alerts.tsx', {}, async p =>
    p === '/auth/me' ? { user: { role: 'owner' } } : { alerts, rules: [] },
  );
  try {
    await act(async () => {
      await tick();
    });
    const aside = page.container.querySelector('.active-alert-side');
    assert.ok([...aside.querySelectorAll('h3')].some(h => h.textContent === 'Alerts Overview'));
    assert.equal(aside.querySelector('[aria-label="Alert overview period"]').value, 'active');
    assert.equal(aside.querySelector('.active-alert-ring strong').firstChild.textContent, '1');
    const legend = [...aside.querySelectorAll('.active-alert-legend button')];
    assert.equal(
      legend
        .find(b => b.querySelector('span').textContent === 'Warning')
        .querySelector('b')
        .firstChild.textContent.trim(),
      '1',
    );
    assert.equal(
      legend
        .find(b => b.querySelector('span').textContent === 'Critical')
        .querySelector('b')
        .firstChild.textContent.trim(),
      '0',
    );
    const sources = aside.querySelector('.active-alert-source-bars');
    assert.equal(sources.querySelectorAll('button').length, 1);
    assert.equal(sources.querySelector('span').textContent, 'Active host');
    assert.equal(sources.querySelector('strong').textContent, '1');
    assert.ok(!sources.textContent.includes('Historical host'));
    assert.equal(page.container.querySelector('.table-wrap[role=region]').tabIndex, 0);
    assert.equal(page.container.querySelectorAll('tbody tr').length, 1);
    await page.click([...page.container.querySelectorAll('button')].find(b => b.textContent === 'Alert Rules'));
    assert.ok(page.container.querySelector('.alert-rules'));
  } finally {
    await page.close();
  }
});

test('SFTP failed navigation leaves current folder and history unchanged', async () => {
  const page = await mounted(
    'components/SFTPBrowser.tsx',
    { sessionId: 'fixture', name: 'Fixture', active: true, onDisconnect() {} },
    async (p, o) => {
      const b = JSON.parse(o.body);
      if (b.action === 'list' && b.path === '/denied') throw Error('Permission denied');
      return { path: '/', entries: [{ name: 'denied', directory: true, mode: 0o040000, modified: 1 }] };
    },
  );
  try {
    await page.click([...page.container.querySelectorAll('.sftp-entry')].find(b => b.textContent.includes('denied')));
    assert.equal(page.container.querySelector('[aria-label="Remote directory"]').value, '/');
    assert.equal(page.container.querySelector('[aria-label=Back]').disabled, true);
    assert.match(page.container.querySelector('[role=alert]').textContent, /Permission denied/);
  } finally {
    await page.close();
  }
});
test('Network Manage Device selects the requested Docker host before navigation', async () => {
  const page = await mounted('pages/NetworkDevices.tsx', {}, async p =>
    p === '/docker/hosts'
      ? { hosts: [{ id: 'agent:node', name: 'Host A', node: 'pve', online: true }] }
      : { nodes: [], guests: [], services: [] },
  );
  try {
    localStorage.setItem('iclusters_docker_host', 'other:node');
    const link = [...page.container.querySelectorAll('a')].find(a => a.textContent.includes('Manage Device'));
    await page.click(link);
    assert.equal(localStorage.getItem('iclusters_docker_host'), 'agent:node');
  } finally {
    await page.close();
  }
});
test('Network honours DNS tab deep links and tab clicks', async () => {
  const page = await mounted(
    'pages/Network.tsx',
    {},
    async () => ({ resolvers: [], interfaces: [], networks: [], services: [], connectors: [], nodes: [] }),
    true,
    false,
    ['/network?tab=DNS'],
  );
  try {
    assert.ok(page.container.querySelector('.network-dns'));
    await page.click([...page.container.querySelectorAll('.tabs button')].find(b => b.textContent === 'Network Map'));
    assert.ok(page.container.querySelector('.cluster-topology'));
  } finally {
    await page.close();
  }
});
test('shared dialogs trap keyboard focus, close with Escape and restore focus', async () => {
  let closed = 0;
  const page = await mounted(
    'components/UI.tsx',
    {
      open: false,
      title: 'Fixture',
      onClose() {
        closed++;
      },
      children: React.createElement('button', null, 'Last control'),
    },
    async () => ({}),
    true,
    false,
    ['/'],
    'Modal',
  );
  try {
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();
    await page.render({
      open: true,
      title: 'Fixture',
      onClose() {
        closed++;
      },
      children: React.createElement('button', null, 'Last control'),
    });
    const modal = page.container.querySelector('[role=dialog]'),
      first = modal.querySelector('button'),
      last = [...modal.querySelectorAll('button')].at(-1);
    assert.equal(document.activeElement, first);
    last.focus();
    await act(async () =>
      document.dispatchEvent(
        new page.dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
      ),
    );
    assert.equal(document.activeElement, first);
    await act(async () =>
      document.dispatchEvent(
        new page.dom.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
      ),
    );
    assert.equal(document.activeElement, last);
    await act(async () =>
      document.dispatchEvent(
        new page.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      ),
    );
    assert.equal(closed, 1);
    await page.render({ open: false, title: 'Fixture', onClose() {} });
    assert.equal(document.activeElement, trigger);
    trigger.remove();
  } finally {
    await page.close();
  }
});

test('Docker Events tab renders its actual management component', async () => {
  const page = await mounted('pages/Docker.tsx', {}, async p =>
    p === '/auth/me'
      ? { user: { role: 'owner' } }
      : p === '/docker/hosts'
        ? { hosts: [] }
        : p === '/node-agents'
          ? { nodes: [] }
          : p.startsWith('/docker/events')
            ? { events: [] }
            : { host: { hostname: 'Fixture' }, containers: [], images: [], volumes: [], networks: [], stacks: [] },
  );
  try {
    await page.click([...page.container.querySelectorAll('[role=tab]')].find(b => b.textContent === 'Events'));
    assert.ok(page.container.querySelector('.docker-events'));
  } finally {
    await page.close();
  }
});
test('Storage Snapshots tab renders snapshot management and supports returning to pools', async () => {
  const page = await mounted('pages/Storage.tsx', {}, async p =>
    p === '/auth/me'
      ? { user: { role: 'owner' } }
      : p === '/storage/snapshots'
        ? { resources: [], targets: [], schedules: [] }
        : { pools: [], summary: {}, tasks: [] },
  );
  try {
    await page.click([...page.container.querySelectorAll('[role=tab]')].find(b => b.textContent === 'Snapshots'));
    assert.ok(page.container.querySelector('.storage-snapshots'));
    await page.click([...page.container.querySelectorAll('[role=tab]')].find(b => b.textContent === 'Storage Pools'));
    assert.ok(page.container.querySelector('.storage-pool-table'));
  } finally {
    await page.close();
  }
});
test('saved SFTP authentication failures remain visible inside the login dialog', async () => {
  const page = await mounted('pages/Shell.tsx', { mode: 'sftp' }, async p => {
    if (p === '/proxmox') return { nodes: [{ name: 'pve', ip: '192.0.2.10', status: 'online' }], vms: [], lxc: [] };
    if (p === '/ssh/connections') return {};
    if (p === '/ssh/connect') throw Object.assign(Error('Check username and password'), { status: 422 });
    if (p === '/ssh/fingerprint') return { fingerprint: 'SHA256:fixture' };
    return {};
  });
  try {
    await page.click(page.container.querySelector('[aria-label="Connect to pve"]'));
    assert.match(
      page.container.querySelector('.modal [role=alert]').textContent,
      /Saved SSH connection failed.*username and password/,
    );
  } finally {
    await page.close();
  }
});

async function change(page, input, value) {
  await act(async () => {
    const props = input[Object.keys(input).find(k => k.startsWith('__reactProps'))];
    props.onChange({ target: { value }, currentTarget: { value } });
    await tick();
  });
}
test('filtered user details and deactivation target follow visible accounts', async () => {
  const users = [
    { id: 'a', name: 'Alpha', email: 'alpha@test.local', role: 'viewer', status: 'active' },
    { id: 'b', name: 'Beta', email: 'beta@test.local', role: 'viewer', status: 'active' },
  ];
  const page = await mounted('pages/Users.tsx', {}, async p =>
    p === '/auth/me' ? { user: { sub: 'owner', role: 'owner' } } : { users },
  );
  try {
    await change(page, page.container.querySelector('[aria-label="Search users"]'), 'Beta');
    assert.ok(!page.container.querySelector('tbody').textContent.includes('Alpha'));
    assert.equal(page.container.querySelector('[role=dialog]'), null);
    await page.click(page.container.querySelector('[aria-label="View account for Beta"]'));
    assert.ok(page.container.querySelector('.account-identity').textContent.includes('beta@test.local'));
    assert.equal(
      [...page.container.querySelectorAll('.users-detail-actions button')].find(
        b => b.textContent === 'Deactivate User',
      ).disabled,
      false,
    );
  } finally {
    await page.close();
  }
});
test('snapshot clone forms close when refreshed inventory removes their original source', async () => {
  let resources = [
    {
      id: 'a',
      name: 'Alpha',
      resourceId: 'tank/a@one',
      provider: 'truenas',
      dataset: 'tank/a',
      type: 'ZFS',
      created: '2026-10-15T01:00:00Z',
    },
    {
      id: 'b',
      name: 'Beta',
      resourceId: 'tank/b@one',
      provider: 'truenas',
      dataset: 'tank/b',
      type: 'ZFS',
      created: '2026-10-15T01:00:00Z',
    },
  ];
  const writes = [];
  const page = await mounted('pages/StorageSnapshots.tsx', { onTab() {} }, async (p, o) => {
    if (o?.method === 'POST') {
      writes.push(JSON.parse(o.body));
      return {};
    }
    return p === '/auth/me' ? { user: { role: 'owner' } } : { resources, targets: [], schedules: [] };
  });
  try {
    await page.click([...page.container.querySelectorAll('button')].find(b => b.textContent === 'Clone'));
    assert.ok(page.container.querySelector('.modal').textContent.includes('tank/a@one'));
    resources = resources.slice(1);
    await act(async () => {
      window.dispatchEvent(new Event('iclusters-settings'));
      await tick();
    });
    assert.equal(page.container.querySelector('.modal'), null);
    assert.ok(page.container.querySelector('[role=alert]').textContent.includes('changed or disappeared'));
    assert.equal(writes.length, 0);
  } finally {
    await page.close();
  }
});
test('update status failures are visible and retry performs a fresh status read', async () => {
  let fail = true,
    calls = 0;
  const page = await mounted('components/UpdateButton.tsx', { showLabel: true }, async (p, o) => {
    calls++;
    assert.equal(p, '/updates');
    assert.equal(o, undefined);
    if (fail) throw Error('Update service unreachable');
    return { enabled: false, available: false, message: 'Install the updater' };
  });
  try {
    assert.equal(page.container.querySelector('button').disabled, false);
    await page.click(page.container.querySelector('button'));
    assert.match(document.body.querySelector('[role=alert]').textContent, /unreachable/);
    fail = false;
    await page.click(
      [...document.body.querySelectorAll('[role=dialog] button')].find(b => b.textContent === 'Retry update status'),
    );
    assert.equal(calls, 2);
    assert.equal(page.container.querySelector('[role=alert]'), null);
  } finally {
    await page.close();
  }
});
test('standalone pairing runs directly as root and uses sudo only for ordinary users', async () => {
  const page = await mounted('components/PairConnector.tsx', { kind: 'docker' }, async () => ({
    code: 'fixture',
    expiresAt: new Date(Date.now() + 600000).toISOString(),
  }));
  try {
    const select = page.container.querySelector('select');
    await act(async () => {
      select.value = '__standalone';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await tick();
    });
    await act(async () => {
      page.container.querySelector('details button').click();
      await tick();
    });
    const command = page.container.querySelector('.node-command').textContent.split('\n').at(-1);
    const { spawnSync } = await import('node:child_process');
    for (const [uid, expected] of [
      ['0', 'bash'],
      ['1000', 'sudo'],
    ]) {
      const result = spawnSync(
        'bash',
        ['-c', `id(){ echo ${uid}; }; bash(){ echo bash; }; sudo(){ echo sudo; }; ${command}`],
        { encoding: 'utf8' },
      );
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout.trim(), expected);
    }
  } finally {
    await page.close();
  }
});

async function updateFixture(showLabel = true) {
  let status = {
      enabled: true,
      available: false,
      state: 'ready',
      checkedAt: 'same-second',
      checkId: 'old',
      message: 'Up to date.',
    },
    poll,
    expire,
    posts = 0;
  const page = await mounted(
    'components/UpdateButton.tsx',
    { showLabel },
    async (path, init) => {
      if (init?.method === 'POST') {
        posts++;
        return { state: 'checking', checkedAt: status.checkedAt, checkId: 'requested' };
      }
      return status;
    },
    true,
    false,
    ['/'],
    'default',
    win => {
      win.setInterval = fn => {
        poll = fn;
        return 1;
      };
      win.clearInterval = () => {};
      win.setTimeout = (fn, ms) => {
        if (ms === 5000) expire = fn;
        return 2;
      };
      win.clearTimeout = () => {
        expire = undefined;
      };
    },
  );
  if (showLabel) await page.click(page.container.querySelector('button'));
  return {
    ...page,
    container: document.body,
    status: value => {
      status = { ...status, ...value };
    },
    poll: () =>
      act(async () => {
        poll();
        await tick();
      }),
    expire: () =>
      act(async () => {
        expire?.();
        await tick();
      }),
    posts: () => posts,
  };
}
test('update check waits for its own completed result then dismisses the no-update notice', async () => {
  const page = await updateFixture();
  try {
    await page.click(
      [...page.container.querySelectorAll('[role=dialog] button')].find(b => b.textContent === 'Check for Updates'),
    );
    assert.equal(page.posts(), 1);
    assert.match(page.container.textContent, /Checking GitHub/);
    await page.poll();
    assert.match(page.container.textContent, /Checking GitHub/);
    page.status({ checkId: 'another-request', checkedAt: 'new-time' });
    await page.poll();
    assert.match(page.container.textContent, /Checking GitHub/);
    page.status({ checkId: 'requested', state: 'checking' });
    await page.poll();
    assert.match(page.container.textContent, /Checking GitHub/);
    page.status({ state: 'ready' });
    await page.poll();
    assert.match(page.container.textContent, /No new updates/);
    assert.equal(
      [...page.container.querySelectorAll('[role=dialog] button')].find(b => b.textContent === 'Check for Updates')
        .disabled,
      false,
    );
    await page.expire();
    assert.equal(page.container.querySelector('[role=status]'), null);
  } finally {
    await page.close();
  }
});
test('completed update checks expose new releases and retain failures instead of reporting up to date', async () => {
  const page = await updateFixture();
  try {
    await page.click(
      [...page.container.querySelectorAll('[role=dialog] button')].find(b => b.textContent === 'Check for Updates'),
    );
    page.status({ checkId: 'requested', available: true });
    await page.poll();
    assert.match(page.container.textContent, /new update is available/);
    assert.ok(page.container.querySelector('.update-dot'));
    await page.expire();
    assert.equal(page.container.querySelector('[role=status]'), null);
  } finally {
    await page.close();
  }
  const failed = await updateFixture();
  try {
    await failed.click(
      [...failed.container.querySelectorAll('[role=dialog] button')].find(b => b.textContent === 'Check for Updates'),
    );
    failed.status({ checkId: 'requested', state: 'failed', message: 'GitHub could not be reached' });
    await failed.poll();
    assert.match(failed.container.textContent, /could not be reached/);
    await failed.expire();
    assert.match(failed.container.textContent, /could not be reached/);
  } finally {
    await failed.close();
  }
});

test('legacy updater completion works and stalled checks release the button with a useful error', async () => {
  const legacy = await updateFixture();
  try {
    await legacy.click(
      [...legacy.container.querySelectorAll('[role=dialog] button')].find(b => b.textContent === 'Check for Updates'),
    );
    legacy.status({ checkId: '', checkedAt: 'new-worker-time' });
    await legacy.poll();
    assert.match(legacy.container.textContent, /No new updates/);
  } finally {
    await legacy.close();
  }
  const stalled = await updateFixture(),
    clock = Date.now;
  try {
    await stalled.click(
      [...stalled.container.querySelectorAll('[role=dialog] button')].find(b => b.textContent === 'Check for Updates'),
    );
    Date.now = () => clock() + 151000;
    await stalled.poll();
    assert.match(stalled.container.textContent, /did not finish/);
    assert.equal(
      [...stalled.container.querySelectorAll('[role=dialog] button')].find(b => b.textContent === 'Check for Updates')
        .disabled,
      false,
    );
  } finally {
    Date.now = clock;
    await stalled.close();
  }
});

const terminalButton = (page, label) =>
  [...page.container.querySelectorAll('.shell-session-toolbar button')].find(
    b =>
      b.getAttribute('aria-label') ===
      ({ Copy: 'Copy selected text', Paste: 'Paste text', 'Select All': 'Select all terminal text' }[label] || label),
  );
const terminalProps = { target: 'node:fixture', sessionId: 'fixture', name: 'Fixture', active: true };
test('terminal toolbar copies selected output, selects all and pastes through the ordered SSH input queue', async () => {
  const copied = [],
    inputs = [];
  const page = await mounted(
    'components/SSHAccess.tsx',
    terminalProps,
    async (p, o) => {
      if (o?.body) {
        const b = JSON.parse(o.body);
        if (b.input) inputs.push(b.input);
      }
      return { output: '', closed: false };
    },
    false,
    false,
    ['/'],
    'default',
    win =>
      Object.defineProperty(win.navigator, 'clipboard', {
        value: { writeText: async text => copied.push(text), readText: async () => 'echo clipboard text' },
      }),
  );
  try {
    await page.click(terminalButton(page, 'Copy'));
    assert.deepEqual(copied, ['selected']);
    await act(async () =>
      page.container
        .querySelector('.ssh-terminal')
        .dispatchEvent(new page.dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true })),
    );
    await page.click(
      [...page.container.querySelectorAll('[role=dialog] button')].find(b => b.textContent === 'Select All'),
    );
    await page.click(terminalButton(page, 'Copy'));
    assert.equal(copied[1], 'all terminal output');
    await page.click(terminalButton(page, 'Paste'));
    await tick();
    assert.equal(inputs.join(''), 'echo clipboard text');
    assert.equal(page.container.querySelector('.shell-clipboard-help'), null);
  } finally {
    await page.close();
    delete globalThis.__terminalSelection;
    delete globalThis.__terminalKey;
  }
});
test('terminal clipboard fallback retains copied output and only sends manually pasted text on Insert', async () => {
  const inputs = [],
    page = await mounted('components/SSHAccess.tsx', terminalProps, async (p, o) => {
      if (o?.body) {
        const b = JSON.parse(o.body);
        if (b.input) inputs.push(b.input);
      }
      return { output: '', closed: false };
    });
  try {
    await page.click(terminalButton(page, 'Copy'));
    const copy = page.container.querySelector('textarea[aria-label="Selected terminal text"]');
    assert.equal(copy.value, 'selected');
    assert.equal(copy.readOnly, true);
    await page.click(page.container.querySelector('[aria-label="Close dialog"]'));
    await page.click(terminalButton(page, 'Paste'));
    const field = page.container.querySelector('textarea[aria-label="Text to paste"]');
    assert.ok(field);
    assert.equal(inputs.length, 0);
    await change(page, field, 'echo manual paste');
    assert.equal(inputs.length, 0);
    await act(async () => {
      field.closest('form').dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await tick();
    });
    assert.equal(inputs.join(''), 'echo manual paste');
    assert.equal(page.container.querySelector('[role=dialog]'), null);
  } finally {
    await page.close();
    delete globalThis.__terminalKey;
  }
});
test('terminal right-click opens text actions and shortcuts keep plain Ctrl+C as an interrupt', async () => {
  let reads = 0;
  const page = await mounted(
    'components/SSHAccess.tsx',
    terminalProps,
    async () => ({ output: '', closed: false }),
    false,
    false,
    ['/'],
    'default',
    win =>
      Object.defineProperty(win.navigator, 'clipboard', {
        value: {
          writeText: async () => {},
          readText: async () => {
            reads++;
            return 'paste';
          },
        },
      }),
  );
  try {
    await act(async () =>
      page.container
        .querySelector('.ssh-terminal')
        .dispatchEvent(new page.dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true })),
    );
    assert.match(page.container.querySelector('[role=dialog]').textContent, /Terminal Text Actions/);
    await page.click(page.container.querySelector('[aria-label="Close dialog"]'));
    let prevented = 0;
    assert.equal(
      globalThis.__terminalKey({
        type: 'keydown',
        key: 'c',
        ctrlKey: true,
        shiftKey: false,
        preventDefault() {
          prevented++;
        },
      }),
      true,
    );
    await act(async () => {
      assert.equal(
        globalThis.__terminalKey({
          type: 'keydown',
          key: 'v',
          ctrlKey: true,
          shiftKey: true,
          preventDefault() {
            prevented++;
          },
        }),
        false,
      );
      await tick();
    });
    assert.equal(reads, 1);
    assert.equal(prevented, 1);
  } finally {
    await page.close();
    delete globalThis.__terminalKey;
  }
});
test('delayed clipboard reads cannot paste into an inactive terminal', async () => {
  let finish;
  const inputs = [],
    page = await mounted(
      'components/SSHAccess.tsx',
      terminalProps,
      async (p, o) => {
        if (o?.body && JSON.parse(o.body).input) inputs.push(JSON.parse(o.body).input);
        return { output: '', closed: false };
      },
      false,
      false,
      ['/'],
      'default',
      win =>
        Object.defineProperty(win.navigator, 'clipboard', {
          value: { readText: () => new Promise(r => (finish = r)) },
        }),
    );
  try {
    await page.click(terminalButton(page, 'Paste'));
    await page.render({ ...terminalProps, active: false });
    await act(async () => {
      finish('wrong tab input');
      await tick();
    });
    assert.deepEqual(inputs, []);
    assert.equal(terminalButton(page, 'Paste').disabled, true);
  } finally {
    await page.close();
    delete globalThis.__terminalKey;
  }
});

test('closing the SSH success screen releases a session not yet handed to its parent', async () => {
  const calls = [];
  const page = await mounted(
    'components/SSHAccess.tsx',
    {
      target: 'node:pve',
      host: '192.0.2.1',
      onConnected() {
        assert.fail('Cancelled success screen cannot open a session');
      },
    },
    async (p, init) => {
      calls.push({ p, init });
      if (p === '/ssh/fingerprint') return { fingerprint: 'SHA256:fixture' };
      if (p === '/ssh/connect') return { id: 'new-session' };
      return {};
    },
    true,
    false,
    ['/'],
    'SSHLogin',
  );
  await act(async () => {
    await new Promise(r => setTimeout(r, 300));
  });
  const form = page.container.querySelector('form');
  form.querySelector('[name=password]').value = 'fixture-password';
  await act(async () => {
    form.dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await tick();
  });
  assert.ok(page.container.querySelector('.connection-success'));
  await page.close();
  assert.ok(calls.some(c => c.p === '/ssh/session/new-session' && c.init?.method === 'DELETE'));
});

test('SSH approval appears while saved connection lookup is pending and cancellation does not block the next approval', async () => {
  let finishLookup,
    lookupSignal,
    rejected = 0,
    reads = 0;
  const waiting = new Promise(r => (finishLookup = r));
  const page = await mounted(
    'components/SSHAccess.tsx',
    {},
    async (p, init) => {
      if (p === '/ssh/connections') {
        reads++;
        if (reads === 1) {
          lookupSignal = init.signal;
          return waiting;
        }
        return {};
      }
      return { fingerprint: 'SHA256:' + 'a'.repeat(43), host: '192.0.2.5' };
    },
    true,
    false,
    ['/'],
    'SSHApproval',
  );
  try {
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('iclusters-ssh-approval', {
          detail: {
            path: '/docker/updates/id/install',
            body: {},
            method: 'POST',
            target: 'vm:node01:100',
            resolve() {},
            reject() {
              rejected++;
            },
          },
        }),
      );
      await tick();
    });
    assert.match(page.container.querySelector('[role=dialog]').textContent, /Loading SSH connection details/);
    assert.equal(page.container.querySelector('form'), null);
    await page.click(page.container.querySelector('[aria-label="Close dialog"]'));
    assert.equal(rejected, 1);
    assert.equal(lookupSignal.aborted, true);
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('iclusters-ssh-approval', {
          detail: {
            path: '/docker/updates/id/install',
            body: {},
            method: 'POST',
            target: 'vm:node01:101',
            resolve() {},
            reject() {},
          },
        }),
      );
      await tick();
    });
    assert.match(page.container.querySelector('[role=dialog]').textContent, /vm:node01:101/);
    assert.ok(page.container.querySelector('form'));
    await act(async () => {
      finishLookup({});
      await tick();
    });
    assert.match(page.container.querySelector('[role=dialog]').textContent, /vm:node01:101/);
  } finally {
    finishLookup({});
    await page.close();
  }
});

async function loginInDialog(page) {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 320));
  });
  const form = page.container.querySelector('[role=dialog] form.ssh-connection-form');
  form.elements.username.value = 'fixture';
  form.elements.password.value = 'test-password';
  await page.click(form.querySelector('[type=submit]'));
}
test('shell survives route navigation with its existing terminal and disconnect releases exactly once', async () => {
  const calls = [];
  const page = await mounted(
    'components/PersistentShell.tsx',
    { authorized: true },
    async (p, init) => {
      calls.push({ p, init });
      if (p === '/proxmox') return { nodes: [{ name: 'pve', ip: '192.0.2.10', status: 'online' }] };
      if (p === '/ssh/fingerprint') return { fingerprint: 'fixture' };
      if (p === '/ssh/connect') return { id: 'persistent-fixture' };
      return { output: '', closed: false };
    },
    true,
    false,
    ['/tools/shell?target=node:pve'],
  );
  try {
    await act(async () => {
      await tick();
    });
    await loginInDialog(page);
    const terminal = page.container.querySelector('.ssh-terminal');
    assert.ok(terminal);
    assert.ok(document.documentElement.classList.contains('shell-scroll-locked'));
    await page.click([...page.container.querySelectorAll('a')].find(a => a.textContent === 'Test dashboard'));
    assert.equal(page.container.querySelector('.ssh-terminal'), terminal);
    assert.equal(page.container.querySelector('[hidden]').hidden, true);
    assert.equal(document.documentElement.classList.contains('shell-scroll-locked'), false);
    assert.equal(calls.filter(c => c.init?.method === 'DELETE').length, 0);
    await page.click([...page.container.querySelectorAll('a')].find(a => a.textContent === 'Test shell'));
    assert.equal(page.container.querySelector('.ssh-terminal'), terminal);
    assert.equal(calls.filter(c => c.p === '/ssh/connect').length, 1);
    await page.click(page.container.querySelector('.shell-tab button[aria-label^="Close "]'));
    await tick();
    assert.equal(calls.filter(c => c.init?.method === 'DELETE').length, 1);
    assert.equal(page.container.querySelector('.ssh-terminal'), null);
  } finally {
    await page.close();
  }
  assert.equal(calls.filter(c => c.init?.method === 'DELETE').length, 1);
});

test('persistent shell is lazy and loss of authorization releases its sessions', async () => {
  const calls = [];
  const page = await mounted(
    'components/PersistentShell.tsx',
    { authorized: true },
    async (p, init) => {
      calls.push({ p, init });
      if (p === '/proxmox') return { nodes: [{ name: 'pve', ip: '192.0.2.10' }] };
      if (p === '/ssh/fingerprint') return { fingerprint: 'fixture' };
      if (p === '/ssh/connect') return { id: 'revoked-fixture' };
      return { output: '', closed: false };
    },
    true,
    false,
    ['/'],
  );
  try {
    assert.equal(page.container.querySelector('.shell-page'), null);
    assert.equal(calls.length, 0);
    await page.click([...page.container.querySelectorAll('a')].find(a => a.textContent === 'Test shell'));
    await act(async () => {
      await tick();
    });
    await page.click(page.container.querySelector('[aria-label="Connect to pve"]'));
    await loginInDialog(page);
    assert.ok(page.container.querySelector('.ssh-terminal'));
    await page.render({ authorized: false });
    await tick();
    assert.equal(page.container.querySelector('.shell-page'), null);
    assert.equal(calls.filter(c => c.init?.method === 'DELETE').length, 1);
  } finally {
    await page.close();
  }
});

test('SSH action popup pairs host/port and username/password with Confirm after host verification', async () => {
  const page = await mounted(
    'components/SSHAccess.tsx',
    {
      target: 'node:pve',
      host: '192.0.2.1',
      action: { path: '/actions/proxmox/vm/101/shutdown', method: 'POST', body: { node: 'pve' } },
      onConnected() {},
    },
    async () => ({ host: '192.0.2.1', fingerprint: 'SHA256:fixture' }),
    true,
    false,
    ['/'],
    'SSHLogin',
  );
  try {
    await act(async () => {
      await new Promise(r => setTimeout(r, 300));
    });
    const form = page.container.querySelector('form'),
      address = form.querySelector('.ssh-address-row'),
      credentials = form.querySelector('.ssh-credentials-row');
    assert.ok(address.querySelector('[name=host]'));
    assert.ok(address.querySelector('[name=port]'));
    assert.ok(credentials.querySelector('[name=username]'));
    assert.ok(credentials.querySelector('[name=password]'));
    assert.equal(form.querySelector('select'), null);
    assert.ok(!form.textContent.includes('Authentication Method'));
    assert.match(form.querySelector('.permission-help b').textContent, /shutdown for VM 101/);
    const confirm = [...form.querySelectorAll('button')].find(b => b.textContent === 'Confirm');
    assert.ok(confirm);
    assert.ok(
      form.querySelector('.ssh-host-status').compareDocumentPosition(confirm) &
        page.dom.window.Node.DOCUMENT_POSITION_FOLLOWING,
    );
    assert.equal(form.querySelector('.ssh-fingerprint'), null);
  } finally {
    await page.close();
  }
});

test('every SSH setup/action dialog declares paired rows that stay two-column on mobile', () => {
  for (const name of [
    'SSHAccess',
    'ContainerSSHApproval',
    'ConnectionActionDialog',
    'ConnectorUpdateDialog',
    'GuestBootstrap',
  ]) {
    const source = fs.readFileSync(path.join(rootPath, 'src/components', name + '.tsx'), 'utf8');
    assert.match(source, /ssh-dialog-row ssh-address-row/, name);
    assert.match(source, /ssh-dialog-row ssh-credentials-row/, name);
    assert.ok(!source.includes('Authentication Method'), name);
  }
  const css = fs.readFileSync(path.join(rootPath, 'src/components/ssh-dialog.css'), 'utf8');
  assert.match(
    css,
    /\.modal\.modal \.ssh-credentials-row\.ssh-credentials-row\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/,
  );
  assert.match(
    css,
    /\.modal\.modal \.ssh-address-row\.ssh-address-row\{grid-template-columns:minmax\(0,1fr\) minmax\(76px,100px\)/,
  );
});

test('header update button is hidden without an update, appears for a release and disappears after completion', async () => {
  const page = await updateFixture(false);
  try {
    assert.equal(page.container.querySelector('.software-update'), null);
    page.status({ available: true });
    await page.poll();
    assert.ok(page.container.querySelector('[aria-label="Review software update"]'));
    page.status({ pending: true, state: 'updating' });
    await page.poll();
    assert.ok(page.container.querySelector('[aria-label="Updating software"]'));
    page.status({ pending: false, state: 'completed', available: false });
    await page.poll();
    assert.equal(page.container.querySelector('.software-update'), null);
    assert.equal(sessionStorage.getItem('iclusters_update_started'), null);
  } finally {
    await page.close();
  }
});

test('header announces available releases, retains their dot while checking and stale workers can be rechecked in About', async () => {
  const page = await updateFixture(false);
  try {
    page.status({ available: true, latest: 'new-release' });
    await page.poll();
    assert.equal(page.container.querySelector('.update-message'), null, 'Update status is confined to its popup');
    assert.ok(page.container.querySelector('.update-dot'));
    page.status({ state: 'checking', checking: true });
    await page.poll();
    assert.ok(page.container.querySelector('.update-dot'));
    assert.equal(
      page.container.querySelector('button').disabled,
      false,
      'Update progress can be opened during a check',
    );
    page.status({ state: 'completed', available: false, checking: false });
    await page.poll();
    assert.equal(page.container.querySelector('button'), null);
  } finally {
    await page.close();
  }
  const stale = await updateFixture();
  try {
    stale.status({
      enabled: false,
      configured: true,
      state: 'unavailable',
      available: true,
      message: 'The updater has not reported a recent check.',
    });
    await stale.poll();
    await stale.click(
      [...stale.container.querySelectorAll('[role=dialog] button')].find(b => b.textContent === 'Check for Updates'),
    );
    assert.equal(stale.posts(), 1);
    assert.match(stale.container.textContent, /Checking GitHub/);
  } finally {
    await stale.close();
  }
});

test('paired Docker image updates display SSH credentials instead of typed confirmation', async () => {
  const target = 'docker:11111111-1111-4111-8111-111111111111';
  const page = await mounted(
    'components/SSHAccess.tsx',
    {},
    async p => (p === '/ssh/connections' ? {} : { host: '192.168.10.100', fingerprint: 'SHA256:' + 'a'.repeat(43) }),
    true,
    false,
    ['/'],
    'SSHApproval',
  );
  try {
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('iclusters-ssh-approval', {
          detail: {
            target,
            path: '/docker/updates/reviewed/install',
            dockerHost: target.slice(7) + ':node',
            method: 'POST',
            body: {},
            resolve() {},
            reject() {},
          },
        }),
      );
      await new Promise(r => setTimeout(r, 0));
    });
    await act(async () => {
      await new Promise(r => setTimeout(r, 700));
    });
    assert.equal(page.container.querySelector('[aria-label="SSH host address"]').value, '192.168.10.100');
    assert.ok(page.container.querySelector('[aria-label="SSH username"]'));
    assert.ok(page.container.querySelector('[aria-label="SSH / sudo password"]'));
    assert.ok([...page.container.querySelectorAll('button')].find(b => b.textContent === 'Confirm Action').disabled);
    assert.doesNotMatch(page.container.textContent, /Type the following confirmation/);
    const form = page.container.querySelector('form');
    assert.ok(
      form
        .querySelector('.ssh-host-status')
        .compareDocumentPosition(
          [...page.container.querySelectorAll('button')].find(b => b.textContent === 'Confirm Action'),
        ) & page.dom.window.Node.DOCUMENT_POSITION_FOLLOWING,
    );
  } finally {
    await page.close();
  }
});

test('software updates require opening review then explicit installation, with progress inside the popup', async () => {
  const page = await updateFixture(false);
  try {
    page.status({
      available: true,
      current: 'old-revision',
      latest: 'new-revision',
      changes: ['Fix SSH popup layout (#203)', 'Keep TLS 1.3 on port 6002 (#202)', 'Preserve timeout (202 seconds)'],
    });
    await page.poll();
    await page.click(page.container.querySelector('[aria-label="Review software update"]'));
    assert.equal(page.posts(), 0, 'Reviewing must not install');
    const dialog = page.container.querySelector('[role=dialog]');
    assert.match(dialog.textContent, /old-revision/);
    assert.match(dialog.textContent, /new-revision/);
    assert.deepEqual(
      [...dialog.querySelectorAll('li')].map(li => li.textContent),
      ['Fix SSH popup layout', 'Keep TLS 1.3 on port 6002', 'Preserve timeout (202 seconds)'],
    );
    await page.click([...dialog.querySelectorAll('button')].find(b => b.textContent === 'Update Software'));
    assert.equal(page.posts(), 1);
    assert.equal(page.container.querySelector('.update-message'), null);
    assert.ok(dialog.querySelector('progress[aria-label="Software update stage progress"]'));
    assert.equal([...dialog.querySelectorAll('button')].find(b => b.textContent === 'Update Software').disabled, true);
    await page.click([...dialog.querySelectorAll('button')].find(b => b.textContent === 'Close'));
    assert.equal(page.container.querySelector('[role=dialog]'), null);
    await page.click(page.container.querySelector('[aria-label="Updating software"]'));
    assert.ok(page.container.querySelector('[role=dialog]'));
    assert.equal(page.posts(), 1);
    page.status({ state: 'failed', message: 'Updater failed', pending: false });
    await page.poll();
    assert.match(page.container.textContent, /Updater failed/);
  } finally {
    sessionStorage.removeItem('iclusters_update_started');
    await page.close();
  }
});

for (const mobile of [false, true])
  test(`terminal fullscreen toggles native mode, falls back on rejection, and exits on hide or Escape (mobile=${mobile})`, async () => {
    let native = null,
      entries = 0,
      exits = 0;
    const page = await mounted(
      'components/SSHAccess.tsx',
      terminalProps,
      async () => ({ output: '', closed: false }),
      mobile,
      false,
      ['/'],
      'default',
      win => {
        Object.defineProperty(win.document, 'fullscreenElement', { get: () => native });
        win.HTMLElement.prototype.requestFullscreen = async function () {
          entries++;
          native = this;
          win.document.dispatchEvent(new win.Event('fullscreenchange'));
        };
        win.document.exitFullscreen = async () => {
          exits++;
          native = null;
          win.document.dispatchEvent(new win.Event('fullscreenchange'));
        };
      },
    );
    try {
      const terminal = page.container.querySelector('.ssh-terminal');
      await page.click(page.container.querySelector('[aria-label="Fullscreen terminal"]'));
      assert.equal(entries, 1);
      assert.ok(native);
      await page.click(page.container.querySelector('[aria-label="Exit fullscreen terminal"]'));
      assert.equal(exits, 1);
      assert.equal(native, null);
      page.dom.window.HTMLElement.prototype.requestFullscreen = async () => {
        throw Error('Not permitted');
      };
      await page.click(page.container.querySelector('[aria-label="Fullscreen terminal"]'));
      assert.ok(page.container.querySelector('.terminal-expanded'));
      await act(async () => document.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { key: 'Escape' })));
      assert.equal(page.container.querySelector('.terminal-expanded'), null);
      await page.click(page.container.querySelector('[aria-label="Fullscreen terminal"]'));
      await page.render({ ...terminalProps, active: false });
      assert.equal(page.container.querySelector('.terminal-expanded'), null);
      assert.equal(page.container.querySelector('.ssh-terminal'), terminal);
    } finally {
      await page.close();
    }
  });

test('expanded mobile terminal follows the visual viewport without replacing the session', async () => {
  let viewport;
  const page = await mounted(
    'components/SSHAccess.tsx',
    terminalProps,
    async () => ({ output: '', closed: false }),
    true,
    false,
    ['/'],
    'default',
    win => {
      viewport = new win.EventTarget();
      viewport.height = 700;
      viewport.offsetTop = 0;
      Object.defineProperty(win, 'visualViewport', { value: viewport });
    },
  );
  try {
    const terminal = page.container.querySelector('.ssh-terminal');
    await page.click(page.container.querySelector('[aria-label="Fullscreen terminal"]'));
    viewport.height = 360;
    viewport.offsetTop = 25;
    await act(async () => viewport.dispatchEvent(new page.dom.window.Event('resize')));
    const shell = page.container.querySelector('.ssh-shell');
    assert.equal(shell.style.getPropertyValue('--terminal-viewport-height'), '360px');
    assert.equal(shell.style.getPropertyValue('--terminal-viewport-top'), '25px');
    assert.equal(page.container.querySelector('.ssh-terminal'), terminal);
  } finally {
    await page.close();
  }
});

test('SSH approval dialogs reveal passwords through an inline eye button without a show-password checkbox', async () => {
  for (const [file, props] of [
    [
      'ContainerSSHApproval',
      { request: { target: 'docker:fixture', path: '/docker/action' }, onApproved() {}, onCancel() {} },
    ],
    [
      'ConnectionActionDialog',
      { node: { id: 'fixture', hostname: 'host' }, action: 'docker-start', onClose() {}, onCompleted() {} },
    ],
    ['ConnectorUpdateDialog', { node: { id: 'fixture', hostname: 'host', update: {} }, onClose() {}, onUpdated() {} }],
    ['GuestBootstrap', { node: { name: 'node' }, guest: { id: 'qemu/100', name: 'VM' }, onReady() {}, onBusy() {} }],
    ['AutomaticNodePairing', { node: 'node', onComplete() {}, onBusy() {} }],
  ]) {
    const page = await mounted('components/' + file + '.tsx', props, async p =>
      p.endsWith('/ssh-target') || p.includes('/target?')
        ? { host: '192.0.2.1', controller: 'https://fixture.test' }
        : { fingerprint: 'SHA256:fixture', update: null },
    );
    try {
      const input = page.container.querySelector('input[aria-label="SSH / sudo password"]'),
        eye = page.container.querySelector('button[aria-label="Show password"]');
      assert.ok(input, file);
      assert.equal(input.type, 'password');
      assert.ok(input.parentElement.contains(eye));
      assert.equal(eye.type, 'button');
      assert.equal(eye.getAttribute('aria-controls'), input.id);
      assert.equal(page.container.querySelector('input[type=checkbox][aria-label="Show password"]'), null);
      await page.click(eye);
      assert.equal(input.type, 'text');
      assert.equal(eye.getAttribute('aria-pressed'), 'true');
      await page.click(eye);
      assert.equal(input.type, 'password');
      assert.equal(page.container.querySelector('.ssh-fingerprint'), null);
      assert.ok(page.container.querySelector('.ssh-host-status'));
    } finally {
      await page.close();
    }
  }
});

test('software progress shows confirmed milestones and becomes indeterminate while reconnecting', async () => {
  let poll,
    offline = false,
    status = {
      enabled: true,
      available: true,
      state: 'updating',
      current: 'old',
      latest: 'new',
      progress: { percent: 35, stage: 'Downloading the reviewed release', updatedAt: new Date().toISOString() },
    };
  const page = await mounted(
    'components/UpdateButton.tsx',
    { showLabel: true },
    async () => {
      if (offline) throw Error('Service restarting');
      return status;
    },
    true,
    false,
    ['/'],
    'default',
    win => {
      win.setInterval = fn => {
        poll = fn;
        return 1;
      };
      win.clearInterval = () => {};
    },
  );
  try {
    await page.click(page.container.querySelector('button'));
    const bar = () => document.body.querySelector('progress');
    assert.equal(bar().value, 35);
    assert.match(document.body.textContent, /Downloading the reviewed release/);
    offline = true;
    await act(async () => {
      poll();
      await tick();
    });
    assert.equal(bar().hasAttribute('value'), false);
    assert.match(document.body.textContent, /cannot read live progress/);
    offline = false;
    status = {
      ...status,
      progress: { ...status.progress, percent: 80, stage: 'Starting services and checking health' },
    };
    await act(async () => {
      poll();
      await tick();
    });
    assert.equal(bar().value, 80);
    status = {
      ...status,
      state: 'completed',
      available: false,
      progress: { ...status.progress, percent: 100, stage: 'Update installed and health checks passed' },
    };
    await act(async () => {
      poll();
      await tick();
    });
    assert.equal(bar().value, 100);
    assert.match(document.body.textContent, /health checks passed/);
    status = { ...status, progress: undefined };
    await act(async () => {
      poll();
      await tick();
    });
    assert.equal(bar().value, 100, 'A confirmed legacy completion also finishes the bar');
  } finally {
    await page.close();
  }
});

test('guest toolbar exposes OS Update and sizes 10–15 before Copy; completed update tab can be closed', async () => {
  let closed = 0;
  const props = { ...terminalProps, target: 'lxc:pve:120', onUpdateSession() {} };
  const page = await mounted('components/SSHAccess.tsx', props, async () => ({}));
  try {
    const controls = [...page.container.querySelectorAll('.header-actions button,.header-actions select')];
    assert.deepEqual(
      controls.map(c => c.getAttribute('aria-label')),
      ['Guest OS updates', 'Font size', 'Copy selected text', 'Paste text', 'Fullscreen terminal'],
    );
    assert.equal(controls[0].textContent, 'OS Update');
    assert.deepEqual(
      [...controls[1].options].map(o => o.value),
      ['10', '11', '12', '13', '14', '15'],
    );
    const icons = page.container.querySelector('.header-actions').querySelectorAll('svg'),
      sizes = [...icons].map(i => i.outerHTML);
    await act(async () => {
      controls[1].value = '15';
      controls[1].dispatchEvent(new Event('change', { bubbles: true }));
    });
    assert.equal(page.container.querySelector('.ssh-terminal').testTerminal.options.fontSize, 15);
    assert.deepEqual(
      [...icons].map(i => i.outerHTML),
      sizes,
    );
  } finally {
    await page.close();
  }
  const update = await mounted(
    'components/SSHAccess.tsx',
    {
      ...props,
      updateTab: true,
      onDisconnect() {
        closed++;
      },
    },
    async path =>
      path.endsWith('/output')
        ? new Response(
            JSON.stringify({
              output: '',
              closed: true,
              updateResult: { osVersion: 'Debian GNU/Linux 12', rebootRequired: true },
            }) + '\n',
          )
        : {},
  );
  try {
    const dialog = update.container.querySelector('[role=dialog]');
    assert.match(dialog.textContent, /OS update successful/);
    assert.match(dialog.textContent, /Debian GNU\/Linux 12/);
    assert.match(dialog.textContent, /reboot is required/);
    await update.click([...dialog.querySelectorAll('button')].find(b => b.textContent === 'Restart CT'));
    assert.match(document.body.querySelector('[role=dialog]').textContent, /pve \/ 120/);
    await update.click([...document.body.querySelectorAll('button')].find(b => b.textContent === 'Later'));
    await update.click(
      [...update.container.querySelectorAll('button')].find(b => b.textContent === 'Close update shell'),
    );
    assert.equal(closed, 1);
  } finally {
    await update.close();
  }
});

for (const [kind, label] of [
  ['vm', 'VM'],
  ['lxc', 'CT'],
])
  test(label + ' update shell confirms one restart and shows completion before closing', async () => {
    const writes = [];
    let row;
    let closed = 0;
    const page = await mounted(
      'components/SSHAccess.tsx',
      {
        ...terminalProps,
        target: kind + ':pve:120',
        updateTab: true,
        onDisconnect() {
          closed++;
        },
      },
      async (path, options) => {
        if (path.endsWith('/output'))
          return new Response(
            JSON.stringify({ closed: true, output: '', updateResult: { osVersion: 'Debian', rebootRequired: true } }) +
              '\n',
          );
        if (path.startsWith('/ssh/session/')) return {};
        if (path === `/proxmox/${kind}/pve/120/details?view=power`) return { status: { status: 'running' } };
        if (path === '/maintenance/restarts') return { cluster: 'fixture', restarts: row ? [row] : [] };
        if (row && path === '/maintenance/restarts/' + row.id) return { ...row, phase: 'complete', power: 'running' };
        assert.equal(path, `/actions/proxmox/${kind}/120/reboot`);
        writes.push(JSON.parse(options.body));
        row = {
          id: writes[0].maintenance.id,
          node: 'pve',
          kind,
          guest: '120',
          reason: 'update',
          phase: 'monitoring',
          task: 'restart-task',
          started_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        return { result: { task: row.task, restart: row } };
      },
    );
    try {
      const button = text => [...document.body.querySelectorAll('button')].find(b => b.textContent === text);
      await page.click(button('Restart ' + label));
      assert.deepEqual(writes, []);
      await page.click(button('Shutdown, Start & Verify'));
      assert.equal(writes.length, 1);
      assert.equal(writes[0].node, 'pve');
      assert.equal(writes[0].maintenance.reason, 'update');
      assert.match(
        document.body.querySelector('.connection-success').textContent,
        /Proxmox confirms the guest is running/,
      );
      assert.equal(closed, 0);
      await act(async () => new Promise(resolve => setTimeout(resolve, 2100)));
      assert.equal(closed, 1);
    } finally {
      await page.close();
    }
  });

test('node approval resolves its host once before enabling the confirmation button', async () => {
  const calls = [];
  const props = {
    target: 'node:pve',
    action: { path: '/actions/proxmox/lxc/120/start', method: 'POST', body: { node: 'pve' } },
    onConnected() {},
  };
  const page = await mounted(
    'components/SSHAccess.tsx',
    props,
    async path => {
      calls.push(path);
      return { host: '192.0.2.10', fingerprint: 'SHA256:fixture' };
    },
    true,
    false,
    ['/'],
    'SSHLogin',
  );
  try {
    await act(async () => new Promise(r => setTimeout(r, 350)));
    await act(async () => new Promise(r => setTimeout(r, 350)));
    const address = page.container.querySelector('[name=host]');
    assert.equal(address.value, '192.0.2.10');
    assert.equal(address.readOnly, true);
    assert.deepEqual(calls, ['/ssh/fingerprint']);
    assert.equal(page.container.querySelector('[type=submit]').disabled, false);
  } finally {
    await page.close();
  }
});

test('VM update offers a restart only when requested by the guest, without issuing power commands on open', async () => {
  for (const required of [false, true]) {
    const calls = [];
    const page = await mounted(
      'components/SSHAccess.tsx',
      { ...terminalProps, target: 'vm:node01:103', updateTab: true },
      async path => {
        calls.push(path);
        return path.endsWith('/output')
          ? new Response(
              JSON.stringify({
                output: '',
                closed: true,
                updateResult: { osVersion: 'Ubuntu', rebootRequired: required },
              }) + '\n',
            )
          : {};
      },
    );
    try {
      const button = [...page.container.querySelectorAll('button')].find(b => b.textContent === 'Restart VM');
      assert.equal(!!button, required);
      if (button) {
        await page.click(button);
        assert.match(document.body.querySelector('[role=dialog]').textContent, /node01 \/ 103/);
        assert.ok(!calls.some(path => path.startsWith('/actions/')));
      }
    } finally {
      await page.close();
    }
  }
});

test('SFTP retries only unfinished deletions and refreshes the directory after each attempt', async () => {
  const names = ['first.txt', 'second.txt'],
    writes = [];
  let lists = 0;
  const page = await mounted(
    'components/SFTPBrowser.tsx',
    { sessionId: 'fixture', name: 'Test', active: true, onDisconnect() {} },
    async (path, init) => {
      if (!init?.body) return {};
      const b = JSON.parse(init.body);
      if (b.action === 'list') {
        lists++;
        return {
          path: '/',
          entries: names.map(name => ({ name, size: 5, directory: false, mode: 33188, modified: 1700000000 })),
        };
      }
      if (b.action === 'delete') {
        writes.push(b.path);
        if (b.path === '/second.txt') throw Error('Fixture file is busy');
        if (!names.includes(b.path.slice(1))) throw Error('File no longer exists');
        names.splice(names.indexOf(b.path.slice(1)), 1);
      }
      return {};
    },
  );
  try {
    await page.click(page.container.querySelector('[aria-label="Select visible files"]'));
    const bulk = page.container.querySelector('.sftp-toolbar button.btn.danger');
    assert.equal(bulk.getAttribute('aria-label'), 'Delete selected items');
    await page.click(bulk);
    const submit = async () =>
      act(async () => {
        page.container
          .querySelector('.modal form')
          .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
        await tick();
      });
    await submit();
    await submit();
    assert.deepEqual(names, ['second.txt']);
    assert.equal(lists, 3);
    assert.deepEqual(writes, ['/first.txt', '/second.txt', '/second.txt']);
  } finally {
    await page.close();
  }
});

test('stable release opens review once and never installs without approval', async () => {
  const page = await updateFixture(false);
  try {
    page.status({ available: true, channel: 'development', current: 'old', latest: 'dev' });
    await page.poll();
    assert.equal(page.container.querySelector('[role=dialog]'), null);
    page.status({ available: true, channel: 'stable', latestVersion: '1.0.1', latest: 'stable', state: 'ready' });
    await page.poll();
    let dialog = page.container.querySelector('[role=dialog]');
    assert.ok(dialog);
    assert.match(dialog.textContent, /1\.0\.1/);
    assert.equal(page.posts(), 0);
    await page.click([...dialog.querySelectorAll('button')].find(b => b.textContent === 'Remind me later'));
    assert.equal(page.container.querySelector('[role=dialog]'), null);
    await page.poll();
    assert.equal(page.container.querySelector('[role=dialog]'), null);
    assert.equal(page.posts(), 0);
    page.status({ latestVersion: '1.0.2', latest: 'new-stable' });
    await page.poll();
    assert.ok(page.container.querySelector('[role=dialog]'));
    assert.equal(page.posts(), 0);
  } finally {
    await page.close();
  }
});

test('updates wait for terminal and file transfer sessions to finish', async () => {
  const page = await updateFixture();
  try {
    page.status({ available: true, activeConnections: 2 });
    await page.poll();
    const install = () => page.container.querySelector('[role=dialog] .modal-actions .primary');
    assert.equal(install().disabled, true);
    assert.match(page.container.textContent, /Active connections: 2/);
    page.status({ activeConnections: 0 });
    await page.poll();
    assert.equal(install().disabled, false);
    assert.equal(page.posts(), 0);
  } finally {
    await page.close();
  }
});

test('exiting a page releases SSH with keepalive but a cached navigation preserves it', async () => {
  const closed = [];
  const page = await mounted('components/SSHAccess.tsx', terminalProps, async (path, init) => {
    if (init?.method === 'DELETE') closed.push([path, init.keepalive]);
    return path.endsWith('/output') ? new Response('{"closed":true}\n') : {};
  });
  try {
    const leave = persisted =>
      page.dom.window.dispatchEvent(new page.dom.window.PageTransitionEvent('pagehide', { persisted }));
    leave(true);
    assert.deepEqual(closed, []);
    leave(false);
    assert.deepEqual(closed, [['/ssh/session/fixture', true]]);
  } finally {
    await page.close();
  }
});

test('the updater confirms a single disconnect and keeps unrelated sessions protected', async () => {
  const calls = [];
  const page = await mounted('components/UpdateButton.tsx', { showLabel: true }, async (path, init) => {
    if (init?.method === 'DELETE') {
      calls.push([path, init.clusterProfile]);
      return {};
    }
    return {
      enabled: true,
      available: true,
      state: 'ready',
      activeConnections: calls.length ? 1 : 2,
      connections: calls.length ? [] : [{ id: 'mine', mode: 'sftp', target: 'node:test' }],
    };
  });
  try {
    await page.click(page.container.querySelector('button'));
    const disconnect = () => [...document.body.querySelectorAll('button')].find(b => b.textContent === 'Disconnect');
    assert.match(document.body.textContent, /SFTP · node:test/);
    page.dom.window.confirm = () => false;
    await page.click(disconnect());
    assert.equal(calls.length, 0);
    page.dom.window.confirm = () => true;
    await page.click(disconnect());
    assert.deepEqual(calls, [['/ssh/session/mine', 'default']]);
    assert.equal(disconnect(), undefined);
    assert.match(document.body.textContent, /Active connections: 1/);
    assert.equal(document.body.querySelector('.modal-actions .primary').disabled, true);
  } finally {
    await page.close();
  }
});

test('owner key manager confirms a fingerprint, verifies manual setup and rotates without exporting credentials', async () => {
  const target = 'lxc:node01:250',
    calls = [];
  let keys = [];
  const page = await mounted(
    'components/ManagedKeys.tsx',
    { initial: target, onBusy: () => {} },
    async (path, options = {}) => {
      if (path === '/proxmox') return { lxc: [{ name: 'DNS', node: 'node01', vmid: 250 }] };
      if (path === '/ssh/fingerprint') return { host: '192.0.2.10', fingerprint: 'SHA256:fixture' };
      if (path === '/ssh/keys' && !options.body) return { keys };
      assert.equal(path, '/ssh/keys');
      const body = JSON.parse(options.body);
      calls.push(body.action);
      assert.equal(body.target, target);
      assert.equal(body.password, undefined);
      assert.equal(body.privateKey, undefined);
      if (body.action === 'prepare') {
        assert.equal(body.fingerprint, 'SHA256:fixture');
        keys = [
          { ...body, createdAt: Date.now(), revision: 'a', publicKey: 'ssh-ed25519 test-public', status: 'pending' },
        ];
      }
      if (body.action === 'verify') keys = [{ ...keys[0], status: 'active' }];
      if (body.action === 'rotate') keys = [{ ...keys[0], revision: 'b' }];
      if (body.action === 'revoke') {
        assert.equal(body.revision, 'b');
        keys = [];
      }
      return {};
    },
  );
  try {
    const click = name =>
      page.click([...page.container.querySelectorAll('button')].find(el => el.textContent === name));
    await click('Check host key');
    assert.match(page.container.textContent, /SHA256:fixture/);
    await click('Confirm and generate key');
    assert.match(page.container.textContent, /test-public/);
    await click('Verify installed key');
    await click('Rotate key');
    await click('Revoke key');
    assert.deepEqual(calls, ['prepare', 'verify', 'rotate', 'revoke']);
    assert.doesNotMatch(page.container.textContent, /test-public/);
  } finally {
    await page.close();
  }
});

test('managed shell and SFTP reconnect with a revision and no browser credentials', async () => {
  for (const mode of ['shell', 'sftp']) {
    const target = 'lxc:pve:210',
      host = '192.0.2.21',
      requests = [];
    const page = await mounted('pages/Shell.tsx', { mode }, async (path, options) => {
      if (path === '/auth/me') return { user: { role: 'owner' } };
      if (path === '/proxmox') return { vms: [], lxc: [{ id: '210', name: 'ct', node: 'pve', status: 'running' }] };
      if (path === '/ssh/connections?mode=' + mode)
        return { [target]: { host, port: 22, username: 'guest', managed: true, revision: 'rev' } };
      if (path === '/proxmox/lxc/pve/210/details?view=ssh') return { host, runtime: true };
      if (path === '/ssh/connect') {
        requests.push(JSON.parse(options.body));
        throw Error('offline');
      }
      if (path === '/ssh/fingerprint') return { fingerprint: 'SHA256:fixture' };
      assert.fail('Unexpected lookup: ' + path);
    });
    try {
      await page.click(page.container.querySelector('[aria-label="Connect to ct"]'));
      assert.deepEqual(requests, [{ managed: true, revision: 'rev', mode, target }]);
      assert.match(page.container.querySelector('[role=dialog]').textContent, /SSH Key Manager/);
    } finally {
      await page.close();
    }
  }
});
