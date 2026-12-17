import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { JSDOM } from 'jsdom';
const compiled = buildSync({
  entryPoints: [new URL('../src/api.ts', import.meta.url).pathname],
  bundle: true,
  format: 'esm',
  write: false,
  define: { 'import.meta.env.VITE_API_URL': '""' },
}).outputFiles[0].text;
const token = (sub, sid) => 'header.' + Buffer.from(JSON.stringify({ sub, sid })).toString('base64url') + '.signature';
test('confirmed requests reject double taps and never replay approval under a different session', async () => {
  const dom = new JSDOM('', { url: 'https://controller.test/' }),
    previous = {};
  for (const k of ['window', 'document', 'localStorage', 'sessionStorage', 'CustomEvent', 'Event', 'fetch'])
    previous[k] = globalThis[k];
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    localStorage: dom.window.localStorage,
    sessionStorage: dom.window.sessionStorage,
    CustomEvent: dom.window.CustomEvent,
    Event: dom.window.Event,
  });
  try {
    const { confirmedApi, setTokens, sessionIdentity } = await import(
      'data:text/javascript;base64,' + Buffer.from(compiled).toString('base64')
    );
    const a = token('user', 'session-a'),
      b = token('user', 'session-b');
    setTokens(a, undefined, false);
    assert.notEqual(sessionIdentity(a), sessionIdentity(b));
    let calls = 0,
      release;
    globalThis.fetch = async () => {
      calls++;
      return await new Promise(
        resolve =>
          (release = () =>
            resolve(
              new Response(JSON.stringify({ ok: true }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
              }),
            )),
      );
    };
    const options = { method: 'POST', body: JSON.stringify({ action: 'test' }) },
      first = confirmedApi('/actions/test', options);
    await assert.rejects(confirmedApi('/actions/test', options), { status: 409 });
    assert.equal(calls, 1);
    release();
    await first;
    globalThis.fetch = async () => {
      calls++;
      return new Response(JSON.stringify({ confirmationPhrase: 'CONFIRM' }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    window.addEventListener(
      'iclusters-action-confirmation',
      e => {
        setTokens(b, undefined, false);
        e.detail.resolve('CONFIRM');
      },
      { once: true },
    );
    await assert.rejects(confirmedApi('/actions/test', options), { status: 409 });
    assert.equal(calls, 2);
  } finally {
    dom.window.close();
    for (const [k, v] of Object.entries(previous)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});
