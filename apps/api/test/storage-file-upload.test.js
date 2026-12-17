import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Readable } from 'node:stream';
import { createStorageFileUploads } from '../src/storage-file-upload.js';
const input = { node: 'one', id: 'media', content: 'iso', filename: 'linux.iso', size: 6, connectionScope: 'scope' };
function source(bytes) {
  const stream = Readable.from([bytes.subarray(0, 2), bytes.subarray(2)]);
  stream.headers = { 'content-type': 'application/octet-stream', 'content-length': String(bytes.length) };
  return stream;
}
function fixture(overrides = {}) {
  let connection = 'scope';
  const service = createStorageFileUploads({
    storage: { uploadTarget: async value => ({ ...value, revision: 'revision' }) },
    scope: () => connection,
    config: () => ({
      url: 'http://127.0.0.1:1',
      tokenId: 'fixture',
      tokenSecret: 'not-a-real-secret',
      verifyTls: true,
    }),
    ...overrides,
  });
  return {
    service,
    change: () => {
      connection = 'other';
    },
  };
}
test('binary import streams exact file bytes and length into Proxmox multipart without converting them to text', async () => {
  const payload = Buffer.from([0, 255, 128, 13, 10, 7]);
  let received, settings;
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received = Buffer.concat(chunks);
    assert.equal(received.length, Number(req.headers['content-length']));
    assert.equal(req.url, '/api2/json/nodes/one/storage/media/upload');
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ data: 'UPID:one:upload' }));
  });
  server.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  try {
    const f = fixture({
      config: () => ({
        url: 'http://127.0.0.1:' + server.address().port,
        tokenId: 'fixture',
        tokenSecret: 'fixture',
        verifyTls: true,
        ca: 'test-public-ca',
      }),
      transport: (url, options, callback) => {
        settings = options;
        return http.request(url, options, callback);
      },
    });
    const prepared = await f.service.prepare(input, 'owner');
    assert.match(prepared.filename, /^[a-f0-9]{32}-linux\.iso$/);
    const result = await f.service.transfer(prepared.uploadId, 'owner', source(payload));
    assert.equal(result.task, 'UPID:one:upload');
    assert.equal(settings.rejectUnauthorized, true);
    assert.equal(settings.ca, 'test-public-ca');
    const start =
      received.indexOf(Buffer.from('Content-Type: application/octet-stream\r\n\r\n')) +
      Buffer.byteLength('Content-Type: application/octet-stream\r\n\r\n');
    assert.deepEqual(received.subarray(start, start + payload.length), payload);
    await assert.rejects(f.service.transfer(prepared.uploadId, 'owner', source(payload)), /expired/);
  } finally {
    await new Promise(r => server.close(r));
  }
});
test('upload approvals cannot be exchanged between users or connections, and malformed requests never open a provider connection', async () => {
  let opened = 0;
  const f = fixture({
    transport: () => {
      opened++;
      throw Error('Unexpected provider connection');
    },
  });
  let prepared = await f.service.prepare(input, 'owner');
  await assert.rejects(f.service.transfer(prepared.uploadId, 'other', source(Buffer.alloc(6))), /another session/);
  const bad = source(Buffer.alloc(6));
  bad.headers['content-type'] = 'application/json';
  await assert.rejects(f.service.transfer(prepared.uploadId, 'owner', bad), /binary/);
  prepared = await f.service.prepare(input, 'owner');
  f.change();
  await assert.rejects(f.service.transfer(prepared.uploadId, 'owner', source(Buffer.alloc(6))), /connection changed/);
  assert.equal(opened, 0);
});
test('short uploads fail without completing the provider multipart request', async () => {
  let ended = false;
  const server = http.createServer(async (req, res) => {
    req.on('end', () => {
      ended = true;
    });
    req.on('error', () => {});
    req.resume();
  });
  server.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  try {
    const f = fixture({ config: () => ({ url: 'http://127.0.0.1:' + server.address().port, verifyTls: true }) });
    const prepared = await f.service.prepare(input, 'owner');
    const short = source(Buffer.alloc(2));
    delete short.headers['content-length'];
    await assert.rejects(f.service.transfer(prepared.uploadId, 'owner', short), /incomplete/);
    assert.equal(ended, false);
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
  }
});
