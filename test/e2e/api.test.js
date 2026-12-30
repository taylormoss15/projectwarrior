// Acceptance checks through the real Worker + local D1 (wrangler dev), using sample data.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, setupAdmin, pairBoard, SETUP_TOKEN, ADMIN_PASSWORD } from './harness.js';

let server, admin, board;
const goal = (state, person, metric) => state.family.find((p) => p.name === person).goals.find((g) => g.metricId === metric);
const state = async () => (await board('/api/state')).data;
const personId = async (name) => (await state()).family.find((p) => p.name === name).id;
let sid = 0;
const log = (pid, metricId, value, submissionId = 'sub-' + ++sid) => board('/api/results', { method: 'POST', body: { submissionId, personId: pid, metricId, value } });
const detail = async (pid, metricId, range = 0) => (await board(`/api/goal?personId=${pid}&metricId=${metricId}&range=${range}`)).data;

before(async () => { server = await startServer(); });
after(async () => { await server?.stop(); });

test('everything is protected before and after setup', async () => {
  const anon = client(server.base);
  assert.equal((await anon('/', { raw: true })).status, 302);
  assert.equal((await anon('/api/state')).status, 401);
  const bad = await anon('/api/auth/setup', { method: 'POST', body: { setupToken: 'nope', password: 'x'.repeat(12) } });
  assert.equal(bad.status, 403, 'wrong setup token refused');
  admin = await setupAdmin(server.base);
  const again = await anon('/api/auth/setup', { method: 'POST', body: { setupToken: SETUP_TOKEN, password: 'y'.repeat(12) } });
  assert.equal(again.status, 409, 'setup cannot be repeated');
  assert.equal((await anon('/', { raw: true })).status, 302);
  assert.equal((await anon('/admin', { raw: true })).headers.get('location'), '/login?mode=admin');
  assert.equal((await anon('/js/board.js', { raw: true })).status, 404, 'board assets need a session');
  assert.equal((await anon('/api/state')).status, 401);
  assert.equal((await anon('/api/admin/overview')).status, 401);
  assert.equal((await anon('/login', { raw: true })).status, 200, 'sign-in page is public');
  const wrong = await anon('/api/auth/login', { method: 'POST', body: { password: 'wrong password' } });
  assert.equal(wrong.status, 403);
});

test('a paired board reads the same D1 data as admin but cannot use admin routes', async () => {
  board = await pairBoard(server.base, admin);
  const s = await state();
  assert.equal(s.family.length, 7);
  assert.deepEqual(s.family.map((p) => p.name), ['Taylor', 'Heather', 'Will', 'Emma', 'Luke', 'Levi', 'Sarah']);
  assert.equal((await board('/api/admin/overview')).status, 401);
  assert.equal((await board('/api/admin/pin', { method: 'POST', body: { pin: '1234' } })).status, 401);
  // Cross-site writes are refused even with a valid cookie.
  const cross = await board('/api/habits', { method: 'POST', body: {}, origin: 'https://evil.example' });
  assert.equal(cross.status, 403);
});

test('admin bulk assignment shows up on the board (shared source of truth)', async () => {
  const before = await state();
  const levi = before.family.find((p) => p.name === 'Levi').id;
  const emma = before.family.find((p) => p.name === 'Emma').id;
  const r = await admin('/api/admin/assignments/bulk', { method: 'POST', body: {
    changes: [
      { personId: levi, metricId: 'dead-hang', assigned: true, target: '0:40', baseline: '0:12' },
      { personId: emma, metricId: 'confidence', assigned: true, target: '5' },
      { personId: emma, metricId: 'pushups', target: '45' },
      { personId: emma, metricId: 'incline-pushups', target: '12' }, // target only: assigns the exercise
    ],
  } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const after = await state();
  assert.ok(after.version > before.version, 'version counter advanced, so boards refresh');
  assert.equal(goal(after, 'Levi', 'dead-hang').target, 40);
  assert.equal(goal(after, 'Levi', 'dead-hang').current, 12);
  assert.equal(goal(after, 'Emma', 'confidence').target, 5);
  assert.equal(goal(after, 'Emma', 'pushups').target, 45);
  assert.equal(goal(after, 'Emma', 'incline-pushups')?.target, 12, 'a target on an unassigned exercise assigns it');
  const d = await detail(emma, 'pushups');
  assert.deepEqual(d.targetHistory.map((t) => t.value), [45, 40], 'target change kept the earlier version');
  const invalid = await admin('/api/admin/assignments/bulk', { method: 'POST', body: { changes: [{ personId: levi, metricId: 'incline-pushups', assigned: true, target: '0:75' }] } });
  assert.equal(invalid.status, 400);
  assert.deepEqual(invalid.data.cells, [`${levi}|incline-pushups`], 'error names the cell');
  assert.equal(goal(await state(), 'Levi', 'incline-pushups'), undefined, 'invalid bulk save applied nothing');
});

test('Taylor pushups: 37 improves best to 37/50, then 30 stays in history', async () => {
  const taylor = await personId('Taylor');
  assert.equal(goal(await state(), 'Taylor', 'pushups').current, 35);
  assert.equal((await log(taylor, 'pushups', '37')).status, 200);
  assert.equal(goal(await state(), 'Taylor', 'pushups').current, 37);
  const practice = await log(taylor, 'pushups', '30');
  assert.match(practice.data.message, /best stays 37 reps/, 'a training-day result is encouraged, not penalized');
  const s = await state();
  assert.equal(goal(s, 'Taylor', 'pushups').current, 37);
  assert.equal(goal(s, 'Taylor', 'pushups').target, 50);
  const d = await detail(taylor, 'pushups');
  assert.ok(d.history.some((h) => h.value === 30 && !h.pr));
  assert.ok(d.history.some((h) => h.value === 37 && h.pr), '37 marked as a PR');
  assert.deepEqual(d.points.slice(-1).map((p) => [p.value, p.dayBest]), [[37, 37]], 'best so far stays 37 today');
  assert.equal((await log(taylor, 'pushups', '0')).status, 400, 'logged attempts must be positive');
});

test('mile time: 8:10 beats 8:22, 8:35 keeps 8:10, 0:60 is rejected', async () => {
  const taylor = await personId('Taylor');
  assert.equal(goal(await state(), 'Taylor', 'mile-time').current, 502);
  await log(taylor, 'mile-time', '8:10');
  assert.equal(goal(await state(), 'Taylor', 'mile-time').current, 490);
  await log(taylor, 'mile-time', '8:35');
  assert.equal(goal(await state(), 'Taylor', 'mile-time').current, 490);
  const bad = await log(taylor, 'mile-time', '0:60');
  assert.equal(bad.status, 400);
});

test('miles: 2.5 on 14 shows 16.5; undo and correction update the total and trend', async () => {
  const taylor = await personId('Taylor');
  assert.equal(goal(await state(), 'Taylor', 'miles-run').current, 1400);
  const r = await log(taylor, 'miles-run', '2.5');
  assert.equal(goal(await state(), 'Taylor', 'miles-run').current, 1650);
  let d = await detail(taylor, 'miles-run');
  assert.equal(d.points.at(-1).value, 1650);
  await board(`/api/results/${r.data.result.id}`, { method: 'DELETE' });
  assert.equal(goal(await state(), 'Taylor', 'miles-run').current, 1400, 'undo');
  await board(`/api/results/${r.data.result.id}/restore`, { method: 'POST', body: {} });
  await board(`/api/results/${r.data.result.id}`, { method: 'PATCH', body: { value: '3' } });
  assert.equal(goal(await state(), 'Taylor', 'miles-run').current, 1700, 'correction');
  d = await detail(taylor, 'miles-run');
  assert.equal(d.points.at(-1).value, 1700);
});

test('family count: one per member per day; friends never count', async () => {
  const before = (await state()).trainedToday.count; // Heather, Luke (sample) + Taylor (above)
  const taylor = await personId('Taylor');
  await log(taylor, 'pullups', '9');
  await log(taylor, 'pullups', '7');
  assert.equal((await state()).trainedToday.count, before, 'repeat logs for Taylor do not add');
  const will = await personId('Will');
  await log(will, 'pushups', '19');
  assert.equal((await state()).trainedToday.count, before + 1, 'a second member adds one');
  const f = await board('/api/friends', { method: 'POST', body: { name: 'Jordan' } });
  await board('/api/exercises/add', { method: 'POST', body: { personId: f.data.id, metricId: 'pushups', target: '20' } });
  await log(f.data.id, 'pushups', '15');
  const s = await state();
  assert.equal(s.trainedToday.count, before + 1, 'friend result left the family count unchanged');
  assert.equal(s.family.length, 7);
  assert.ok(s.friends.some((x) => x.name === 'Jordan'));
  const profile = (await board(`/api/people/${f.data.id}`)).data;
  assert.equal(profile.goals[0].current, 15, 'friend has a separate log');
});

test('milestones: 50 triggers kudos once, next target 60, ticks persist; mile target faster-is-better', async () => {
  const taylor = await personId('Taylor');
  const hit = await log(taylor, 'pushups', '50', 'celebrate-50');
  assert.equal(hit.data.celebrate?.target, 50);
  const replay = await log(taylor, 'pushups', '50', 'celebrate-50');
  assert.equal(replay.data.replay, true);
  assert.equal(replay.data.celebrate, null, 'retrying a save does not replay the celebration');
  assert.equal((await detail(taylor, 'pushups')).history.filter((h) => h.value === 50).length, 1, 'idempotent save');
  assert.ok((await state()).wins.some((w) => w.person === 'Taylor' && w.metric === 'Pushups' && w.target === 50), 'named Recent Win');
  assert.equal((await board('/api/targets', { method: 'POST', body: { personId: taylor, metricId: 'pushups', value: '45' } })).status, 400, 'next target must exceed current');
  assert.equal((await board('/api/targets', { method: 'POST', body: { personId: taylor, metricId: 'pushups', value: '60' } })).status, 200);
  let g = goal(await state(), 'Taylor', 'pushups');
  assert.equal(`${g.current} / ${g.target}`, '50 / 60');
  let d = await detail(taylor, 'pushups');
  assert.deepEqual(d.ticks.map((t) => [t.value, t.reached]), [[50, true]]);
  const hit60 = await log(taylor, 'pushups', '60');
  assert.equal(hit60.data.celebrate?.target, 60);
  await board('/api/targets', { method: 'POST', body: { personId: taylor, metricId: 'pushups', value: '65' } });
  d = await detail(taylor, 'pushups');
  assert.deepEqual(d.ticks.map((t) => [t.value, t.reached]), [[50, true], [60, true]]);
  // Undo the qualifying 60: the 60 target becomes "not reached", the Recent Win disappears.
  await board(`/api/results/${hit60.data.result.id}`, { method: 'DELETE' });
  d = await detail(taylor, 'pushups');
  assert.deepEqual(d.ticks.map((t) => [t.value, t.reached]), [[50, true], [60, false]]);
  assert.ok(!(await state()).wins.some((w) => w.person === 'Taylor' && w.target === 60));
  await board(`/api/results/${hit60.data.result.id}/restore`, { method: 'POST', body: {} });
  assert.deepEqual((await detail(taylor, 'pushups')).ticks.map((t) => t.reached), [true, true]);
  // Faster-is-better: Taylor's mile target is 7:30.
  const mile = await log(taylor, 'mile-time', '7:25');
  assert.equal(mile.data.celebrate?.target, 450);
  assert.equal((await board('/api/targets', { method: 'POST', body: { personId: taylor, metricId: 'mile-time', value: '7:40' } })).status, 400, 'slower next target refused');
  assert.equal((await board('/api/targets', { method: 'POST', body: { personId: taylor, metricId: 'mile-time', value: '7:10' } })).status, 200);
});

test('replace Will’s pullups with dead hang: others untouched, history kept, restore resumes', async () => {
  const before = await state();
  const will = before.family.find((p) => p.name === 'Will');
  const willPullupsBefore = goal(before, 'Will', 'pullups');
  const r = await board('/api/exercises/replace', { method: 'POST', body: { personId: will.id, outgoingMetricId: 'pullups', incomingMetricId: 'dead-hang', target: '0:20' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const after = await state();
  const willAfter = after.family.find((p) => p.name === 'Will');
  const hang = goal(after, 'Will', 'dead-hang');
  assert.equal(hang.current, null, 'no carried-over reps');
  assert.equal(hang.target, 20);
  assert.equal(hang.featured, true, 'replacement inherits the featured slot');
  assert.equal(hang.position, willPullupsBefore.position, 'same card position');
  assert.equal(goal(after, 'Will', 'pullups'), undefined);
  assert.deepEqual(willAfter.goals.filter((g) => g.metricId !== 'dead-hang').map((g) => [g.metricId, g.current, g.target]),
    will.goals.filter((g) => g.metricId !== 'pullups').map((g) => [g.metricId, g.current, g.target]), 'Will’s other goals unchanged');
  for (const p of before.family.filter((x) => x.name !== 'Will')) {
    assert.deepEqual(after.family.find((x) => x.id === p.id).goals, p.goals, `${p.name} unchanged`);
  }
  const profile = (await board(`/api/people/${will.id}`)).data;
  const past = profile.pastGoals.find((g) => g.metricId === 'pullups');
  assert.equal(past.current, 3, 'past pullup results still readable');
  const d = await detail(will.id, 'pullups');
  assert.equal(d.status, 'retired');
  assert.ok(d.history.length >= 2);
  // Restore pullups in place of dead hang: its own history resumes.
  await board('/api/exercises/replace', { method: 'POST', body: { personId: will.id, outgoingMetricId: 'dead-hang', incomingMetricId: 'pullups', target: '5' } });
  const restored = goal(await state(), 'Will', 'pullups');
  assert.equal(restored.current, 3);
  assert.equal(restored.featured, true);
});

test('custom exercise replacement gets its own metric and history', async () => {
  const sarah = await personId('Sarah');
  const r = await board('/api/exercises/replace', { method: 'POST', body: { personId: sarah, outgoingMetricId: 'wall-sit', custom: { name: 'Monkey bars', rule: 'Rungs crossed without stopping', unit: 'reps', direction: 'higher' }, target: '6' } });
  assert.equal(r.status, 200);
  assert.match(r.data.metricId, /^m-/);
  const g = goal(await state(), 'Sarah', r.data.metricId);
  assert.equal(g.name, 'Monkey bars');
  assert.equal(g.current, null);
});

test('board can change any target, feature and remove goals; weights in pounds', async () => {
  const luke = await personId('Luke');
  // Change a target down or up at any time; the old target stays as history.
  assert.equal((await board('/api/targets', { method: 'POST', body: { personId: luke, metricId: 'pushups', value: '15', mode: 'change' } })).status, 200);
  assert.equal(goal(await state(), 'Luke', 'pushups').target, 15);
  assert.equal((await board('/api/targets', { method: 'POST', body: { personId: luke, metricId: 'pushups', value: '15', mode: 'change' } })).status, 400, 'same target refused');
  assert.deepEqual((await detail(luke, 'pushups')).targetHistory.map((t) => t.value).slice(0, 2), [15, 20]);
  // Feature a different goal on the card, then remove it: featured moves to another goal.
  await board('/api/exercises/feature', { method: 'POST', body: { personId: luke, metricId: 'plank' } });
  let goals = (await state()).family.find((p) => p.name === 'Luke').goals;
  assert.deepEqual(goals.filter((g) => g.featured).map((g) => g.metricId), ['plank']);
  await board('/api/exercises/remove', { method: 'POST', body: { personId: luke, metricId: 'plank' } });
  goals = (await state()).family.find((p) => p.name === 'Luke').goals;
  assert.equal(goals.some((g) => g.metricId === 'plank'), false);
  assert.equal(goals.filter((g) => g.featured).length, 1, 'another goal takes the card');
  assert.ok((await board(`/api/people/${luke}`)).data.pastGoals.some((g) => g.metricId === 'plank'), 'history kept');
  // Weights: library lift and a custom weight exercise, stored in tenths of a pound.
  assert.equal((await board('/api/exercises/add', { method: 'POST', body: { personId: luke, metricId: 'bench-press', target: '95' } })).status, 200);
  assert.equal((await log(luke, 'bench-press', '87.5')).status, 200);
  const bench = goal(await state(), 'Luke', 'bench-press');
  assert.equal(bench.unit, 'pounds');
  assert.equal(bench.current, 875);
  assert.equal(bench.target, 950);
  assert.equal((await log(luke, 'bench-press', '87.55')).status, 400);
  const custom = await board('/api/exercises/add', { method: 'POST', body: { personId: luke, custom: { name: 'Farmer carry', unit: 'pounds', direction: 'higher' }, target: '60' } });
  assert.equal(goal(await state(), 'Luke', custom.data.metricId).unit, 'pounds');
  // A check-in challenge target is a number of days, not one check-in.
  await board('/api/exercises/add', { method: 'POST', body: { personId: luke, metricId: 'confidence', target: '5' } });
  assert.equal(goal(await state(), 'Luke', 'confidence').target, 5);
});

test('saved workout: admin template, board logs 8/8/6, template unchanged, not on the card', async () => {
  const taylor = await personId('Taylor');
  const t = await admin('/api/admin/templates', { method: 'POST', body: { personId: taylor, name: 'Leg day', exercises: [{ exercise: 'Squat', sets: 3, reps: 8, load: 245, unit: 'lb' }] } });
  assert.equal(t.status, 200);
  const profile = (await board(`/api/people/${taylor}`)).data;
  const tpl = profile.templates.find((x) => x.name === 'Leg day');
  assert.deepEqual(tpl.exercises, [{ exercise: 'Squat', sets: 3, reps: 8, hold: null, load: 245, unit: 'lb', rest: null, step: null }]);
  const sets = [8, 8, 6].map((reps, i) => ({ exercise: 'Squat', set: i + 1, reps, load: 245, unit: 'lb' }));
  const w = await board('/api/workouts', { method: 'POST', body: { submissionId: 'w-1', personId: taylor, templateId: tpl.id, sets } });
  assert.equal(w.status, 200);
  assert.equal((await board('/api/workouts', { method: 'POST', body: { submissionId: 'w-1', personId: taylor, templateId: tpl.id, sets } })).data.replay, true);
  const after = (await board(`/api/people/${taylor}`)).data;
  assert.deepEqual(after.workouts[0].sets.map((s) => s.reps), [8, 8, 6]);
  assert.equal(after.workouts.length, 1);
  assert.deepEqual(after.templates.find((x) => x.id === tpl.id).exercises[0], { exercise: 'Squat', sets: 3, reps: 8, hold: null, load: 245, unit: 'lb', rest: null, step: null });
  const s = await state();
  assert.ok(!JSON.stringify(s.family).includes('Squat'), 'workout stays off the family cards');
});

test('plan from goals, board-side workout editing, holds and auto-progress', async () => {
  const emma = await personId('Emma');
  const goals = (await state()).family.find((p) => p.name === 'Emma').goals;
  const pushups = goals.find((g) => g.metricId === 'pushups');
  const plan = (await board(`/api/plans/suggest?personId=${emma}`)).data;
  assert.equal(plan.name, "Emma's plan");
  const names = plan.exercises.map((x) => x.exercise);
  assert.ok(names.includes('Pushups') && names.includes('Plank'));
  assert.ok(!names.includes('Mile time') && !names.includes('Miles run'), 'runs stay goals');
  assert.equal(plan.exercises.find((x) => x.exercise === 'Pushups').reps, Math.max(2, Math.round(pushups.current * 0.6)));
  assert.ok(plan.exercises.find((x) => x.exercise === 'Plank').hold > 0);
  assert.ok(plan.notes.length >= names.length);
  // Save it from the board, then tweak it.
  const created = await board('/api/templates', { method: 'POST', body: { personId: emma, name: plan.name, exercises: plan.exercises } });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const tweaked = [{ exercise: 'Goblet squat', sets: 2, reps: 10, load: 20, unit: 'lb', rest: 60, step: 2.5 }, { exercise: 'Plank', sets: 2, hold: '0:30', rest: 45, step: 5 }];
  assert.equal((await board(`/api/templates/${created.data.id}`, { method: 'PUT', body: { name: 'Emma strength', exercises: tweaked } })).status, 200);
  let tpl = (await board(`/api/people/${emma}`)).data.templates.find((t) => t.id === created.data.id);
  assert.equal(tpl.name, 'Emma strength');
  assert.deepEqual(tpl.exercises.map((x) => [x.exercise, x.reps, x.hold, x.load, x.step]), [['Goblet squat', 10, null, 20, 2.5], ['Plank', null, 30, null, 5]]);
  assert.equal((await board('/api/templates', { method: 'POST', body: { personId: emma, name: 'Bad', exercises: [{ exercise: 'Squat', sets: 3 }] } })).status, 400);
  // A full session at plan moves the plan up; a short one does not.
  const full = [1, 2].map((set) => ({ exercise: 'Goblet squat', set, reps: 10, load: 20, unit: 'lb' })).concat([1, 2].map((set) => ({ exercise: 'Plank', set, hold: 31 })));
  const r = await board('/api/workouts', { method: 'POST', body: { submissionId: 'emma-1', personId: emma, templateId: tpl.id, sets: full } });
  assert.deepEqual(r.data.progressed.map((c) => c.text), ['20 → 22.5 lb', '0:30 → 0:35']);
  const short = [{ exercise: 'Goblet squat', set: 1, reps: 10, load: 22.5 }, { exercise: 'Plank', set: 1, hold: 35 }];
  assert.deepEqual((await board('/api/workouts', { method: 'POST', body: { submissionId: 'emma-2', personId: emma, templateId: tpl.id, sets: short } })).data.progressed, []);
  tpl = (await board(`/api/people/${emma}`)).data.templates.find((t) => t.id === tpl.id);
  assert.deepEqual([tpl.exercises[0].load, tpl.exercises[1].hold], [22.5, 35]);
  const history = (await board(`/api/people/${emma}`)).data.workouts;
  assert.equal(history.find((w) => w.sets.some((x) => x.hold === 31)).sets.length, 4, 'holds stored in history');
  assert.equal((await board(`/api/templates/${tpl.id}`, { method: 'DELETE' })).status, 200);
  assert.ok(!(await board(`/api/people/${emma}`)).data.templates.some((t) => t.id === tpl.id));
});

test('saved workouts keep a rest time per exercise; times accept microwave digits', async () => {
  const heather = await personId('Heather');
  const ok = await admin('/api/admin/templates', { method: 'POST', body: { personId: heather, name: 'Upper', exercises: [{ exercise: 'Bench', sets: 2, reps: 5, load: 95, unit: 'lb', rest: '2:00' }, { exercise: 'Row', sets: 2, reps: 8, load: 50, unit: 'lb', rest: '130' }] } });
  assert.equal(ok.status, 200);
  const tpl = (await board(`/api/people/${heather}`)).data.templates.find((t) => t.name === 'Upper');
  assert.deepEqual(tpl.exercises.map((x) => x.rest), [120, 90]);
  const bad = await admin('/api/admin/templates', { method: 'POST', body: { personId: heather, name: 'Bad', exercises: [{ exercise: 'Bench', sets: 2, reps: 5, rest: '90' }] } });
  assert.equal(bad.status, 400, '0:90 is not a time');
  assert.equal((await log(heather, 'plank', '45')).status, 200, '45 means 0:45');
});

test('board PIN unlocks everyday use; admin still needs the password', async () => {
  assert.equal((await admin('/api/admin/pin', { method: 'POST', body: { pin: '12' } })).status, 400);
  assert.equal((await admin('/api/admin/pin', { method: 'POST', body: { pin: '2468' } })).status, 200);
  assert.equal((await board('/api/state')).status, 423, 'paired board locks when a PIN is set');
  assert.equal((await board('/api/version')).data.locked, true);
  assert.equal((await board('/api/auth/unlock', { method: 'POST', body: { pin: '1111' } })).status, 403);
  assert.equal((await board('/api/auth/unlock', { method: 'POST', body: { pin: '2468' } })).status, 200);
  assert.equal((await board('/api/state')).status, 200);
  assert.equal((await log(await personId('Emma'), 'pushups', '30')).status, 200, 'logging works after unlock');
  assert.equal((await board('/api/admin/settings', { method: 'PUT', body: { board: { name: 'Hacked' } } })).status, 401, 'PIN never grants admin');
  await board('/api/auth/lock', { method: 'POST', body: {} });
  assert.equal((await board('/api/state')).status, 423, 'manual lock');
  await board('/api/auth/unlock', { method: 'POST', body: { pin: '2468' } });
  await admin('/api/admin/pin', { method: 'POST', body: { pin: null } });
  assert.equal((await board('/api/state')).status, 200);
});

test('board link and optional PIN sign-in get a forgetful TV back in', async () => {
  const link = (await admin('/api/admin/board-link', { method: 'POST', body: {} })).data.url;
  const path = new URL(link).pathname;
  assert.match(path, /^\/b\/[0-9a-f]{64}$/);
  const tv = client(server.base);
  const res = await tv(path, { raw: true });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/');
  assert.match(res.headers.getSetCookie().join(';'), /wk_board=.*SameSite=Lax/);
  assert.equal((await tv('/api/state')).status, 200, 'board link signs the board in');
  assert.equal((await tv('/api/admin/overview')).status, 401, 'never admin');
  assert.equal((await tv(path, { raw: true })).headers.get('location'), '/', 'already signed in: no new session');
  const stranger = client(server.base);
  assert.equal((await stranger('/b/' + '0'.repeat(64), { raw: true })).headers.get('location'), '/login?link=invalid');
  const newer = (await admin('/api/admin/board-link', { method: 'POST', body: {} })).data.url;
  assert.equal((await client(server.base)(path, { raw: true })).headers.get('location'), '/login?link=invalid', 'replacing revokes the old link');
  await admin('/api/admin/board-link', { method: 'DELETE' });
  assert.equal((await client(server.base)(new URL(newer).pathname, { raw: true })).headers.get('location'), '/login?link=invalid', 'turned off');
  assert.equal((await tv('/api/state')).status, 200, 'boards already signed in stay in');

  // PIN sign-in is off until the owner turns it on.
  const kiosk = client(server.base);
  await admin('/api/admin/pin', { method: 'POST', body: { pin: '1357' } });
  assert.equal((await kiosk('/api/auth/pin-signin', { method: 'POST', body: { pin: '1357' } })).status, 403);
  await admin('/api/admin/settings', { method: 'PUT', body: { board: { pinSignIn: true } } });
  assert.equal((await kiosk('/api/auth/status')).data.pinSignIn, true);
  assert.equal((await kiosk('/api/auth/pin-signin', { method: 'POST', body: { pin: '0000' } })).status, 403);
  assert.equal((await kiosk('/api/auth/pin-signin', { method: 'POST', body: { pin: '1357' } })).status, 200);
  assert.equal((await kiosk('/api/state')).status, 200);
  assert.equal((await kiosk('/api/admin/overview')).status, 401);
  await admin('/api/admin/settings', { method: 'PUT', body: { board: { pinSignIn: false } } });
  await admin('/api/admin/pin', { method: 'POST', body: { pin: null } });
  await board('/api/auth/unlock', { method: 'POST', body: { pin: '1357' } });
  assert.equal((await board('/api/state')).status, 200);
});

test('theme and view persist in D1; admin settings validate', async () => {
  await board('/api/board/prefs', { method: 'PUT', body: { theme: 'dark', view: 'all' } });
  const s = await state();
  assert.equal(s.board.theme, 'dark');
  assert.equal(s.board.view, 'all');
  assert.equal((await admin('/api/admin/settings', { method: 'PUT', body: { apps: [{ key: 'tv', label: 'TV', url: 'http://insecure.example' }] } })).status, 400);
  assert.equal((await admin('/api/admin/settings', { method: 'PUT', body: { apps: [{ key: 'lifting', label: 'Lifting Log', url: 'https://example.com/lift', mode: 'tab' }] } })).status, 200);
  assert.equal((await state()).apps[0].configured, true);
});

test('backup and restore with explicit confirmation', async () => {
  const backup = (await admin('/api/admin/backup')).data;
  assert.equal(backup.app, 'warrior-kid-way');
  assert.ok(!JSON.stringify(backup).includes('pbkdf2'), 'no secrets in backups');
  const taylor = await personId('Taylor');
  await log(taylor, 'pushups', '66');
  assert.equal(goal(await state(), 'Taylor', 'pushups').current, 66);
  const preview = await admin('/api/admin/restore/preview', { method: 'POST', body: { backup } });
  assert.equal(preview.status, 200);
  assert.ok(preview.data.counts.results.current > preview.data.counts.results.incoming);
  assert.equal((await admin('/api/admin/restore', { method: 'POST', body: { backup, confirm: 'yes' } })).status, 400);
  const r = await admin('/api/admin/restore', { method: 'POST', body: { backup, confirm: 'REPLACE' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(goal(await state(), 'Taylor', 'pushups').current, 60, 'restored to the backup');
  assert.equal((await admin('/api/admin/restore/preview', { method: 'POST', body: { backup: { nope: 1 } } })).status, 400);
});

test('data survives a server restart (durable D1)', async () => {
  const before = await state();
  await server.stop({ keep: true });
  server = await startServer({ persistDir: server.dir });
  const b2 = client(server.base);
  for (const [k, v] of board.jar) b2.jar.set(k, v);
  const after = (await b2('/api/state')).data;
  assert.deepEqual(after.family.map((p) => p.goals), before.family.map((p) => p.goals));
  assert.equal(after.board.theme, 'dark');
  board = b2;
});

test('rate limiting on admin sign-in', async () => {
  const anon = client(server.base);
  for (let i = 0; i < 5; i++) await anon('/api/auth/login', { method: 'POST', body: { password: 'nope nope nope' } });
  const r = await anon('/api/auth/login', { method: 'POST', body: { password: ADMIN_PASSWORD } });
  assert.equal(r.status, 429, 'locked out after repeated failures even with the right password');
});

test('forgot password: the setup token resets the admin password and clears the lockout', async () => {
  const anon = client(server.base);
  // The previous test locked admin sign-in for this address.
  assert.equal((await anon('/api/auth/login', { method: 'POST', body: { password: ADMIN_PASSWORD } })).status, 429);
  assert.equal((await anon('/api/auth/reset', { method: 'POST', body: { setupToken: 'wrong', password: 'a brand new password' } })).status, 403);
  assert.equal((await anon('/api/auth/reset', { method: 'POST', body: { setupToken: SETUP_TOKEN, password: 'short' } })).status, 400);
  const r = await anon('/api/auth/reset', { method: 'POST', body: { setupToken: SETUP_TOKEN, password: 'a brand new password' } });
  assert.equal(r.status, 200);
  assert.equal((await anon('/api/admin/overview')).status, 200, 'signed in after reset');
  const fresh = client(server.base);
  assert.equal((await fresh('/api/auth/login', { method: 'POST', body: { password: ADMIN_PASSWORD } })).status, 403, 'old password gone');
  assert.equal((await fresh('/api/auth/login', { method: 'POST', body: { password: 'a brand new password' } })).status, 200, 'lockout cleared, new password works');
});
