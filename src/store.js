// D1 access and derived state. All writes bump meta.version so boards refresh.
import { goalSummary, localDate, weekStart, monthOf, recomputeCompletions, scopeLabel, daysBetween, addDays } from './logic.js';
import { UNIT_LABEL } from '../public/js/units.js';

export const nowIso = () => new Date().toISOString();
export const newId = (prefix) => `${prefix}-${crypto.randomUUID()}`;

export class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}

export const bumpVersion = (db) =>
  db.prepare("UPDATE meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = 'version'");

export async function getVersion(db) {
  const row = await db.prepare("SELECT value FROM meta WHERE key = 'version'").first();
  return Number(row?.value || 0);
}

export async function getMeta(db, key) {
  const row = await db.prepare('SELECT value FROM meta WHERE key = ?').bind(key).first();
  return row ? row.value : null;
}
export const setMeta = (db, key, value) =>
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, value);
export const deleteMeta = (db, key) => db.prepare('DELETE FROM meta WHERE key = ?').bind(key);

export async function getSettings(db) {
  const { results } = await db.prepare('SELECT key, value FROM settings').all();
  const out = {};
  for (const r of results) out[r.key] = JSON.parse(r.value);
  return out;
}
export const putSetting = (db, key, value) =>
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .bind(key, JSON.stringify(value));

export async function getPerson(db, id, { allowArchived = false } = {}) {
  const p = await db.prepare('SELECT * FROM people WHERE id = ?').bind(id).first();
  if (!p || (p.archived && !allowArchived)) throw new HttpError(404, 'Person not found.');
  return p;
}

export async function getMetric(db, id) {
  const m = await db.prepare('SELECT * FROM metrics WHERE id = ?').bind(id).first();
  if (!m) throw new HttpError(404, 'Exercise not found.');
  return m;
}

export const metricView = (m) => ({
  id: m.id, name: m.name, rule: m.rule, unit: m.unit, unitLabel: UNIT_LABEL[m.unit],
  direction: m.direction, aggregation: m.aggregation, library: !!m.library, scope: scopeLabel(m),
});

export async function pairData(db, personId, metricId) {
  const [targets, results] = await Promise.all([
    db.prepare('SELECT * FROM targets WHERE person_id = ? AND metric_id = ? ORDER BY effective_at, created_at').bind(personId, metricId).all(),
    db.prepare('SELECT * FROM results WHERE person_id = ? AND metric_id = ? ORDER BY performed_at, saved_at').bind(personId, metricId).all(),
  ]);
  return { targets: targets.results, results: results.results };
}

// Statements that bring every target's completion in line with the given result set.
export function completionUpdates(db, metric, targets, results, tz) {
  const computed = recomputeCompletions(metric, targets, results, tz);
  const stmts = [];
  for (const c of computed) {
    const t = targets.find((x) => x.id === c.id);
    if (t.completed_at !== c.completed_at || t.completed_result_id !== c.completed_result_id) {
      stmts.push(db.prepare('UPDATE targets SET completed_at = ?, completed_result_id = ? WHERE id = ?')
        .bind(c.completed_at, c.completed_result_id, c.id));
    }
  }
  return { stmts, computed };
}

export async function recomputePair(db, personId, metricId, tz) {
  const metric = await getMetric(db, metricId);
  const { targets, results } = await pairData(db, personId, metricId);
  return completionUpdates(db, metric, targets, results, tz).stmts;
}

export function tzOf(settings) {
  const tz = settings.board?.timezone || 'UTC';
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch { return 'UTC'; }
}

// ---------- Board state ----------

async function goalsFor(db, people, { tz, now, includeRetired = false }) {
  if (!people.length) return new Map();
  const ids = people.map((p) => p.id);
  const marks = ids.map(() => '?').join(',');
  const statusFilter = includeRetired ? '' : "AND a.status = 'active'";
  const [assignments, targets, bests, recent, checkins] = await Promise.all([
    db.prepare(`SELECT a.*, m.name, m.rule, m.unit, m.direction, m.aggregation, m.library FROM assignments a JOIN metrics m ON m.id = a.metric_id WHERE a.person_id IN (${marks}) ${statusFilter} ORDER BY a.position`).bind(...ids).all(),
    db.prepare(`SELECT * FROM targets WHERE person_id IN (${marks}) AND ended_at IS NULL`).bind(...ids).all(),
    db.prepare(`SELECT person_id, metric_id, MAX(value) AS mx, MIN(value) AS mn, COUNT(*) AS n FROM results WHERE deleted_at IS NULL AND person_id IN (${marks}) GROUP BY person_id, metric_id`).bind(...ids).all(),
    db.prepare(`SELECT r.* FROM results r JOIN metrics m ON m.id = r.metric_id WHERE r.deleted_at IS NULL AND m.aggregation = 'month_sum' AND r.performed_at >= ? AND r.person_id IN (${marks})`).bind(new Date(Date.parse(now) - 40 * 86400000).toISOString(), ...ids).all(),
    db.prepare(`SELECT r.* FROM results r JOIN metrics m ON m.id = r.metric_id WHERE r.deleted_at IS NULL AND m.aggregation = 'day_count' AND r.person_id IN (${marks})`).bind(...ids).all(),
  ]);
  const key = (p, m) => p + '|' + m;
  const targetBy = new Map(targets.results.map((t) => [key(t.person_id, t.metric_id), t]));
  const bestBy = new Map(bests.results.map((b) => [key(b.person_id, b.metric_id), b]));
  const rowsBy = new Map();
  for (const r of [...recent.results, ...checkins.results]) {
    const k = key(r.person_id, r.metric_id);
    if (!rowsBy.has(k)) rowsBy.set(k, []);
    rowsBy.get(k).push(r);
  }
  const out = new Map(ids.map((id) => [id, []]));
  for (const a of assignments.results) {
    const k = key(a.person_id, a.metric_id);
    const metric = a;
    let rows;
    if (a.aggregation === 'best') {
      const b = bestBy.get(k);
      rows = b ? [{ id: 'agg', value: a.direction === 'lower' ? b.mn : b.mx, performed_at: now, saved_at: now }] : [];
    } else {
      rows = rowsBy.get(k) || [];
    }
    const summary = goalSummary(metric, rows, targetBy.get(k), { tz, now });
    if (a.aggregation !== 'best') summary.hasHistory = (bestBy.get(k)?.n || 0) > 0;
    out.get(a.person_id).push({
      metricId: a.metric_id, name: a.name, rule: a.rule, unit: a.unit, unitLabel: UNIT_LABEL[a.unit],
      direction: a.direction, aggregation: a.aggregation, scope: scopeLabel(a),
      featured: !!a.featured, position: a.position, status: a.status, ...summary,
    });
  }
  return out;
}

export async function trainedOn(db, tz, now, day) {
  // People with at least one logged (non-baseline) result on the local day.
  const from = new Date(Date.parse(now) - 3 * 86400000).toISOString();
  const { results } = await db.prepare(
    "SELECT r.person_id, r.performed_at FROM results r JOIN people p ON p.id = r.person_id WHERE r.deleted_at IS NULL AND r.source = 'entry' AND p.kind = 'family' AND p.archived = 0 AND r.performed_at >= ?",
  ).bind(from).all();
  return new Set(results.filter((r) => localDate(r.performed_at, tz) === day).map((r) => r.person_id));
}

export async function missionState(db, settings, tz, now) {
  const m = settings.mission || {};
  if (!m.metricId) return null;
  const metric = await db.prepare('SELECT * FROM metrics WHERE id = ?').bind(m.metricId).first();
  if (!metric) return null;
  const today = localDate(now, tz);
  const start = m.period === 'month' ? monthOf(today) + '-01' : weekStart(today);
  const { results } = await db.prepare(
    "SELECT r.value, r.performed_at FROM results r JOIN people p ON p.id = r.person_id WHERE r.metric_id = ? AND r.deleted_at IS NULL AND r.source = 'entry' AND p.kind = 'family' AND r.performed_at >= ?",
  ).bind(m.metricId, new Date(Date.parse(now) - 33 * 86400000).toISOString()).all();
  const total = results.filter((r) => localDate(r.performed_at, tz) >= start).reduce((s, r) => s + r.value, 0);
  return {
    title: m.title || metric.name, tagline: m.tagline || '', unit: metric.unit, metricName: metric.name,
    period: m.period === 'month' ? 'month' : 'week', total, target: Number(m.target) || 0,
    percent: m.target ? Math.min(100, (100 * total) / m.target) : 0,
  };
}

export function nextAdventure(settings, tz, now) {
  const today = localDate(now, tz);
  const upcoming = (settings.adventures || []).filter((a) => a.name && a.date && a.date >= today)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!upcoming.length) return null;
  const a = upcoming[0];
  return { name: a.name, date: a.date, days: daysBetween(today, a.date), note: a.note || '' };
}

export async function recentWins(db, tz, limit = 5) {
  const { results } = await db.prepare(
    `SELECT t.id, t.value AS target, t.completed_at, p.name AS person, p.id AS person_id, m.name AS metric, m.unit, r.value AS result
     FROM targets t JOIN people p ON p.id = t.person_id JOIN metrics m ON m.id = t.metric_id
     LEFT JOIN results r ON r.id = t.completed_result_id
     WHERE t.completed_at IS NOT NULL AND p.kind = 'family'
     ORDER BY t.completed_at DESC LIMIT ?`,
  ).bind(limit).all();
  return results.map((w) => ({ ...w, day: localDate(w.completed_at, tz) }));
}

export async function boardState(db, access) {
  const settings = await getSettings(db);
  const tz = tzOf(settings);
  const now = nowIso();
  const today = localDate(now, tz);
  const [peopleRows, version, pinHash] = await Promise.all([
    db.prepare('SELECT * FROM people WHERE archived = 0 ORDER BY kind, position, name').all(),
    getVersion(db),
    getMeta(db, 'pin_hash'),
  ]);
  const family = peopleRows.results.filter((p) => p.kind === 'family');
  const friends = peopleRows.results.filter((p) => p.kind === 'friend');
  const [goals, trained, checks, mission, wins] = await Promise.all([
    goalsFor(db, family, { tz, now }),
    trainedOn(db, tz, now, today),
    db.prepare('SELECT person_id, habit FROM habit_checks WHERE day = ?').bind(today).all(),
    missionState(db, settings, tz, now),
    recentWins(db, tz),
  ]);
  const defaultHabits = settings.habits || [];
  return {
    version, today, now, timezone: tz,
    board: settings.board, ourWay: settings.ourWay, mission, adventure: nextAdventure(settings, tz, now),
    adventures: (settings.adventures || []).filter((a) => a.name).sort((a, b) => ((a.date || '9') < (b.date || '9') ? -1 : 1)),
    apps: (settings.apps || []).map((a) => ({ ...a, configured: /^https:\/\//.test(a.url || '') })),
    pinEnabled: !!pinHash, isAdmin: !!access.admin,
    trainedToday: { count: trained.size, total: family.length },
    wins,
    family: family.map((p) => ({
      id: p.id, name: p.name, role: p.role_label, trainedToday: trained.has(p.id),
      habits: (p.habits ? JSON.parse(p.habits) : defaultHabits).map((h) => ({
        name: h, checked: checks.results.some((c) => c.person_id === p.id && c.habit === h),
      })),
      goals: goals.get(p.id) || [],
    })),
    friends: friends.map((p) => ({ id: p.id, name: p.name, role: p.role_label })),
  };
}

export async function personProfile(db, personId) {
  const settings = await getSettings(db);
  const tz = tzOf(settings);
  const now = nowIso();
  const person = await getPerson(db, personId);
  const goals = (await goalsFor(db, [person], { tz, now, includeRetired: true })).get(person.id);
  const [templates, sessions, library] = await Promise.all([
    db.prepare('SELECT * FROM workout_templates WHERE person_id = ? AND archived = 0 ORDER BY name').bind(personId).all(),
    db.prepare('SELECT * FROM workout_sessions WHERE person_id = ? AND deleted_at IS NULL ORDER BY performed_at DESC LIMIT 20').bind(personId).all(),
    db.prepare('SELECT * FROM metrics WHERE library = 1 OR owner_person_id = ? ORDER BY sort, name').bind(personId).all(),
  ]);
  return {
    person: { id: person.id, name: person.name, kind: person.kind, role: person.role_label },
    goals: goals.filter((g) => g.status === 'active'),
    pastGoals: goals.filter((g) => g.status === 'retired'),
    templates: templates.results.map((t) => ({ id: t.id, name: t.name, exercises: JSON.parse(t.exercises) })),
    workouts: sessions.results.map((s) => ({ id: s.id, name: s.name, performedAt: s.performed_at, day: localDate(s.performed_at, tz), sets: JSON.parse(s.sets) })),
    library: library.results.map(metricView),
  };
}

export { localDate, weekStart, monthOf, addDays };
