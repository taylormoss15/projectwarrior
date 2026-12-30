import test from 'node:test';
import assert from 'node:assert/strict';
import { parseValue, formatValue, percentOf } from '../../public/js/units.js';
import { recomputeCompletions, trendPoints, aggregate, weekStart, localDate, targetTicks } from '../../src/logic.js';

const TZ = 'America/Denver';
const r = (id, value, performed_at, extra = {}) => ({ id, value, performed_at, saved_at: performed_at, source: 'entry', deleted_at: null, ...extra });
const pushups = { aggregation: 'best', direction: 'higher', unit: 'reps' };
const mile = { aggregation: 'best', direction: 'lower', unit: 'seconds' };
const miles = { aggregation: 'month_sum', direction: 'higher', unit: 'hundredths_mile' };

test('time parsing requires m:ss with seconds 00–59', () => {
  assert.deepEqual(parseValue('seconds', '8:10'), { ok: true, value: 490 });
  assert.equal(parseValue('seconds', '0:60').ok, false);
  assert.deepEqual(parseValue('seconds', '45'), { ok: true, value: 45 }, 'digits work like a microwave');
  assert.deepEqual(parseValue('seconds', '130'), { ok: true, value: 90 });
  assert.equal(parseValue('seconds', '90').ok, false, '0:90 is not a time');
  assert.equal(parseValue('seconds', '1:').ok, false);
  assert.equal(parseValue('seconds', '0:00').ok, false);
  assert.equal(parseValue('seconds', '0:00', { allowZero: true }).ok, true);
});

test('distance parses to integer hundredths without float drift', () => {
  assert.deepEqual(parseValue('hundredths_mile', '2.5'), { ok: true, value: 250 });
  assert.deepEqual(parseValue('hundredths_mile', '0.07'), { ok: true, value: 7 });
  assert.equal(parseValue('hundredths_mile', '1.234').ok, false);
  assert.equal(formatValue('hundredths_mile', 1650), '16.5');
  assert.equal(formatValue('hundredths_mile', 1407), '14.07');
});

test('reps must be whole positive numbers for logs; zero baseline allowed in setup', () => {
  assert.equal(parseValue('reps', '0').ok, false);
  assert.equal(parseValue('reps', '0', { allowZero: true }).ok, true);
  assert.equal(parseValue('reps', '3.5').ok, false);
});

test('progress: higher uses current/target, mile uses target/best, capped at 100', () => {
  assert.equal(percentOf('higher', 35, 50), 70);
  assert.equal(percentOf('higher', 60, 50), 100);
  assert.equal(Math.round(percentOf('lower', 502, 450)), 90);
  assert.equal(percentOf('lower', 440, 450), 100);
});

test('best keeps the highest set; later lower set stays in history', () => {
  const rows = [r('a', 35, '2026-12-01T15:00:00Z', { source: 'baseline' }), r('b', 37, '2026-12-02T15:00:00Z'), r('c', 30, '2026-12-03T15:00:00Z')];
  assert.equal(aggregate(pushups, rows, { tz: TZ }), 37);
  assert.equal(aggregate(mile, [r('a', 502, '2026-12-01T15:00:00Z'), r('b', 490, '2026-12-02T15:00:00Z'), r('c', 515, '2026-12-03T15:00:00Z')], { tz: TZ }), 490);
});

test('monthly miles sum within the local month and reset next month', () => {
  const rows = [r('a', 1400, '2026-12-01T15:00:00Z'), r('b', 250, '2026-12-10T15:00:00Z'), r('c', 300, '2027-01-01T15:00:00Z')];
  assert.equal(aggregate(miles, rows, { tz: TZ, asOfDay: '2026-12-15' }), 1650);
  assert.equal(aggregate(miles, rows, { tz: TZ, asOfDay: '2027-01-02' }), 300);
  // 05:00 UTC on Jan 1 is still Dec 31 in Denver.
  assert.equal(localDate('2027-01-01T05:00:00Z', TZ), '2026-12-31');
  const pts = trendPoints(miles, rows, { tz: TZ, now: '2027-01-02T18:00:00Z', rangeDays: 0 });
  assert.deepEqual(pts.map((p) => p.value), [1400, 1650, 300]);
});

test('completion: first qualifying result per target window; undo recomputes', () => {
  const targets = [
    { id: 't50', value: 50, effective_at: '2026-11-01T00:00:00Z', ended_at: '2026-12-05T00:00:00Z', created_at: '2026-11-01T00:00:00Z' },
    { id: 't60', value: 60, effective_at: '2026-12-05T00:00:00Z', ended_at: null, created_at: '2026-12-05T00:00:00Z' },
  ];
  const rows = [r('base', 35, '2026-11-01T00:00:00Z', { source: 'baseline' }), r('x', 50, '2026-12-04T15:00:00Z'), r('y', 61, '2026-12-06T15:00:00Z')];
  const out = recomputeCompletions(pushups, targets, rows, TZ);
  assert.equal(out[0].completed_result_id, 'x');
  assert.equal(out[1].completed_result_id, 'y');
  const undone = recomputeCompletions(pushups, targets, rows.map((x) => (x.id === 'x' ? { ...x, deleted_at: 'now' } : x)), TZ);
  assert.equal(undone[0].completed_result_id, null);
  // Ticks: the superseded unreached 50 shows at its end date; the active 60 is the reference line.
  const ticks = targetTicks(targets.map((t, i) => ({ ...t, completed_at: undone[i].completed_at })), { tz: TZ, now: '2026-12-10T00:00:00Z', rangeDays: 0 });
  assert.deepEqual(ticks.map((t) => [t.value, t.reached]), [[50, false]]);
});

test('baseline never counts as a completion', () => {
  const targets = [{ id: 't', value: 30, effective_at: '2026-11-01T00:00:00Z', ended_at: null, created_at: '2026-11-01T00:00:00Z' }];
  const out = recomputeCompletions(pushups, targets, [r('b', 40, '2026-11-02T00:00:00Z', { source: 'baseline' })], TZ);
  assert.equal(out[0].completed_result_id, null);
});

test('week starts on Monday', () => {
  assert.equal(weekStart('2026-12-11'), '2026-12-07'); // Friday -> Monday
  assert.equal(weekStart('2026-12-13'), '2026-12-07'); // Sunday -> previous Monday
});

test('weights parse to tenths of a pound', () => {
  assert.deepEqual(parseValue('pounds', '245'), { ok: true, value: 2450 });
  assert.deepEqual(parseValue('pounds', '247.5'), { ok: true, value: 2475 });
  assert.equal(parseValue('pounds', '247.55').ok, false);
  assert.equal(formatValue('pounds', 2475), '247.5');
  assert.equal(formatValue('pounds', 2450), '245');
});

test('best-so-far trend never goes down; training days are dots below it', () => {
  const rows = [r('a', 35, '2026-12-01T15:00:00Z'), r('b', 30, '2026-12-02T15:00:00Z'), r('c', 38, '2026-12-03T15:00:00Z'), r('d', 25, '2026-12-04T15:00:00Z')];
  const pts = trendPoints(pushups, rows, { tz: TZ, now: '2026-12-05T18:00:00Z', rangeDays: 0 });
  assert.deepEqual(pts.map((p) => p.value), [35, 35, 38, 38]);
  assert.deepEqual(pts.map((p) => p.dayBest), [35, 30, 38, 25]);
  assert.deepEqual(pts.map((p) => p.pr), [true, false, true, false]);
  const mile2 = trendPoints(mile, [r('a', 502, '2026-12-01T15:00:00Z'), r('b', 530, '2026-12-02T15:00:00Z'), r('c', 490, '2026-12-03T15:00:00Z')], { tz: TZ, now: '2026-12-05T18:00:00Z', rangeDays: 0 });
  assert.deepEqual(mile2.map((p) => p.value), [502, 502, 490], 'faster is better for the mile');
});
