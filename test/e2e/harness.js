// Starts `wrangler dev` (workerd + local D1) on a fresh, isolated database with migrations
// and sample data applied, and gives tests cookie-aware HTTP clients.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SETUP_TOKEN = 'test-setup-token';
export const ADMIN_PASSWORD = 'correct horse battery staple';
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', NO_COLOR: '1' };
const wrangler = (args) => execFileSync('npx', ['wrangler', ...args], { cwd: ROOT, env, stdio: 'pipe' });

export async function startServer({ seed = true, persistDir } = {}) {
  const dir = persistDir || mkdtempSync(join(tmpdir(), 'wk-d1-'));
  if (!persistDir) {
    wrangler(['d1', 'migrations', 'apply', 'warrior-kid-db', '--local', '--persist-to', dir]);
    if (seed) wrangler(['d1', 'execute', 'warrior-kid-db', '--local', '--persist-to', dir, '--file=seed/sample-data.sql']);
  }
  const port = 8800 + Math.floor(Math.random() * 800);
  const proc = spawn('npx', ['wrangler', 'dev', '--port', String(port), '--persist-to', dir, '--var', `SETUP_TOKEN:${SETUP_TOKEN}`, '--show-interactive-dev-session=false'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  let log = '';
  proc.stdout.on('data', (d) => { log += d; });
  proc.stderr.on('data', (d) => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(base + '/api/auth/status'); if (r.ok) break; } catch { /* starting */ }
    if (proc.exitCode !== null) throw new Error('wrangler dev exited:\n' + log);
    await new Promise((r) => setTimeout(r, 500));
  }
  return {
    base, dir, log: () => log,
    async stop({ keep = false } = {}) {
      // npx does not forward signals to workerd; stop the whole process group.
      const exited = new Promise((r) => { if (proc.exitCode !== null) r(); else proc.once('exit', r); });
      try { process.kill(-proc.pid, 'SIGTERM'); } catch { /* already gone */ }
      await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
      try { process.kill(-proc.pid, 'SIGKILL'); } catch { /* already gone */ }
      await new Promise((r) => setTimeout(r, 300));
      if (!keep) rmSync(dir, { recursive: true, force: true });
    },
  };
}

// Minimal cookie-jar client. Sends a same-origin Origin header on writes.
export function client(base) {
  const jar = new Map();
  const c = async (path, { method = 'GET', body, origin = base, raw = false } = {}) => {
    const headers = { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (method !== 'GET') headers.Origin = origin;
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    for (const sc of res.headers.getSetCookie()) {
      const [pair, ...attrs] = sc.split(';');
      const [k, v] = pair.split('=');
      if (attrs.some((a) => a.trim() === 'Max-Age=0')) jar.delete(k.trim()); else jar.set(k.trim(), v.trim());
    }
    if (raw) return res;
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  };
  c.jar = jar;
  return c;
}

export async function setupAdmin(base) {
  const admin = client(base);
  const r = await admin('/api/auth/setup', { method: 'POST', body: { setupToken: SETUP_TOKEN, password: ADMIN_PASSWORD, timezone: 'America/Denver' } });
  if (r.status !== 200) throw new Error('setup failed ' + JSON.stringify(r));
  return admin;
}

export async function pairBoard(base, admin) {
  const { data } = await admin('/api/admin/pair', { method: 'POST', body: {} });
  const board = client(base);
  const r = await board('/api/auth/pair', { method: 'POST', body: { code: data.code } });
  if (r.status !== 200) throw new Error('pair failed ' + JSON.stringify(r));
  return board;
}
