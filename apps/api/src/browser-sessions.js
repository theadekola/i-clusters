const name = '__Host-iclusters-refresh';
export function browserSession(req) {
  if (req.get('X-IClusters-Browser') !== '1' && req.get('X-HomeCloud-Browser') !== '1') return false;
  const origin = req.get('Origin');
  if (origin) {
    let url;
    try {
      url = new URL(origin);
    } catch {
      throw Object.assign(Error('Invalid browser origin.'), { status: 403 });
    }
    if (url.host !== req.get('host'))
      throw Object.assign(Error('Browser origin does not match this controller.'), { status: 403 });
  }
  return true;
}
export function refreshCredential(req) {
  if (typeof req.body?.refreshToken === 'string') return req.body.refreshToken;
  if (!browserSession(req)) return '';
  const cookies = String(req.headers.cookie || '')
      .split(';')
      .map(s => s.trim()),
    raw = cookies.find(s => s.startsWith(name + '=')) || cookies.find(s => s.startsWith('__Host-homecloud-refresh='));
  if (!raw) return '';
  try {
    return decodeURIComponent(raw.slice(raw.indexOf('=') + 1));
  } catch {
    return '';
  }
}
export function sessionResponse(req, res, body) {
  if (!browserSession(req)) return res.json(body);
  const { refreshToken, ...safe } = body;
  if (refreshToken) {
    const lifetime = body.rememberUntil
      ? `; Max-Age=${Math.max(0, Math.floor((body.rememberUntil - Date.now()) / 1000))}`
      : '';
    const previous = res.getHeader?.('Set-Cookie');
    const cookie = `${name}=${encodeURIComponent(refreshToken)}; Path=/; HttpOnly; Secure; SameSite=Strict${lifetime}`;
    res.setHeader('Set-Cookie', previous ? [].concat(previous, cookie) : cookie);
  }
  res.set('Cache-Control', 'no-store');
  return res.json({ ...safe, cookieSession: true });
}
export function clearSessionCookie(res) {
  res.setHeader(
    'Set-Cookie',
    [name, '__Host-homecloud-refresh'].map(key => `${key}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`),
  );
}
