import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';
async function fixture() {
  const directory = fs.mkdtempSync(
    path.join(fileURLToPath(new URL('../node_modules/', import.meta.url)), 'responsive-dialog-'),
  );
  const result = await build({
    stdin: {
      contents: "export {Modal} from './components/UI';export {lockPageScroll} from './scroll-lock';",
      loader: 'tsx',
      resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    packages: 'external',
    jsx: 'automatic',
    write: false,
  });
  const file = path.join(directory, 'fixture.mjs');
  fs.writeFileSync(file, result.outputFiles[0].text);
  const dom = new JSDOM('<button id="opener">Open popup</button><div id="root"></div>', {
      url: 'https://controller.test',
    }),
    original = {};
  for (const key of ['window', 'document', 'HTMLElement', 'Event', 'KeyboardEvent']) {
    original[key] = globalThis[key];
    globalThis[key] = dom.window[key];
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  let scroll = 240;
  Object.defineProperty(window, 'scrollY', { get: () => scroll, configurable: true });
  window.scrollTo = (x, y) => {
    scroll = y;
  };
  const module = await import(pathToFileURL(file)),
    root = createRoot(document.getElementById('root')),
    flush = async fn => {
      await act(async () => {
        await fn?.();
        await new Promise(r => setTimeout(r, 0));
      });
    };
  return {
    ...module,
    dom,
    flush,
    render: node => flush(() => root.render(node)),
    setScroll: y => {
      scroll = y;
    },
    scroll: () => scroll,
    close: async () => {
      await flush(() => root.unmount());
      dom.window.close();
      Object.assign(globalThis, original);
      fs.rmSync(directory, { recursive: true, force: true });
    },
  };
}
test('nested popup and navigation scroll locks preserve the original page position and release only once', async () => {
  const f = await fixture();
  try {
    document.body.style.setProperty('overflow', 'auto', 'important');
    document.body.style.width = '98%';
    const first = f.lockPageScroll();
    assert.equal(document.body.style.position, 'fixed');
    assert.equal(document.body.style.top, '-240px');
    f.setScroll(0);
    const second = f.lockPageScroll();
    first();
    first();
    assert.equal(document.body.style.position, 'fixed');
    assert.equal(document.body.style.overflow, 'hidden');
    second();
    assert.equal(document.body.style.position, '');
    assert.equal(document.body.style.width, '98%');
    assert.equal(document.body.style.overflow, 'auto');
    assert.equal(document.body.style.getPropertyPriority('overflow'), 'important');
    assert.equal(f.scroll(), 240);
    second();
    assert.equal(f.scroll(), 240);
  } finally {
    await f.close();
  }
});
test('shared dialogs keep long titles, trap focus away from hidden panels, and restore focus without moving the background', async () => {
  const f = await fixture();
  let closed = 0;
  try {
    const opener = document.getElementById('opener');
    opener.focus();
    const title = 'Set Up QEMU Guest Agent · ' + 'LongGuestName'.repeat(25),
      render = show =>
        React.createElement(
          f.Modal,
          { open: show, title, onClose: () => closed++ },
          React.createElement(
            'form',
            { className: 'form-grid' },
            React.createElement('input', { 'aria-label': 'VM SSH address' }),
            React.createElement('button', null, 'Last visible control'),
            React.createElement(
              'fieldset',
              { hidden: true },
              React.createElement('input', { 'aria-label': 'Hidden panel control' }),
            ),
          ),
        );
    await f.render(render(true));
    const modal = document.querySelector('.modal');
    assert.equal(modal.querySelector('h3').textContent, title);
    assert.equal(document.body.style.position, 'fixed');
    const last = [...modal.querySelectorAll('button')].at(-1);
    last.focus();
    await f.flush(() =>
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })),
    );
    assert.equal(document.activeElement, modal.querySelector('[aria-label="Close dialog"]'));
    await f.flush(() =>
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })),
    );
    assert.equal(closed, 1);
    f.setScroll(0);
    await f.render(render(false));
    assert.equal(document.activeElement, opener);
    assert.equal(f.scroll(), 240);
    assert.equal(document.body.style.position, '');
  } finally {
    await f.close();
  }
});
