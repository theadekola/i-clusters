import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const invalid = () => Object.assign(Error('Invalid or already used authentication code.'), { status: 401 });
export function base32(bytes) {
  let bits = 0,
    value = 0,
    out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}
function decode(secret) {
  let bits = 0,
    value = 0,
    out = [];
  for (const c of secret) {
    const n = alphabet.indexOf(c);
    if (n < 0) throw Error('Invalid authenticator secret');
    value = (value << 5) | n;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}
export function totp(secret, step, { digits = 6, algorithm = 'sha1' } = {}) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac(algorithm, decode(secret)).update(counter).digest(),
    offset = h[h.length - 1] & 15;
  return String((h.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits).padStart(digits, '0');
}
export function matchingStep(secret, code, now = Date.now()) {
  if (!/^\d{6}$/.test(String(code))) return null;
  const step = Math.floor(now / 30000);
  for (const n of [step, step - 1, step + 1])
    if (n >= 0 && crypto.timingSafeEqual(Buffer.from(totp(secret, n)), Buffer.from(String(code)))) return n;
  return null;
}
function key() {
  const value = process.env.JWT_SECRET;
  if (!value || value.length < 32) throw Error('Encryption key unavailable');
  return crypto
    .createHash('sha256')
    .update('iclusters:mfa:v1:' + value)
    .digest();
}
export function seal(secret) {
  const iv = crypto.randomBytes(12),
    cipher = crypto.createCipheriv('aes-256-gcm', key(), iv),
    data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join('.');
}
export function unseal(value) {
  const [version, iv, tag, data] = String(value).split('.');
  if (version !== 'v1') throw Error('Unsupported authenticator secret');
  const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
}
export async function requirePassword(db, id, password) {
  if (typeof password !== 'string' || Buffer.byteLength(password) > 72) throw invalid();
  const r = await db.query('SELECT * FROM users WHERE id=$1 AND status=$2', [id, 'active']);
  if (!r.rowCount || !(await bcrypt.compare(password, r.rows[0].password_hash))) throw invalid();
  return r.rows[0];
}
export async function consumeFactor(db, user, code) {
  if (!user.two_factor_enabled) throw invalid();
  const step = matchingStep(unseal(user.totp_secret), code);
  if (step !== null) {
    const r = await db.query(
      'UPDATE users SET totp_last_step=$1 WHERE id=$2 AND two_factor_enabled=TRUE AND token_version=$3 AND totp_last_step<$1 RETURNING id',
      [step, user.id, user.token_version || 0],
    );
    if (r.rowCount) return;
    throw invalid();
  }
  const normalized = String(code || '')
    .replace(/-/g, '')
    .toUpperCase();
  if (!/^[A-F0-9]{32}$/.test(normalized)) throw invalid();
  const r = await db.query(
    "DELETE FROM mfa_recovery_codes WHERE user_id=$1 AND code_hash=$2 AND EXISTS (SELECT 1 FROM users WHERE id=$1 AND two_factor_enabled=TRUE AND token_version=$3 AND status='active') RETURNING user_id",
    [user.id, digest(normalized), user.token_version || 0],
  );
  if (!r.rowCount) throw invalid();
}
export async function beginMfaLogin(db, user, remember) {
  const token = crypto.randomBytes(32).toString('hex');
  await db.query(
    "INSERT INTO mfa_login_challenges(token_hash,user_id,token_version,remember,expires_at) VALUES($1,$2,$3,$4,NOW()+INTERVAL '5 minutes')",
    [digest(token), user.id, user.token_version || 0, remember],
  );
  return { mfaRequired: true, challengeToken: token };
}
export async function completeMfaLogin(db, token, code) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw invalid();
  const hash = digest(token),
    challenge = await db.query(
      'UPDATE mfa_login_challenges SET attempts=attempts+1 WHERE token_hash=$1 AND expires_at>NOW() AND attempts<5 RETURNING *',
      [hash],
    );
  if (!challenge.rowCount) throw invalid();
  const c = challenge.rows[0],
    r = await db.query('SELECT * FROM users WHERE id=$1 AND status=$2', [c.user_id, 'active']),
    user = r.rows[0];
  if (!user || user.token_version !== c.token_version) throw invalid();
  await consumeFactor(db, user, code);
  if (!(await db.query('DELETE FROM mfa_login_challenges WHERE token_hash=$1 RETURNING token_hash', [hash])).rowCount)
    throw invalid();
  return { user, remember: c.remember };
}
export function recoveryCodes() {
  return Array.from({ length: 10 }, () =>
    crypto
      .randomBytes(16)
      .toString('hex')
      .toUpperCase()
      .match(/.{1,8}/g)
      .join('-'),
  );
}
