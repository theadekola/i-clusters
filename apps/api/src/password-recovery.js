import { randomBytes, randomInt, createHmac, timingSafeEqual } from 'node:crypto';
import { browserSession } from './browser-sessions.js';
import bcrypt from 'bcryptjs';
import { ipKeyGenerator } from 'express-rate-limit';

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const proof = (username, value) =>
  createHmac('sha256', process.env.JWT_SECRET)
    .update(JSON.stringify(['password-recovery', username, value]))
    .digest();
const invalid = () =>
  Object.assign(Error('Invalid or expired recovery code. Generate a new PIN on the controller if needed.'), {
    status: 400,
  });

export async function issuePin(db, name) {
  const username = name.trim().toLowerCase();
  let pin;
  do {
    pin = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('');
  } while (!/[A-Z]/.test(pin) || !/[0-9]/.test(pin));
  const result = await db.query(
    `
  INSERT INTO password_recovery(user_id,version,proof,expires)
  SELECT id,token_version,$2,NOW()+interval '10 minutes' FROM users WHERE lower(username)=$1 AND status='active'
  ON CONFLICT(user_id) DO UPDATE SET version=excluded.version,proof=excluded.proof,
   expires=excluded.expires,verified=false,attempts=0 RETURNING user_id`,
    [username, proof(username, pin)],
  );
  if (result.rowCount !== 1) throw Error('Active account not found.');
  return pin;
}

export async function recover(db, body, reset, revoke) {
  const username = String(body.username || '')
    .trim()
    .toLowerCase();
  const code = reset ? body.ticket : String(body.pin || '').toUpperCase();
  if (
    !username ||
    username.length > 64 ||
    typeof code !== 'string' ||
    !(reset ? /^[a-f0-9]{64}$/ : /^[A-Z0-9]{6}$/).test(code)
  )
    throw invalid();
  const password = body.newPassword;
  if (reset && (typeof password !== 'string' || password.length < 12 || Buffer.byteLength(password) > 72))
    throw Object.assign(Error('Use at least 12 characters and no more than 72 UTF-8 bytes.'), { status: 400 });
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const {
      rows: [row],
    } = await c.query(
      `SELECT r.user_id,r.proof FROM users u JOIN password_recovery r ON u.id=r.user_id
   WHERE lower(u.username)=$1 AND u.status='active' AND r.version=u.token_version
   AND r.expires>clock_timestamp() AND r.verified=$2 AND attempts<5 FOR UPDATE OF u,r`,
      [username, reset],
    );
    const id = row?.user_id;
    if (!row || !timingSafeEqual(row.proof, proof(username, code))) {
      if (row) await c.query('UPDATE password_recovery SET attempts=attempts+1 WHERE user_id=$1', [id]);
      await c.query('COMMIT');
      return null;
    }
    if (!reset) {
      const ticket = randomBytes(32).toString('hex');
      await c.query(
        "UPDATE password_recovery SET verified=true,proof=$1,expires=NOW()+interval '5 minutes',attempts=0 WHERE user_id=$2",
        [proof(username, ticket), id],
      );
      await c.query('COMMIT');
      return { ticket };
    }
    await c.query('UPDATE users SET password_hash=$1 WHERE id=$2', [await bcrypt.hash(password, 12), id]);
    await revoke(c, id);
    await c.query('DELETE FROM account_devices WHERE user_id=$1', [id]);
    await c.query('DELETE FROM password_recovery WHERE user_id=$1', [id]);
    await c.query(
      "INSERT INTO audit_logs(user_id,action,resource,details,status) VALUES($1,'account.console.pin-reset',$2,'{}','success')",
      [id, String(id)],
    );
    await c.query('COMMIT');
    return { id };
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}

export function recoveryHandler(db, reset, revoke, disconnect) {
  return async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!req.secure)
      return res.status(403).json({ error: 'Open i-Clusters over HTTPS before entering administrator credentials.' });
    if (!browserSession(req)) return res.sendStatus(403);
    const body = req.body || {};
    req.body = {};
    const result = await recover(db, body, reset, revoke);
    if (!result) throw invalid();
    if (reset) disconnect(result.id);
    res.json(reset ? { ok: true } : result);
  };
}

// Password failures are independent of setup, MFA and token refresh traffic.
export function passwordGuard(now = Date.now) {
  const entries = new Map();
  function blocked(key, res) {
    const entry = entries.get(key);
    if (!entry) return false;
    const seconds = Math.ceil((entry.until - now()) / 1000);
    if (seconds <= 0) {
      entries.delete(key);
      return false;
    }
    if (entry.count <= 10) return false;
    res
      .set('Retry-After', String(seconds))
      .status(429)
      .json({ error: 'Sign-in temporarily locked.', retryAfter: seconds });
    return true;
  }
  return async (req, res, verify) => {
    const key = ipKeyGenerator(req.ip);
    if (blocked(key, res)) return;
    const user = await verify();
    if (blocked(key, res)) return;
    if (user) {
      entries.delete(key);
      return user;
    }
    const count = (entries.get(key)?.count || 0) + 1;
    if (entries.size >= 10000) {
      for (const [k, v] of entries) if (v.until <= now()) entries.delete(k);
      if (entries.size >= 10000 && !entries.has(key)) entries.delete(entries.keys().next().value);
    }
    entries.set(key, { count, until: now() + (count > 10 ? 300000 : 900000) });
    if (!blocked(key, res)) res.status(401).json({ error: 'Invalid credentials' });
  };
}
