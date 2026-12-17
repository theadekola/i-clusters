import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-config-'));
process.env.JWT_SECRET = 'a'.repeat(64);
process.env.JWT_REFRESH_SECRET = 'b'.repeat(64);
const { queryAI, listAIModels, assistantContext } = await import('../src/ai.js');
const { createConfigurationStore, validateConfiguration } = await import('../src/runtime-configuration.js');
const { createClusterStore } = await import('../src/cluster-config.js');
test.after(() => fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }));
const config = { OPENAI_API_KEY: 'secret-key', OPENAI_MODEL: 'gpt-test' };
test('Responses and Chat Completions send the selected model using their own request/response formats', async () => {
  const original = globalThis.fetch,
    calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, ...options, body: JSON.parse(options.body) });
    return new Response(
      JSON.stringify(
        url.endsWith('/responses')
          ? { output: [{ content: [{ type: 'output_text', text: 'Measured answer' }] }] }
          : { choices: [{ message: { content: 'Chat answer' } }] },
      ),
    );
  };
  try {
    assert.equal(await queryAI(config, 'measurements'), 'Measured answer');
    assert.equal(await queryAI({ ...config, OPENAI_API_TYPE: 'chat-completions' }, 'measurements'), 'Chat answer');
    assert.equal(calls[0].url, 'https://api.openai.com/v1/responses');
    assert.equal(calls[0].body.store, false);
    assert.equal(calls[1].url, 'https://api.openai.com/v1/chat/completions');
    assert.equal(calls[1].body.model, 'gpt-test');
    assert.equal(calls[1].body.max_completion_tokens, 2048);
    assert.equal(calls[1].body.messages[1].content, 'measurements');
    assert.ok(!('max_output_tokens' in calls[1].body));
    assert.equal(calls[0].redirect, 'error');
  } finally {
    globalThis.fetch = original;
  }
});
test('provider diagnostics distinguish failures without reflecting upstream secrets', async () => {
  const original = globalThis.fetch;
  try {
    for (const [status, code, pattern] of [
      [401, 'invalid_api_key', /API key/],
      [403, '', /permissions/],
      [404, '', /model.*unavailable/i],
      [429, 'insufficient_quota', /quota.*billing/i],
      [429, 'rate_limit_exceeded', /rate limit/i],
      [400, '', /request format/],
      [503, '', /temporarily unavailable/],
    ]) {
      globalThis.fetch = async () =>
        new Response(JSON.stringify({ error: { code, message: 'secret-key reflected by provider' } }), { status });
      await assert.rejects(
        queryAI(config, 'test'),
        e => e.status === 502 && pattern.test(e.message) && !e.message.includes('secret-key'),
      );
    }
    globalThis.fetch = async () => {
      throw new DOMException('secret-key', 'TimeoutError');
    };
    await assert.rejects(queryAI(config, 'test'), e => e.status === 504 && /90 seconds/.test(e.message));
    globalThis.fetch = async () => {
      throw Error('secret-key');
    };
    await assert.rejects(
      queryAI(config, 'test'),
      e => /network.*DNS/.test(e.message) && !e.message.includes('secret-key'),
    );
  } finally {
    globalThis.fetch = original;
  }
});
test('model discovery filters non-text models, deduplicates IDs and never accepts provider URLs or invalid identifiers', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/models');
    assert.equal(options.method, 'GET');
    return new Response(
      JSON.stringify({
        data: [
          'gpt-test',
          'gpt-test',
          'o4-mini',
          'gpt-audio',
          'gpt-image-1',
          'text-embedding-3-small',
          'gpt-test\nsecret',
          'https://evil',
          'ft:gpt-test:org:model',
        ].map(id => ({ id })),
      }),
    );
  };
  try {
    assert.deepEqual(await listAIModels(config), ['ft:gpt-test:org:model', 'gpt-test', 'o4-mini']);
    assert.throws(() => validateConfiguration('ai', { ...config, OPENAI_API_TYPE: 'custom-url' }), /API type/);
  } finally {
    globalThis.fetch = original;
  }
});
test('reasoning-only token-limited tests verify access while assistant requests still require text', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        status: 'incomplete',
        incomplete_details: { reason: 'max_output_tokens' },
        output: [{ type: 'reasoning', summary: [] }],
      }),
    );
  try {
    assert.match(await queryAI(config, 'OK', true), /Connection verified/);
    await assert.rejects(queryAI(config, 'status'), /no text/);
    globalThis.fetch = async () => new Response('{}');
    await assert.rejects(queryAI(config, 'OK', true), /no text/);
  } finally {
    globalThis.fetch = original;
  }
});
test('older encrypted AI settings default to Responses and retain the saved key on later edits', () => {
  const directory = path.join(process.env.DATA_DIR, 'legacy');
  createClusterStore(
    path.join(directory, 'ai.json'),
    () => process.env.JWT_SECRET,
    value => value,
  ).save({ values: config });
  const store = createConfigurationStore(directory, () => process.env.JWT_SECRET);
  assert.equal(store.publicConfig('ai').fields.find(f => f.key === 'OPENAI_API_TYPE').value, 'responses');
  store.save('ai', { OPENAI_MODEL: 'gpt-other', OPENAI_API_TYPE: 'chat-completions' });
  assert.equal(store.resolve('ai').OPENAI_API_KEY, 'secret-key');
  assert.equal(store.resolve('ai').OPENAI_API_TYPE, 'chat-completions');
});
test('assistant inventory preserves counts and excludes large nested provider payloads', () => {
  const vms = Array.from({ length: 500 }, (_, id) => ({
    vmid: id,
    status: 'running',
    privateValue: 'private fixture',
  }));
  const context = assistantContext({
    proxmox: { vms },
    alerts: [{ status: 'resolved' }, { status: 'active', title: 'Disk' }],
  });
  assert.equal(context.proxmox.vms.total, 500);
  assert.equal(context.proxmox.vms.items.length, 24);
  assert.equal(context.alerts.total, 1);
  assert.equal(JSON.stringify(context).includes('private fixture'), false);
});
