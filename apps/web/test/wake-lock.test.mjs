import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { createRequire } from 'node:module';
const compiled = ts.transpileModule(
  fs.readFileSync(new URL('../src/installation-wake-lock.ts', import.meta.url), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } },
).outputText;
const exports = {};
new Function('require', 'exports', compiled)(createRequire(import.meta.url), exports);
const { createScreenAwake } = exports;
function fixture(request) {
  const listeners = new Map(),
    doc = {
      visibilityState: 'visible',
      addEventListener: (e, f) => listeners.set(e, f),
      removeEventListener: e => listeners.delete(e),
    },
    states = [];
  let releases = 0;
  const lock = {
    released: false,
    addEventListener(e, fn) {
      this.listener = fn;
    },
    async release() {
      this.released = true;
      releases++;
      this.listener?.();
    },
  };
  return {
    doc,
    states,
    lock,
    get releases() {
      return releases;
    },
    visible() {
      doc.visibilityState = 'visible';
      listeners.get('visibilitychange')?.();
    },
    service: createScreenAwake({
      nav: { wakeLock: { request: request || (async () => lock) } },
      doc,
      onChange: s => states.push(s),
    }),
  };
}
test('installation wake lock acquires, releases at completion and reacquires on return', async () => {
  const f = fixture();
  f.service.setActive(true);
  await new Promise(setImmediate);
  assert.equal(f.states.at(-1), 'active');
  f.lock.listener();
  assert.equal(f.states.at(-1), 'released');
  f.visible();
  await new Promise(setImmediate);
  assert.equal(f.states.at(-1), 'active');
  f.service.setActive(false);
  assert.equal(f.releases, 1);
  assert.equal(f.states.at(-1), 'idle');
  f.service.stop();
});
test('denied wake locks do not fail installations, and hidden pages do not request them', async () => {
  let calls = 0;
  const f = fixture(async () => {
    calls++;
    throw Error('Denied');
  });
  f.doc.visibilityState = 'hidden';
  f.service.setActive(true);
  await new Promise(setImmediate);
  assert.equal(calls, 0);
  f.visible();
  await new Promise(setImmediate);
  assert.equal(calls, 1);
  assert.equal(f.states.at(-1), 'unavailable');
  f.service.stop();
});
test('a late granted wake lock is released after unmount instead of leaking', async () => {
  let resolve;
  const f = fixture(() => new Promise(r => (resolve = r)));
  f.service.setActive(true);
  f.service.stop();
  resolve(f.lock);
  await new Promise(setImmediate);
  assert.equal(f.releases, 1);
});
