// Desktop admin. Keyboard-friendly forms over the /api/admin endpoints.
import { api, el } from './api.js';
import { formatValue, formatWithUnit, UNIT_LABEL } from './units.js';

const $ = (s) => document.querySelector(s);
const kids = (list) => list.flat().filter((c) => c !== null && c !== undefined && c !== false);
const put = (node, ...children) => node.replaceChildren(...kids(children));
let data = null;
const dirty = new Map(); // "personId|metricId" -> {assigned, target, baseline}
const featuredDirty = {};

let flashTimer;
function flash(message, bad = false) {
  const f = $('#flash');
  f.textContent = message;
  f.className = 'flash' + (bad ? ' bad' : '');
  f.hidden = false;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => { f.hidden = true; }, bad ? 7000 : 3500);
}
async function call(path, opts) {
  try { return await api(path, opts); } catch (err) {
    if (err.status === 401) location.href = '/login?mode=admin';
    throw err;
  }
}
const field = (label, input, cls) => el('label', { class: cls }, label, input);
const input = (attrs) => el('input', { type: 'text', autocomplete: 'off', ...attrs });

async function load() {
  data = await call('/api/admin/overview');
  $('#admin-title').textContent = data.settings.board?.name || 'Warrior Kid Way';
  renderPeople();
  renderHome();
  renderApps();
  renderData();
}

function route() {
  const id = (location.hash || '#people').slice(1);
  for (const s of document.querySelectorAll('.panel')) s.hidden = s.id !== id;
  for (const a of document.querySelectorAll('.admin-top nav a')) {
    if (a.getAttribute('href') === '#' + id) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
}
window.addEventListener('hashchange', route);
window.addEventListener('beforeunload', (e) => { if (dirty.size || Object.keys(featuredDirty).length) e.preventDefault(); });

// ============ People and goals ============
const activePeople = () => data.people.filter((p) => !p.archived);
const cellOf = (pid, mid) => data.cells.find((c) => c.personId === pid && c.metricId === mid);
const metricOf = (mid) => data.metrics.find((m) => m.id === mid);
const fmt = (unit, v) => (v === null || v === undefined ? '' : formatValue(unit === 'checkin' ? 'reps' : unit, v));

function renderPeople() {
  const box = $('#people');
  put(box,
    el('h2', { text: 'People and goals' }),
    el('p', { class: 'muted', text: 'Set up the seven family positions, friends, exercise assignments and targets. Bulk changes save only when you choose Save all changes. Past results are always kept.' }),
    rosterCard(), gridCard(), libraryCard(), templatesCard(), historyCard());
}

function rosterCard() {
  const family = data.people.filter((p) => p.kind === 'family' && !p.archived).sort((a, b) => a.position - b.position);
  const others = data.people.filter((p) => p.kind === 'friend' || p.archived);
  const table = el('table', {}, el('thead', {}, el('tr', {}, ...['Position', 'Name', 'Role or age label', 'Daily habits (blank = board default)', 'Status', ''].map((h) => el('th', { text: h })))));
  const tbody = el('tbody');
  const row = (p, i) => {
    const name = input({ value: p.name, 'aria-label': `Name for ${p.name}`, maxlength: 50 });
    const role = input({ value: p.role, 'aria-label': `Role for ${p.name}`, maxlength: 30 });
    const habits = input({ value: p.habits ? p.habits.join(', ') : '', placeholder: (data.settings.habits || []).join(', '), 'aria-label': `Habits for ${p.name}` });
    const save = el('button', { type: 'button', text: 'Save', onclick: async () => {
      try {
        await call(`/api/admin/people/${p.id}`, { method: 'PATCH', body: { name: name.value, role: role.value, habits: habits.value.split(',').map((h) => h.trim()).filter(Boolean) } });
        flash(`${name.value} saved`); await load();
      } catch (err) { flash(err.message, true); }
    } });
    const archive = el('button', { type: 'button', class: p.archived ? '' : 'danger', text: p.archived ? 'Restore' : 'Archive', onclick: async () => {
      if (!p.archived && !confirm(`Archive ${p.name}? Their history is kept and they leave the board.`)) return;
      try { await call(`/api/admin/people/${p.id}`, { method: 'PATCH', body: { archived: !p.archived } }); flash('Saved'); await load(); } catch (err) { flash(err.message, true); }
    } });
    const move = (d) => async () => {
      const ids = family.map((x) => x.id);
      const j = i + d;
      if (j < 0 || j >= ids.length) return;
      [ids[i], ids[j]] = [ids[j], ids[i]];
      await call('/api/admin/people/reorder', { method: 'POST', body: { ids } });
      flash('Card order saved'); await load();
    };
    const pos = p.kind === 'family' && !p.archived
      ? el('span', {}, `${i + 1} `, el('button', { type: 'button', text: '↑', 'aria-label': `Move ${p.name} earlier`, disabled: i === 0, onclick: move(-1) }), el('button', { type: 'button', text: '↓', 'aria-label': `Move ${p.name} later`, disabled: i === family.length - 1, onclick: move(1) }))
      : el('span', { class: 'pill', text: p.kind === 'friend' ? 'Friend' : 'Family' });
    return el('tr', {}, el('td', {}, pos), el('td', {}, name), el('td', {}, role), el('td', {}, habits), el('td', { text: p.archived ? 'Archived' : 'Active' }), el('td', {}, save, ' ', archive));
  };
  family.forEach((p, i) => tbody.append(row(p, i)));
  others.forEach((p) => tbody.append(row(p, -1)));
  table.append(tbody);
  const addName = input({ maxlength: 50, required: true });
  const addRole = input({ maxlength: 30 });
  const addKind = el('select', {}, el('option', { value: 'friend', text: 'Friend' }), el('option', { value: 'family', text: 'Family' }));
  const addForm = el('form', { class: 'row', onsubmit: async (e) => {
    e.preventDefault();
    try { await call('/api/admin/people', { method: 'POST', body: { name: addName.value, role: addRole.value, kind: addKind.value } }); flash(`${addName.value} added`); await load(); }
    catch (err) { flash(err.message, true); }
  } }, field('Name', addName), field('Role or age label', addRole), field('Type', addKind, 'narrow'), el('button', { type: 'submit', class: 'primary', text: 'Add person' }));
  const familyCount = family.length;
  return el('div', { class: 'card' }, el('h3', { text: 'Roster' }),
    familyCount !== 7 ? el('p', { class: 'errors', text: `The board is designed for seven family cards (four over three). There are ${familyCount} active family members.` }) : null,
    table, el('h3', { text: 'Add family member or friend', style: 'margin-top:16px' }), addForm);
}

function gridCard() {
  const metrics = data.metrics.filter((m) => m.library);
  const people = activePeople().sort((a, b) => (a.kind === b.kind ? a.position - b.position : a.kind === 'family' ? -1 : 1));
  const table = el('table', {}, el('thead', {}, el('tr', {}, el('th', { text: 'Person' }), ...metrics.map((m) => el('th', { text: `${m.name} (${m.unitLabel})` })), el('th', { text: 'Custom exercises' }))));
  const tbody = el('tbody');
  for (const p of people) {
    const tr = el('tr', {}, el('td', {}, el('strong', { text: p.name }), el('br'), el('small', { text: p.kind === 'friend' ? 'Friend' : p.role || 'Family' })));
    for (const m of metrics) tr.append(el('td', {}, gridCell(p, m)));
    const customs = data.cells.filter((c) => c.personId === p.id && !metricOf(c.metricId)?.library);
    tr.append(el('td', {}, ...customs.map((c) => gridCell(p, metricOf(c.metricId), true))));
    tbody.append(tr);
  }
  table.append(tbody);
  const saveBtn = el('button', { type: 'button', class: 'primary', id: 'save-grid', text: 'Save all changes', onclick: saveGrid });
  const discard = el('button', { type: 'button', text: 'Discard changes', onclick: () => { dirty.clear(); for (const k of Object.keys(featuredDirty)) delete featuredDirty[k]; renderPeople(); } });
  return el('div', { class: 'card' },
    el('h3', { text: 'Assign exercises and targets' }),
    el('p', { class: 'muted', text: 'Tick to assign. Target is the active goal; Start is an optional starting result (0 or blank for none). ★ picks the featured goal shown in Overview. Changing a target creates a dated target version; unassigning keeps all past results under Past exercises.' }),
    copyTool(metrics, people),
    el('div', { class: 'grid-wrap' }, table),
    el('div', { class: 'actions' }, el('span', { id: 'grid-errors', class: 'errors' }), discard, saveBtn));
}

function gridCell(p, m, custom = false) {
  const key = p.id + '|' + m.id;
  const c = cellOf(p.id, m.id);
  const d = dirty.get(key) || {};
  const assigned = d.assigned ?? (c?.status === 'active');
  const box = el('div', { class: 'cell' + (dirty.has(key) ? ' dirty' : '') + (assigned ? '' : ' inactive'), 'data-cell': key });
  const chk = el('input', { type: 'checkbox', checked: assigned, 'aria-label': `Assign ${m.name} to ${p.name}` });
  const target = input({ value: d.target ?? fmt(m.unit, c?.target), placeholder: m.unit === 'seconds' ? 'm:ss' : m.unit === 'checkin' ? 'days' : '', 'aria-label': `${p.name} ${m.name} target` });
  const baseline = input({ value: d.baseline ?? fmt(m.unit, c?.baseline), placeholder: '0', 'aria-label': `${p.name} ${m.name} starting result`, disabled: m.unit === 'checkin' });
  const isFeatured = (featuredDirty[p.id] ?? data.cells.find((x) => x.personId === p.id && x.featured)?.metricId) === m.id;
  const star = el('input', { type: 'radio', name: 'featured-' + p.id, checked: isFeatured, 'aria-label': `Feature ${m.name} for ${p.name}` });
  const mark = () => {
    dirty.set(key, { assigned: chk.checked, target: target.value, baseline: m.unit === 'checkin' ? undefined : baseline.value });
    box.classList.add('dirty');
    box.classList.toggle('inactive', !chk.checked);
  };
  chk.addEventListener('change', mark);
  // Typing a target or starting result assigns the exercise; a target on an unassigned
  // exercise would otherwise be saved but never shown.
  const assignOnInput = (input) => input.addEventListener('input', () => {
    if (input.value.trim() && input.value.trim() !== '0') chk.checked = true;
    mark();
  });
  assignOnInput(target);
  assignOnInput(baseline);
  star.addEventListener('change', () => { featuredDirty[p.id] = m.id; box.classList.add('dirty'); });
  put(box, chk, el('strong', { text: custom ? m.name : 'Assigned' }),
    el('label', {}, 'Target'), target, el('label', {}, 'Start'), baseline,
    el('label', {}, star, '★ featured'), el('span'),
    c?.entries ? el('span', { class: 'entries', text: `${c.entries} logged result${c.entries === 1 ? '' : 's'}` }) : null);
  return box;
}

function copyTool(metrics, people) {
  const metric = el('select', { 'aria-label': 'Exercise to copy' }, ...metrics.map((m) => el('option', { value: m.id, text: m.name })));
  const target = input({ 'aria-label': 'Target to copy', placeholder: 'target' });
  const baseline = input({ 'aria-label': 'Starting result to copy', placeholder: 'start (optional)' });
  const checks = people.map((p) => ({ p, box: el('input', { type: 'checkbox', 'aria-label': `Copy to ${p.name}` }) }));
  return el('details', { class: 'card', style: 'margin:0 0 12px' }, el('summary', { text: 'Copy one exercise to several people' }),
    el('div', { class: 'row', style: 'margin-top:10px' }, field('Exercise', metric), field('Target', target, 'narrow'), field('Start', baseline, 'narrow')),
    el('div', { class: 'row', style: 'margin:10px 0' }, ...checks.map(({ p, box }) => el('label', { style: 'flex:0 0 auto;display:flex;gap:6px;align-items:center' }, box, p.name))),
    el('button', { type: 'button', text: 'Apply to the grid (not saved yet)', onclick: () => {
      for (const { p, box } of checks) {
        if (!box.checked) continue;
        const key = p.id + '|' + metric.value;
        dirty.set(key, { assigned: true, target: target.value, baseline: baseline.value || dirty.get(key)?.baseline });
      }
      renderPeople();
      flash('Copied into the grid. Review and adjust targets, then choose Save all changes.');
    } }));
}

async function saveGrid() {
  const changes = [...dirty.entries()].map(([k, v]) => {
    const [personId, metricId] = k.split('|');
    return { personId, metricId, assigned: v.assigned, target: v.target, baseline: v.baseline };
  });
  try {
    await call('/api/admin/assignments/bulk', { method: 'POST', body: { changes, featured: featuredDirty } });
    dirty.clear();
    for (const k of Object.keys(featuredDirty)) delete featuredDirty[k];
    flash(`Saved ${changes.length} change${changes.length === 1 ? '' : 's'}. The board updates within a few seconds.`);
    await load();
    $('#grid-errors').style.color = 'var(--good)';
    $('#grid-errors').textContent = `Saved ${changes.length} change${changes.length === 1 ? '' : 's'} at ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`;
  } catch (err) {
    $('#grid-errors').textContent = [err.message, ...(err.data?.errors || [])].join(' ');
    for (const k of err.data?.cells || []) document.querySelector(`[data-cell="${CSS.escape(k)}"]`)?.classList.add('bad');
    document.querySelector('.cell.bad')?.scrollIntoView({ block: 'center', inline: 'center' });
    flash('Nothing was saved. Fix the cells outlined in red, then Save again.', true);
  }
}

function libraryCard() {
  const name = input({ maxlength: 60 });
  const rule = input({ maxlength: 120, placeholder: 'One unbroken set' });
  const unit = el('select', {}, ...Object.entries({ reps: 'Reps', seconds: 'Time (m:ss)', pounds: 'Weight (lb)', hundredths_mile: 'Miles', checkin: 'Check-in days' }).map(([v, t]) => el('option', { value: v, text: t })));
  const direction = el('select', {}, el('option', { value: 'higher', text: 'Higher is better' }), el('option', { value: 'lower', text: 'Lower is better' }));
  const aggregation = el('select', {}, el('option', { value: 'best', text: 'Personal best' }), el('option', { value: 'month_sum', text: 'Monthly total' }));
  return el('details', { class: 'card' }, el('summary', {}, el('strong', { text: 'Exercise library' })),
    el('p', { class: 'muted', text: 'Library: ' + data.metrics.filter((m) => m.library).map((m) => `${m.name} (${m.rule}, ${m.unitLabel}${m.direction === 'lower' ? ', lower wins' : ''})`).join(' · ') }),
    el('form', { class: 'row', onsubmit: async (e) => {
      e.preventDefault();
      try { await call('/api/admin/metrics', { method: 'POST', body: { name: name.value, rule: rule.value, unit: unit.value, direction: direction.value, aggregation: aggregation.value } }); flash('Exercise added to the library'); await load(); }
      catch (err) { flash(err.message, true); }
    } }, field('Name', name), field('Measurement rule', rule), field('Units', unit, 'narrow'), field('Scoring', direction, 'narrow'), field('Counts as', aggregation, 'narrow'), el('button', { type: 'submit', text: 'Add exercise' })));
}

let templatePerson = null;
function templatesCard() {
  const people = activePeople();
  templatePerson ||= people[0]?.id;
  const pick = el('select', { 'aria-label': 'Person' }, ...people.map((p) => el('option', { value: p.id, text: p.name, selected: p.id === templatePerson })));
  pick.addEventListener('change', () => { templatePerson = pick.value; renderPeople(); });
  const list = data.templates.filter((t) => t.personId === templatePerson);
  const editor = el('div');
  const openEditor = (t) => {
    const name = input({ value: t?.name || '', maxlength: 60, 'aria-label': 'Workout name' });
    const rows = el('div');
    const addRow = (x = { exercise: '', sets: 3, reps: 8, hold: null, load: '', unit: 'lb', rest: 90, step: null }) => {
      const r = el('div', { class: 'ex-row' },
        field('Exercise', input({ value: x.exercise, class: 'ex-name' })), field('Sets', input({ value: x.sets, class: 'ex-sets', inputmode: 'numeric' })),
        field('Reps', input({ value: x.reps ?? '', class: 'ex-reps', inputmode: 'numeric', placeholder: 'or hold' })),
        field('Hold', input({ value: x.hold ? formatValue('seconds', x.hold) : '', class: 'ex-hold', placeholder: '0:45' })), field('Load', input({ value: x.load ?? '', class: 'ex-load', inputmode: 'decimal' })),
        field('Unit', input({ value: x.unit, class: 'ex-unit' })),
        field('Rest', input({ value: x.rest === null || x.rest === undefined ? '' : formatValue('seconds', x.rest), class: 'ex-rest', placeholder: '1:30' })),
        field('Auto +', input({ value: x.step ?? '', class: 'ex-step', inputmode: 'decimal', placeholder: 'off' })),
        el('button', { type: 'button', text: 'Remove', onclick: () => r.remove() }));
      rows.append(r);
    };
    (t?.exercises || [undefined]).forEach((x) => addRow(x));
    put(editor, el('form', { class: 'card', onsubmit: async (e) => {
      e.preventDefault();
      const exercises = [...rows.querySelectorAll('.ex-row')].map((r) => ({
        exercise: r.querySelector('.ex-name').value, sets: Number(r.querySelector('.ex-sets').value),
        reps: r.querySelector('.ex-hold').value.trim() ? null : Number(r.querySelector('.ex-reps').value), hold: r.querySelector('.ex-hold').value.trim() || null,
        step: r.querySelector('.ex-step').value.trim() || null,
        load: r.querySelector('.ex-load').value === '' ? null : Number(r.querySelector('.ex-load').value), unit: r.querySelector('.ex-unit').value,
        rest: r.querySelector('.ex-rest').value.trim(),
      }));
      try {
        if (t) await call(`/api/admin/templates/${t.id}`, { method: 'PUT', body: { name: name.value, exercises } });
        else await call('/api/admin/templates', { method: 'POST', body: { personId: templatePerson, name: name.value, exercises } });
        flash('Saved workout stored. Past sessions keep what was actually performed.'); await load();
      } catch (err) { flash(err.message, true); }
    } }, el('h3', { text: t ? `Edit ${t.name}` : 'New saved workout' }), field('Workout name', name), rows,
    el('div', { class: 'actions' }, el('button', { type: 'button', text: '+ Exercise', onclick: () => addRow() }), el('button', { type: 'submit', class: 'primary', text: 'Save workout' }))));
    editor.querySelector('input').focus();
  };
  const table = el('table', {}, el('tbody', {}, ...list.map((t) => el('tr', {},
    el('td', {}, el('strong', { text: t.name })),
    el('td', { text: t.exercises.map((x) => `${x.exercise} · ${x.sets} sets × ${x.hold ? `${formatValue('seconds', x.hold)} hold` : `${x.reps} reps`}${x.load !== null && x.load !== undefined ? ` at ${x.load} ${x.unit}` : ''}${x.step ? ` · auto +${x.step}` : ''}`).join('; ') }),
    el('td', {}, el('button', { type: 'button', text: 'Edit', onclick: () => openEditor(t) }), ' ',
      el('button', { type: 'button', class: 'danger', text: 'Archive', onclick: async () => { await call(`/api/admin/templates/${t.id}`, { method: 'DELETE' }); flash('Archived'); await load(); } }))))));
  return el('div', { class: 'card' }, el('h3', { text: 'Saved workouts' }),
    el('p', { class: 'muted', text: 'Plans per person, available on the board under Log activity → Saved workouts. They never appear on the family cards or count toward the mission.' }),
    el('div', { class: 'row' }, field('Person', pick, 'narrow'), el('button', { type: 'button', class: 'primary', text: 'New saved workout', onclick: () => openEditor(null) })),
    list.length ? table : el('p', { class: 'muted', text: 'No saved workouts for this person yet.' }), editor);
}

let historyPerson = null;
function historyCard() {
  const people = data.people;
  const pick = el('select', { 'aria-label': 'Person' }, el('option', { value: '', text: 'Choose a person…' }), ...people.map((p) => el('option', { value: p.id, text: p.name + (p.archived ? ' (archived)' : ''), selected: p.id === historyPerson })));
  const body = el('div');
  const show = async () => {
    historyPerson = pick.value;
    if (!historyPerson) { put(body); return; }
    const r = await call(`/api/admin/results?personId=${encodeURIComponent(historyPerson)}`);
    const tb = el('tbody');
    for (const x of r.results) {
      const val = input({ value: fmt(x.unit, x.value), 'aria-label': `${x.metric} ${x.day} value`, style: 'width:90px' });
      tb.append(el('tr', { style: x.deleted ? 'opacity:.5' : '' }, el('td', { text: x.day }), el('td', { text: x.metric }), el('td', {}, val), el('td', { text: x.source === 'baseline' ? 'Starting baseline' : x.deleted ? 'Deleted' : 'Logged' }),
        el('td', {},
          el('button', { type: 'button', text: 'Save correction', disabled: x.deleted, onclick: async () => {
            try { await call(`/api/results/${x.id}`, { method: 'PATCH', body: { value: val.value } }); flash('Corrected · totals and goals recalculated'); await show(); } catch (err) { flash(err.message, true); }
          } }), ' ',
          el('button', { type: 'button', class: x.deleted ? '' : 'danger', text: x.deleted ? 'Restore' : 'Delete', onclick: async () => {
            await call(`/api/results/${x.id}${x.deleted ? '/restore' : ''}`, { method: x.deleted ? 'POST' : 'DELETE', body: x.deleted ? {} : undefined }); flash('Saved'); await show();
          } }))));
    }
    const workouts = el('ul', {}, ...r.workouts.map((w) => el('li', { text: `${w.day} · ${w.name}${w.deleted ? ' (deleted)' : ''}: ` + w.sets.map((s) => `${s.exercise} set ${s.set} ${s.hold ? `${formatValue('seconds', s.hold)} hold` : `${s.reps} reps`}${s.load !== null && s.load !== undefined ? ` @ ${s.load} ${s.unit}` : ''}`).join(', ') })));
    put(body, el('table', {}, el('thead', {}, el('tr', {}, ...['Date', 'Exercise', 'Value', 'Type', ''].map((h) => el('th', { text: h })))), tb),
      el('h3', { text: 'Workout history', style: 'margin-top:16px' }), r.workouts.length ? workouts : el('p', { class: 'muted', text: 'No workouts logged.' }));
  };
  pick.addEventListener('change', show);
  if (historyPerson) show();
  return el('details', { class: 'card', open: !!historyPerson }, el('summary', {}, el('strong', { text: 'Exercise history and corrections' })), el('div', { class: 'row', style: 'margin:10px 0' }, field('Person', pick, 'narrow')), body);
}

// ============ Home and missions ============
function renderHome() {
  const s = data.settings;
  const ourWay = (s.ourWay || []).map((v, i) => ({ title: input({ value: v.title, maxlength: 30, 'aria-label': `Value ${i + 1} title` }), text: input({ value: v.text, maxlength: 80, 'aria-label': `Value ${i + 1} text` }) }));
  const habits = input({ value: (s.habits || []).join(', ') });
  const m = s.mission || {};
  const mTitle = input({ value: m.title || '' });
  const mTag = input({ value: m.tagline || '' });
  const mMetric = el('select', {}, ...data.metrics.filter((x) => x.library).map((x) => el('option', { value: x.id, text: x.name, selected: x.id === m.metricId })));
  const mPeriod = el('select', {}, el('option', { value: 'week', text: 'This week (Mon–Sun)', selected: m.period !== 'month' }), el('option', { value: 'month', text: 'This month', selected: m.period === 'month' }));
  const mTarget = input({ value: m.target || '', inputmode: 'numeric' });
  const advRows = el('tbody');
  const addAdv = (a = { name: '', date: '', note: '' }) => advRows.append(el('tr', {},
    el('td', {}, input({ value: a.name, class: 'adv-name', 'aria-label': 'Adventure name' })), el('td', {}, el('input', { type: 'date', value: a.date, class: 'adv-date', 'aria-label': 'Adventure date' })),
    el('td', {}, input({ value: a.note || '', class: 'adv-note', 'aria-label': 'Note' })), el('td', {}, el('button', { type: 'button', text: 'Remove', onclick: (e) => e.target.closest('tr').remove() }))));
  (s.adventures || []).forEach(addAdv);
  const b = s.board || {};
  const theme = el('select', {}, el('option', { value: 'light', text: 'Light', selected: b.theme !== 'dark' }), el('option', { value: 'dark', text: 'Dark', selected: b.theme === 'dark' }));
  const view = el('select', {}, el('option', { value: 'overview', text: 'Overview', selected: b.view !== 'all' }), el('option', { value: 'all', text: 'All goals', selected: b.view === 'all' }));
  const accent = el('input', { type: 'color', value: b.accent || '#caff45', 'aria-label': 'Accent color' });
  const save = async (body, msg) => { try { await call('/api/admin/settings', { method: 'PUT', body }); flash(msg); await load(); } catch (err) { flash(err.message, true); } };
  put($('#home'),
    el('h2', { text: 'Home and missions' }),
    el('div', { class: 'card' }, el('h3', { text: 'Our Way' }),
      el('table', {}, el('tbody', {}, ...ourWay.map((v, i) => el('tr', {}, el('td', { text: String(i + 1).padStart(2, '0') }), el('td', {}, v.title), el('td', {}, v.text))))),
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'primary', text: 'Save Our Way', onclick: () => save({ ourWay: ourWay.map((v) => ({ title: v.title.value, text: v.text.value })) }, 'Our Way saved') }))),
    el('div', { class: 'card' }, el('h3', { text: 'Daily habits' }), field('Default habits (comma separated, up to 6). Override per person in the roster.', habits),
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'primary', text: 'Save habits', onclick: () => save({ habits: habits.value.split(',').map((h) => h.trim()).filter(Boolean) }, 'Habits saved') }))),
    el('div', { class: 'card' }, el('h3', { text: 'Family mission' }),
      el('p', { class: 'muted', text: 'Counts every logged family result for the chosen exercise in the period (starting baselines and friends are excluded). Featured goals are chosen with ★ in the People and goals grid.' }),
      el('div', { class: 'row' }, field('Title', mTitle), field('Tagline', mTag), field('Exercise', mMetric, 'narrow'), field('Period', mPeriod, 'narrow'), field('Target', mTarget, 'narrow')),
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'primary', text: 'Save mission', onclick: () => save({ mission: { title: mTitle.value, tagline: mTag.value, metricId: mMetric.value, period: mPeriod.value, target: Number(mTarget.value) } }, 'Mission saved') }))),
    el('div', { class: 'card' }, el('h3', { text: 'Adventures' }), el('p', { class: 'muted', text: 'The next upcoming adventure appears in the mission card and the dock.' }),
      el('table', {}, el('thead', {}, el('tr', {}, ...['Name', 'Date', 'Note', ''].map((h) => el('th', { text: h })))), advRows),
      el('div', { class: 'actions' }, el('button', { type: 'button', text: '+ Adventure', onclick: () => addAdv() }),
        el('button', { type: 'button', class: 'primary', text: 'Save adventures', onclick: () => save({ adventures: [...advRows.querySelectorAll('tr')].map((r) => ({ name: r.querySelector('.adv-name').value, date: r.querySelector('.adv-date').value, note: r.querySelector('.adv-note').value })) }, 'Adventures saved') }))),
    el('div', { class: 'card' }, el('h3', { text: 'Display' }),
      el('div', { class: 'row' }, field('Theme', theme, 'narrow'), field('Home view', view, 'narrow'), field('Accent', accent, 'narrow')),
      el('p', { class: 'muted', text: 'The board can also switch theme and view from its header; the latest choice is remembered.' }),
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'primary', text: 'Save display', onclick: () => save({ board: { theme: theme.value, view: view.value, accent: accent.value } }, 'Display saved') }))));
}

// ============ Apps and board ============
function renderApps() {
  const s = data.settings;
  const b = s.board || {};
  const apps = (s.apps || []).map((a) => ({ key: a.key, label: input({ value: a.label, 'aria-label': 'App label' }), url: el('input', { type: 'url', value: a.url, placeholder: 'https://…', 'aria-label': `${a.label} address` }),
    mode: el('select', { 'aria-label': `${a.label} opens` }, el('option', { value: 'tab', text: 'New tab (wall keeps running)', selected: a.mode !== 'panel' }), el('option', { value: 'panel', text: 'Panel on the board (site must allow embedding)', selected: a.mode === 'panel' })) }));
  const name = input({ value: b.name || '' });
  const family = input({ value: b.family || '' });
  const tz = input({ value: b.timezone || '', list: 'tz-list' });
  const zones = el('datalist', { id: 'tz-list' }, ...(Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : []).map((z) => el('option', { value: z })));
  const sleepMins = input({ value: b.sleepMinutes ?? 0, inputmode: 'numeric' });
  const lockOnSleep = el('input', { type: 'checkbox', checked: b.lockOnSleep !== false });
  const pin = el('input', { type: 'password', inputmode: 'numeric', autocomplete: 'new-password', 'aria-label': 'New board PIN' });
  const cur = el('input', { type: 'password', autocomplete: 'current-password' });
  const npw = el('input', { type: 'password', autocomplete: 'new-password' });
  const codeBox = el('div');
  const linkBox = el('div');
  const pinSignIn = el('input', { type: 'checkbox', checked: !!b.pinSignIn, 'aria-label': 'Let the board PIN sign a board in' });
  const save = async (body, msg) => { try { await call('/api/admin/settings', { method: 'PUT', body }); flash(msg); await load(); } catch (err) { flash(err.message, true); } };
  put($('#apps'),
    el('h2', { text: 'Apps and board' }),
    el('div', { class: 'card' }, el('h3', { text: 'Pair a board' }),
      el('p', { text: `On the touchscreen, open ${location.origin}/ and choose Pair this board, then enter the code. Codes expire after 10 minutes and work once.` }),
      el('button', { type: 'button', class: 'primary', text: 'Create pairing code', onclick: async () => {
        const r = await call('/api/admin/pair', { method: 'POST', body: {} });
        put(codeBox, el('p', { class: 'code', text: r.code }), el('p', { class: 'muted', text: `Valid for ${r.expiresInMinutes} minutes.` }));
      } }), codeBox,
      el('h3', { text: 'Paired boards', style: 'margin-top:16px' }),
      data.boards.length ? el('table', {}, el('tbody', {}, ...data.boards.map((x) => el('tr', {}, el('td', { text: x.label || 'Board' }), el('td', { text: 'Paired ' + x.created_at.slice(0, 10) }), el('td', { text: 'Last seen ' + x.last_seen.slice(0, 16).replace('T', ' ') + ' UTC' }), el('td', { text: x.locked ? 'Locked' : 'Unlocked' }))))) : el('p', { class: 'muted', text: 'No boards paired yet.' }),
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'danger', text: 'Sign out all boards', onclick: async () => { if (!confirm('Sign out every paired board? Each will need a new pairing code.')) return; await call('/api/admin/boards/revoke', { method: 'POST', body: {} }); flash('All boards signed out'); await load(); } }))),
    el('div', { class: 'card' }, el('h3', { text: 'Keep the board signed in' }),
      el('p', { text: 'Some TV browsers forget their sign-in when the TV turns off. A board link signs the board straight back in. Open it on the TV, then save it as a favorite or as the browser’s home page.' }),
      data.boardLink ? el('p', { class: 'muted', text: 'A board link is active. Creating a new one stops the old link from working.' }) : null,
      el('div', { class: 'row' },
        el('button', { type: 'button', class: 'primary', text: data.boardLink ? 'Create a new board link' : 'Create board link', onclick: async () => {
          if (data.boardLink && !confirm('Replace the current board link? The old one stops working, so update the TV favorite.')) return;
          const r = await call('/api/admin/board-link', { method: 'POST', body: {} });
          const field = el('input', { type: 'text', readonly: true, value: r.url, 'aria-label': 'Board link', style: 'width:100%;font-size:16px' });
          put(linkBox, el('p', { class: 'muted', text: 'Keep this link private: anyone with it can open the board (not admin). Copy it now; it is shown once.' }), field,
            el('div', { class: 'actions', style: 'justify-content:flex-start' },
              el('button', { type: 'button', text: 'Copy link', onclick: async () => { try { await navigator.clipboard.writeText(r.url); flash('Board link copied'); } catch { field.select(); } } })));
          field.select();
          data.boardLink = true;
        } }),
        data.boardLink ? el('button', { type: 'button', class: 'danger', text: 'Turn off board link', onclick: async () => {
          if (!confirm('Turn off the board link? Boards already signed in stay signed in.')) return;
          await call('/api/admin/board-link', { method: 'DELETE' }); flash('Board link turned off'); await load();
        } }) : null),
      linkBox,
      el('label', { style: 'display:flex;gap:8px;align-items:center;margin-top:14px' }, pinSignIn,
        'Let the board PIN sign a board in (no pairing code needed). Simpler, but a 4-digit PIN is easier to guess than a link; wrong tries are limited.'),
      el('div', { class: 'actions' }, el('button', { type: 'button', text: 'Save', onclick: () => save({ board: { pinSignIn: pinSignIn.checked } }, pinSignIn.checked ? (data.pinEnabled ? 'PIN sign-in is on' : 'PIN sign-in saved · turn on a board PIN below to use it') : 'PIN sign-in is off') }))),
    el('div', { class: 'card' }, el('h3', { text: 'Board PIN' }),
      el('p', { text: data.pinEnabled ? 'A board PIN is on. It unlocks everyday use (viewing, timing, logging) after sleep or a manual lock. Settings and backups still need the admin password.' : 'No board PIN. The paired board stays ready to use.' }),
      el('div', { class: 'row' }, field(data.pinEnabled ? 'New PIN (4–8 digits)' : 'Set a PIN (4–8 digits)', pin, 'narrow'),
        el('button', { type: 'button', class: 'primary', text: data.pinEnabled ? 'Change PIN' : 'Turn on PIN', onclick: async () => {
          try { await call('/api/admin/pin', { method: 'POST', body: { pin: pin.value } }); flash('Board PIN saved. Paired boards are now locked until the PIN is entered.'); await load(); } catch (err) { flash(err.message, true); }
        } }),
        data.pinEnabled ? el('button', { type: 'button', text: 'Turn off PIN', onclick: async () => { await call('/api/admin/pin', { method: 'POST', body: { pin: null } }); flash('Board PIN turned off'); await load(); } }) : null)),
    el('div', { class: 'card' }, el('h3', { text: 'Board' }),
      el('div', { class: 'row' }, field('Board name', name), field('Family name', family), field('Gym time zone', tz), zones),
      el('div', { class: 'row', style: 'margin-top:10px' }, field('Sleep after idle minutes (0 = never)', sleepMins, 'narrow'), el('label', { style: 'display:flex;gap:8px;align-items:center' }, lockOnSleep, 'Lock with PIN when the board sleeps')),
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'primary', text: 'Save board', onclick: () => save({ board: { name: name.value, family: family.value, timezone: tz.value, sleepMinutes: Number(sleepMins.value), lockOnSleep: lockOnSleep.checked } }, 'Board saved') }))),
    el('div', { class: 'card' }, el('h3', { text: 'Apps launcher' }),
      el('p', { class: 'muted', text: 'Use approved https:// addresses. An app stays in setup state until it has an address. Test the app’s sign-in and touch controls in the kiosk browser.' }),
      el('table', {}, el('thead', {}, el('tr', {}, ...['Label', 'Address', 'Opens'].map((h) => el('th', { text: h })))), el('tbody', {}, ...apps.map((a) => el('tr', {}, el('td', {}, a.label), el('td', {}, a.url), el('td', {}, a.mode))))),
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'primary', text: 'Save apps', onclick: () => save({ apps: apps.map((a) => ({ key: a.key, label: a.label.value, url: a.url.value.trim(), mode: a.mode.value })) }, 'Apps saved') }))),
    el('div', { class: 'card' }, el('h3', { text: 'Admin password' }),
      el('form', { class: 'row', onsubmit: async (e) => {
        e.preventDefault();
        try { await call('/api/admin/password', { method: 'POST', body: { current: cur.value, password: npw.value } }); flash('Password changed. Other admin sessions were signed out.'); cur.value = ''; npw.value = ''; } catch (err) { flash(err.message, true); }
      } }, field('Current password', cur), field('New password (10+ characters)', npw), el('button', { type: 'submit', text: 'Change password' })),
      el('p', { class: 'muted', text: 'Lost the admin password? See “Recover a lost admin password” in the README. It needs access to the Cloudflare account.' })));
}

// ============ Data ============
function renderData() {
  const file = el('input', { type: 'file', accept: 'application/json,.json', 'aria-label': 'Backup file' });
  const preview = el('div');
  const sample = el('input', { type: 'checkbox', checked: !!data.settings.board?.sampleData });
  file.addEventListener('change', async () => {
    put(preview);
    const f = file.files[0];
    if (!f) return;
    let backup;
    try { backup = JSON.parse(await f.text()); } catch { flash('That file is not valid JSON.', true); return; }
    try {
      const r = await call('/api/admin/restore/preview', { method: 'POST', body: { backup } });
      const confirmBox = input({ 'aria-label': 'Type REPLACE to confirm' });
      put(preview, el('h3', { text: `Backup from ${r.exportedAt || 'unknown date'}` }),
        el('p', { text: 'Restoring replaces everything below with the backup. Kept as-is: ' + r.keeps.join(', ') + '.' }),
        el('table', {}, el('thead', {}, el('tr', {}, ...['Data', 'Now', 'In backup'].map((h) => el('th', { text: h })))),
          el('tbody', {}, ...Object.entries(r.counts).map(([k, v]) => el('tr', {}, el('td', { text: k.replace('_', ' ') }), el('td', { text: String(v.current) }), el('td', { text: String(v.incoming) }))))),
        el('div', { class: 'row', style: 'margin-top:12px' }, field('Type REPLACE to confirm', confirmBox, 'narrow'),
          el('button', { type: 'button', class: 'danger', text: 'Restore backup', onclick: async () => {
            try { await call('/api/admin/restore', { method: 'POST', body: { backup, confirm: confirmBox.value } }); flash('Backup restored. The board reloads automatically.'); put(preview); await load(); } catch (err) { flash(err.message, true); }
          } })));
    } catch (err) { flash(err.message, true); }
  });
  put($('#data'),
    el('h2', { text: 'Data' }),
    el('div', { class: 'card' }, el('h3', { text: 'Export a backup' }),
      el('p', { class: 'muted', text: 'Downloads people, goals, targets, results, habits, workouts and settings as JSON. Passwords and PINs are not included.' }),
      el('button', { type: 'button', class: 'primary', text: 'Download backup', onclick: async () => {
        const backup = await call('/api/admin/backup');
        const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }));
        const a = el('a', { href: url, download: `warrior-kid-way-backup-${backup.exportedAt.slice(0, 10)}.json` });
        document.body.append(a); a.click(); a.remove(); URL.revokeObjectURL(url);
      } })),
    el('div', { class: 'card' }, el('h3', { text: 'Restore from a backup' }), file, preview),
    el('div', { class: 'card' }, el('h3', { text: 'Sample data label' }),
      el('label', { style: 'display:flex;gap:8px;align-items:center' }, sample, 'Show “Sample data” on the board (use while trying out illustrative data)'),
      el('div', { class: 'actions' }, el('button', { type: 'button', text: 'Save', onclick: async () => { await call('/api/admin/settings', { method: 'PUT', body: { board: { sampleData: sample.checked } } }); flash('Saved'); await load(); } }))));
}

$('#sign-out').addEventListener('click', async () => { await api('/api/auth/logout', { method: 'POST', body: { kind: 'admin' } }); location.href = '/login?mode=admin'; });
route();
load().catch((err) => flash(err.message, true));
void UNIT_LABEL; void formatWithUnit;
