// Pure domain logic: no database or request access. Unit-tested in test/unit.
import { reaches, isBetter, percentOf } from '../public/js/units.js';

const dateFormatters = new Map();
export function localDate(iso, tz) {
  let f = dateFormatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    dateFormatters.set(tz, f);
  }
  return f.format(new Date(iso)); // YYYY-MM-DD
}

export const monthOf = (day) => day.slice(0, 7);

export function addDays(day, n) {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Monday-based week start for a local YYYY-MM-DD.
export function weekStart(day) {
  const dow = new Date(day + 'T00:00:00Z').getUTCDay(); // 0 = Sunday
  return addDays(day, -((dow + 6) % 7));
}

export function daysBetween(fromDay, toDay) {
  return Math.round((Date.parse(toDay + 'T00:00:00Z') - Date.parse(fromDay + 'T00:00:00Z')) / 86400000);
}

export const byPerformed = (a, b) =>
  a.performed_at < b.performed_at ? -1 : a.performed_at > b.performed_at ? 1
    : a.saved_at < b.saved_at ? -1 : a.saved_at > b.saved_at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

const live = (results) => results.filter((r) => !r.deleted_at).sort(byPerformed);

// Value of a metric using only `results` (already filtered to one person + metric).
// opts: { tz, asOfDay (local day used for month/day windows), since (ISO, for day_count) }
export function aggregate(metric, results, { tz, asOfDay, since } = {}) {
  const rows = live(results);
  if (metric.aggregation === 'best') {
    let best = null;
    for (const r of rows) if (best === null || isBetter(metric.direction, r.value, best)) best = r.value;
    return best;
  }
  if (metric.aggregation === 'month_sum') {
    const month = monthOf(asOfDay);
    return rows.filter((r) => monthOf(localDate(r.performed_at, tz)) === month)
      .reduce((sum, r) => sum + r.value, 0);
  }
  if (metric.aggregation === 'day_count') {
    const days = new Set(rows.filter((r) => !since || r.performed_at >= since).map((r) => localDate(r.performed_at, tz)));
    return days.size;
  }
  throw new Error('Unknown aggregation ' + metric.aggregation);
}

export function currentValue(metric, results, { tz, now, activeTarget }) {
  const asOfDay = localDate(now, tz);
  const value = aggregate(metric, results, { tz, asOfDay, since: activeTarget?.effective_at });
  if (metric.aggregation === 'best') return value;
  return value; // sums and day counts start at 0
}

// Walk each target version and find the first qualifying result inside its window.
// Returns [{id, completed_at, completed_result_id}] for every target (null when not reached).
export function recomputeCompletions(metric, targets, results, tz) {
  const rows = live(results);
  return [...targets]
    .sort((a, b) => (a.effective_at < b.effective_at ? -1 : a.effective_at > b.effective_at ? 1 : a.created_at < b.created_at ? -1 : 1))
    .map((t) => {
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        if (r.source === 'baseline') continue;
        if (r.performed_at < t.effective_at) continue;
        if (t.ended_at && r.performed_at >= t.ended_at) break;
        const upTo = rows.slice(0, i + 1);
        const value = aggregate(metric, upTo, { tz, asOfDay: localDate(r.performed_at, tz), since: t.effective_at });
        if (reaches(metric.direction, value, t.value)) {
          return { id: t.id, completed_at: r.performed_at, completed_result_id: r.id };
        }
      }
      return { id: t.id, completed_at: null, completed_result_id: null };
    });
}

// Dated trend points within the visible range. Days with no results are skipped.
// best: daily best. month_sum: month-to-date running total (resets on the 1st).
// day_count: cumulative count of distinct days.
export function trendPoints(metric, results, { tz, now, rangeDays }) {
  const rows = live(results);
  const today = localDate(now, tz);
  const firstDay = rangeDays ? addDays(today, -(rangeDays - 1)) : null;
  const byDay = new Map();
  for (const r of rows) {
    const day = localDate(r.performed_at, tz);
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(r);
  }
  const days = [...byDay.keys()].sort();
  const points = [];
  if (metric.aggregation === 'best') {
    // value is the best so far (it never goes down); dayBest is that day's top result,
    // and pr marks the days that set a new best.
    let running = null;
    for (const day of days) {
      const values = byDay.get(day).map((r) => r.value);
      const dayBest = values.reduce((a, b) => (isBetter(metric.direction, b, a) ? b : a));
      const pr = running === null || isBetter(metric.direction, dayBest, running);
      if (pr) running = dayBest;
      points.push({ day, value: running, dayBest, pr });
    }
  } else if (metric.aggregation === 'month_sum') {
    let month = null, total = 0;
    for (const day of days) {
      if (monthOf(day) !== month) { month = monthOf(day); total = 0; }
      total += byDay.get(day).reduce((s, r) => s + r.value, 0);
      points.push({ day, value: total });
    }
  } else {
    let count = 0;
    for (const day of days) points.push({ day, value: ++count });
  }
  return points.filter((p) => !firstDay || p.day >= firstDay);
}

export function targetTicks(targets, { tz, now, rangeDays }) {
  const today = localDate(now, tz);
  const firstDay = rangeDays ? addDays(today, -(rangeDays - 1)) : null;
  return targets
    .filter((t) => t.ended_at || t.completed_at)
    .filter((t) => !(t.ended_at === null && t.completed_at)) // the active target is the reference line
    .map((t) => {
      const at = t.completed_at || t.ended_at;
      return { id: t.id, value: t.value, reached: !!t.completed_at, day: localDate(at, tz), at };
    })
    .filter((t) => !firstDay || t.day >= firstDay)
    .sort((a, b) => (a.at < b.at ? -1 : 1));
}

export function goalSummary(metric, results, activeTarget, { tz, now }) {
  const current = currentValue(metric, results, { tz, now, activeTarget });
  const hasHistory = results.some((r) => !r.deleted_at);
  const target = activeTarget ? activeTarget.value : null;
  const reached = target !== null && reaches(metric.direction, current, target);
  return {
    current: metric.aggregation === 'best' && !hasHistory ? null : current,
    target,
    targetId: activeTarget?.id ?? null,
    reached,
    percent: target === null ? 0 : percentOf(metric.direction, current, target),
    hasHistory,
  };
}

export function scopeLabel(metric) {
  if (metric.aggregation === 'month_sum') return 'Total this calendar month';
  if (metric.aggregation === 'day_count') return 'Days checked in since this target was set';
  return metric.direction === 'lower' ? 'Personal best · lower is faster' : 'Personal best';
}
