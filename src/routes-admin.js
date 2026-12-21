// Privileged admin API. Every route here requires a signed-in admin session.
import { parseValue, UNITS } from '../public/js/units.js';
import { hashSecret, verifySecret, sha256 } from './auth.js';
import {
  HttpError, nowIso, newId, bumpVersion, getSettings, putSetting, tzOf, getMeta, setMeta, deleteMeta,
  getMetric, metricView, recomputePair, localDate,
} from './store.js';

const text = (v, max = 80) => String(v ?? '').trim().slice(0, max);

async function overview(db) {
  const [people, metrics, assignments, targets, baselines, counts, templates, settings, pinHash, boards] = await Promise.all([
    db.prepare('SELECT * FROM people ORDER BY kind, archived, position, name').all(),
    db.prepare('SELECT * FROM metrics ORDER BY library DESC, sort, name').all(),
    db.prepare('SELECT * FROM assignments').all(),
    db.prepare('SELECT * FROM targets WHERE ended_at IS NULL').all(),
    db.prepare("SELECT * FROM results WHERE source = 'baseline' AND deleted_at IS NULL").all(),
    db.prepare("SELECT person_id, metric_id, COUNT(*) AS n FROM results WHERE source = 'entry' AND deleted_at IS NULL GROUP BY person_id, metric_id").all(),
    db.prepare('SELECT * FROM workout_templates WHERE archived = 0 ORDER BY name').all(),
    getSettings(db),
    getMeta(db, 'pin_hash'),
    db.prepare("SELECT label, created_at, last_seen, locked FROM auth_sessions WHERE kind = 'board' AND expires_at > ? ORDER BY last_seen DESC").bind(nowIso()).all(),
  ]);
  const key = (p, m) => p + '|' + m;
  const t = new Map(targets.results.map((x) => [key(x.person_id, x.metric_id), x.value]));
  const b = new Map(baselines.results.map((x) => [key(x.person_id, x.metric_id), x.value]));
  const n = new Map(counts.results.map((x) => [key(x.person_id, x.metric_id), x.n]));
  return {
    people: people.results.map((p) => ({ id: p.id, name: p.name, kind: p.kind, position: p.position, role: p.role_label, archived: !!p.archived, habits: p.habits ? JSON.parse(p.habits) : null })),
    metrics: metrics.results.map((m) => ({ ...metricView(m), ownerPersonId: m.owner_person_id })),
    cells: assignments.results.map((a) => ({
      personId: a.person_id, metricId: a.metric_id, status: a.status, featured: !!a.featured, position: a.position,
      target: t.get(key(a.person_id, a.metric_id)) ?? null, baseline: b.get(key(a.person_id, a.metric_id)) ?? null,
      entries: n.get(key(a.person_id, a.metric_id)) || 0,
    })),
    templates: templates.results.map((x) => ({ id: x.id, personId: x.person_id, name: x.name, exercises: JSON.parse(x.exercises), updatedAt: x.updated_at })),
    settings,
    pinEnabled: !!pinHash,
    boards: boards.results,
  };
}

async function savePerson(db, id, body) {
  const now = nowIso();
  const habits = Array.isArray(body.habits) ? body.habits.map((h) => text(h, 20)).filter(Boolean).slice(0, 6) : null;
  if (!id) {
    const name = text(body.name, 50);
    if (!name) throw new HttpError(400, 'Enter a name.');
    const kind = body.kind === 'friend' ? 'friend' : 'family';
    const pos = await db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM people WHERE kind = ?').bind(kind).first();
    const pid = newId('p');
    await db.batch([
      db.prepare('INSERT INTO people (id, name, kind, position, role_label, habits, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(pid, name, kind, pos.p, text(body.role, 30), habits ? JSON.stringify(habits) : null, now),
      bumpVersion(db),
    ]);
    return { ok: true, id: pid };
  }
  const p = await db.prepare('SELECT * FROM people WHERE id = ?').bind(id).first();
  if (!p) throw new HttpError(404, 'Person not found.');
  const name = body.name !== undefined ? text(body.name, 50) : p.name;
  if (!name) throw new HttpError(400, 'Enter a name.');
  await db.batch([
    db.prepare('UPDATE people SET name = ?, role_label = ?, archived = ?, habits = ? WHERE id = ?').bind(
      name, body.role !== undefined ? text(body.role, 30) : p.role_label,
      body.archived !== undefined ? (body.archived ? 1 : 0) : p.archived,
      body.habits !== undefined ? (habits && habits.length ? JSON.stringify(habits) : null) : p.habits, id),
    bumpVersion(db),
  ]);
  return { ok: true };
}

async function reorder(db, ids) {
  if (!Array.isArray(ids)) throw new HttpError(400, 'Send an ordered list.');
  await db.batch([...ids.map((id, i) => db.prepare("UPDATE people SET position = ? WHERE id = ? AND kind = 'family'").bind(i, id)), bumpVersion(db)]);
  return { ok: true };
}

async function addMetric(db, body) {
  const name = text(body.name, 60);
  if (!name) throw new HttpError(400, 'Name the exercise.');
  if (!UNITS.includes(body.unit)) throw new HttpError(400, 'Choose units.');
  const aggregation = body.unit === 'checkin' ? 'day_count' : body.aggregation === 'month_sum' ? 'month_sum' : 'best';
  const id = newId('m');
  await db.batch([
    db.prepare('INSERT INTO metrics (id, name, rule, unit, direction, aggregation, library, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, 200, ?)')
      .bind(id, name, text(body.rule, 120) || 'Personal goal', body.unit, body.direction === 'lower' && body.unit !== 'checkin' ? 'lower' : 'higher', aggregation, nowIso()),
    bumpVersion(db),
  ]);
  return { ok: true, id };
}

// Explicit bulk save of the assignment grid. Past results are never removed.
async function bulkAssign(db, body) {
  const settings = await getSettings(db);
  const tz = tzOf(settings);
  const changes = Array.isArray(body.changes) ? body.changes : [];
  const featured = body.featured && typeof body.featured === 'object' ? body.featured : {};
  const now = nowIso();
  const stmts = [];
  const errors = [];
  const badCells = [];
  const touched = new Set();
  const [assignRows, targetRows, baselineRows, entryRows, metricRows, peopleRows] = await Promise.all([
    db.prepare('SELECT * FROM assignments').all(),
    db.prepare('SELECT * FROM targets WHERE ended_at IS NULL').all(),
    db.prepare("SELECT * FROM results WHERE source = 'baseline'").all(),
    db.prepare("SELECT person_id, metric_id, COUNT(*) AS n FROM results WHERE source = 'entry' AND deleted_at IS NULL GROUP BY person_id, metric_id").all(),
    db.prepare('SELECT * FROM metrics').all(),
    db.prepare('SELECT * FROM people').all(),
  ]);
  const key = (p, m) => p + '|' + m;
  const assignments = new Map(assignRows.results.map((a) => [key(a.person_id, a.metric_id), a]));
  const active = new Map(targetRows.results.map((t) => [key(t.person_id, t.metric_id), t]));
  const baselines = new Map(baselineRows.results.map((r) => [key(r.person_id, r.metric_id), r]));
  const entries = new Map(entryRows.results.map((r) => [key(r.person_id, r.metric_id), r.n]));
  const metrics = new Map(metricRows.results.map((m) => [m.id, m]));
  const people = new Map(peopleRows.results.map((p) => [p.id, p]));
  const nextPos = new Map();
  for (const a of assignRows.results) nextPos.set(a.person_id, Math.max(nextPos.get(a.person_id) ?? -1, a.position));

  for (const c of changes) {
    const person = people.get(c.personId), metric = metrics.get(c.metricId);
    if (!person || !metric) { errors.push('Unknown person or exercise.'); continue; }
    const label = `${person.name} · ${metric.name}`;
    const k = key(person.id, metric.id);
    const a = assignments.get(k);
    const hasValue = (v) => v !== undefined && v !== null && !['', '0', '0:00'].includes(String(v).trim());
    const wantsAssigned = c.assigned === true || (c.assigned !== false && (hasValue(c.target) || hasValue(c.baseline)));
    if (wantsAssigned && (!a || a.status !== 'active')) {
      if (a) stmts.push(db.prepare("UPDATE assignments SET status = 'active', retired_at = NULL WHERE id = ?").bind(a.id));
      else {
        const pos = (nextPos.get(person.id) ?? -1) + 1;
        nextPos.set(person.id, pos);
        stmts.push(db.prepare("INSERT INTO assignments (id, person_id, metric_id, position, featured, status, assigned_at) VALUES (?, ?, ?, ?, 0, 'active', ?)")
          .bind(newId('a'), person.id, metric.id, pos, now));
      }
    } else if (c.assigned === false && a?.status === 'active') {
      stmts.push(db.prepare("UPDATE assignments SET status = 'retired', retired_at = ?, featured = 0 WHERE id = ?").bind(now, a.id));
    }
    if (c.target !== undefined && c.target !== null && String(c.target).trim() !== '') {
      const parsed = metric.unit === 'checkin' ? parseValue('reps', c.target) : parseValue(metric.unit, c.target);
      if (!parsed.ok) { errors.push(`${label}: ${parsed.error}`); badCells.push(k); continue; }
      const cur = active.get(k);
      if (!cur || cur.value !== parsed.value) {
        if (cur) stmts.push(db.prepare('UPDATE targets SET ended_at = ? WHERE id = ?').bind(now, cur.id));
        stmts.push(db.prepare('INSERT INTO targets (id, person_id, metric_id, value, effective_at, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .bind(newId('t'), person.id, metric.id, parsed.value, now, now));
        touched.add(k);
      }
    }
    if (c.baseline !== undefined && c.baseline !== null && metric.unit !== 'checkin') {
      const raw = String(c.baseline).trim();
      const existing = baselines.get(k);
      if (raw === '' || raw === '0' || raw === '0:00') {
        if (existing && !existing.deleted_at) stmts.push(db.prepare('UPDATE results SET deleted_at = ? WHERE id = ?').bind(now, existing.id));
      } else {
        const parsed = parseValue(metric.unit, raw, { allowZero: true });
        if (!parsed.ok) { errors.push(`${label} baseline: ${parsed.error}`); badCells.push(k); continue; }
        if (existing && !existing.deleted_at && existing.value === parsed.value) continue;
        if ((entries.get(k) || 0) > 0 && !existing) {
          errors.push(`${label}: already has logged results, so a starting baseline was not added.`);
          badCells.push(k);
          continue;
        }
        if (existing) stmts.push(db.prepare('UPDATE results SET value = ?, deleted_at = NULL, updated_at = ? WHERE id = ?').bind(parsed.value, now, existing.id));
        else stmts.push(db.prepare("INSERT INTO results (id, submission_id, person_id, metric_id, value, source, performed_at, saved_at) VALUES (?, ?, ?, ?, ?, 'baseline', ?, ?)")
          .bind(newId('r'), newId('baseline'), person.id, metric.id, parsed.value, now, now));
        touched.add(k);
      }
    }
  }
  if (errors.length) throw new HttpError(400, 'Nothing was saved. Fix these and try again.', { errors, cells: badCells });
  for (const [personId, metricId] of Object.entries(featured)) {
    if (!people.has(personId) || !metrics.has(metricId)) continue;
    stmts.push(db.prepare('UPDATE assignments SET featured = CASE WHEN metric_id = ? THEN 1 ELSE 0 END WHERE person_id = ?').bind(metricId, personId));
  }
  if (Array.isArray(body.order)) {
    for (const o of body.order) {
      (o.metricIds || []).forEach((metricId, i) =>
        stmts.push(db.prepare('UPDATE assignments SET position = ? WHERE person_id = ? AND metric_id = ?').bind(i, o.personId, metricId)));
    }
  }
  if (stmts.length) await db.batch([...stmts, bumpVersion(db)]);
  // Completion state can change when a target or baseline changes.
  const follow = [];
  for (const k of touched) {
    const [p, m] = k.split('|');
    follow.push(...(await recomputePair(db, p, m, tz)));
  }
  if (follow.length) await db.batch([...follow, bumpVersion(db)]);
  return { ok: true, applied: stmts.length };
}

function cleanExercises(list) {
  if (!Array.isArray(list) || !list.length) throw new HttpError(400, 'Add at least one exercise.');
  return list.slice(0, 20).map((e, i) => {
    const exercise = text(e.exercise, 60);
    const sets = Number(e.sets), reps = Number(e.reps);
    const load = e.load === '' || e.load === null || e.load === undefined ? null : Number(e.load);
    if (!exercise) throw new HttpError(400, `Exercise ${i + 1}: enter a name.`);
    if (!Number.isInteger(sets) || sets < 1 || sets > 20) throw new HttpError(400, `${exercise}: sets must be 1–20.`);
    if (!Number.isInteger(reps) || reps < 1 || reps > 1000) throw new HttpError(400, `${exercise}: reps must be a whole number.`);
    if (load !== null && (!Number.isFinite(load) || load < 0 || load > 5000)) throw new HttpError(400, `${exercise}: enter a valid load.`);
    // Rest after each set, for training mode: m:ss or digits (130 = 1:30); blank uses the default.
    let rest = null;
    if (e.rest !== undefined && e.rest !== null && String(e.rest).trim() !== '') {
      const parsed = typeof e.rest === 'number' ? { ok: Number.isInteger(e.rest) && e.rest >= 0, value: e.rest } : parseValue('seconds', String(e.rest), { allowZero: true });
      if (!parsed.ok || parsed.value > 1200) throw new HttpError(400, `${exercise}: rest must be a time such as 1:30 (up to 20:00).`);
      rest = parsed.value;
    }
    return { exercise, sets, reps, load, unit: text(e.unit, 10) || 'lb', rest };
  });
}

async function saveTemplate(db, id, body) {
  const now = nowIso();
  const name = text(body.name, 60);
  if (!name) throw new HttpError(400, 'Name the workout.');
  const exercises = JSON.stringify(cleanExercises(body.exercises));
  if (!id) {
    const person = await db.prepare('SELECT id FROM people WHERE id = ?').bind(body.personId).first();
    if (!person) throw new HttpError(404, 'Person not found.');
    const tid = newId('wt');
    await db.batch([
      db.prepare('INSERT INTO workout_templates (id, person_id, name, exercises, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').bind(tid, person.id, name, exercises, now, now),
      bumpVersion(db),
    ]);
    return { ok: true, id: tid };
  }
  await db.batch([
    db.prepare('UPDATE workout_templates SET name = ?, exercises = ?, updated_at = ? WHERE id = ?').bind(name, exercises, now, id),
    bumpVersion(db),
  ]);
  return { ok: true, id };
}

const isHttps = (u) => { try { return new URL(u).protocol === 'https:'; } catch { return false; } };

async function saveSettings(db, body) {
  const current = await getSettings(db);
  const stmts = [];
  if (body.board) {
    const b = { ...current.board };
    if (body.board.name !== undefined) b.name = text(body.board.name, 40) || 'Warrior Kid Way';
    if (body.board.family !== undefined) b.family = text(body.board.family, 40);
    if (body.board.timezone !== undefined) {
      try { new Intl.DateTimeFormat('en-US', { timeZone: body.board.timezone }); b.timezone = body.board.timezone; }
      catch { throw new HttpError(400, 'Unknown time zone.'); }
    }
    if (['light', 'dark'].includes(body.board.theme)) b.theme = body.board.theme;
    if (['overview', 'all'].includes(body.board.view)) b.view = body.board.view;
    if (body.board.accent !== undefined) {
      if (!/^#[0-9a-fA-F]{6}$/.test(body.board.accent)) throw new HttpError(400, 'Accent must be a hex color such as #CAFF45.');
      b.accent = body.board.accent;
    }
    if (body.board.sleepMinutes !== undefined) b.sleepMinutes = Math.max(0, Math.min(240, Number(body.board.sleepMinutes) || 0));
    if (body.board.lockOnSleep !== undefined) b.lockOnSleep = !!body.board.lockOnSleep;
    if (body.board.sampleData !== undefined) b.sampleData = !!body.board.sampleData;
    stmts.push(putSetting(db, 'board', b));
  }
  if (body.ourWay) {
    if (!Array.isArray(body.ourWay) || body.ourWay.length !== 6) throw new HttpError(400, 'Our Way has six values.');
    stmts.push(putSetting(db, 'ourWay', body.ourWay.map((v) => ({ title: text(v.title, 30), text: text(v.text, 80) }))));
  }
  if (body.habits) {
    const habits = body.habits.map((h) => text(h, 20)).filter(Boolean).slice(0, 6);
    if (!habits.length) throw new HttpError(400, 'Keep at least one daily habit.');
    stmts.push(putSetting(db, 'habits', habits));
  }
  if (body.mission) {
    const m = body.mission;
    if (m.metricId) await getMetric(db, m.metricId);
    const target = Number(m.target);
    if (!Number.isInteger(target) || target <= 0) throw new HttpError(400, 'Mission target must be a whole number.');
    stmts.push(putSetting(db, 'mission', { title: text(m.title, 40), tagline: text(m.tagline, 60), metricId: m.metricId, period: m.period === 'month' ? 'month' : 'week', target }));
  }
  if (body.adventures) {
    const list = body.adventures.slice(0, 20).map((a) => ({ name: text(a.name, 40), date: /^\d{4}-\d{2}-\d{2}$/.test(a.date) ? a.date : '', note: text(a.note, 80) }))
      .filter((a) => a.name);
    stmts.push(putSetting(db, 'adventures', list));
  }
  if (body.apps) {
    const apps = body.apps.slice(0, 6).map((a) => {
      const url = text(a.url, 500);
      if (url && !isHttps(url)) throw new HttpError(400, `${a.label || 'App'}: use an https:// address.`);
      return { key: text(a.key, 20) || newId('app'), label: text(a.label, 30) || 'App', url, mode: a.mode === 'panel' ? 'panel' : 'tab' };
    });
    stmts.push(putSetting(db, 'apps', apps));
  }
  if (stmts.length) await db.batch([...stmts, bumpVersion(db)]);
  return { ok: true };
}

async function setPin(db, body) {
  if (body.pin === null || body.pin === '') {
    await db.batch([deleteMeta(db, 'pin_hash'), db.prepare("UPDATE auth_sessions SET locked = 0 WHERE kind = 'board'"), bumpVersion(db)]);
    return { ok: true, pinEnabled: false };
  }
  if (!/^\d{4,8}$/.test(String(body.pin))) throw new HttpError(400, 'The board PIN is 4 to 8 digits.');
  await db.batch([setMeta(db, 'pin_hash', await hashSecret(String(body.pin))), db.prepare("UPDATE auth_sessions SET locked = 1 WHERE kind = 'board'"), bumpVersion(db)]);
  return { ok: true, pinEnabled: true };
}

async function changePassword(db, body, session) {
  if (!(await verifySecret(String(body.current || ''), await getMeta(db, 'admin_hash')))) throw new HttpError(403, 'Current password is incorrect.');
  if (String(body.password || '').length < 10) throw new HttpError(400, 'Use at least 10 characters.');
  await db.batch([
    setMeta(db, 'admin_hash', await hashSecret(String(body.password))),
    db.prepare("DELETE FROM auth_sessions WHERE kind = 'admin' AND token_hash != ?").bind(session.token_hash),
  ]);
  return { ok: true };
}

async function pairCode(db) {
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
  await db.batch([
    db.prepare('DELETE FROM pair_codes WHERE expires_at < ?').bind(nowIso()),
    db.prepare('INSERT INTO pair_codes (code_hash, expires_at) VALUES (?, ?)').bind(await sha256(code), new Date(Date.now() + 10 * 60000).toISOString()),
  ]);
  return { code, expiresInMinutes: 10 };
}

async function resultsFor(db, personId) {
  const settings = await getSettings(db);
  const tz = tzOf(settings);
  const { results } = await db.prepare(
    'SELECT r.*, m.name AS metric, m.unit FROM results r JOIN metrics m ON m.id = r.metric_id WHERE r.person_id = ? ORDER BY r.performed_at DESC LIMIT 300',
  ).bind(personId).all();
  const sessions = await db.prepare('SELECT * FROM workout_sessions WHERE person_id = ? ORDER BY performed_at DESC LIMIT 50').bind(personId).all();
  return {
    results: results.map((r) => ({ id: r.id, metricId: r.metric_id, metric: r.metric, unit: r.unit, value: r.value, source: r.source, day: localDate(r.performed_at, tz), performedAt: r.performed_at, deleted: !!r.deleted_at })),
    workouts: sessions.results.map((s) => ({ id: s.id, name: s.name, day: localDate(s.performed_at, tz), sets: JSON.parse(s.sets), deleted: !!s.deleted_at })),
  };
}

// ---------- Backup and restore ----------
export const BACKUP_TABLES = {
  settings: ['key', 'value'],
  people: ['id', 'name', 'kind', 'position', 'role_label', 'habits', 'archived', 'created_at'],
  metrics: ['id', 'name', 'rule', 'unit', 'direction', 'aggregation', 'library', 'owner_person_id', 'sort', 'created_at'],
  assignments: ['id', 'person_id', 'metric_id', 'position', 'featured', 'status', 'assigned_at', 'retired_at'],
  targets: ['id', 'person_id', 'metric_id', 'value', 'effective_at', 'ended_at', 'completed_at', 'completed_result_id', 'created_at'],
  results: ['id', 'submission_id', 'person_id', 'metric_id', 'value', 'source', 'performed_at', 'saved_at', 'updated_at', 'deleted_at'],
  habit_checks: ['person_id', 'day', 'habit'],
  workout_templates: ['id', 'person_id', 'name', 'exercises', 'archived', 'created_at', 'updated_at'],
  workout_sessions: ['id', 'submission_id', 'person_id', 'template_id', 'name', 'sets', 'performed_at', 'saved_at', 'deleted_at'],
};
const INSERT_ORDER = Object.keys(BACKUP_TABLES);

async function backup(db) {
  const tables = {};
  for (const [name, cols] of Object.entries(BACKUP_TABLES)) {
    tables[name] = (await db.prepare(`SELECT ${cols.join(', ')} FROM ${name}`).all()).results;
  }
  return { app: 'warrior-kid-way', format: 1, exportedAt: nowIso(), tables };
}

function validateBackup(data) {
  if (!data || data.app !== 'warrior-kid-way' || data.format !== 1 || typeof data.tables !== 'object') {
    throw new HttpError(400, 'This file is not a Warrior Kid Way backup.');
  }
  for (const name of INSERT_ORDER) {
    if (!Array.isArray(data.tables[name])) throw new HttpError(400, `Backup is missing ${name}.`);
  }
  if (!data.tables.people.length) throw new HttpError(400, 'Backup has no people.');
}

async function restorePreview(db, data) {
  validateBackup(data);
  const counts = {};
  for (const name of INSERT_ORDER) {
    const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${name}`).first();
    counts[name] = { current: row.n, incoming: data.tables[name].length };
  }
  return { exportedAt: data.exportedAt, counts, keeps: ['Admin password', 'Board PIN', 'Paired boards'] };
}

async function restore(db, data) {
  validateBackup(data);
  const stmts = [db.prepare('PRAGMA defer_foreign_keys = true')];
  for (const name of [...INSERT_ORDER].reverse()) stmts.push(db.prepare(`DELETE FROM ${name}`));
  for (const name of INSERT_ORDER) {
    const cols = BACKUP_TABLES[name];
    const perStmt = Math.max(1, Math.floor(90 / cols.length));
    const rows = data.tables[name];
    for (let i = 0; i < rows.length; i += perStmt) {
      const chunk = rows.slice(i, i + perStmt);
      const sql = `INSERT INTO ${name} (${cols.join(', ')}) VALUES ${chunk.map(() => `(${cols.map(() => '?').join(', ')})`).join(', ')}`;
      stmts.push(db.prepare(sql).bind(...chunk.flatMap((r) => cols.map((c) => (r[c] === undefined ? null : r[c])))));
    }
  }
  stmts.push(bumpVersion(db));
  await db.batch(stmts);
  return { ok: true };
}

export async function handleAdmin(request, env, url, session) {
  const db = env.DB;
  const path = url.pathname.replace(/^\/api\/admin/, '');
  const method = request.method;
  const body = method === 'GET' || method === 'DELETE' ? {} : await request.json().catch(() => ({}));
  let m;
  if (path === '/overview' && method === 'GET') return overview(db);
  if (path === '/people' && method === 'POST') return savePerson(db, null, body);
  if ((m = path.match(/^\/people\/([\w-]+)$/)) && method === 'PATCH') return savePerson(db, m[1], body);
  if (path === '/people/reorder' && method === 'POST') return reorder(db, body.ids);
  if (path === '/metrics' && method === 'POST') return addMetric(db, body);
  if (path === '/assignments/bulk' && method === 'POST') return bulkAssign(db, body);
  if (path === '/templates' && method === 'POST') return saveTemplate(db, null, body);
  if ((m = path.match(/^\/templates\/([\w-]+)$/))) {
    if (method === 'PUT') return saveTemplate(db, m[1], body);
    if (method === 'DELETE') {
      await db.batch([db.prepare('UPDATE workout_templates SET archived = 1 WHERE id = ?').bind(m[1]), bumpVersion(db)]);
      return { ok: true };
    }
  }
  if (path === '/settings' && method === 'PUT') return saveSettings(db, body);
  if (path === '/pin' && method === 'POST') return setPin(db, body);
  if (path === '/password' && method === 'POST') return changePassword(db, body, session);
  if (path === '/pair' && method === 'POST') return pairCode(db);
  if (path === '/boards/revoke' && method === 'POST') {
    await db.prepare("DELETE FROM auth_sessions WHERE kind = 'board'").run();
    return { ok: true };
  }
  if (path === '/results' && method === 'GET') return resultsFor(db, url.searchParams.get('personId'));
  if (path === '/backup' && method === 'GET') return backup(db);
  if (path === '/restore/preview' && method === 'POST') return restorePreview(db, body.backup);
  if (path === '/restore' && method === 'POST') {
    if (body.confirm !== 'REPLACE') throw new HttpError(400, 'Type REPLACE to confirm the restore.');
    return restore(db, body.backup);
  }
  throw new HttpError(404, 'Not found.');
}
