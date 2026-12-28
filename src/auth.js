// Authentication: admin password, optional board PIN, board device pairing.
// Verifiers use PBKDF2-SHA256 via Web Crypto (Workers caps iterations at 100,000).
const ITERATIONS = 100000;
const enc = new TextEncoder();
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex) => new Uint8Array(hex.match(/../g).map((h) => parseInt(h, 16)));

export async function hashSecret(secret, saltHex) {
  const salt = saltHex ? fromHex(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS }, key, 256);
  return `pbkdf2$${ITERATIONS}$${toHex(salt)}$${toHex(bits)}`;
}

export async function verifySecret(secret, stored) {
  if (!stored) return false;
  const [, , salt, expected] = stored.split('$');
  const actual = (await hashSecret(secret, salt)).split('$')[3];
  return timingSafeEqual(actual, expected);
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const sha256 = async (text) => toHex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
export const randomToken = () => toHex(crypto.getRandomValues(new Uint8Array(32)));

export const COOKIE = { admin: 'wk_admin', board: 'wk_board' };
const LIFETIME = { admin: 12 * 3600 * 1000, board: 400 * 24 * 3600 * 1000 };

export function readCookies(request) {
  const out = {};
  for (const part of (request.headers.get('Cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function sessionCookie(request, kind, token) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  const maxAge = token ? Math.floor(LIFETIME[kind] / 1000) : 0;
  // The board cookie is Lax so the board still opens when launched from a TV app launcher or
  // bookmark (a top-level visit from outside the site); writes are still same-origin checked.
  const sameSite = kind === 'board' ? 'Lax' : 'Strict';
  return `${COOKIE[kind]}=${token || ''}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAge}${secure}`;
}

export async function createSession(db, kind, label = '') {
  const token = randomToken();
  const now = new Date();
  await db.prepare('INSERT INTO auth_sessions (token_hash, kind, label, created_at, expires_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(await sha256(token), kind, label, now.toISOString(), new Date(now.getTime() + LIFETIME[kind]).toISOString(), now.toISOString())
    .run();
  return token;
}

// Returns {admin: session|null, board: session|null}
export async function loadSessions(db, request) {
  const cookies = readCookies(request);
  const now = new Date().toISOString();
  const out = { admin: null, board: null };
  for (const kind of ['admin', 'board']) {
    const token = cookies[COOKIE[kind]];
    if (!token || !/^[0-9a-f]{64}$/.test(token)) continue;
    const hash = await sha256(token);
    const row = await db.prepare('SELECT * FROM auth_sessions WHERE token_hash = ? AND kind = ? AND expires_at > ?')
      .bind(hash, kind, now).first();
    if (row) out[kind] = row;
  }
  // Sliding admin expiry; touch board last_seen at most once a minute.
  if (out.admin) {
    await db.prepare('UPDATE auth_sessions SET expires_at = ?, last_seen = ? WHERE token_hash = ?')
      .bind(new Date(Date.now() + LIFETIME.admin).toISOString(), now, out.admin.token_hash).run();
  }
  if (out.board && Date.parse(out.board.last_seen) < Date.now() - 60000) {
    await db.prepare('UPDATE auth_sessions SET last_seen = ? WHERE token_hash = ?').bind(now, out.board.token_hash).run();
  }
  return out;
}

export async function destroySession(db, session) {
  if (session) await db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').bind(session.token_hash).run();
}

// Rate limiting: at most `max` failures per bucket per `window` (defaults: 5 per 15 minutes).
const MAX_FAILURES = 5;
const WINDOW = 15 * 60 * 1000;
const KEEP_ATTEMPTS = 24 * 3600 * 1000;
export const clientIp = (request) => request.headers.get('CF-Connecting-IP') || 'local';

export async function isRateLimited(db, bucket, { max = MAX_FAILURES, window = WINDOW } = {}) {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM auth_attempts WHERE bucket = ? AND at > ?')
    .bind(bucket, Date.now() - window).first();
  return row.n >= max;
}
export async function recordFailure(db, bucket) {
  await db.batch([
    db.prepare('INSERT INTO auth_attempts (bucket, at) VALUES (?, ?)').bind(bucket, Date.now()),
    db.prepare('DELETE FROM auth_attempts WHERE at < ?').bind(Date.now() - KEEP_ATTEMPTS),
  ]);
}
export async function clearFailures(db, bucket) {
  await db.prepare('DELETE FROM auth_attempts WHERE bucket = ?').bind(bucket).run();
}

// Same-origin check for state-changing requests (defense in depth beside SameSite=Strict).
export function sameOrigin(request) {
  const origin = request.headers.get('Origin');
  if (!origin) return request.headers.get('Sec-Fetch-Site') !== 'cross-site';
  return origin === new URL(request.url).origin;
}
