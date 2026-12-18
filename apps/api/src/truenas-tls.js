import fs from 'node:fs';
// Scope certificate policy to TrueNAS; never change global Node TLS behavior.
export function truenasTls(env) {
  const verify = env.TRUENAS_VERIFY_TLS !== 'false';
  return {
    rejectUnauthorized: verify,
    ...(verify
      ? { ca: env.TRUENAS_CA_PEM || (env.TRUENAS_TLS_CA ? fs.readFileSync(env.TRUENAS_TLS_CA) : undefined) }
      : {}),
  };
}

export function truenasWebSocketUrl(env) {
  const base = new URL(env.TRUENAS_URL);
  if (base.protocol !== 'https:') throw Error('TrueNAS requires an HTTPS URL');
  const target = new URL(
    env.TRUENAS_WS_PATH || (env.TRUENAS_API_MODE === 'legacy' ? '/websocket' : '/api/current'),
    base,
  );
  if (target.origin !== base.origin || target.username || target.password)
    throw Error('TrueNAS WebSocket must use the configured HTTPS endpoint');
  target.protocol = 'wss:';
  return target;
}
