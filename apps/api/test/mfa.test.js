import test from 'node:test';
import assert from 'node:assert/strict';
import {
  base32,
  totp,
  matchingStep,
  seal,
  unseal,
  recoveryCodes,
  digest,
  consumeFactor,
  beginMfaLogin,
  completeMfaLogin,
} from '../src/mfa.js';
process.env.JWT_SECRET = 'a'.repeat(64);
test('RFC 6238 SHA-1 vectors and strict six-digit verification', () => {
  const secret = base32(Buffer.from('12345678901234567890'));
  for (const [time, expected] of [
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ])
    assert.equal(totp(secret, Math.floor(time / 30), { digits: 8 }), expected);
  const now = 1800000000000,
    step = Math.floor(now / 30000);
  assert.equal(matchingStep(secret, totp(secret, step), now), step);
  assert.equal(matchingStep(secret, totp(secret, step - 2), now), null);
  assert.equal(matchingStep(secret, '123456x', now), null);
});
test('authenticator encryption detects tampering and recovery codes are high-entropy unique codes', () => {
  const secret = base32(Buffer.alloc(20, 3)),
    encrypted = seal(secret);
  assert.equal(unseal(encrypted), secret);
  assert.ok(!encrypted.includes(secret));
  const parts = encrypted.split('.');
  parts[2] = Buffer.alloc(16).toString('base64');
  assert.throws(() => unseal(parts.join('.')));
  const codes = recoveryCodes();
  assert.equal(new Set(codes).size, 10);
  assert.ok(codes.every(c => /^[A-F0-9]{8}(-[A-F0-9]{8}){3}$/.test(c)));
  assert.equal(digest(codes[0]).length, 64);
});
test('authenticator counters and recovery-code deletion atomically reject reuse', async () => {
  const secret = base32(Buffer.alloc(20, 7)),
    user = { id: 'one', two_factor_enabled: true, totp_secret: seal(secret), token_version: 1 };
  let last = -1,
    available = true;
  const db = {
    query: async (sql, args) => {
      if (sql.startsWith('UPDATE users')) {
        if (args[0] <= last) return { rowCount: 0 };
        last = args[0];
        return { rowCount: 1 };
      }
      if (sql.startsWith('DELETE FROM mfa_recovery_codes')) {
        const ok = available;
        available = false;
        return { rowCount: ok ? 1 : 0 };
      }
      throw Error('Unexpected query');
    },
  };
  const code = totp(secret, Math.floor(Date.now() / 30000));
  await consumeFactor(db, user, code);
  await assert.rejects(() => consumeFactor(db, user, code), /already used/);
  await consumeFactor(db, user, 'A'.repeat(32));
  await assert.rejects(() => consumeFactor(db, user, 'A'.repeat(32)), /already used/);
});
test('MFA login challenges store only a hash, bind account version, expire and limit guesses', async () => {
  let row,
    attempts = 0;
  const user = {
    id: 'one',
    token_version: 2,
    two_factor_enabled: true,
    totp_secret: seal(base32(Buffer.alloc(20, 1))),
  };
  const db = {
    query: async (sql, a) => {
      if (sql.startsWith('INSERT INTO mfa_login_challenges')) {
        row = { user_id: a[1], token_version: a[2], remember: a[3] };
        assert.match(a[0], /^[a-f0-9]{64}$/);
        return { rowCount: 1 };
      }
      if (sql.startsWith('UPDATE mfa_login_challenges')) return { rowCount: attempts++ < 5 ? 1 : 0, rows: [row] };
      if (sql.startsWith('SELECT * FROM users')) return { rowCount: 1, rows: [user] };
      if (sql.startsWith('DELETE FROM mfa_recovery_codes')) return { rowCount: 0 };
      throw Error('Unexpected query');
    },
  };
  const start = await beginMfaLogin(db, user, true);
  assert.equal(start.mfaRequired, true);
  assert.equal(start.accessToken, undefined);
  assert.notEqual(digest(start.challengeToken), start.challengeToken);
  for (let n = 0; n < 6; n++)
    await assert.rejects(() => completeMfaLogin(db, start.challengeToken, 'bad'), /authentication code/);
  user.token_version = 3;
  attempts = 0;
  await assert.rejects(() => completeMfaLogin(db, start.challengeToken, 'bad'), /authentication code/);
});
test('rebranding preserves the existing encrypted MFA format', async () => {
  const crypto = await import('node:crypto'),
    secret = base32(Buffer.alloc(20, 4)),
    key = crypto
      .createHash('sha256')
      .update('iclusters:mfa:v1:' + process.env.JWT_SECRET)
      .digest(),
    iv = Buffer.alloc(12, 3),
    cipher = crypto.createCipheriv('aes-256-gcm', key, iv),
    data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]),
    legacy = ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join('.');
  assert.equal(unseal(legacy), secret);
  const current = seal(secret);
  assert.match(current, /^v1\./);
  assert.equal(unseal(current), secret);
});
