// Workout plans: validation shared by admin and the board, the rule-based plan
// generator, and automatic progression. Pure functions, unit-tested in test/unit.
import { parseValue, formatValue } from '../public/js/units.js';

export class PlanError extends Error {}

const text = (v, max) => String(v ?? '').trim().slice(0, max);
const blank = (v) => v === undefined || v === null || String(v).trim() === '';

// A time field: seconds as a number, or m:ss / microwave digits as text.
function timeField(v, label, max = 1200) {
  if (blank(v)) return null;
  const parsed = typeof v === 'number' ? { ok: Number.isInteger(v) && v >= 0, value: v } : parseValue('seconds', String(v), { allowZero: true });
  if (!parsed.ok || parsed.value > max) throw new PlanError(`${label} must be a time such as 1:30 (up to ${formatValue('seconds', max)}).`);
  return parsed.value;
}

// Exercise in a saved workout. Either reps (a set of N) or hold (seconds).
// load and unit are optional weight; rest is seconds after each set (null = default);
// step is the automatic increase after a fully completed session (null = never).
export function cleanExercises(list) {
  if (!Array.isArray(list) || !list.length) throw new PlanError('Add at least one exercise.');
  return list.slice(0, 20).map((e, i) => {
    const exercise = text(e.exercise, 60);
    if (!exercise) throw new PlanError(`Exercise ${i + 1}: enter a name.`);
    const sets = Number(e.sets);
    if (!Number.isInteger(sets) || sets < 1 || sets > 20) throw new PlanError(`${exercise}: sets must be 1–20.`);
    const hold = timeField(e.hold, `${exercise}: hold`);
    let reps = null;
    if (!hold) {
      reps = Number(e.reps);
      if (!Number.isInteger(reps) || reps < 1 || reps > 1000) throw new PlanError(`${exercise}: reps must be a whole number (or set a hold time).`);
    }
    const load = blank(e.load) ? null : Number(e.load);
    if (load !== null && (!Number.isFinite(load) || load < 0 || load > 5000)) throw new PlanError(`${exercise}: enter a valid load.`);
    const rest = timeField(e.rest, `${exercise}: rest`);
    const step = blank(e.step) ? null : Number(e.step);
    if (step !== null && (!Number.isFinite(step) || step <= 0 || step > 100)) throw new PlanError(`${exercise}: auto-increase must be a positive number.`);
    return { exercise, sets, reps, hold, load, unit: text(e.unit, 10) || 'lb', rest, step };
  });
}

// One performed set from training or quick logging.
export function cleanSet(s, i) {
  const exercise = text(s.exercise, 60) || 'Exercise';
  const hold = blank(s.hold) ? null : Number(s.hold);
  let reps = null;
  if (hold !== null) {
    if (!Number.isInteger(hold) || hold <= 0 || hold > 3600) throw new PlanError(`Set ${i + 1}: enter a hold time above zero.`);
  } else {
    reps = Number(s.reps);
    if (!Number.isInteger(reps) || reps <= 0 || reps > 1000) throw new PlanError(`Set ${i + 1}: enter whole reps greater than zero.`);
  }
  const load = blank(s.load) ? null : Number(s.load);
  if (load !== null && (!Number.isFinite(load) || load < 0 || load > 5000)) throw new PlanError(`Set ${i + 1}: enter a valid load.`);
  return { exercise, set: Number(s.set) || i + 1, reps, hold, load, unit: text(s.unit, 10) || 'lb' };
}

const round5 = (n) => Math.max(5, Math.round(n / 5) * 5);

// Build a starting workout from a person's goals. Each goal has unit, current
// (best, in stored units), target and direction. Returns { exercises, notes }.
export function suggestPlan(goals) {
  const exercises = [];
  const notes = [];
  for (const g of goals) {
    const best = g.current, target = g.target;
    if (g.direction === 'lower' || g.aggregation !== 'best') {
      notes.push(`${g.name}: tracked as a goal, not a gym set, so it isn’t in the workout.`);
      continue;
    }
    if (g.unit === 'reps') {
      const base = best || (target ? Math.max(1, Math.round(target * 0.4)) : null);
      if (!base) { notes.push(`${g.name}: log a first result or set a target to include it.`); continue; }
      if (base <= 3) {
        exercises.push({ exercise: g.name, sets: 5, reps: 1, hold: null, load: null, unit: 'lb', rest: 90, step: 1 });
        notes.push(`${g.name}: 5 singles while the best is ${base}; adds a rep after each full session.`);
      } else {
        const reps = Math.max(2, Math.round(base * 0.6));
        exercises.push({ exercise: g.name, sets: 4, reps, hold: null, load: null, unit: 'lb', rest: 90, step: 1 });
        notes.push(`${g.name}: 4 × ${reps} is 60% of ${best ? `best ${best}` : `40% of target ${target}`}${target ? ` toward ${target}` : ''}.`);
      }
    } else if (g.unit === 'seconds') {
      const base = best || (target ? Math.round(target * 0.5) : null);
      if (!base) { notes.push(`${g.name}: log a first result or set a target to include it.`); continue; }
      const hold = Math.max(10, round5(base * 0.7));
      exercises.push({ exercise: g.name, sets: 3, reps: null, hold, load: null, unit: 'lb', rest: 60, step: 5 });
      notes.push(`${g.name}: 3 holds of ${formatValue('seconds', hold)} is 70% of ${best ? `best ${formatValue('seconds', best)}` : 'half the target'}${target ? ` toward ${formatValue('seconds', target)}` : ''}; +5 s after each full session.`);
    } else if (g.unit === 'pounds') {
      const bestLb = best ? best / 10 : null, targetLb = target ? target / 10 : null;
      const load = bestLb ? round5(bestLb * 0.75) : targetLb ? round5(targetLb * 0.5) : null;
      if (!load) { notes.push(`${g.name}: log a first result or set a target to include it.`); continue; }
      const step = load < 50 ? 2.5 : 5;
      exercises.push({ exercise: g.name, sets: 3, reps: 5, hold: null, load, unit: 'lb', rest: 120, step });
      notes.push(`${g.name}: 3 × 5 @ ${load} lb is ${bestLb ? `75% of best ${bestLb} lb` : `half of target ${targetLb} lb`}${targetLb && bestLb ? ` toward ${targetLb} lb` : ''}; +${step} lb after each full session.`);
    } else {
      notes.push(`${g.name}: not a gym set, so it isn’t in the workout.`);
    }
  }
  return { exercises, notes };
}

// After a saved session, raise each auto-progressing exercise whose planned sets
// were all done as planned (reps, hold and load at least the plan).
export function progressTemplate(exercises, sets) {
  const changes = [];
  const next = exercises.map((ex) => {
    if (!ex.step) return ex;
    const done = sets.filter((s) => s.exercise === ex.exercise);
    if (done.length < ex.sets) return ex;
    const metPlan = done.every((s) =>
      (ex.hold ? (s.hold ?? 0) >= ex.hold : (s.reps ?? 0) >= ex.reps) &&
      (ex.load === null || ex.load === undefined || (s.load ?? 0) >= ex.load));
    if (!metPlan) return ex;
    if (ex.load !== null && ex.load !== undefined) {
      const to = Math.round((ex.load + ex.step) * 10) / 10;
      changes.push({ exercise: ex.exercise, text: `${ex.load} → ${to} lb` });
      return { ...ex, load: to };
    }
    if (ex.hold) {
      const to = Math.min(1200, ex.hold + Math.round(ex.step));
      changes.push({ exercise: ex.exercise, text: `${formatValue('seconds', ex.hold)} → ${formatValue('seconds', to)}` });
      return { ...ex, hold: to };
    }
    const to = Math.min(1000, ex.reps + Math.round(ex.step));
    changes.push({ exercise: ex.exercise, text: `${ex.reps} → ${to} reps` });
    return { ...ex, reps: to };
  });
  return { exercises: next, changes };
}
