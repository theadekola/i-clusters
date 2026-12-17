// Host-console recovery only. The password is read on stdin, never in argv/logs.
import fs from 'node:fs';
import bcrypt from 'bcryptjs';
import { pool } from '../src/db.js';
const username = process.argv[2],
  resetMfa = process.argv.includes('--reset-mfa'),
  password = fs.readFileSync(0, 'utf8').replace(/\r?\n$/, '');
try {
  if (!/^[a-z0-9][a-z0-9_.-]{2,63}$/i.test(username || '') || password.length < 12 || Buffer.byteLength(password) > 72)
    throw Error('Use an existing username and a password of 12 characters to 72 UTF-8 bytes.');
  const hash = await bcrypt.hash(password, 12),
    c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await c.query(
      "UPDATE users SET password_hash=$1,token_version=token_version+1 WHERE lower(username)=$2 AND status='active' RETURNING id",
      [hash, username.toLowerCase()],
    );
    if (r.rowCount !== 1) throw Error('Active account not found.');
    const id = r.rows[0].id;
    await c.query('UPDATE auth_sessions SET revoked_at=NOW() WHERE user_id=$1', [id]);
    await c.query('UPDATE refresh_tokens SET revoked_at=NOW() WHERE user_id=$1', [id]);
    if (resetMfa) {
      await c.query(
        'UPDATE users SET two_factor_enabled=FALSE,totp_secret=NULL,mfa_pending_secret=NULL,mfa_pending_expires=NULL,totp_last_step=-1 WHERE id=$1',
        [id],
      );
      await c.query('DELETE FROM mfa_recovery_codes WHERE user_id=$1', [id]);
    }
    await c.query(
      "INSERT INTO audit_logs(user_id,action,resource,details,status) VALUES($1,'account.console.recovery',$1::text,$2,'success')",
      [id, JSON.stringify({ mfaReset: resetMfa })],
    );
    await c.query('COMMIT');
    console.log('Account recovered; earlier sessions revoked. Sign in and review MFA settings.');
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
