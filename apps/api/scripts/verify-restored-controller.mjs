import fs from 'node:fs';
import path from 'node:path';
import { pool } from '../src/db.js';
import { unseal } from '../src/mfa.js';
import { createClusterStore } from '../src/cluster-config.js';
import { createClusterProfiles } from '../src/cluster-profiles.js';
try {
  const rows = await pool.query('SELECT totp_secret FROM users WHERE two_factor_enabled=TRUE');
  for (const row of rows.rows) unseal(row.totp_secret);
  const root = process.env.DATA_DIR || '/app/runtime';
  const profiles = createClusterProfiles(root);
  for (const directory of [root, ...profiles.allIds().map(profiles.folder)]) {
    for (const name of ['proxmox-connection.json', 'docker-connection.json']) {
      const file = path.join(directory, name);
      if (fs.existsSync(file)) createClusterStore(file).read();
    }
  }
  if (process.argv.includes('--invalidate-sessions')) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      try {
        await client.query('UPDATE users SET token_version=token_version+1');
        await client.query('UPDATE auth_sessions SET revoked_at=NOW() WHERE revoked_at IS NULL');
        await client.query('UPDATE refresh_tokens SET revoked_at=NOW() WHERE revoked_at IS NULL');
        await client.query('DELETE FROM mfa_recovery_codes');
        await client.query('DELETE FROM mfa_login_challenges');
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      }
    } finally {
      client.release();
    }
  }
  console.log(
    'Restored account database and saved encryption keys verified. No provider operations or notifications were sent.',
  );
} finally {
  await pool.end();
}
