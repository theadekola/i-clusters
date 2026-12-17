import http from 'node:http';
import { pipeline } from 'node:stream/promises';

export const brokerEnabled = () => Boolean(process.env.ICLUSTERS_SHELL_SOCKET);
const unavailable = () => Object.assign(Error('Terminal service unavailable. Reconnecting.'), { status: 503 });

// Only the API and the terminal service mount this socket. Never forward
// browser headers, cookies, tokens or a client-selected cluster identity.
export async function brokerCall(action, user, login, params = {}, output) {
  const payload = JSON.stringify({
    action,
    user,
    login,
    profile: process.env.ICLUSTERS_CLUSTER_PROFILE || 'default',
    params,
  });
  const request = http.request({
    socketPath: process.env.ICLUSTERS_SHELL_SOCKET,
    method: 'POST',
    path: '/',
    headers: { 'Content-Type': 'application/json' },
    agent: false,
  });
  const disconnect = () => request.destroy(unavailable());
  output?.once('close', disconnect);
  request.setTimeout(action === 'output' ? 45000 : 30000, disconnect);
  try {
    const response = await new Promise((resolve, reject) => {
      request.once('error', () => reject(unavailable()));
      request.once('response', resolve);
      request.end(payload);
    });
    if (output && response.statusCode === 200) {
      output.set({
        'Content-Type': 'application/x-ndjson',
        'Cache-Control': 'no-store, no-transform',
        'X-Accel-Buffering': 'no',
      });
      output.flushHeaders();
      await pipeline(response, output);
      return;
    }
    let data = '';
    for await (const part of response.setEncoding('utf8')) data += part;
    const result = JSON.parse(data);
    if (response.statusCode !== 200)
      throw Object.assign(Error(result.error), {
        status: response.statusCode,
        code: result.code,
        fingerprint: result.fingerprint,
      });
    return result;
  } catch (error) {
    if (output?.destroyed) return;
    if (error.status) throw error;
    throw unavailable();
  } finally {
    output?.off('close', disconnect);
  }
}
