// Create, generate and edit a person's saved workouts right on the board.
import { el } from './api.js';
import { formatValue, parseValue } from './units.js';

const $ = (s) => document.querySelector(s);
const REST = [0, 30, 45, 60, 90, 120, 150, 180, 240, 300];
const STEPS = ['', '1', '2.5', '5', '10'];
const COMMON = ['Squat', 'Back squat', 'Bench press', 'Deadlift', 'Overhead press', 'Rows', 'Lunges', 'Pushups', 'Pullups', 'Plank', 'Wall sit', 'Dead hang', 'Burpees', 'Jump rope'];
let deps; // { call, toast, openDialog, closeDialog, onSaved(personId) }
let ctx = null; // { person, template, rows: [] }

export function initPlanEditor(d) {
  deps = d;
  $('#plan-add').addEventListener('click', () => addRow());
  $('#plan-save').addEventListener('click', save);
  $('#plan-delete').addEventListener('click', remove);
}

function numStepper(value, step, label, { allowBlank = false } = {}) {
  const input = el('input', { type: 'text', inputmode: 'decimal', value: value ?? '', 'aria-label': label, autocomplete: 'off', placeholder: allowBlank ? '—' : '' });
  const bump = (d) => {
    if (input.value === '' && allowBlank && d < 0) return;
    const n = Math.max(0, Math.round((Number(input.value || 0) + d) * 10) / 10);
    input.value = allowBlank && n === 0 ? '' : String(n);
  };
  return { input, node: el('div', { class: 'stepper' },
    el('button', { type: 'button', text: '−', 'aria-label': `Decrease ${label}`, onclick: () => bump(-step) }), input,
    el('button', { type: 'button', text: '+', 'aria-label': `Increase ${label}`, onclick: () => bump(step) })) };
}

function timeStepper(seconds, label) {
  const input = el('input', { type: 'text', inputmode: 'numeric', value: seconds ? formatValue('seconds', seconds) : '0:30', 'aria-label': label, autocomplete: 'off' });
  const bump = (d) => {
    const p = parseValue('seconds', input.value, { allowZero: true });
    input.value = formatValue('seconds', Math.max(5, (p.ok ? p.value : 30) + d));
  };
  return { input, node: el('div', { class: 'stepper' },
    el('button', { type: 'button', text: '−', 'aria-label': `Decrease ${label}`, onclick: () => bump(-5) }), input,
    el('button', { type: 'button', text: '+', 'aria-label': `Increase ${label}`, onclick: () => bump(5) })) };
}

function select(options, value, label) {
  const s = el('select', { 'aria-label': label }, ...options.map(([v, t]) => el('option', { value: v, text: t })));
  s.value = String(value ?? options[0][0]);
  return s;
}

function addRow(x = { exercise: '', sets: 3, reps: 8, hold: null, load: null, rest: 90, step: null }) {
  const n = ctx.rows.length + 1;
  const name = el('input', { type: 'text', value: x.exercise, list: 'plan-ex-names', 'aria-label': `Exercise ${n} name`, maxlength: 60, autocomplete: 'off', placeholder: 'Exercise' });
  const type = select([['reps', 'Reps'], ['hold', 'Hold']], x.hold ? 'hold' : 'reps', `Exercise ${n} type`);
  const sets = numStepper(x.sets, 1, `Exercise ${n} sets`);
  const reps = numStepper(x.reps ?? 8, 1, `Exercise ${n} reps`);
  const hold = timeStepper(x.hold, `Exercise ${n} hold`);
  const load = numStepper(x.load, 5, `Exercise ${n} weight`, { allowBlank: true });
  const rest = select(REST.map((r) => [r, r ? formatValue('seconds', r) : 'None']), x.rest ?? 90, `Exercise ${n} rest`);
  const step = select(STEPS.map((v) => [v, v ? `+${v}` : 'Off']), x.step ?? '', `Exercise ${n} auto increase`);
  const amount = el('div', { class: 'plan-amount' }, reps.node, hold.node);
  const sync = () => { reps.node.hidden = type.value === 'hold'; hold.node.hidden = type.value !== 'hold'; };
  type.addEventListener('change', sync);
  sync();
  const row = { name, type, sets, reps, hold, load, rest, step };
  const node = el('div', { class: 'plan-row' },
    el('label', { class: 'plan-name' }, 'Exercise', name),
    el('label', {}, 'Type', type),
    el('label', {}, 'Sets', sets.node),
    el('label', {}, 'Reps / hold', amount),
    el('label', {}, 'Weight (lb)', load.node),
    el('label', {}, 'Rest', rest),
    el('label', {}, 'Auto +', step),
    el('button', { type: 'button', class: 'close-x', 'aria-label': `Remove exercise ${n}`, text: '✕', onclick: () => { node.remove(); ctx.rows = ctx.rows.filter((r) => r !== row); } }));
  row.node = node;
  ctx.rows.push(row);
  $('#plan-rows').append(node);
  if (!x.exercise) name.focus();
}

export async function openPlanEditor({ person, template = null, generate = false, goalNames = [] }) {
  ctx = { person, template, rows: [] };
  $('#plan-error').textContent = '';
  $('#plan-rows').replaceChildren();
  $('#plan-ex-names').replaceChildren(...[...new Set([...goalNames, ...COMMON])].map((v) => el('option', { value: v })));
  $('#plan-notes').replaceChildren();
  $('#plan-notes').hidden = true;
  $('#plan-delete').hidden = !template;
  let name = template?.name || `${person.name}'s workout`;
  let exercises = template?.exercises || [];
  $('#plan-title').textContent = template ? `${person.name} · Edit workout` : generate ? `${person.name} · Plan from goals` : `${person.name} · New workout`;
  if (generate) {
    const plan = await deps.call(`/api/plans/suggest?personId=${encodeURIComponent(person.id)}`);
    name = plan.name;
    exercises = plan.exercises;
    $('#plan-notes').hidden = false;
    $('#plan-notes').append(el('p', { class: 'eyebrow', text: 'How this plan was built' }),
      el('ul', {}, ...plan.notes.map((n) => el('li', { text: n }))),
      el('p', { class: 'muted', text: 'Adjust anything below, then Save. Auto + raises the plan after a session where every set was done as planned.' }));
    if (!exercises.length) $('#plan-error').textContent = `No gym exercises could be built from ${person.name}'s goals yet. Add exercises below.`;
  }
  $('#plan-name').value = name;
  if (exercises.length) exercises.forEach((x) => addRow(x)); else addRow();
  deps.openDialog($('#plan-dialog'));
}

function collect() {
  return ctx.rows.map((r) => ({
    exercise: r.name.value,
    sets: Number(r.sets.input.value),
    reps: r.type.value === 'hold' ? null : Number(r.reps.input.value),
    hold: r.type.value === 'hold' ? r.hold.input.value : null,
    load: r.load.input.value === '' ? null : Number(r.load.input.value),
    unit: 'lb',
    rest: Number(r.rest.value),
    step: r.step.value === '' ? null : Number(r.step.value),
  }));
}

async function save() {
  $('#plan-error').textContent = '';
  const body = { personId: ctx.person.id, name: $('#plan-name').value, exercises: collect() };
  try {
    if (ctx.template) await deps.call(`/api/templates/${ctx.template.id}`, { method: 'PUT', body });
    else await deps.call('/api/templates', { method: 'POST', body });
    deps.closeDialog($('#plan-dialog'));
    deps.toast(`Saved ${body.name} for ${ctx.person.name}`);
    await deps.onSaved(ctx.person.id);
  } catch (err) { $('#plan-error').textContent = err.message; }
}

async function remove() {
  if (!ctx.template || !confirm(`Delete ${ctx.template.name}? Past workouts stay in history.`)) return;
  try {
    await deps.call(`/api/templates/${ctx.template.id}`, { method: 'DELETE' });
    deps.closeDialog($('#plan-dialog'));
    deps.toast(`Deleted ${ctx.template.name}`);
    await deps.onSaved(ctx.person.id);
  } catch (err) { $('#plan-error').textContent = err.message; }
}
