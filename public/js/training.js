// Training mode: walks one or more people through their saved workouts set by set.
// Each person gets a lane with the current set (planned reps and load, adjustable),
// an automatic rest countdown after each set, and what comes next. Lanes live in
// localStorage on the kiosk, so a reload or a trip back to the wall keeps everyone's
// place. Only sets marked done are saved, through the same workout log as quick logging.
import { el, newSubmissionId } from './api.js';
import { formatValue } from './units.js';
import { beep, say, alarm } from './sound.js';
import { exSummary } from './workouts.js';

const KEY = 'wk-training-v1';
const DEFAULT_REST = 90;
let deps; // { call, toast, getState, openDialog, closeDialog, onChange }
let lanes = [];

const load = () => { try { lanes = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { lanes = []; } };
const persist = () => { localStorage.setItem(KEY, JSON.stringify(lanes)); deps.onChange(lanes.length); };
const $ = (s) => document.querySelector(s);
const kids = (list) => list.flat().filter((c) => c !== null && c !== undefined && c !== false);

export const activeCount = () => lanes.length;

function buildSteps(template) {
  const steps = [];
  for (const ex of template.exercises) {
    for (let set = 1; set <= ex.sets; set++) {
      steps.push({ exercise: ex.exercise, set, sets: ex.sets, reps: ex.reps, hold: ex.hold || null, load: ex.load, unit: ex.unit || 'lb', rest: Number.isFinite(ex.rest) ? ex.rest : DEFAULT_REST });
    }
  }
  return steps;
}

const loadText = (load, unit) => (load === null || load === undefined || load === '' ? '' : ` @ ${load} ${unit}`);
const amountText = (s) => (s.hold ? `hold ${formatValue('seconds', s.hold)}` : `${s.reps} reps`);
const stepText = (s) => `${s.exercise} · set ${s.set} of ${s.sets} · ${amountText(s)}${loadText(s.load, s.unit)}`;

// Planned values, but carry forward a load the person changed on an earlier set of the same exercise.
function prefill(lane) {
  const step = lane.steps[lane.index];
  const earlier = [...lane.results].reverse().find((r) => r.done && r.exercise === step.exercise);
  return { reps: step.reps, hold: step.hold, load: earlier && earlier.load !== null && earlier.load !== undefined ? earlier.load : step.load };
}

function stepper(value, step, label) {
  const input = el('input', { type: 'text', inputmode: 'decimal', value: value ?? '', 'aria-label': label, autocomplete: 'off' });
  const bump = (d) => { const n = Number(input.value || 0) + d; input.value = String(Math.max(0, Math.round(n * 10) / 10)); };
  return { input, node: el('div', { class: 'stepper' },
    el('button', { type: 'button', text: '−', 'aria-label': `Decrease ${label}`, onclick: () => bump(-step) }), input,
    el('button', { type: 'button', text: '+', 'aria-label': `Increase ${label}`, onclick: () => bump(step) })) };
}

function restLeft(lane) { return Math.max(0, Math.ceil((lane.restEndsAt - Date.now()) / 1000)); }
function holdLeft(lane) { return Math.max(0, Math.ceil((lane.holdEndsAt - Date.now()) / 1000)); }

// Hold countdown for planks, wall sits and hangs: 3-2-1 beeps, alarm at zero.
function toggleHold(lane) {
  if (lane.holdEndsAt && lane.holdEndsAt > Date.now()) { lane.holdEndsAt = 0; persist(); render(); return; }
  lane.holdEndsAt = Date.now() + lane.steps[lane.index].hold * 1000;
  lane.holdAlerted = false;
  beep(1046, 250);
  say(`${lane.personName}, go`);
  persist();
  render();
}

function renderLane(lane) {
  const done = lane.results.filter((r) => r.done).length;
  const finished = lane.index >= lane.steps.length;
  const box = el('section', { class: 'lane', 'data-lane': lane.id, 'aria-label': `${lane.personName} training` });
  box.append(el('header', { class: 'lane-head' },
    el('div', {}, el('h3', { text: lane.personName }), el('p', { text: lane.templateName })),
    el('span', { class: 'lane-progress', text: `${Math.min(lane.index, lane.steps.length)} / ${lane.steps.length} sets` }),
    el('button', { type: 'button', class: 'close-x', 'aria-label': `End ${lane.personName}'s training`, text: '✕', onclick: () => endLane(lane) })));
  const bar = el('div', { class: 'track' }, el('i', { style: `width:${(100 * Math.min(lane.index, lane.steps.length)) / lane.steps.length}%` }));
  box.append(bar);

  if (finished) {
    box.append(el('div', { class: 'lane-done' },
      el('p', { class: 'lane-big', text: 'Workout complete! 💪' }),
      el('p', { text: `${done} of ${lane.steps.length} sets done.` }),
      el('button', { type: 'button', class: 'primary lane-main', text: 'Save workout', onclick: () => saveLane(lane) })));
    return box;
  }

  const step = lane.steps[lane.index];
  const resting = lane.restEndsAt && lane.restEndsAt > Date.now();
  if (resting) {
    box.classList.add('is-resting');
    box.append(el('div', { class: 'lane-rest' },
      el('p', { class: 'eyebrow', text: 'Rest' }),
      el('p', { class: 'rest-left', text: formatValue('seconds', restLeft(lane)) }),
      el('p', { class: 'muted', text: `Next: ${stepText(step)}` }),
      el('div', { class: 'lane-row' },
        el('button', { type: 'button', text: '+30s', onclick: () => { lane.restEndsAt += 30000; persist(); } }),
        el('button', { type: 'button', class: 'primary', text: 'Skip rest', onclick: () => { lane.restEndsAt = 0; persist(); render(); } }))));
  } else {
    const pre = prefill(lane);
    const isHold = !!step.hold;
    const reps = isHold ? stepper(pre.hold, 5, `${lane.personName} hold seconds`) : stepper(pre.reps, 1, `${lane.personName} reps`);
    const loadIn = stepper(pre.load, 5, `${lane.personName} load in ${step.unit}`);
    const holding = lane.holdEndsAt && lane.holdEndsAt > Date.now();
    box.append(el('div', { class: 'lane-step' },
      el('p', { class: 'lane-big', text: step.exercise }),
      el('p', { class: 'lane-set', text: `Set ${step.set} of ${step.sets} · plan ${amountText(step)}${loadText(step.load, step.unit)}` }),
      isHold ? el('p', { class: 'lane-hold', text: formatValue('seconds', holding ? holdLeft(lane) : step.hold) }) : null,
      isHold ? el('button', { type: 'button', class: 'navy lane-main', text: holding ? 'Stop hold' : `▶ Start ${formatValue('seconds', step.hold)} hold`, onclick: () => toggleHold(lane) }) : null,
      el('div', { class: 'lane-fields' },
        el('label', {}, isHold ? 'Held (seconds)' : 'Reps', reps.node),
        el('label', {}, `Load (${step.unit})`, loadIn.node)),
      el('button', { type: 'button', class: 'primary lane-main', text: 'Done ✓', onclick: () => completeSet(lane, reps.input.value, loadIn.input.value) }),
      el('div', { class: 'lane-row' },
        el('button', { type: 'button', text: 'Skip set', onclick: () => skipSet(lane) }),
        lane.index > 0 ? el('button', { type: 'button', text: '↶ Back', onclick: () => backSet(lane) }) : null,
        el('button', { type: 'button', text: 'Finish & save', onclick: () => saveLane(lane) }))));
  }
  const upcoming = lane.steps.slice(lane.index + (resting ? 1 : 1), lane.index + 4);
  if (upcoming.length) {
    box.append(el('div', { class: 'lane-next' }, el('p', { class: 'eyebrow', text: 'Up next' }),
      el('ul', {}, ...upcoming.map((s) => el('li', { text: stepText(s) })))));
  }
  return box;
}

function render() {
  const box = $('#training-lanes');
  if (!box) return;
  box.replaceChildren(...kids([
    lanes.length ? lanes.map(renderLane) : el('div', { class: 'lane-empty' },
      el('p', { class: 'lane-big', text: 'No one is training yet.' }),
      el('p', { text: 'Tap + Add person, pick a saved workout, and the board walks you through it set by set. Several people can train at once.' })),
  ]));
  box.dataset.count = String(lanes.length);
}

function completeSet(lane, repsRaw, loadRaw) {
  const step = lane.steps[lane.index];
  const amount = Number(repsRaw);
  const load = loadRaw === '' ? null : Number(loadRaw);
  if (!Number.isInteger(amount) || amount <= 0) { deps.toast(`${lane.personName}: enter ${step.hold ? 'seconds held' : 'whole reps'} above zero.`); return; }
  if (load !== null && (!Number.isFinite(load) || load < 0)) { deps.toast(`${lane.personName}: enter a valid load.`); return; }
  lane.holdEndsAt = 0;
  lane.results[lane.index] = { exercise: step.exercise, set: step.set, reps: step.hold ? null : amount, hold: step.hold ? amount : null, load, unit: step.unit, done: true };
  lane.index += 1;
  beep(880, 120);
  if (lane.index < lane.steps.length && step.rest > 0) { lane.restEndsAt = Date.now() + step.rest * 1000; lane.alerted = false; }
  else lane.restEndsAt = 0;
  if (lane.index >= lane.steps.length) say(`${lane.personName}, workout complete`);
  persist();
  render();
}

function skipSet(lane) {
  const step = lane.steps[lane.index];
  lane.results[lane.index] = { exercise: step.exercise, set: step.set, done: false };
  lane.index += 1;
  lane.restEndsAt = 0;
  persist();
  render();
}

function backSet(lane) {
  lane.index = Math.max(0, lane.index - 1);
  lane.results.length = lane.index;
  lane.restEndsAt = 0;
  persist();
  render();
}

async function saveLane(lane) {
  const sets = lane.results.filter((r) => r && r.done).map(({ exercise, set, reps, hold, load, unit }) => ({ exercise, set, reps, hold, load, unit }));
  if (!sets.length) {
    if (!confirm(`No sets done yet for ${lane.personName}. End without saving?`)) return;
    lanes = lanes.filter((l) => l.id !== lane.id);
    persist(); render();
    return;
  }
  try {
    const r = await deps.call('/api/workouts', { method: 'POST', body: { submissionId: lane.submissionId, personId: lane.personId, templateId: lane.templateId, sets } });
    lanes = lanes.filter((l) => l.id !== lane.id);
    persist(); render();
    deps.toast(deps.progressMessage(r));
  } catch (err) { deps.toast(err.message); }
}

function endLane(lane) {
  const done = lane.results.filter((r) => r && r.done).length;
  if (done && !confirm(`End ${lane.personName}'s training without saving ${done} done set${done === 1 ? '' : 's'}? Choose Finish & save to keep them.`)) return;
  lanes = lanes.filter((l) => l.id !== lane.id);
  persist(); render();
}

export function startLane(person, template) {
  if (!template.exercises?.length) return;
  const existing = lanes.find((l) => l.personId === person.id);
  if (existing && !confirm(`${person.name} is already training ${existing.templateName}. Replace it?`)) return;
  lanes = lanes.filter((l) => l.personId !== person.id);
  lanes.push({
    id: newSubmissionId(), submissionId: newSubmissionId(), personId: person.id, personName: person.name,
    templateId: template.id, templateName: template.name, steps: buildSteps(template), index: 0, results: [], restEndsAt: 0, alerted: false,
  });
  persist();
  openTraining();
}

export function openTraining() {
  $('#training').hidden = false;
  render();
  $('#training .back-home').focus();
}

async function openPicker() {
  const st = deps.getState();
  const list = $('#train-pick-list');
  $('#train-pick-title').textContent = 'Who is training?';
  list.replaceChildren(...[...st.family, ...st.friends].map((p) => el('button', { type: 'button', onclick: () => pickWorkout(p) },
    el('span', { text: p.name }), el('small', { text: lanes.some((l) => l.personId === p.id) ? 'training now' : '' }))));
  deps.openDialog($('#train-pick'));
}

async function pickWorkout(person) {
  const profile = await deps.call(`/api/people/${encodeURIComponent(person.id)}`);
  const list = $('#train-pick-list');
  $('#train-pick-title').textContent = `${person.name} · pick a workout`;
  if (!profile.templates.length) {
    list.replaceChildren(el('p', { class: 'muted', text: `${person.name} has no saved workouts yet.` }),
      el('button', { type: 'button', class: 'navy', onclick: () => { deps.closeDialog($('#train-pick')); deps.openPlan(person); } },
        el('span', { text: '✨ Build a plan from goals' }), el('small', { text: 'review it, then Save' })),
      el('button', { type: 'button', text: '← Back', onclick: openPicker }));
    return;
  }
  list.replaceChildren(...profile.templates.map((t) => el('button', { type: 'button', onclick: () => { deps.closeDialog($('#train-pick')); startLane(person, t); } },
    el('span', { text: t.name }),
    el('small', { text: t.exercises.map(exSummary).join(' · ') }))),
  el('button', { type: 'button', text: '← Back', onclick: openPicker }));
}

// Rest countdowns tick here, also while the wall is showing.
function tick() {
  let changed = false;
  for (const lane of lanes) {
    if (lane.holdEndsAt) {
      const left = holdLeft(lane);
      const node = document.querySelector(`[data-lane="${lane.id}"] .lane-hold`);
      if (node) node.textContent = formatValue('seconds', left);
      if (left <= 3 && left > 0 && lane.lastHoldBeep !== left) { lane.lastHoldBeep = left; beep(660, 100); }
      if (left === 0 && !lane.holdAlerted) {
        lane.holdAlerted = true;
        lane.holdEndsAt = 0;
        changed = true;
        alarm();
        say(`${lane.personName}, time. Nice hold!`);
      }
    }
    if (!lane.restEndsAt) continue;
    const left = restLeft(lane);
    const node = document.querySelector(`[data-lane="${lane.id}"] .rest-left`);
    if (node) node.textContent = formatValue('seconds', left);
    if (left <= 3 && left > 0 && lane.lastBeep !== left) { lane.lastBeep = left; beep(660, 100); }
    if (left === 0 && !lane.alerted) {
      lane.alerted = true;
      lane.restEndsAt = 0;
      changed = true;
      alarm();
      const next = lane.steps[lane.index];
      say(`${lane.personName}, rest over.${next ? ` ${next.exercise}, set ${next.set}.` : ''}`);
      deps.toast(`${lane.personName}: rest over${next ? ` · ${next.exercise} set ${next.set}` : ''}`);
    }
  }
  if (changed) { persist(); render(); }
}

export function initTraining(d) {
  deps = d;
  load();
  deps.onChange(lanes.length);
  $('#training .back-home').addEventListener('click', () => { $('#training').hidden = true; });
  $('#training-add').addEventListener('click', openPicker);
  setInterval(tick, 250);
}
