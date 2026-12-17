// @ts-nocheck -- known type errors; remove this line once the file type-checks.
import { inventoryIdentity } from './account-access.js';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { pool } from './db.js';

const ACCESS_SECRET = process.env.JWT_SECRET;
const REFRESH_SECRET = process.env.JWT_REFRESH_SECRET;
if (!ACCESS_SECRET || ACCESS_SECRET.length < 32) throw new Error('JWT_SECRET must be at least 32 characters');
if (!REFRESH_SECRET || REFRESH_SECRET.length < 32) throw new Error('JWT_REFRESH_SECRET must be at least 32 characters');

const accountQuery = async (...args) => {
  try {
    return await pool.query(...args);
  } catch {
    throw Object.assign(new Error('Account service is temporarily unavailable. Try again shortly.'), { status: 503 });
  }
};

// A role must be an explicit entry, never an inherited Object property.
export const roles = Object.freeze(
  Object.assign(Object.create(null), {
    viewer: 10,
    auditor: 20,
    operator: 30,
    admin: 40,
    owner: 50,
  }),
);

export function scopedRole(accountRole, assignments, url, profile, selectedProfile) {
  const route = url.split('?')[0].toLowerCase().replace(/\/+$/, '');
  const self = route === '/api/auth/me';
  if (!self && /^\/api\/(?:account|users|product|updates|cluster-profiles|auth)(?:\/|$)/.test(route)) return 'viewer';
  const id = self ? String(selectedProfile || 'default') : profile;
  const assigned = Object.hasOwn(assignments, id) ? assignments[id] : null;
  return roles[assigned] && roles[assigned] <= roles[accountRole] ? assigned : self ? 'none' : null;
}

export function verifyAccessToken(token) {
  const claims = jwt.verify(token, ACCESS_SECRET, { algorithms: ['HS256'] });
  if (claims.typ && claims.typ !== 'access') throw Error('Invalid token type');
  if (claims.sessionExp && Date.now() >= claims.sessionExp * 1000) throw Error('Session expired');
  return claims;
}

export async function auth(req, res, next) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return res.status(401).json({ error: 'Authentication required' });
  try {
    const raw = header.slice(7);
    if (raw.startsWith('icl_')) {
      const identity = await inventoryIdentity(accountQuery, raw, req.method, req.originalUrl || req.url);
      if (!identity) return res.status(401).json({ error: 'Invalid token or unsupported API route.' });
      req.user = identity;
      return next();
    }
    const claims = verifyAccessToken(raw);
    const ownProfile = (req.originalUrl || req.url || '').split('?')[0].replace(/\/+$/, '') === '/api/auth/me';
    const profileFields = ownProfile ? ',two_factor_enabled,last_login,created_at,profile' : '';
    let result;
    try {
      result = await accountQuery(
        `SELECT id,email,username,name,role,status,token_version,cluster_roles,permission_keys${profileFields} FROM users WHERE id=$1`,
        [claims.sub],
      );
    } catch {
      return res.status(503).json({ error: 'Account verification is temporarily unavailable. Try again shortly.' });
    }
    if (!result.rowCount || result.rows[0].status !== 'active')
      return res.status(401).json({ error: 'Account is inactive or missing' });
    if ((claims.ver || 0) !== (result.rows[0].token_version || 0)) throw Error('Session revoked');
    if (claims.sid) {
      const session = await accountQuery(
        `WITH touched AS (UPDATE auth_sessions SET last_seen_at=NOW()
      WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND expires_at>NOW()
      AND (last_seen_at IS NULL OR last_seen_at<NOW()-INTERVAL '5 minutes'))
      SELECT id FROM auth_sessions WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND expires_at>NOW()`,
        [claims.sid, claims.sub],
      );
      if (!session.rowCount) throw Error('Session revoked');
    }
    req.user = {
      sid: claims.sid,
      sessionExp: claims.sessionExp,
      remember: claims.remember === true,
      sub: result.rows[0].id,
      email: result.rows[0].email || result.rows[0].username,
      username: result.rows[0].username,
      name: result.rows[0].name,
      role: result.rows[0].role,
    };
    if (req.user.role !== 'owner' && result.rows[0].permission_keys != null)
      req.user.permissionKeys = result.rows[0].permission_keys;
    if (ownProfile) {
      const row = result.rows[0];
      Object.assign(req.user, {
        profile: row.profile,
        status: row.status,
        twoFactor: row.two_factor_enabled,
        lastLogin: row.last_login,
        createdAt: row.created_at,
      });
    }
    const assignments = result.rows[0].cluster_roles;
    if (assignments != null && req.user.role !== 'owner') {
      req.user.clusterRoles = assignments;
      req.user.role = scopedRole(
        req.user.role,
        assignments,
        req.originalUrl || req.url,
        process.env.ICLUSTERS_CLUSTER_PROFILE || 'default',
        req.headers['x-iclusters-profile'],
      );
      if (!req.user.role) return res.status(403).json({ error: 'This account has no access to this cluster.' });
    }
    next();
  } catch (error) {
    if (error.status === 503)
      return res.status(503).json({ error: 'Account verification is temporarily unavailable. Try again shortly.' });
    return res.status(401).json({ error: 'Invalid or expired access token' });
  }
}

export function requireRole(minRole) {
  return (req, res, next) => {
    if ((roles[req.user?.role] || 0) < (roles[minRole] || 999))
      return res.status(403).json({ error: 'Insufficient permissions' });
    next();
  };
}

export async function issueTokens(
  user,
  { remember = false, sessionExp, sid, device = 'Browser' } = {},
  query = accountQuery,
) {
  const now = Math.floor(Date.now() / 1000);
  if (remember && !sessionExp) sessionExp = now + 10 * 24 * 60 * 60;
  if (sessionExp && sessionExp <= now) throw Error('Session expired');
  if (!sid) {
    sid = crypto.randomUUID();
    const expiry = jwt.decode(
      jwt.sign({}, REFRESH_SECRET, {
        expiresIn: sessionExp ? sessionExp - now : process.env.JWT_REFRESH_EXPIRES_IN || '7d',
      }),
    ).exp;
    await query('INSERT INTO auth_sessions(id,user_id,expires_at,device) VALUES($1,$2,to_timestamp($3),$4)', [
      sid,
      user.id,
      expiry,
      String(device).slice(0, 200),
    ]);
  }
  const claims = { sid, ver: user.token_version || 0, ...(sessionExp ? { sessionExp, remember } : {}) };
  const payload = {
    sub: user.id,
    email: user.email,
    username: user.username,
    role: user.role,
    name: user.name,
    ...claims,
  };
  const configured = jwt.decode(jwt.sign({}, ACCESS_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '15m' }));
  const accessToken = jwt.sign(payload, ACCESS_SECRET, {
    expiresIn: sessionExp ? Math.min(configured.exp - now, sessionExp - now) : process.env.JWT_EXPIRES_IN || '15m',
    algorithm: 'HS256',
  });
  const refreshToken = jwt.sign({ sub: user.id, typ: 'refresh', jti: crypto.randomUUID(), ...claims }, REFRESH_SECRET, {
    expiresIn: sessionExp ? sessionExp - now : process.env.JWT_REFRESH_EXPIRES_IN || '7d',
    algorithm: 'HS256',
  });
  const tokenHash = crypto.createHash('sha256').update(refreshToken).digest('hex'),
    decoded = jwt.decode(refreshToken);
  await query('INSERT INTO refresh_tokens(user_id,token_hash,expires_at) VALUES($1,$2,to_timestamp($3))', [
    user.id,
    tokenHash,
    decoded.exp,
  ]);
  return { accessToken, refreshToken, ...(sessionExp ? { rememberUntil: sessionExp * 1000 } : {}) };
}

export async function rotateRefreshToken(token) {
  const decoded = jwt.verify(token, REFRESH_SECRET, { algorithms: ['HS256'] });
  if (decoded.sessionExp && Date.now() >= decoded.sessionExp * 1000) throw Error('Session expired');
  if (decoded.typ !== 'refresh') throw new Error('Invalid refresh token');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const row = await accountQuery(
    `SELECT rt.*,u.email,u.username,u.name,u.role,u.status,u.token_version FROM refresh_tokens rt JOIN users u ON u.id=rt.user_id WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>NOW()`,
    [tokenHash],
  );
  if (!row.rowCount || row.rows[0].status !== 'active') throw new Error('Refresh token rejected');
  if ((decoded.ver || 0) !== (row.rows[0].token_version || 0)) throw Error('Session revoked');
  if (decoded.sid) {
    const session = await accountQuery(
      'SELECT id FROM auth_sessions WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND expires_at>NOW()',
      [decoded.sid, decoded.sub],
    );
    if (!session.rowCount) throw Error('Session revoked');
  }
  const revoked = await accountQuery(
    'UPDATE refresh_tokens SET revoked_at=NOW() WHERE token_hash=$1 AND revoked_at IS NULL RETURNING id',
    [tokenHash],
  );
  if (!revoked.rowCount) throw new Error('Refresh token already used');
  return issueTokens(
    { ...row.rows[0], id: row.rows[0].user_id },
    { remember: decoded.remember === true, sessionExp: decoded.sessionExp, sid: decoded.sid },
  );
}

export async function verifyPassword(email, password) {
  const r = await accountQuery('SELECT * FROM users WHERE (lower(username)=$1 OR lower(email)=$1) AND status=$2', [
    email.toLowerCase(),
    'active',
  ]);
  if (!r.rowCount) return null;
  return (await bcrypt.compare(password, r.rows[0].password_hash)) ? r.rows[0] : null;
}

export function approvalPhrase(provider, resourceType, resourceId, action) {
  return `CONFIRM ${provider.toUpperCase()} ${resourceType.toUpperCase()} ${resourceId} ${action.toUpperCase()}`;
}
export function hashPhrase(phrase) {
  return crypto.createHash('sha256').update(phrase).digest('hex');
}
