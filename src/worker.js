// Warrior Kid Way: Cloudflare Worker entry. Static assets are served only after
// authentication (assets.run_worker_first = true), so the board, admin and API are protected.
import {
  hashSecret, verifySecret, sha256, createSession, loadSessions, destroySession, sessionCookie,
  isRateLimited, recordFailure, clearFailures, clientIp, sameOrigin,
} from './auth.js';
import { HttpError, getMeta, setMeta, getVersion, getSettings, putSetting, nowIso, newId, bumpVersion } from './store.js';
import { handleBoard } from './routes-board.js';
import { handleAdmin } from './routes-admin.js';
import { PlanError } from './plans.js';

const PUBLIC_PATHS = new Set(['/login', '/css/base.css', '/css/login.css', '/js/login.js', '/js/keypad.js', '/favicon.svg']);
const DEFAULT_NAMES = ['Taylor', 'Heather', 'Will', 'Emma', 'Luke', 'Levi', 'Sarah'];

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-src https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

function withHeaders(response, extra = {}) {
  const r = new Response(response.body, response);
  for (const [k, v] of Object.entries({ ...SECURITY_HEADERS, ...extra })) r.headers.set(k, v);
  return r;
}

function json(data, status = 200, cookies = []) {
  const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return withHeaders(new Response(JSON.stringify(data), { status, headers }));
}

const redirect = (location) => withHeaders(new Response(null, { status: 302, headers: { Location: location, 'Cache-Control': 'no-store' } }));

async function readJson(request) {
  try { return await request.json(); } catch { return {}; }
}

async function authApi(request, env, url, sessions) {
  const db = env.DB;
  const path = url.pathname;
  const ip = clientIp(request);
  const adminHash = await getMeta(db, 'admin_hash');
  const pinHash = await getMeta(db, 'pin_hash');

  if (path === '/api/auth/status') {
    const settings = adminHash ? await getSettings(db) : {};
    return json({
      setupRequired: !adminHash,
      setupTokenConfigured: !!env.SETUP_TOKEN,
      pinEnabled: !!pinHash,
      pinSignIn: !!(pinHash && settings.board?.pinSignIn),
      admin: !!sessions.admin,
      board: !!sessions.board,
      locked: !!(sessions.board && pinHash && sessions.board.locked),
      boardName: settings.board?.name || 'Warrior Kid Way',
      timezone: settings.board?.timezone || null,
    });
  }
  if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.');
  const body = await readJson(request);

  if (path === '/api/auth/setup') {
    if (adminHash) throw new HttpError(409, 'Setup is already complete. Sign in instead.');
    if (!env.SETUP_TOKEN) throw new HttpError(503, 'Set the SETUP_TOKEN secret before first-time setup (see README).');
    const bucket = 'setup:' + ip;
    if (await isRateLimited(db, bucket)) throw new HttpError(429, 'Too many attempts. Wait 15 minutes.');
    if (String(body.setupToken || '') !== env.SETUP_TOKEN) {
      await recordFailure(db, bucket);
      throw new HttpError(403, 'Setup token is incorrect.');
    }
    const password = String(body.password || '');
    if (password.length < 10) throw new HttpError(400, 'Use an admin password of at least 10 characters.');
    if (body.pin && !/^\d{4,8}$/.test(String(body.pin))) throw new HttpError(400, 'The board PIN is 4 to 8 digits.');
    const settings = await getSettings(db);
    const board = { ...settings.board };
    if (body.boardName) board.name = String(body.boardName).trim().slice(0, 40);
    if (body.familyName) board.family = String(body.familyName).trim().slice(0, 40);
    if (body.timezone) {
      try { new Intl.DateTimeFormat('en-US', { timeZone: body.timezone }); board.timezone = body.timezone; }
      catch { throw new HttpError(400, 'Unknown time zone.'); }
    }
    const stmts = [setMeta(db, 'admin_hash', await hashSecret(password)), putSetting(db, 'board', board)];
    if (body.pin) stmts.push(setMeta(db, 'pin_hash', await hashSecret(String(body.pin))));
    const family = await db.prepare("SELECT COUNT(*) AS n FROM people WHERE kind = 'family'").first();
    if (!family.n) {
      const names = Array.isArray(body.names) && body.names.length === 7 ? body.names : DEFAULT_NAMES;
      names.forEach((n, i) => stmts.push(
        db.prepare("INSERT INTO people (id, name, kind, position, role_label, created_at) VALUES (?, ?, 'family', ?, '', ?)")
          .bind(newId('p'), String(n || DEFAULT_NAMES[i]).trim().slice(0, 50) || DEFAULT_NAMES[i], i, nowIso()),
      ));
    }
    stmts.push(bumpVersion(db));
    await db.batch(stmts);
    await clearFailures(db, bucket);
    const token = await createSession(db, 'admin', 'setup');
    return json({ ok: true }, 200, [sessionCookie(request, 'admin', token)]);
  }

  // Forgot password: the owner proves control of the Cloudflare account with the
  // SETUP_TOKEN secret (changeable any time in the dashboard) and sets a new password.
  if (path === '/api/auth/reset') {
    if (!adminHash) throw new HttpError(409, 'Complete first-time setup.');
    if (!env.SETUP_TOKEN) throw new HttpError(503, 'Set the SETUP_TOKEN secret in Cloudflare first (see README).');
    const bucket = 'reset:' + ip;
    if (await isRateLimited(db, bucket)) throw new HttpError(429, 'Too many attempts. Wait 15 minutes.');
    if (String(body.setupToken || '') !== env.SETUP_TOKEN) {
      await recordFailure(db, bucket);
      throw new HttpError(403, 'Setup token is incorrect.');
    }
    const password = String(body.password || '');
    if (password.length < 10) throw new HttpError(400, 'Use an admin password of at least 10 characters.');
    await db.batch([
      setMeta(db, 'admin_hash', await hashSecret(password)),
      db.prepare("DELETE FROM auth_sessions WHERE kind = 'admin'"),
      db.prepare("DELETE FROM auth_attempts WHERE bucket LIKE 'login:%'"),
    ]);
    await clearFailures(db, bucket);
    const token = await createSession(db, 'admin', 'password reset');
    return json({ ok: true, next: '/admin' }, 200, [sessionCookie(request, 'admin', token)]);
  }

  if (path === '/api/auth/login') {
    if (!adminHash) throw new HttpError(409, 'Complete first-time setup.');
    const bucket = 'login:' + ip;
    if (await isRateLimited(db, bucket)) throw new HttpError(429, 'Too many attempts. Wait 15 minutes.');
    if (!(await verifySecret(String(body.password || ''), adminHash))) {
      await recordFailure(db, bucket);
      throw new HttpError(403, 'Password is incorrect.');
    }
    await clearFailures(db, bucket);
    if (body.device === 'board') {
      // Sign this touchscreen in as a board device; do not leave an admin session on it.
      const token = await createSession(db, 'board', 'Signed in with admin password');
      return json({ ok: true, next: '/' }, 200, [sessionCookie(request, 'board', token)]);
    }
    const token = await createSession(db, 'admin');
    return json({ ok: true, next: '/admin' }, 200, [sessionCookie(request, 'admin', token)]);
  }

  if (path === '/api/auth/pair') {
    const bucket = 'pair:' + ip;
    if (await isRateLimited(db, bucket)) throw new HttpError(429, 'Too many attempts. Wait 15 minutes.');
    const code = String(body.code || '').replace(/\D/g, '');
    const row = code.length === 6
      ? await db.prepare('SELECT * FROM pair_codes WHERE code_hash = ? AND expires_at > ?').bind(await sha256(code), nowIso()).first()
      : null;
    if (!row) {
      await recordFailure(db, bucket);
      throw new HttpError(403, 'That pairing code is not valid. Create a new one in admin.');
    }
    await db.prepare('DELETE FROM pair_codes WHERE code_hash = ?').bind(row.code_hash).run();
    await clearFailures(db, bucket);
    const token = await createSession(db, 'board', String(body.label || 'Paired board').slice(0, 40));
    return json({ ok: true, next: '/' }, 200, [sessionCookie(request, 'board', token)]);
  }

  // Optional: sign a board in with the board PIN instead of a pairing code. Off unless the
  // owner turns it on in admin. Wrong PINs are limited per device and across the whole site.
  if (path === '/api/auth/pin-signin') {
    const settings = await getSettings(db);
    if (!pinHash || !settings.board?.pinSignIn) throw new HttpError(403, 'PIN sign-in is off. Pair this board with a code from admin.');
    const bucket = 'pinsignin:' + ip;
    const site = { max: 20, window: 3600 * 1000 };
    if (await isRateLimited(db, bucket) || await isRateLimited(db, 'pinsignin:all', site)) {
      throw new HttpError(429, 'Too many wrong PINs. Wait a while, or pair with a code from admin.');
    }
    if (!(await verifySecret(String(body.pin || ''), pinHash))) {
      await recordFailure(db, bucket);
      await recordFailure(db, 'pinsignin:all');
      throw new HttpError(403, 'PIN is incorrect.');
    }
    await clearFailures(db, bucket);
    const token = await createSession(db, 'board', 'Signed in with board PIN');
    return json({ ok: true, next: '/' }, 200, [sessionCookie(request, 'board', token)]);
  }

  if (path === '/api/auth/unlock') {
    if (!sessions.board) throw new HttpError(401, 'This board is not paired.');
    if (!pinHash) return json({ ok: true });
    const bucket = 'pin:' + ip;
    if (await isRateLimited(db, bucket)) throw new HttpError(429, 'Too many attempts. Wait 15 minutes.');
    if (!(await verifySecret(String(body.pin || ''), pinHash))) {
      await recordFailure(db, bucket);
      throw new HttpError(403, 'PIN is incorrect.');
    }
    await clearFailures(db, bucket);
    await db.prepare('UPDATE auth_sessions SET locked = 0 WHERE token_hash = ?').bind(sessions.board.token_hash).run();
    return json({ ok: true });
  }

  if (path === '/api/auth/lock') {
    if (sessions.board && pinHash) {
      await db.prepare('UPDATE auth_sessions SET locked = 1 WHERE token_hash = ?').bind(sessions.board.token_hash).run();
    }
    return json({ ok: true, locked: !!pinHash });
  }

  if (path === '/api/auth/logout') {
    const kind = body.kind === 'board' ? 'board' : 'admin';
    await destroySession(db, sessions[kind]);
    return json({ ok: true }, 200, [sessionCookie(request, kind, null)]);
  }
  throw new HttpError(404, 'Not found.');
}

async function api(request, env, url) {
  const db = env.DB;
  if (request.method !== 'GET' && request.method !== 'HEAD' && !sameOrigin(request)) {
    throw new HttpError(403, 'Cross-site request refused.');
  }
  const sessions = await loadSessions(db, request);
  if (url.pathname.startsWith('/api/auth/')) return authApi(request, env, url, sessions);

  if (url.pathname.startsWith('/api/admin/')) {
    if (!sessions.admin) throw new HttpError(401, 'Admin sign-in required.');
    return json(await handleAdmin(request, env, url, sessions.admin));
  }

  const pinHash = await getMeta(db, 'pin_hash');
  const locked = !!(sessions.board && pinHash && sessions.board.locked);
  if (url.pathname === '/api/version') {
    if (!sessions.admin && !sessions.board) throw new HttpError(401, 'Sign in or pair this board.');
    return json({ version: await getVersion(db), locked: !sessions.admin && locked, pinEnabled: !!pinHash });
  }
  if (!sessions.admin && !sessions.board) throw new HttpError(401, 'Sign in or pair this board.');
  if (!sessions.admin && locked) throw new HttpError(423, 'Board is locked. Enter the PIN.');
  return json(await handleBoard(request, env, url, { admin: sessions.admin, board: sessions.board }));
}

async function pages(request, env, url) {
  const path = url.pathname;
  const htmlHeaders = { 'Cache-Control': 'no-store' };
  if (PUBLIC_PATHS.has(path)) return withHeaders(await env.ASSETS.fetch(request), path === '/login' ? htmlHeaders : {});
  if (path === '/login.html') return redirect('/login');
  // Board link: a secret, revocable URL from admin that signs a board in. Bookmark it on the
  // TV so a browser that forgets its cookies on power-off gets back in with one tap.
  const link = path.match(/^\/b\/([0-9a-f]{64})$/);
  if (link || path.startsWith('/b/')) {
    const db = env.DB;
    const sessions = await loadSessions(db, request);
    if (sessions.board || sessions.admin) return redirect('/');
    const bucket = 'link:' + clientIp(request);
    const stored = await getMeta(db, 'board_key_hash');
    if (await isRateLimited(db, bucket)) return redirect('/login?link=limited');
    if (!link || !stored || (await sha256(link[1])) !== stored) {
      await recordFailure(db, bucket);
      return redirect('/login?link=invalid');
    }
    await db.prepare('DELETE FROM auth_sessions WHERE expires_at < ?').bind(nowIso()).run();
    const token = await createSession(db, 'board', 'Board link');
    const res = redirect('/');
    res.headers.append('Set-Cookie', sessionCookie(request, 'board', token));
    return res;
  }
  const sessions = await loadSessions(env.DB, request);
  const adminHash = await getMeta(env.DB, 'admin_hash');
  if (!adminHash) return redirect('/login');
  if (path === '/admin' || path === '/admin.html' || path === '/admin/') {
    if (!sessions.admin) return redirect('/login?mode=admin');
    return withHeaders(await env.ASSETS.fetch(new Request(new URL('/admin', url), request)), htmlHeaders);
  }
  if (!sessions.admin && !sessions.board) {
    return path === '/' || path === '/index.html' ? redirect('/login') : withHeaders(new Response('Not found', { status: 404 }));
  }
  const res = await env.ASSETS.fetch(request);
  return withHeaders(res, path === '/' ? htmlHeaders : { 'Cache-Control': 'private, max-age=60' });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) return await api(request, env, url);
      return await pages(request, env, url);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message, ...(err.extra || {}) }, err.status);
      if (err instanceof PlanError) return json({ error: err.message }, 400);
      console.error(err);
      return json({ error: 'Something went wrong. Try again.' }, 500);
    }
  },
};
