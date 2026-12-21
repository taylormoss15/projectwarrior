import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestPlan, progressTemplate, cleanExercises, cleanSet, PlanError } from '../../src/plans.js';

const goal = (name, unit, current, target, extra = {}) => ({ name, unit, current, target, direction: 'higher', aggregation: 'best', ...extra });

test('plans scale from the current best', () => {
  const { exercises, notes } = suggestPlan([
    goal('Pushups', 'reps', 35, 50),
    goal('Pullups', 'reps', 2, 5),
    goal('Plank', 'seconds', 105, 150),
    goal('Bench press', 'pounds', 2000, 2250),
    goal('Mile time', 'seconds', 502, 450, { direction: 'lower' }),
    goal('Miles run', 'hundredths_mile', 1400, 2500, { aggregation: 'month_sum' }),
  ]);
  const by = Object.fromEntries(exercises.map((e) => [e.exercise, e]));
  assert.deepEqual([by.Pushups.sets, by.Pushups.reps, by.Pushups.step], [4, 21, 1], '60% of 35');
  assert.deepEqual([by.Pullups.sets, by.Pullups.reps], [5, 1], 'singles while best ≤ 3');
  assert.deepEqual([by.Plank.sets, by.Plank.hold, by.Plank.reps, by.Plank.step], [3, 75, null, 5], '70% of 1:45, rounded to 5 s');
  assert.deepEqual([by['Bench press'].reps, by['Bench press'].load, by['Bench press'].step], [5, 150, 5], '75% of 200 lb');
  assert.equal(by['Mile time'], undefined);
  assert.equal(by['Miles run'], undefined);
  assert.equal(notes.length, 6);
});

test('no best yet: start from the target', () => {
  const { exercises } = suggestPlan([goal('Deadlift', 'pounds', null, 950), goal('Dead hang', 'seconds', null, 30), goal('Wall sit', 'seconds', null, null)]);
  assert.equal(exercises.find((e) => e.exercise === 'Deadlift').load, 50, 'half of 95 lb, rounded to 5');
  assert.equal(exercises.find((e) => e.exercise === 'Deadlift').step, 5);
  assert.equal(exercises.find((e) => e.exercise === 'Dead hang').hold, 10, 'never under 10 s');
  assert.equal(exercises.some((e) => e.exercise === 'Wall sit'), false);
});

test('auto-progress only after every planned set meets the plan', () => {
  const plan = [
    { exercise: 'Squat', sets: 3, reps: 5, hold: null, load: 245, step: 5 },
    { exercise: 'Plank', sets: 2, reps: null, hold: 60, load: null, step: 5 },
    { exercise: 'Pushups', sets: 2, reps: 10, hold: null, load: null, step: 1 },
    { exercise: 'Curl', sets: 1, reps: 10, hold: null, load: 20, step: null },
  ];
  const sets = [
    ...[5, 5, 5].map((reps) => ({ exercise: 'Squat', reps, load: 245 })),
    { exercise: 'Plank', hold: 60 }, { exercise: 'Plank', hold: 62 },
    { exercise: 'Pushups', reps: 10 }, { exercise: 'Pushups', reps: 8 },
    { exercise: 'Curl', reps: 10, load: 20 },
  ];
  const { exercises, changes } = progressTemplate(plan, sets);
  assert.equal(exercises[0].load, 250);
  assert.equal(exercises[1].hold, 65);
  assert.equal(exercises[2].reps, 10, 'a missed set does not progress');
  assert.equal(exercises[3].load, 20, 'no step, no change');
  assert.deepEqual(changes.map((c) => c.text), ['245 → 250 lb', '1:00 → 1:05']);
});

test('exercise and set validation', () => {
  const [hold] = cleanExercises([{ exercise: 'Plank', sets: 3, hold: '1:15' }]);
  assert.deepEqual([hold.hold, hold.reps], [75, null]);
  assert.throws(() => cleanExercises([{ exercise: 'Squat', sets: 3 }]), PlanError, 'needs reps or a hold');
  assert.deepEqual(cleanSet({ exercise: 'Plank', hold: 70 }, 0).hold, 70);
  assert.throws(() => cleanSet({ exercise: 'Squat', reps: 0 }, 0), PlanError);
});
