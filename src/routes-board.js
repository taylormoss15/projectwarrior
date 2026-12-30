// Everyday board API: available to an unlocked paired board or a signed-in admin.
import { parseValue, reaches, isBetter, formatWithUnit, UNITS } from '../public/js/units.js';
import { trendPoints, targetTicks, goalSummary, aggregate } from './logic.js';
import { cleanSet, suggestPlan, progressTemplate } from './plans.js';
import { saveTemplate } from './routes-admin.js';
import {
  HttpError, nowIso, newId, bumpVersion, getSettings, tzOf, getPerson, getMetric, metricView, pairData,
  completionUpdates, boardState, personProfile, localDate, weekStart, addDays, putSetting,
} from './store.js';

const text = (v, max = 80) => String(v ?? '').trim().slice(0, max);

async function activeAssignment(db, personId, metricId) {
  const a = await db.prepare("SELECT * FROM assignments WHERE person_id = ? AND metric_id = ?").bind(personId, metricId).first();
  return a;
}

function parsePerformedAt(raw) {
  if (!raw) return nowIso();
  const t = Date.parse(raw);
  if (Number.isNaN(t)) throw new HttpError(400, 'Invalid date.');
  if (t > Date.now() + 5 * 60000) throw new HttpError(400, 'A result cannot be in the future.');
  return new Date(t).toISOString();
}

// Targets for check-in challenges are a number of days, not a single check-in.
function parseTarget(metric, raw) {
  const parsed = parseValue(metric.unit === 'checkin' ? 'reps' : metric.unit, raw);
  if (!parsed.ok) throw new HttpError(400, parsed.error);
  return parsed.value;
}

function parseFor(metric, raw, opts) {
  if (metric.unit === 'checkin') return 1;
  const parsed = parseValue(metric.unit, raw, opts);
  if (!parsed.ok) throw new HttpError(400, parsed.error);
  return parsed.value;
}

// Flag each result that set a new best at the time (oldest first).
function markPrs(metric, rows) {
  let best = null;
  return rows.map((r) => {
    const pr = metric.aggregation === 'best' && r.source !== 'baseline' && (best === null || isBetter(metric.direction, r.value, best));
    if (metric.aggregation === 'best' && (best === null || isBetter(metric.direction, r.value, best))) best = r.value;
    return { ...r, pr };
  });
}

export async function goalDetail(db, personId, metricId, rangeDays) {
  const settings = await getSettings(db);
  const tz = tzOf(settings);
  const now = nowIso();
  const person = await getPerson(db, personId);
  const metric = await getMetric(db, metricId);
  const assignment = await activeAssignment(db, personId, metricId);
  const { targets, results } = await pairData(db, personId, metricId);
  const active = targets.find((t) => !t.ended_at) || null;
  const summary = goalSummary(metric, results, active, { tz, now });
  const live = results.filter((r) => !r.deleted_at);
  return {
    person: { id: person.id, name: person.name, kind: person.kind },
    metric: metricView(metric),
    status: assignment?.status || 'unassigned',
    ...summary,
    rangeDays,
    points: trendPoints(metric, results, { tz, now, rangeDays }),
    ticks: targetTicks(targets, { tz, now, rangeDays }),
    targetHistory: targets.map((t) => ({
      id: t.id, value: t.value, effectiveDay: localDate(t.effective_at, tz),
      endedDay: t.ended_at ? localDate(t.ended_at, tz) : null,
      completedDay: t.completed_at ? localDate(t.completed_at, tz) : null, active: !t.ended_at,
    })).reverse(),
    // Offer "Set next goal" when the active target has been reached.
    canSetNext: !!active && reaches(metric.direction, summary.current, active.value),
    history: markPrs(metric, live).reverse().slice(0, 60).map((r) => ({
      id: r.id, value: r.value, source: r.source, performedAt: r.performed_at, day: localDate(r.performed_at, tz), pr: r.pr,
    })),
    today: localDate(now, tz),
  };
}

// Training days count: a result below the best never lowers it, and the message says so.
function saveMessage(metric, person, value, prevBest) {
  const what = `${formatWithUnit(metric.unit, value)} for ${person.name} · ${metric.name}`;
  if (metric.aggregation !== 'best' || prevBest === null) return `Saved ${what}`;
  if (isBetter(metric.direction, value, prevBest)) return `New best! ${what} 🎉`;
  if (value === prevBest) return `Saved ${what} · matched your best 💪`;
  return `Saved ${what} · best stays ${formatWithUnit(metric.unit, prevBest)} 💪`;
}

async function saveResult(db, body) {
  const settings = await getSettings(db);
  const tz = tzOf(settings);
  const submissionId = text(body.submissionId, 100);
  if (!submissionId) throw new HttpError(400, 'Missing submission ID.');
  const existing = await db.prepare('SELECT * FROM results WHERE submission_id = ?').bind(submissionId).first();
  if (existing) return { replay: true, result: { id: existing.id, value: existing.value }, celebrate: null, personalBest: false };

  const person = await getPerson(db, body.personId);
  const metric = await getMetric(db, body.metricId);
  const assignment = await activeAssignment(db, person.id, metric.id);
  if (!assignment || assignment.status !== 'active') throw new HttpError(400, `${metric.name} is not an active goal for ${person.name}.`);
  const value = parseFor(metric, body.value);
  const performedAt = parsePerformedAt(body.performedAt);
  const savedAt = nowIso();

  const { targets, results } = await pairData(db, person.id, metric.id);
  if (metric.aggregation === 'day_count' && results.some((r) => !r.deleted_at && localDate(r.performed_at, tz) === localDate(performedAt, tz))) {
    throw new HttpError(409, 'Already checked in today.');
  }
  const prevBest = metric.aggregation === 'best' ? aggregate(metric, results, { tz }) : null;
  const row = { id: newId('r'), submission_id: submissionId, person_id: person.id, metric_id: metric.id, value, source: 'entry', performed_at: performedAt, saved_at: savedAt, deleted_at: null };
  const { stmts, computed } = completionUpdates(db, metric, targets, [...results, row], tz);
  const active = targets.find((t) => !t.ended_at);
  const justReached = active && !active.completed_result_id &&
    computed.find((c) => c.id === active.id)?.completed_result_id === row.id;

  await db.batch([
    db.prepare('INSERT INTO results (id, submission_id, person_id, metric_id, value, source, performed_at, saved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(row.id, row.submission_id, row.person_id, row.metric_id, row.value, row.source, row.performed_at, row.saved_at),
    ...stmts,
    bumpVersion(db),
  ]);
  return {
    replay: false,
    result: { id: row.id, value },
    message: saveMessage(metric, person, value, prevBest),
    personalBest: metric.aggregation === 'best' && prevBest !== null && isBetter(metric.direction, value, prevBest),
    celebrate: justReached ? { personId: person.id, personName: person.name, metricId: metric.id, metricName: metric.name, unit: metric.unit, direction: metric.direction, target: active.value } : null,
  };
}

async function changeResult(db, id, body, mode) {
  const settings = await getSettings(db);
  const tz = tzOf(settings);
  const r = await db.prepare('SELECT * FROM results WHERE id = ?').bind(id).first();
  if (!r) throw new HttpError(404, 'Result not found.');
  const metric = await getMetric(db, r.metric_id);
  const now = nowIso();
  let update;
  if (mode === 'delete') {
    update = { ...r, deleted_at: now };
  } else if (mode === 'restore') {
    update = { ...r, deleted_at: null };
  } else {
    const value = parseFor(metric, body.value, { allowZero: r.source === 'baseline' });
    update = { ...r, value, performed_at: body.performedAt ? parsePerformedAt(body.performedAt) : r.performed_at, updated_at: now };
  }
  const { targets, results } = await pairData(db, r.person_id, r.metric_id);
  const merged = results.map((x) => (x.id === r.id ? update : x));
  const { stmts } = completionUpdates(db, metric, targets, merged, tz);
  await db.batch([
    db.prepare('UPDATE results SET value = ?, performed_at = ?, updated_at = ?, deleted_at = ? WHERE id = ?')
      .bind(update.value, update.performed_at, update.updated_at ?? null, update.deleted_at, r.id),
    ...stmts,
    bumpVersion(db),
  ]);
  return { ok: true, id: r.id, personId: r.person_id, metricId: r.metric_id };
}

async function setNextTarget(db, body) {
  const settings = await getSettings(db);
  const tz = tzOf(settings);
  const person = await getPerson(db, body.personId);
  const metric = await getMetric(db, body.metricId);
  const value = parseTarget(metric, body.value);
  const { targets, results } = await pairData(db, person.id, metric.id);
  const active = targets.find((t) => !t.ended_at);
  // "next" (after a goal is reached) must beat the current result; "change" lets the
  // family adjust a target up or down at any time. Both keep the old target as history.
  const changing = body.mode === 'change';
  if (changing && active && active.value === value) throw new HttpError(400, 'That is already the target.');
  const current = aggregate(metric, results, { tz, asOfDay: localDate(nowIso(), tz), since: nowIso() });
  if (!changing && current !== null && reaches(metric.direction, current, value)) {
    throw new HttpError(400, metric.direction === 'lower' ? 'Choose a target faster than the current best.' : 'Choose a target above the current result.');
  }
  const now = nowIso();
  const id = newId('t');
  const stmts = [];
  if (active) stmts.push(db.prepare('UPDATE targets SET ended_at = ? WHERE id = ?').bind(now, active.id));
  stmts.push(db.prepare('INSERT INTO targets (id, person_id, metric_id, value, effective_at, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, person.id, metric.id, value, now, now));
  await db.batch([...stmts, bumpVersion(db)]);
  return { ok: true, targetId: id, message: `${person.name} · ${changing ? '' : 'Next '}${metric.name.toLowerCase()} target set to ${formatWithUnit(metric.unit, value)}` };
}

async function createCustomMetric(db, personId, custom) {
  const name = text(custom.name, 60);
  const rule = text(custom.rule, 120) || 'Personal goal';
  if (!name) throw new HttpError(400, 'Name the new exercise.');
  if (!UNITS.includes(custom.unit)) throw new HttpError(400, 'Choose units for the new exercise.');
  const direction = custom.direction === 'lower' ? 'lower' : 'higher';
  const aggregation = custom.unit === 'checkin' ? 'day_count' : 'best';
  const id = newId('m');
  return {
    id, stmt: db.prepare('INSERT INTO metrics (id, name, rule, unit, direction, aggregation, library, owner_person_id, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, 500, ?)')
      .bind(id, name, rule, custom.unit, custom.unit === 'checkin' ? 'higher' : direction, aggregation, personId, nowIso()),
    metric: { id, name, unit: custom.unit, direction, aggregation },
  };
}

// Replace (or restore) one person's exercise in place.
async function replaceExercise(db, body) {
  const person = await getPerson(db, body.personId);
  const outgoing = await activeAssignment(db, person.id, body.outgoingMetricId);
  if (!outgoing || outgoing.status !== 'active') throw new HttpError(400, 'Choose a current exercise to replace.');
  const stmts = [];
  let metric;
  if (body.custom) {
    const c = await createCustomMetric(db, person.id, body.custom);
    stmts.push(c.stmt);
    metric = c.metric;
  } else {
    metric = await getMetric(db, body.incomingMetricId);
    if (metric.id === outgoing.metric_id) throw new HttpError(400, 'Choose a different exercise.');
  }
  const incoming = body.custom ? null : await activeAssignment(db, person.id, metric.id);
  if (incoming?.status === 'active') throw new HttpError(400, `${person.name} already has ${metric.name}.`);
  const now = nowIso();
  const targetValue = parseTarget(metric, body.target);
  const prevTarget = incoming
    ? await db.prepare('SELECT * FROM targets WHERE person_id = ? AND metric_id = ? AND ended_at IS NULL').bind(person.id, metric.id).first()
    : null;

  stmts.push(db.prepare("UPDATE assignments SET status = 'retired', retired_at = ?, featured = 0 WHERE id = ?").bind(now, outgoing.id));
  if (incoming) {
    stmts.push(db.prepare("UPDATE assignments SET status = 'active', retired_at = NULL, position = ?, featured = ? WHERE id = ?")
      .bind(outgoing.position, outgoing.featured, incoming.id));
  } else {
    stmts.push(db.prepare("INSERT INTO assignments (id, person_id, metric_id, position, featured, status, assigned_at) VALUES (?, ?, ?, ?, ?, 'active', ?)")
      .bind(newId('a'), person.id, metric.id, outgoing.position, outgoing.featured, now));
  }
  if (!prevTarget || prevTarget.value !== targetValue) {
    if (prevTarget) stmts.push(db.prepare('UPDATE targets SET ended_at = ? WHERE id = ?').bind(now, prevTarget.id));
    stmts.push(db.prepare('INSERT INTO targets (id, person_id, metric_id, value, effective_at, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(newId('t'), person.id, metric.id, targetValue, now, now));
  }
  await db.batch([...stmts, bumpVersion(db)]);
  return { ok: true, metricId: metric.id };
}

async function addExercise(db, body) {
  const person = await getPerson(db, body.personId);
  const stmts = [];
  let metric;
  if (body.custom) {
    const c = await createCustomMetric(db, person.id, body.custom);
    stmts.push(c.stmt);
    metric = c.metric;
  } else {
    metric = await getMetric(db, body.metricId);
  }
  const existing = body.custom ? null : await activeAssignment(db, person.id, metric.id);
  if (existing?.status === 'active') throw new HttpError(400, `${person.name} already has ${metric.name}.`);
  const targetValue = parseTarget(metric, body.target);
  const now = nowIso();
  const pos = await db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM assignments WHERE person_id = ?').bind(person.id).first();
  const hasFeatured = await db.prepare("SELECT 1 FROM assignments WHERE person_id = ? AND status = 'active' AND featured = 1").bind(person.id).first();
  if (existing) {
    stmts.push(db.prepare("UPDATE assignments SET status = 'active', retired_at = NULL, position = ?, featured = ? WHERE id = ?").bind(pos.p, hasFeatured ? 0 : 1, existing.id));
    stmts.push(db.prepare('UPDATE targets SET ended_at = ? WHERE person_id = ? AND metric_id = ? AND ended_at IS NULL').bind(now, person.id, metric.id));
  } else {
    stmts.push(db.prepare("INSERT INTO assignments (id, person_id, metric_id, position, featured, status, assigned_at) VALUES (?, ?, ?, ?, ?, 'active', ?)")
      .bind(newId('a'), person.id, metric.id, pos.p, hasFeatured ? 0 : 1, now));
  }
  stmts.push(db.prepare('INSERT INTO targets (id, person_id, metric_id, value, effective_at, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(newId('t'), person.id, metric.id, targetValue, now, now));
  await db.batch([...stmts, bumpVersion(db)]);
  return { ok: true, metricId: metric.id };
}

async function featureExercise(db, body) {
  const person = await getPerson(db, body.personId);
  const a = await activeAssignment(db, person.id, body.metricId);
  if (!a || a.status !== 'active') throw new HttpError(400, 'Choose one of the current exercises.');
  await db.batch([
    db.prepare("UPDATE assignments SET featured = CASE WHEN metric_id = ? THEN 1 ELSE 0 END WHERE person_id = ?").bind(a.metric_id, person.id),
    bumpVersion(db),
  ]);
  return { ok: true };
}

// Retire an exercise for one person. Results and target history stay under Past exercises.
async function removeExercise(db, body) {
  const person = await getPerson(db, body.personId);
  const a = await activeAssignment(db, person.id, body.metricId);
  if (!a || a.status !== 'active') throw new HttpError(400, 'Choose one of the current exercises.');
  const stmts = [db.prepare("UPDATE assignments SET status = 'retired', retired_at = ?, featured = 0 WHERE id = ?").bind(nowIso(), a.id)];
  if (a.featured) {
    const next = await db.prepare("SELECT id FROM assignments WHERE person_id = ? AND status = 'active' AND id != ? ORDER BY position LIMIT 1").bind(person.id, a.id).first();
    if (next) stmts.push(db.prepare('UPDATE assignments SET featured = 1 WHERE id = ?').bind(next.id));
  }
  await db.batch([...stmts, bumpVersion(db)]);
  return { ok: true };
}

async function setHabit(db, body) {
  const settings = await getSettings(db);
  const tz = tzOf(settings);
  const person = await getPerson(db, body.personId);
  const habits = person.habits ? JSON.parse(person.habits) : settings.habits || [];
  if (!habits.includes(body.habit)) throw new HttpError(400, 'Unknown habit.');
  const day = localDate(nowIso(), tz);
  const stmt = body.checked
    ? db.prepare('INSERT OR IGNORE INTO habit_checks (person_id, day, habit) VALUES (?, ?, ?)').bind(person.id, day, body.habit)
    : db.prepare('DELETE FROM habit_checks WHERE person_id = ? AND day = ? AND habit = ?').bind(person.id, day, body.habit);
  await db.batch([stmt, bumpVersion(db)]);
  return { ok: true };
}

async function saveWorkout(db, body) {
  const submissionId = text(body.submissionId, 100);
  if (!submissionId) throw new HttpError(400, 'Missing submission ID.');
  const existing = await db.prepare('SELECT id FROM workout_sessions WHERE submission_id = ?').bind(submissionId).first();
  if (existing) return { replay: true, id: existing.id };
  const person = await getPerson(db, body.personId);
  const template = body.templateId
    ? await db.prepare('SELECT * FROM workout_templates WHERE id = ? AND person_id = ?').bind(body.templateId, person.id).first()
    : null;
  if (body.templateId && !template) throw new HttpError(404, 'Saved workout not found.');
  const sets = (Array.isArray(body.sets) ? body.sets : []).map(cleanSet);
  if (!sets.length) throw new HttpError(400, 'Confirm at least one performed set.');
  const id = newId('w');
  const now = nowIso();
  const stmts = [
    db.prepare('INSERT INTO workout_sessions (id, submission_id, person_id, template_id, name, sets, performed_at, saved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, submissionId, person.id, template?.id ?? null, template?.name || text(body.name, 60) || 'Workout', JSON.stringify(sets), parsePerformedAt(body.performedAt), now),
  ];
  // Progressive overload: exercises with an auto-increase move up a step once every
  // planned set was done as planned. Past sessions keep what was actually performed.
  let progressed = [];
  if (template) {
    const { exercises, changes } = progressTemplate(JSON.parse(template.exercises), sets);
    if (changes.length) {
      progressed = changes;
      stmts.push(db.prepare('UPDATE workout_templates SET exercises = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(exercises), now, template.id));
    }
  }
  await db.batch([...stmts, bumpVersion(db)]);
  return { ok: true, id, progressed, message: `Saved ${template?.name || 'workout'} for ${person.name} · ${sets.length} sets` };
}

async function friendWrite(db, id, body) {
  const now = nowIso();
  if (!id) {
    const name = text(body.name, 50);
    if (!name) throw new HttpError(400, 'Enter a name.');
    const pid = newId('p');
    await db.batch([
      db.prepare("INSERT INTO people (id, name, kind, position, role_label, created_at) VALUES (?, ?, 'friend', 0, ?, ?)").bind(pid, name, text(body.role, 30), now),
      bumpVersion(db),
    ]);
    return { ok: true, id: pid };
  }
  const p = await getPerson(db, id, { allowArchived: true });
  if (p.kind !== 'friend') throw new HttpError(400, 'Family positions are managed in admin.');
  const name = body.name !== undefined ? text(body.name, 50) : p.name;
  if (!name) throw new HttpError(400, 'Enter a name.');
  await db.batch([
    db.prepare('UPDATE people SET name = ?, role_label = ?, archived = ? WHERE id = ?')
      .bind(name, body.role !== undefined ? text(body.role, 30) : p.role_label, body.archived ? 1 : 0, id),
    bumpVersion(db),
  ]);
  return { ok: true };
}

async function review(db, weekOf) {
  const settings = await getSettings(db);
  const tz = tzOf(settings);
  const today = localDate(nowIso(), tz);
  const start = weekStart(/^\d{4}-\d{2}-\d{2}$/.test(weekOf || '') ? weekOf : today);
  const end = addDays(start, 7);
  const from = new Date(Date.parse(start + 'T00:00:00Z') - 86400000).toISOString();
  const to = new Date(Date.parse(end + 'T00:00:00Z') + 86400000).toISOString();
  const [people, results, habits, workouts, wins] = await Promise.all([
    db.prepare("SELECT * FROM people WHERE kind = 'family' AND archived = 0 ORDER BY position").all(),
    db.prepare("SELECT r.*, m.name AS metric, m.unit FROM results r JOIN metrics m ON m.id = r.metric_id WHERE r.deleted_at IS NULL AND r.source = 'entry' AND r.performed_at >= ? AND r.performed_at < ?").bind(from, to).all(),
    db.prepare('SELECT * FROM habit_checks WHERE day >= ? AND day < ?').bind(start, end).all(),
    db.prepare('SELECT * FROM workout_sessions WHERE deleted_at IS NULL AND performed_at >= ? AND performed_at < ?').bind(from, to).all(),
    db.prepare("SELECT t.person_id, t.value, t.completed_at, m.name AS metric, m.unit FROM targets t JOIN metrics m ON m.id = t.metric_id WHERE t.completed_at >= ? AND t.completed_at < ?").bind(from, to).all(),
  ]);
  const inWeek = (iso) => { const d = localDate(iso, tz); return d >= start && d < end; };
  return {
    start, end: addDays(start, 6), today,
    people: people.results.map((p) => {
      const mine = results.results.filter((r) => r.person_id === p.id && inWeek(r.performed_at));
      return {
        id: p.id, name: p.name,
        daysTrained: new Set(mine.map((r) => localDate(r.performed_at, tz))).size,
        results: mine.length,
        habitChecks: habits.results.filter((h) => h.person_id === p.id).length,
        workouts: workouts.results.filter((w) => w.person_id === p.id && inWeek(w.performed_at)).length,
        goalsReached: wins.results.filter((w) => w.person_id === p.id && inWeek(w.completed_at))
          .map((w) => `${w.metric} · ${formatWithUnit(w.unit, w.value)}`),
      };
    }),
  };
}

async function calendar(db, month) {
  const settings = await getSettings(db);
  const tz = tzOf(settings);
  const today = localDate(nowIso(), tz);
  const m = /^\d{4}-\d{2}$/.test(month || '') ? month : today.slice(0, 7);
  const from = new Date(Date.parse(m + '-01T00:00:00Z') - 86400000).toISOString();
  const to = new Date(Date.parse(m + '-01T00:00:00Z') + 33 * 86400000).toISOString();
  const [people, results] = await Promise.all([
    db.prepare("SELECT id, name FROM people WHERE kind = 'family' AND archived = 0 ORDER BY position").all(),
    db.prepare("SELECT person_id, performed_at FROM results WHERE deleted_at IS NULL AND source = 'entry' AND performed_at >= ? AND performed_at < ?").bind(from, to).all(),
  ]);
  const days = {};
  for (const r of results.results) {
    const d = localDate(r.performed_at, tz);
    if (d.slice(0, 7) !== m) continue;
    (days[d] ||= new Set()).add(r.person_id);
  }
  return {
    month: m, today, people: people.results,
    days: Object.fromEntries(Object.entries(days).map(([d, s]) => [d, [...s]])),
    adventures: (settings.adventures || []).filter((a) => a.date?.startsWith(m)),
  };
}

async function milestones(db) {
  const settings = await getSettings(db);
  const tz = tzOf(settings);
  const { results } = await db.prepare(
    `SELECT t.id, t.value AS target, t.completed_at, t.ended_at, p.name AS person, p.kind, m.name AS metric, m.unit, r.value AS result
     FROM targets t JOIN people p ON p.id = t.person_id JOIN metrics m ON m.id = t.metric_id LEFT JOIN results r ON r.id = t.completed_result_id
     WHERE t.completed_at IS NOT NULL ORDER BY t.completed_at DESC LIMIT 200`,
  ).all();
  return { wins: results.map((w) => ({ ...w, day: localDate(w.completed_at, tz) })) };
}

export async function handleBoard(request, env, url, access) {
  const db = env.DB;
  const path = url.pathname;
  const method = request.method;
  const body = method === 'GET' || method === 'DELETE' ? {} : await request.json().catch(() => ({}));
  let m;
  if (path === '/api/state' && method === 'GET') return boardState(db, access);
  if ((m = path.match(/^\/api\/people\/([\w-]+)$/)) && method === 'GET') return personProfile(db, m[1]);
  if (path === '/api/goal' && method === 'GET') {
    const range = Number(url.searchParams.get('range') ?? 30);
    return goalDetail(db, url.searchParams.get('personId'), url.searchParams.get('metricId'), [30, 90, 365].includes(range) ? range : 0);
  }
  if (path === '/api/results' && method === 'POST') return saveResult(db, body);
  if ((m = path.match(/^\/api\/results\/([\w-]+)$/))) {
    if (method === 'PATCH') return changeResult(db, m[1], body, 'edit');
    if (method === 'DELETE') return changeResult(db, m[1], body, 'delete');
  }
  if ((m = path.match(/^\/api\/results\/([\w-]+)\/restore$/)) && method === 'POST') return changeResult(db, m[1], body, 'restore');
  if (path === '/api/targets' && method === 'POST') return setNextTarget(db, body);
  if (path === '/api/habits' && method === 'PUT') return setHabit(db, body);
  if (path === '/api/exercises/replace' && method === 'POST') return replaceExercise(db, body);
  if (path === '/api/exercises/add' && method === 'POST') return addExercise(db, body);
  if (path === '/api/exercises/feature' && method === 'POST') return featureExercise(db, body);
  if (path === '/api/exercises/remove' && method === 'POST') return removeExercise(db, body);
  if (path === '/api/friends' && method === 'POST') return friendWrite(db, null, body);
  if ((m = path.match(/^\/api\/friends\/([\w-]+)$/)) && method === 'PATCH') return friendWrite(db, m[1], body);
  if (path === '/api/workouts' && method === 'POST') return saveWorkout(db, body);
  if ((m = path.match(/^\/api\/workouts\/([\w-]+)$/)) && method === 'DELETE') {
    await db.batch([db.prepare('UPDATE workout_sessions SET deleted_at = ? WHERE id = ?').bind(nowIso(), m[1]), bumpVersion(db)]);
    return { ok: true };
  }
  if (path === '/api/board/prefs' && method === 'PUT') {
    const settings = await getSettings(db);
    const board = { ...settings.board };
    if (['light', 'dark'].includes(body.theme)) board.theme = body.theme;
    if (['overview', 'all'].includes(body.view)) board.view = body.view;
    await db.batch([putSetting(db, 'board', board), bumpVersion(db)]);
    return { ok: true };
  }
  if (path === '/api/plans/suggest' && method === 'GET') {
    const prof = await personProfile(db, url.searchParams.get('personId'));
    const plan = suggestPlan(prof.goals);
    return { name: `${prof.person.name}'s plan`, ...plan };
  }
  if (path === '/api/templates' && method === 'POST') {
    await getPerson(db, body.personId);
    return saveTemplate(db, null, body);
  }
  if ((m = path.match(/^\/api\/templates\/([\w-]+)$/))) {
    const t = await db.prepare('SELECT * FROM workout_templates WHERE id = ? AND archived = 0').bind(m[1]).first();
    if (!t) throw new HttpError(404, 'Saved workout not found.');
    if (method === 'PUT') return saveTemplate(db, t.id, body);
    if (method === 'DELETE') {
      await db.batch([db.prepare('UPDATE workout_templates SET archived = 1 WHERE id = ?').bind(t.id), bumpVersion(db)]);
      return { ok: true };
    }
  }
  if (path === '/api/review' && method === 'GET') return review(db, url.searchParams.get('week'));
  if (path === '/api/calendar' && method === 'GET') return calendar(db, url.searchParams.get('month'));
  if (path === '/api/milestones' && method === 'GET') return milestones(db);
  throw new HttpError(404, 'Not found.');
}
