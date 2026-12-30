// Family wall (kiosk). Reads everything from the Worker API; D1 is the single source of truth.
import { api, el, newSubmissionId } from './api.js';
import { formatValue, formatWithUnit, parseValue, UNIT_LABEL } from './units.js';
import { buildKeypad } from './keypad.js';
import { renderChart } from './chart.js';
import { beep, say, alarm, soundOn, setSound, minutesText } from './sound.js';
import { initTraining, openTraining, startLane } from './training.js';
import { initPlanEditor, openPlanEditor } from './plan-editor.js';
import { exSummary, setText } from './workouts.js';

const $ = (s) => document.querySelector(s);
// append/replaceChildren print null as text; drop empty children first.
const kids = (list) => list.flat().filter((c) => c !== null && c !== undefined && c !== false);
const put = (node, ...children) => node.replaceChildren(...kids(children));
const add = (node, ...children) => node.append(...kids(children));
const MOUNTAIN = '<svg viewBox="0 0 48 32" aria-hidden="true"><path d="M2 30 17 6l9 13 5-6 15 17z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/></svg>';
let state = null;
let version = 0;
let lastActivity = Date.now();

// ---------- helpers ----------
const unitText = (unit) => (unit === 'seconds' ? '(m:ss)' : `(${UNIT_LABEL[unit]})`);
const valueText = (goal) => (goal.current === null ? '—' : formatValue(goal.unit, goal.current));
const dateFmt = (opts) => new Intl.DateTimeFormat('en-US', { timeZone: state?.timezone || undefined, ...opts });

function openDialog(d) { if (!d.open) d.showModal(); }
function closeDialog(d) { if (d.open) d.close(); }
document.addEventListener('click', (e) => {
  const closer = e.target.closest('[data-close]');
  if (closer) closeDialog(closer.closest('dialog'));
});

// Tapping the dimmed area outside an open dialog closes it. A click on the backdrop is
// reported on the <dialog> element itself, so check that it landed outside the box.
document.addEventListener('click', (e) => {
  const d = e.target;
  if (!(d instanceof HTMLDialogElement) || !d.open) return;
  const r = d.getBoundingClientRect();
  const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  if (!inside) d.close();
});

// Fit the 1920×1080 wall design to the TV's actual browser area so every card shows
// completely, whatever the TV's scaling. Phones and narrow screens keep the scrolling layout.
let screenScale = 1;
function fitToScreen() {
  const wall = document.querySelector('#wall');
  const w = window.innerWidth, h = window.innerHeight;
  if (w >= 1100 && w >= h) {
    screenScale = Math.min(1, w / 1920, h / 1080); // only ever shrink; larger screens have room
    wall.classList.add('scaled');
    wall.style.zoom = String(screenScale);
    wall.style.width = `${w / screenScale}px`;
    wall.style.height = `${h / screenScale}px`;
  } else {
    screenScale = 1;
    wall.classList.remove('scaled');
    wall.style.zoom = wall.style.width = wall.style.height = '';
  }
}
fitToScreen();
window.addEventListener('resize', fitToScreen);
document.addEventListener('fullscreenchange', () => requestAnimationFrame(fitToScreen));

// Full screen (browser Fullscreen API, with the Safari prefix). Browsers only allow it
// from a tap or click, and leave full screen on reload, so the button stays available.
const fsButton = document.querySelector('#fullscreen-toggle');
const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;
const fsSupported = !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);
function syncFullscreen() {
  const on = !!fsElement();
  fsButton.querySelector('span').textContent = on ? 'Exit full screen' : 'Full screen';
  fsButton.setAttribute('aria-pressed', String(on));
}
if (fsSupported) {
  fsButton.hidden = false;
  fsButton.addEventListener('click', async () => {
    const root = document.documentElement;
    try {
      if (fsElement()) await (document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen());
      else await (root.requestFullscreen ? root.requestFullscreen({ navigationUI: 'hide' }) : root.webkitRequestFullscreen());
    } catch { /* the browser refused; the button simply stays as it was */ }
    syncFullscreen();
  });
  document.addEventListener('fullscreenchange', syncFullscreen);
  document.addEventListener('webkitfullscreenchange', syncFullscreen);
}

let toastTimer;
function toast(message, undo) {
  $('#toast-text').textContent = message;
  const btn = $('#toast-undo');
  btn.hidden = !undo;
  btn.onclick = async () => { btn.hidden = true; clearTimeout(toastTimer); await undo(); };
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, undo ? 12000 : 5000);
}

async function call(path, opts) {
  try { return await api(path, opts); } catch (err) {
    if (err.status === 401) location.href = '/login';
    if (err.status === 423) showLock();
    throw err;
  }
}

// ---------- load + render ----------
async function refresh() {
  state = await call('/api/state');
  version = state.version;
  render();
}

function applyTheme() {
  const dark = state.board.theme === 'dark';
  document.documentElement.className = dark ? 'theme-dark' : 'theme-light';
  document.documentElement.style.setProperty('--accent', state.board.accent || '#caff45');
  $('#wall').classList.toggle('all-goals', state.board.view === 'all');
  const t = $('#theme-toggle');
  t.textContent = dark ? 'Light theme' : 'Dark theme';
  t.setAttribute('aria-pressed', String(dark));
  for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === state.board.view));
}

function render() {
  applyTheme();
  $('#wall').removeAttribute('aria-busy');
  $('#board-name').textContent = state.board.name;
  document.title = state.board.name;
  $('#family-name').textContent = state.board.family;
  $('#sample-note').hidden = !state.board.sampleData;
  renderClock();
  renderEthos();
  renderMission();
  renderCards();
  const adv = state.adventure;
  $('#dock-adventure').innerHTML = '';
  $('#dock-adventure').append(...(adv
    ? [el('span', { class: 'ic' }), el('div', {}, el('div', { class: 'eyebrow', text: 'Next adventure' }), el('strong', { text: `${adv.name} · ${adv.days === 0 ? 'today' : adv.days + (adv.days === 1 ? ' day' : ' days')}` }))]
    : [el('div', {}, el('div', { class: 'eyebrow', text: 'Next adventure' }), el('strong', { text: 'Plan one in admin' }))]));
  $('#dock-adventure .ic')?.insertAdjacentHTML('afterbegin', MOUNTAIN);
}

function renderClock() {
  if (!state) return;
  const now = new Date();
  $('#today-date').textContent = dateFmt({ weekday: 'short', month: 'short', day: 'numeric' }).format(now);
  $('#clock-time').textContent = dateFmt({ hour: 'numeric', minute: '2-digit' }).format(now);
}

function renderEthos() {
  const box = $('#ethos');
  box.replaceChildren(el('div', { class: 'lead' }, el('div', { class: 'eyebrow', text: 'Our Way' }), el('h2', { text: 'Six things we do.' })));
  (state.ourWay || []).forEach((v, i) => box.append(el('div', {},
    el('div', { class: 'num', text: String(i + 1).padStart(2, '0') }), el('h3', { text: v.title }), el('p', { text: v.text }))));
}

function renderMission() {
  const m = state.mission;
  const box = $('#mission');
  box.replaceChildren();
  box.append(el('div', { class: 'eyebrow', text: 'Family mission' }));
  if (m) {
    add(box,
      el('h2', { text: m.title }),
      el('div', { class: 'mission-score' }, el('strong', { text: formatValue(m.unit, m.total) }), el('span', { text: '/ ' + formatValue(m.unit, m.target).replace(/\B(?=(\d{3})+(?!\d))/g, ',') })),
      el('div', { class: 'track', role: 'progressbar', 'aria-label': m.title, 'aria-valuemin': 0, 'aria-valuemax': m.target, 'aria-valuenow': m.total }, el('i', { style: `width:${m.percent}%` })),
      m.tagline ? el('p', { text: m.tagline }) : null,
    );
  } else {
    box.append(el('h2', { text: 'Set a mission in admin' }));
  }
  box.append(el('p', { class: 'trained' }, el('b', { text: `${state.trainedToday.count} / ${state.trainedToday.total}` }), ' trained today'));
  const wins = el('section', { class: 'recent-wins', 'aria-label': 'Recent wins' }, el('h3', { text: 'Recent wins' }));
  const list = el('ul');
  if (!state.wins.length) list.append(el('li', { text: 'Reach a goal to start the feed.' }));
  for (const w of state.wins.slice(0, 3)) {
    list.append(el('li', {}, el('b', { text: w.person }), ` · ${w.metric} goal reached · ${formatWithUnit(w.unit, w.result ?? w.target)}`));
  }
  wins.append(list);
  box.append(wins);
  const adv = state.adventure;
  const advBox = el('section', { class: 'adventure', 'aria-label': 'Next adventure' });
  advBox.innerHTML = MOUNTAIN;
  advBox.append(el('div', {}, el('div', { class: 'eyebrow', text: 'Next adventure' }),
    el('h3', { text: adv ? adv.name : 'None planned' }),
    adv ? el('div', { class: 'days', text: adv.days === 0 ? 'Today!' : `${adv.days} ${adv.days === 1 ? 'day' : 'days'}` }) : null));
  box.append(advBox);
}

function goalRow(person, goal, featured) {
  const label = `${person.name} ${goal.name} ${goal.current === null ? 'no result yet' : formatWithUnit(goal.unit, goal.current)} of ${goal.target === null ? 'no target' : formatWithUnit(goal.unit, goal.target)}${goal.direction === 'lower' ? ', lower is faster' : ''}${goal.reached ? ', goal reached' : ''}`;
  return el('button', { type: 'button', class: 'goal-row' + (featured ? ' featured' : ''), 'aria-label': label, onclick: () => openGoal(person.id, goal.metricId) },
    el('span', { class: 'line' },
      el('span', { class: 'name', text: goal.name }),
      el('span', { class: 'value' }, el('b', { text: valueText(goal) }), goal.target !== null ? ` / ${formatValue(goal.unit, goal.target)}` : '', goal.reached ? el('span', { class: 'check', 'aria-hidden': 'true', text: '✓' }) : null)),
    el('span', { class: 'track' }, el('i', { style: `width:${goal.percent}%` })),
    goal.reached ? el('span', { class: 'reached', text: '✓ Goal reached' }) : goal.current === null ? el('span', { class: 'hint', text: 'Tap to log a first result' }) : null);
}

function renderCards() {
  const box = $('#cards');
  const all = state.board.view === 'all';
  box.className = `cards of-${state.family.length} ${all ? 'view-all' : 'view-overview'}`;
  box.replaceChildren();
  for (const person of state.family) {
    const card = el('article', { class: 'card', 'aria-label': person.name });
    card.append(el('div', { class: 'card-head' },
      el('span', { class: 'initial', 'aria-hidden': 'true', text: person.name[0] }),
      el('div', {}, el('h2', { text: person.name }), person.role ? el('p', { text: person.role }) : null),
      person.trainedToday ? el('span', { class: 'trained-dot', text: '● Trained today' }) : null));
    const list = el('div', { class: 'goal-list' });
    const goals = all ? person.goals : person.goals.filter((g) => g.featured).slice(0, 1);
    if (!goals.length && person.goals.length) goals.push(person.goals[0]);
    for (const g of goals) list.append(goalRow(person, g, !all));
    if (!person.goals.length) list.append(el('p', { class: 'muted', text: 'No goals assigned yet.' }));
    card.append(list);
    const habits = el('div', { class: 'habits' }, el('div', { class: 'eyebrow', text: 'Today' }));
    const row = el('div', { class: 'habit-row' });
    for (const h of person.habits) {
      const auto = h.name === 'Train' && person.trainedToday;
      const input = el('input', { type: 'checkbox', checked: h.checked || auto, 'aria-label': `${person.name} ${h.name} today` });
      input.addEventListener('change', async () => {
        try { await call('/api/habits', { method: 'PUT', body: { personId: person.id, habit: h.name, checked: input.checked } }); h.checked = input.checked; }
        catch (err) { input.checked = !input.checked; toast(err.message); }
      });
      row.append(el('label', {}, input, h.name));
    }
    habits.append(row);
    card.append(habits);
    card.append(el('button', { type: 'button', class: 'log-btn', 'aria-label': `Log activity for ${person.name}`, onclick: () => openProfile(person.id), text: '+ Log activity' }));
    box.append(card);
  }
}

// ---------- goal detail + logging ----------
const goalDialog = $('#goal-dialog');
const entryInput = $('#entry-input');
let goalCtx = null; // {personId, metricId, detail, submissionId, editing, range, readOnly}

async function openGoal(personId, metricId, { readOnly = false, keepRange = false } = {}) {
  const range = keepRange && goalCtx ? goalCtx.range : 30;
  const detail = await call(`/api/goal?personId=${encodeURIComponent(personId)}&metricId=${encodeURIComponent(metricId)}&range=${range}`);
  const sameGoal = goalCtx && goalCtx.personId === personId && goalCtx.metricId === metricId && goalDialog.open;
  goalCtx = { personId, metricId, detail, range, readOnly: readOnly || detail.status !== 'active', submissionId: sameGoal ? goalCtx.submissionId : newSubmissionId(), editing: sameGoal ? goalCtx.editing : null };
  renderGoal();
  openDialog(goalDialog);
  if (!sameGoal && !goalCtx.readOnly && detail.metric.unit !== 'checkin') entryInput.focus();
}

function renderGoal() {
  const { detail } = goalCtx;
  const m = detail.metric;
  $('#goal-title').textContent = `${detail.person.name} · ${m.name}`;
  $('#goal-rule').textContent = `${m.rule} · ${m.scope}`;
  const sum = $('#goal-summary');
  put(sum,
    el('span', { class: 'big', text: detail.current === null ? '—' : formatValue(m.unit, detail.current) }),
    el('span', { class: 'of', text: detail.target !== null ? `/ ${formatWithUnit(m.unit, detail.target)} target` : 'No target set' }),
    detail.reached ? el('span', { class: 'badge', text: '✓ Goal reached' }) : null,
    m.direction === 'lower' ? el('small', { text: 'Faster is better: lower times fill the bar.' }) : null,
  );
  if (detail.current === null) sum.append(el('small', { text: 'No results yet. Log a first result below.' }));
  $('#chart-scope').textContent = (m.aggregation === 'month_sum' ? 'Month-to-date running total' : m.aggregation === 'day_count' ? 'Check-in days' : 'Best so far · training days never lower it') + ` · ${UNIT_LABEL[m.unit]}`;
  for (const b of document.querySelectorAll('#range-buttons button')) b.setAttribute('aria-pressed', String(Number(b.dataset.range) === goalCtx.range));
  renderChart($('#goal-chart'), detail);
  const th = $('#target-history');
  th.replaceChildren(...detail.targetHistory.map((t) => el('li', {
    text: `${formatWithUnit(m.unit, t.value)} · set ${t.effectiveDay}` +
      (t.completedDay ? ` · reached ${t.completedDay}` : '') + (t.active ? ' · current target' : t.completedDay ? '' : ` · ended ${t.endedDay} (not reached)`),
  })));
  if (!detail.targetHistory.length) th.append(el('li', { text: 'No targets yet.' }));
  $('#next-goal-btn').hidden = goalCtx.readOnly || !detail.canSetNext;
  $('#change-target-btn').hidden = goalCtx.readOnly;
  const checkin = m.unit === 'checkin';
  $('#entry-form').hidden = goalCtx.readOnly || checkin;
  $('#checkin-box').hidden = goalCtx.readOnly || !checkin;
  $('#readonly-box').hidden = !goalCtx.readOnly;
  $('#checkin-btn').disabled = detail.history.some((h) => h.day === detail.today);
  $('#checkin-btn').textContent = $('#checkin-btn').disabled ? 'Checked in today ✓' : 'Check in today';
  $('#entry-unit').textContent = unitText(m.unit);
  entryInput.placeholder = m.unit === 'seconds' ? 'm:ss' : m.unit === 'hundredths_mile' ? '0.00' : m.unit === 'pounds' ? 'lb' : '0';
  $('#goal-stopwatch').hidden = m.unit !== 'seconds';
  buildKeypad($('#entry-keypad'), entryInput, { colon: m.unit === 'seconds', dot: m.unit === 'hundredths_mile' || m.unit === 'pounds' });
  renderEditState();
  const hist = $('#history-list');
  hist.replaceChildren();
  for (const h of detail.history) {
    const li = el('li', {}, el('span', {}, el('span', { class: 'v', text: formatWithUnit(m.unit, h.value) }), h.pr ? el('span', { class: 'pr-tag', text: ' ★ PR' }) : null, ` · ${h.day}${h.source === 'baseline' ? ' · starting baseline' : ''}`));
    if (!goalCtx.readOnly && h.source !== 'baseline') {
      const actions = el('span', {});
      if (m.unit !== 'checkin') actions.append(el('button', { type: 'button', text: 'Edit', onclick: () => startEdit(h) }));
      actions.append(el('button', { type: 'button', class: 'danger', text: 'Delete', onclick: () => deleteResult(h) }));
      li.append(actions);
    }
    hist.append(li);
  }
  if (!detail.history.length) hist.append(el('li', { text: 'Nothing logged yet.' }));
}

function renderEditState() {
  const editing = goalCtx.editing;
  $('#edit-banner').hidden = !editing;
  $('#cancel-edit').hidden = !editing;
  $('#save-result').textContent = editing ? 'Save correction' : 'Save result';
  if (editing) $('#edit-banner').textContent = `Correcting the ${editing.day} result (${formatWithUnit(goalCtx.detail.metric.unit, editing.value)})`;
}

function startEdit(h) {
  goalCtx.editing = h;
  entryInput.value = formatValue(goalCtx.detail.metric.unit, h.value);
  $('#entry-error').textContent = '';
  renderEditState();
  entryInput.focus();
}
$('#cancel-edit').addEventListener('click', () => { goalCtx.editing = null; entryInput.value = ''; renderEditState(); });

async function deleteResult(h) {
  const m = goalCtx.detail.metric;
  try {
    await call(`/api/results/${h.id}`, { method: 'DELETE' });
    toast(`Deleted ${formatWithUnit(m.unit, h.value)} from ${h.day}`, async () => {
      await call(`/api/results/${h.id}/restore`, { method: 'POST', body: {} });
      toast('Result restored');
      await afterChange();
    });
    await afterChange();
  } catch (err) { toast(err.message); }
}

async function afterChange() {
  await refresh();
  if (goalDialog.open && goalCtx) await openGoal(goalCtx.personId, goalCtx.metricId, { keepRange: true, readOnly: goalCtx.readOnly });
}

document.querySelectorAll('#range-buttons button').forEach((b) => b.addEventListener('click', async () => {
  goalCtx.range = Number(b.dataset.range);
  await openGoal(goalCtx.personId, goalCtx.metricId, { keepRange: true, readOnly: goalCtx.readOnly });
}));

$('#entry-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const m = goalCtx.detail.metric;
  const raw = entryInput.value.trim();
  const parsed = parseValue(m.unit, raw);
  if (!parsed.ok) { $('#entry-error').textContent = parsed.error; return; }
  $('#entry-error').textContent = '';
  const btn = $('#save-result');
  btn.disabled = true;
  try {
    if (goalCtx.editing) {
      await call(`/api/results/${goalCtx.editing.id}`, { method: 'PATCH', body: { value: raw } });
      toast(`Corrected to ${formatWithUnit(m.unit, parsed.value)} for ${goalCtx.detail.person.name} · ${m.name}`);
      goalCtx.editing = null;
      entryInput.value = '';
      await afterChange();
      return;
    }
    await saveEntry(raw);
  } catch (err) {
    $('#entry-error').textContent = err.message;
  } finally { btn.disabled = false; }
});

async function saveEntry(raw) {
  const { personId, metricId, submissionId, detail } = goalCtx;
  const r = await call('/api/results', { method: 'POST', body: { submissionId, personId, metricId, value: raw } });
  goalCtx.submissionId = newSubmissionId(); // a new attempt needs a new ID; retries of this one are idempotent
  entryInput.value = '';
  const resultId = r.result.id;
  toast(r.message || 'Saved', async () => {
    await call(`/api/results/${resultId}`, { method: 'DELETE' });
    toast('Undone');
    await afterChange();
  });
  if (r.celebrate) {
    closeDialog(goalDialog);
    await refresh();
    openCelebration(r.celebrate, { mode: 'celebrate' });
    return;
  }
  await afterChange();
  if (r.personalBest) {
    const big = document.querySelector('#goal-summary .big');
    big?.classList.add('pb-flash');
    $('#goal-summary').append(el('span', { class: 'badge', text: 'New personal best!' }));
  }
  void detail;
}

$('#checkin-btn').addEventListener('click', async () => {
  try { await saveEntry('1'); } catch (err) { $('#checkin-error').textContent = err.message; }
});
function openTargetForm(mode) {
  const d = goalCtx.detail;
  closeDialog(goalDialog);
  openCelebration({ personId: d.person.id, personName: d.person.name, metricId: d.metric.id, metricName: d.metric.name, unit: d.metric.unit, direction: d.metric.direction, target: d.target }, { mode });
}
$('#next-goal-btn').addEventListener('click', () => openTargetForm('next'));
$('#change-target-btn').addEventListener('click', () => openTargetForm('change'));
$('#back-to-profile').addEventListener('click', () => { closeDialog(goalDialog); openProfile(goalCtx.personId); });

// ---------- celebration + next target ----------
const celebrateDialog = $('#celebrate-dialog');
let celebrateCtx = null;
// mode: 'celebrate' (goal just reached), 'next' (reached earlier), 'change' (adjust any time)
function openCelebration(c, { mode = 'celebrate' } = {}) {
  const quiet = mode !== 'celebrate';
  celebrateCtx = { ...c, mode };
  const current = c.target === null || c.target === undefined ? 'No target yet' : `Current target ${formatWithUnit(c.unit, c.target)}`;
  $('#celebrate-title').textContent = mode === 'change' ? `${c.personName} · Change ${c.metricName.toLowerCase()} target`
    : mode === 'next' ? `${c.personName} · Next ${c.metricName.toLowerCase()} target` : `Kudos, ${c.personName}!`;
  $('#celebrate-text').textContent = mode === 'change' ? `${current}. The old target stays on the chart.`
    : mode === 'next' ? `${current} reached.` : `Goal reached · ${c.metricName} · ${formatWithUnit(c.unit, c.target)}`;
  $('#next-form label').firstChild.textContent = mode === 'change' ? 'New target ' : 'What’s your next target? ';
  $('#next-form button[type=submit]').textContent = mode === 'change' ? 'Save target' : 'Set next goal';
  $('#later-btn').textContent = mode === 'celebrate' ? 'Set it later' : 'Cancel';
  $('#next-unit').textContent = unitText(c.unit);
  const input = $('#next-input');
  input.value = '';
  input.placeholder = c.unit === 'seconds' ? 'm:ss' : UNIT_LABEL[c.unit];
  $('#next-error').textContent = '';
  buildKeypad($('#next-keypad'), input, { colon: c.unit === 'seconds', dot: c.unit === 'hundredths_mile' || c.unit === 'pounds' });
  const confetti = celebrateDialog.querySelector('.confetti');
  confetti.replaceChildren();
  if (!quiet) {
    for (let i = 0; i < 40; i++) {
      const chip = document.createElement('i');
      chip.style.setProperty('--left', (i * 29 % 100) + '%');
      chip.style.setProperty('--delay', (i * 37 % 450) + 'ms');
      chip.style.setProperty('--drift', (i * 23 % 121 - 60) + 'px');
      chip.style.setProperty('--piece', ['var(--accent)', '#edf5be', '#89ebff', '#ff9c82', '#1b2c45'][i % 5]);
      confetti.append(chip);
    }
  }
  openDialog(celebrateDialog);
  input.focus();
}
$('#later-btn').addEventListener('click', () => closeDialog(celebrateDialog));
$('#next-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const c = celebrateCtx;
  const raw = $('#next-input').value.trim();
  const parsed = parseValue(c.unit === 'checkin' ? 'reps' : c.unit, raw);
  if (!parsed.ok) { $('#next-error').textContent = parsed.error; return; }
  try {
    const r = await call('/api/targets', { method: 'POST', body: { personId: c.personId, metricId: c.metricId, value: raw, mode: c.mode === 'change' ? 'change' : 'next' } });
    closeDialog(celebrateDialog);
    toast(r.message);
    await refresh();
  } catch (err) { $('#next-error').textContent = err.message; }
});

// ---------- stopwatch and rest timer ----------
// Stopwatch: 3-2-1 countdown with beeps, then counts up and calls out each minute.
// Rest timer: one tap on 0:30–3:00 counts down and alarms at zero. Both use the
// monotonic performance clock so the display follows real elapsed time.
const sw = { dialog: $('#stopwatch-dialog'), timer: null, startedAt: 0, elapsed: 0, state: 'idle', linked: false, mode: 'stopwatch', restEndsAt: 0, restTotal: 0, lastMinute: 0 };
function setPhase(text) { $('#clock-phase').textContent = text; }
function syncSoundButton() {
  const on = soundOn();
  $('#sound-toggle').textContent = on ? '🔊 Sound on' : '🔇 Sound off';
  $('#sound-toggle').setAttribute('aria-pressed', String(on));
}
$('#sound-toggle').addEventListener('click', () => { setSound(!soundOn()); syncSoundButton(); if (soundOn()) beep(); });
function setClockState(next) {
  sw.state = next;
  sw.dialog.classList.toggle('stopwatch-running', next === 'running');
  sw.dialog.classList.toggle('resting', next === 'resting');
  sw.dialog.classList.toggle('rest-done', next === 'rest-done');
  const action = $('#clock-action');
  action.textContent = {
    idle: 'Start', countdown: 'Cancel countdown', running: 'Stop', canceled: 'Start',
    stopped: sw.linked && sw.elapsed > 0 ? 'Use time' : 'Start again',
    'rest-idle': 'Start rest', resting: 'Cancel rest', 'rest-done': 'Rest again',
  }[next];
  $('#clock-reset').hidden = next !== 'stopped';
  $('#rest-plus').hidden = next !== 'resting';
}
function setMode(mode) {
  clearInterval(sw.timer);
  sw.mode = mode;
  for (const b of document.querySelectorAll('#timer-modes button')) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  $('#rest-presets').hidden = mode !== 'rest';
  if (mode === 'rest') {
    sw.restTotal ||= 90;
    markPreset();
    $('#clock').textContent = formatValue('seconds', sw.restTotal);
    setPhase('Tap a rest time to start');
    setClockState('rest-idle');
  } else {
    $('#clock').textContent = '0:00';
    setPhase(sw.linked ? 'Tap Start for a 3-second countdown' : 'Calls out every minute · nothing is saved');
    setClockState('idle');
  }
}
function markPreset() {
  for (const b of document.querySelectorAll('#rest-presets button')) b.setAttribute('aria-pressed', String(Number(b.dataset.rest) === sw.restTotal));
}
function openStopwatch(linked, mode = 'stopwatch') {
  sw.linked = !!linked;
  sw.elapsed = 0;
  clearInterval(sw.timer);
  $('#stopwatch-title').textContent = linked ? `${goalCtx.detail.person.name} · ${goalCtx.detail.metric.name}` : 'Timer';
  $('#timer-modes').hidden = sw.linked;
  syncSoundButton();
  setMode(linked ? 'stopwatch' : mode);
  openDialog(sw.dialog);
  $('#clock-action').focus();
}
function startCountdown() {
  sw.startedAt = performance.now() + 3000;
  sw.lastMinute = 0;
  let lastAnnounced = '';
  const tick = () => {
    const seconds = (performance.now() - sw.startedAt) / 1000;
    if (seconds < 0) {
      const remaining = String(Math.ceil(-seconds));
      $('#clock').textContent = remaining;
      if (remaining !== lastAnnounced) { lastAnnounced = remaining; setPhase(remaining); beep(660, 120); }
      return;
    }
    if (sw.state !== 'running') { setClockState('running'); setPhase('Start!'); beep(1046, 350); }
    const whole = Math.floor(seconds);
    $('#clock').textContent = formatValue('seconds', whole);
    const minute = Math.floor(whole / 60);
    if (minute > sw.lastMinute) {
      sw.lastMinute = minute;
      beep(880, 200);
      say(minutesText(minute));
      setPhase(minutesText(minute));
    }
  };
  setClockState('countdown');
  tick();
  sw.timer = setInterval(tick, 50);
}
function startRest(total) {
  clearInterval(sw.timer);
  sw.restTotal = total;
  markPreset();
  sw.restEndsAt = performance.now() + total * 1000;
  let spoke30 = false;
  const tick = () => {
    const left = Math.ceil((sw.restEndsAt - performance.now()) / 1000);
    if (left <= 0) {
      clearInterval(sw.timer);
      $('#clock').textContent = '0:00';
      setPhase('Rest over · time to go!');
      setClockState('rest-done');
      alarm();
      say('Rest over');
      return;
    }
    $('#clock').textContent = formatValue('seconds', left);
    if (left <= 3 && $('#clock').dataset.last !== String(left)) beep(660, 120);
    $('#clock').dataset.last = String(left);
    if (left === 30 && !spoke30 && total > 45) { spoke30 = true; say('30 seconds'); }
  };
  setClockState('resting');
  setPhase(`Resting ${formatValue('seconds', total)}`);
  tick();
  sw.timer = setInterval(tick, 200);
}
document.querySelectorAll('#timer-modes button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
document.querySelectorAll('#rest-presets button').forEach((b) => b.addEventListener('click', () => startRest(Number(b.dataset.rest))));
$('#rest-plus').addEventListener('click', () => { sw.restEndsAt += 30000; setPhase('+30 seconds'); });
$('#clock-action').addEventListener('click', () => {
  if (sw.mode === 'rest') {
    if (sw.state === 'resting') {
      clearInterval(sw.timer);
      $('#clock').textContent = formatValue('seconds', sw.restTotal);
      setPhase('Rest canceled');
      setClockState('rest-idle');
      return;
    }
    startRest(sw.restTotal || 90);
    return;
  }
  if (sw.state === 'countdown') {
    clearInterval(sw.timer);
    $('#clock').textContent = '0:00';
    setPhase('Countdown canceled');
    setClockState('canceled');
    return;
  }
  if (sw.state === 'running') {
    clearInterval(sw.timer);
    sw.elapsed = Math.floor((performance.now() - sw.startedAt) / 1000);
    $('#clock').textContent = formatValue('seconds', sw.elapsed);
    setPhase(`Stopped at ${formatValue('seconds', sw.elapsed)}`);
    setClockState('stopped');
    beep(523, 250);
    return;
  }
  if (sw.state === 'stopped' && sw.linked && sw.elapsed > 0) {
    entryInput.value = formatValue('seconds', sw.elapsed);
    closeDialog(sw.dialog);
    $('#entry-error').textContent = '';
    $('#edit-banner').hidden = false;
    $('#edit-banner').textContent = `Review ${entryInput.value}, then tap Save result.`;
    entryInput.focus();
    return;
  }
  startCountdown();
});
$('#clock-reset').addEventListener('click', () => { sw.elapsed = 0; $('#clock').textContent = '0:00'; setPhase('Reset'); setClockState('idle'); });
$('#clock-close').addEventListener('click', () => closeDialog(sw.dialog));
sw.dialog.addEventListener('close', () => { clearInterval(sw.timer); if (sw.linked && goalDialog.open) entryInput.focus(); });
$('#goal-stopwatch').addEventListener('click', () => openStopwatch(true));
$('#start-timer').addEventListener('click', () => openStopwatch(false));

// ---------- Log activity (profile) ----------
const profileDialog = $('#profile-dialog');
let profile = null;
async function openProfile(personId) {
  profile = await call(`/api/people/${encodeURIComponent(personId)}`);
  const p = profile.person;
  $('#profile-title').textContent = `${p.name} · Log activity`;
  const body = $('#profile-body');
  body.replaceChildren();
  const goals = el('div', { class: 'stack' });
  for (const g of profile.goals) {
    goals.append(el('div', { class: 'goal-line' },
      el('button', { type: 'button', onclick: () => { closeDialog(profileDialog); openGoal(p.id, g.metricId); } },
        el('span', { text: g.name + (g.featured ? ' ★' : '') }),
        el('span', { text: `${valueText(g)} / ${g.target === null ? '—' : formatValue(g.unit, g.target)} ${g.unitLabel}${g.reached ? ' ✓' : ''}` })),
      el('button', { type: 'button', class: 'small', disabled: g.featured, 'aria-label': `Feature ${g.name} on ${p.name}'s card`, text: g.featured ? 'On card ★' : 'Feature', onclick: () => goalAction('feature', g) }),
      el('button', { type: 'button', class: 'small danger', 'aria-label': `Remove ${g.name} for ${p.name}`, text: 'Remove', onclick: () => goalAction('remove', g) })));
  }
  if (!profile.goals.length) goals.append(el('p', { class: 'muted', text: 'No goals yet.' }));
  goals.append(
    el('button', { type: 'button', class: 'navy', disabled: !profile.goals.length, onclick: () => openReplace('replace') }, el('span', { text: 'Replace exercise' }), el('span', { text: '⇄' })),
    el('button', { type: 'button', onclick: () => openReplace('add') }, el('span', { text: 'Add exercise' }), el('span', { text: '+' })),
  );
  const past = el('div', { class: 'stack' });
  for (const g of profile.pastGoals) {
    past.append(el('button', { type: 'button', onclick: () => { closeDialog(profileDialog); openGoal(p.id, g.metricId, { readOnly: true }); } },
      el('span', { text: `${g.name} history` }), el('span', { text: g.current === null ? 'no results' : `best ${valueText(g)}` })));
    past.append(el('button', { type: 'button', onclick: () => openReplace('restore', g) }, el('span', { text: `Restore ${g.name}` }), el('span', { text: '↺' })));
  }
  const templates = el('div', { class: 'stack' });
  const goalNames = profile.goals.map((g) => g.name);
  for (const t of profile.templates) {
    const summary = t.exercises.map(exSummary).join(' · ');
    templates.append(el('div', { class: 'goal-line plan-line' },
      el('button', { type: 'button', 'aria-label': `Train ${t.name} step by step`, onclick: () => { closeDialog(profileDialog); startLane(p, t); } },
        el('span', { text: `▶ ${t.name}` }), el('span', { text: summary })),
      el('button', { type: 'button', class: 'small', text: 'Quick log', 'aria-label': `Quick log ${t.name}`, onclick: () => openWorkout(t) }),
      el('button', { type: 'button', class: 'small', text: 'Edit', 'aria-label': `Edit ${t.name}`, onclick: () => { closeDialog(profileDialog); openPlanEditor({ person: p, template: t, goalNames }); } })));
  }
  if (!profile.templates.length) templates.append(el('p', { class: 'muted', text: 'No saved workouts yet. Build one from goals or start from scratch.' }));
  templates.append(el('div', { class: 'goal-line two' },
    el('button', { type: 'button', class: 'navy', onclick: () => { closeDialog(profileDialog); openPlanEditor({ person: p, generate: true, goalNames }).catch((err) => toast(err.message)); } },
      el('span', { text: '✨ Plan from goals' }), el('span', { text: 'built from bests and targets' })),
    el('button', { type: 'button', onclick: () => { closeDialog(profileDialog); openPlanEditor({ person: p, goalNames }); } },
      el('span', { text: '+ New workout' }), el('span', { text: '' }))));
  const log = el('ul', { class: 'workout-log' });
  for (const w of profile.workouts.slice(0, 6)) {
    log.append(el('li', {}, el('b', { text: `${w.name} · ${w.day}` }), el('br'),
      w.sets.map(setText).join(' · ')));
  }
  if (!profile.workouts.length) log.append(el('li', { class: 'muted', text: 'No workouts logged yet.' }));
  body.append(el('div', { class: 'profile-grid' },
    el('section', {}, el('h3', { text: 'Goals' }), goals,
      profile.pastGoals.length ? el('h3', { text: 'Past exercises', style: 'margin-top:16px' }) : null, profile.pastGoals.length ? past : null),
    el('section', {}, el('h3', { text: 'Saved workouts' }), templates, el('h3', { text: 'Recent workouts', style: 'margin-top:16px' }), log)));
  openDialog(profileDialog);
}

async function goalAction(action, g) {
  const p = profile.person;
  if (action === 'remove' && !confirm(`Remove ${g.name} for ${p.name}? Its results stay under Past exercises and you can restore it.`)) return;
  try {
    await call(`/api/exercises/${action}`, { method: 'POST', body: { personId: p.id, metricId: g.metricId } });
    toast(action === 'remove' ? `${g.name} removed · history kept under Past exercises` : `${g.name} is now on ${p.name}'s card`);
    await refresh();
    await openProfile(p.id);
  } catch (err) { toast(err.message); }
}

// ---------- Replace / add / restore exercise ----------
const replaceDialog = $('#replace-dialog');
let replaceMode = 'replace';
function selectedIncoming() {
  const v = $('#incoming').value;
  if (v === '__custom') return { custom: true, unit: $('#custom-unit').value };
  return profile.library.find((m) => m.id === v) || null;
}
function syncReplaceUnit() {
  const inc = selectedIncoming();
  $('#custom-fields').hidden = !inc?.custom;
  const unit = inc?.unit || 'reps';
  $('#replace-unit').textContent = unitText(unit);
  const input = $('#replace-target');
  input.placeholder = unit === 'seconds' ? 'm:ss' : UNIT_LABEL[unit];
  buildKeypad($('#replace-keypad'), input, { colon: unit === 'seconds', dot: unit === 'hundredths_mile' || unit === 'pounds' });
  const past = profile.pastGoals.find((g) => g.metricId === inc?.id);
  input.value = past && past.target !== null ? formatValue(unit, past.target) : '';
}
function openReplace(mode, restoreGoal) {
  replaceMode = mode;
  const p = profile.person;
  $('#replace-title').textContent = mode === 'add' ? `${p.name} · Add exercise` : mode === 'restore' ? `${p.name} · Restore ${restoreGoal.name}` : `${p.name} · Replace exercise`;
  $('#replace-submit').textContent = mode === 'add' ? 'Add exercise' : mode === 'restore' ? 'Restore exercise' : 'Replace exercise';
  $('#outgoing-label').hidden = mode === 'add';
  const out = $('#outgoing');
  out.replaceChildren(...profile.goals.map((g) => el('option', { value: g.metricId, text: g.name + (g.featured ? ' (featured)' : ''), selected: g.featured })));
  const activeIds = new Set(profile.goals.map((g) => g.metricId));
  const inc = $('#incoming');
  inc.replaceChildren();
  if (mode === 'restore') {
    inc.append(el('option', { value: restoreGoal.metricId, text: restoreGoal.name }));
  } else {
    for (const m of profile.library.filter((x) => !activeIds.has(x.id))) {
      const isPast = profile.pastGoals.some((g) => g.metricId === m.id);
      inc.append(el('option', { value: m.id, text: m.name + (isPast ? ' (past exercise · resumes history)' : '') }));
    }
    inc.append(el('option', { value: '__custom', text: 'Custom exercise…' }));
  }
  for (const id of ['#custom-name', '#custom-rule']) $(id).value = '';
  $('#replace-error').textContent = '';
  syncReplaceUnit();
  openDialog(replaceDialog);
}
$('#incoming').addEventListener('change', syncReplaceUnit);
$('#custom-unit').addEventListener('change', syncReplaceUnit);
$('#replace-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const inc = selectedIncoming();
  const raw = $('#replace-target').value.trim();
  const unit = inc?.unit || 'reps';
  const parsed = parseValue(unit === 'checkin' ? 'reps' : unit, raw);
  if (!parsed.ok) { $('#replace-error').textContent = 'Starting target: ' + parsed.error; return; }
  const body = { personId: profile.person.id, target: raw };
  if (inc.custom) body.custom = { name: $('#custom-name').value, rule: $('#custom-rule').value, unit: $('#custom-unit').value, direction: $('#custom-direction').value };
  else { body.incomingMetricId = inc.id; body.metricId = inc.id; }
  try {
    if (replaceMode === 'add') await call('/api/exercises/add', { method: 'POST', body });
    else await call('/api/exercises/replace', { method: 'POST', body: { ...body, outgoingMetricId: $('#outgoing').value } });
    closeDialog(replaceDialog);
    toast(replaceMode === 'add' ? 'Exercise added' : 'Exercise replaced · past results kept under Past exercises');
    await refresh();
    await openProfile(profile.person.id);
  } catch (err) { $('#replace-error').textContent = err.message; }
});

// ---------- Saved workouts ----------
const workoutDialog = $('#workout-dialog');
let workoutCtx = null;
function stepper(value, step, label) {
  const input = el('input', { type: 'text', inputmode: 'decimal', value: value ?? '', 'aria-label': label, autocomplete: 'off' });
  const bump = (d) => { const n = Number(input.value || 0) + d; input.value = String(Math.max(0, Math.round(n * 100) / 100)); };
  return { input, node: el('div', { class: 'stepper' },
    el('button', { type: 'button', text: '−', 'aria-label': `Decrease ${label}`, onclick: () => bump(-step) }), input,
    el('button', { type: 'button', text: '+', 'aria-label': `Increase ${label}`, onclick: () => bump(step) })) };
}
function progressMessage(r) {
  const base = r.message || 'Workout saved';
  return r.progressed?.length ? `${base} · Next time: ${r.progressed.map((c) => `${c.exercise} ${c.text}`).join(', ')}` : base;
}

function openWorkout(template) {
  closeDialog(profileDialog);
  workoutCtx = { template, submissionId: newSubmissionId(), rows: [] };
  $('#workout-title').textContent = `${profile.person.name} · ${template.name}`;
  const box = $('#workout-sets');
  box.replaceChildren(el('div', { class: 'set-row set-head' }, el('span', { text: 'Exercise' }), el('span', { text: 'Set' }), el('span', { text: 'Reps' }), el('span', { text: 'Load' }), el('span', { text: 'Performed' })));
  for (const ex of template.exercises) {
    for (let s = 1; s <= ex.sets; s++) {
      const label = `${ex.exercise} set ${s}`;
      const reps = ex.hold ? stepper(ex.hold, 5, `${label} hold in seconds`) : stepper(ex.reps, 1, `${label} reps`);
      const load = stepper(ex.load, 5, `${label} load in ${ex.unit}`);
      const done = el('input', { type: 'checkbox', checked: true, 'aria-label': `${label} performed` });
      const row = el('div', { class: 'set-row' }, el('span', { class: 'ex', text: ex.exercise }), el('span', { text: `Set ${s}` }), reps.node,
        el('div', { class: 'load' }, load.node, el('small', { text: ex.unit })), el('label', { class: 'done' }, done, 'Done'));
      done.addEventListener('change', () => row.classList.toggle('skipped', !done.checked));
      box.append(row);
      workoutCtx.rows.push({ exercise: ex.exercise, set: s, unit: ex.unit, hold: !!ex.hold, reps: reps.input, load: load.input, done });
    }
  }
  $('#workout-error').textContent = '';
  openDialog(workoutDialog);
}
$('#workout-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const sets = workoutCtx.rows.filter((r) => r.done.checked).map((r) => ({ exercise: r.exercise, set: r.set, unit: r.unit,
    reps: r.hold ? null : Number(r.reps.value), hold: r.hold ? Number(r.reps.value) : null, load: r.load.value === '' ? null : Number(r.load.value) }));
  try {
    const r = await call('/api/workouts', { method: 'POST', body: { submissionId: workoutCtx.submissionId, personId: profile.person.id, templateId: workoutCtx.template.id, sets } });
    closeDialog(workoutDialog);
    toast(progressMessage(r));
    await openProfile(profile.person.id);
  } catch (err) { $('#workout-error').textContent = err.message; }
});

// ---------- Friends ----------
const friendsDialog = $('#friends-dialog');
function renderFriends() {
  const list = $('#friend-list');
  list.replaceChildren();
  for (const f of state.friends) {
    const name = el('span', { class: 'nm', text: f.name });
    list.append(el('li', {}, name,
      el('button', { type: 'button', class: 'navy', text: 'Open', onclick: () => { closeDialog(friendsDialog); openProfile(f.id); } }),
      el('button', { type: 'button', text: 'Rename', onclick: async () => {
        const next = prompt('Rename friend', f.name);
        if (!next) return;
        try { await call(`/api/friends/${f.id}`, { method: 'PATCH', body: { name: next } }); await refresh(); renderFriends(); } catch (err) { $('#friend-error').textContent = err.message; }
      } }),
      el('button', { type: 'button', class: 'danger', text: 'Archive', onclick: async () => {
        try { await call(`/api/friends/${f.id}`, { method: 'PATCH', body: { archived: true } }); await refresh(); renderFriends(); toast(`${f.name} archived`); } catch (err) { $('#friend-error').textContent = err.message; }
      } })));
  }
  if (!state.friends.length) list.append(el('li', { class: 'muted', text: 'No friends added yet.' }));
}
$('#friend-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await call('/api/friends', { method: 'POST', body: { name: $('#friend-name').value } });
    $('#friend-name').value = '';
    $('#friend-error').textContent = '';
    await refresh();
    renderFriends();
  } catch (err) { $('#friend-error').textContent = err.message; }
});

// ---------- Apps ----------
function openApps() {
  const list = $('#apps-list');
  list.replaceChildren();
  for (const a of state.apps) {
    list.append(el('button', { type: 'button', disabled: !a.configured, onclick: () => launchApp(a) },
      el('span', { text: a.label }), el('small', { text: a.configured ? (a.mode === 'panel' ? 'Opens here' : 'Opens in a new tab') : 'Needs setup in admin' })));
  }
  list.append(el('button', { type: 'button', onclick: () => { closeDialog($('#apps-dialog')); openStopwatch(false); } }, el('span', { text: 'Stopwatch' }), el('small', { text: 'Standalone' })));
  openDialog($('#apps-dialog'));
}
function launchApp(a) {
  closeDialog($('#apps-dialog'));
  if (a.mode === 'panel') {
    $('#panel-title').textContent = a.label;
    $('#panel-frame').src = a.url;
    $('#app-panel').hidden = false;
    $('#panel-back').focus();
  } else {
    window.open(a.url, 'wk-app-' + a.key, 'noopener');
    toast(`${a.label} opened in a new tab. The Family Wall keeps running here.`);
  }
}
$('#panel-back').addEventListener('click', () => { $('#app-panel').hidden = true; $('#panel-frame').src = 'about:blank'; });

// ---------- Pages: Milestones, Adventures, Review, Calendar, Settings ----------
const pageBox = $('#page');
function setNav(page) {
  for (const b of document.querySelectorAll('.dock-links button')) {
    if (b.dataset.page === page) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
}
function showPage(title, nodes, page) {
  $('#page-title').textContent = title;
  put($('#page-body'), nodes);
  pageBox.hidden = false;
  setNav(page);
  pageBox.querySelector('.back-home').focus();
}
function goHome() { pageBox.hidden = true; $('#app-panel').hidden = true; setNav('home'); }
pageBox.querySelector('.back-home').addEventListener('click', goHome);

async function pageMilestones() {
  const data = await call('/api/milestones');
  const list = el('ul', { class: 'win-list' });
  for (const w of data.wins) list.append(el('li', {}, el('b', { text: w.person }), ` · ${w.metric} goal reached · target ${formatWithUnit(w.unit, w.target)}${w.result !== null ? ` · result ${formatWithUnit(w.unit, w.result)}` : ''} · ${w.day}${w.kind === 'friend' ? ' · friend' : ''}`));
  if (!data.wins.length) list.append(el('li', { class: 'muted', text: 'No goals reached yet.' }));
  const badges = el('p', { class: 'muted' }, el('span', { class: 'shield', 'aria-hidden': 'true' }), 'Exercise badges and Warrior Ranks are pending approved artwork and criteria. They are not awarded yet.');
  showPage('Milestones', [badges, el('h3', { text: 'Goals reached', style: 'margin:16px 0 8px' }), list], 'milestones');
}
function pageAdventures() {
  const nodes = [];
  if (state.adventure) nodes.push(el('h3', { style: 'font-size:32px', text: `${state.adventure.name} · ${state.adventure.days} days` }), el('p', { class: 'muted', text: state.adventure.date }));
  const list = el('ul', { class: 'win-list' });
  for (const a of state.adventures) list.append(el('li', {}, el('b', { text: a.name }), ` · ${a.date || 'date to be set'}${a.note ? ' · ' + a.note : ''}${a.date && a.date < state.today ? ' · done' : ''}`));
  if (!state.adventures.length) list.append(el('li', { class: 'muted', text: 'No adventures yet. Add them in desktop admin under Home and missions.' }));
  nodes.push(el('h3', { text: 'All adventures', style: 'margin:16px 0 8px' }), list);
  showPage('Adventures', nodes, 'adventures');
}
async function pageReview(week) {
  const data = await call('/api/review' + (week ? `?week=${week}` : ''));
  const table = el('table', {}, el('thead', {}, el('tr', {}, ...['Member', 'Days trained', 'Results logged', 'Habit checks', 'Workouts', 'Goals reached'].map((h) => el('th', { text: h })))));
  const tb = el('tbody');
  for (const p of data.people) tb.append(el('tr', {}, el('td', { text: p.name }), el('td', { text: String(p.daysTrained) }), el('td', { text: String(p.results) }), el('td', { text: String(p.habitChecks) }), el('td', { text: String(p.workouts) }), el('td', { text: p.goalsReached.join(', ') || '—' })));
  table.append(tb);
  const shift = (d) => new Date(Date.parse(data.start + 'T00:00:00Z') + d * 86400000).toISOString().slice(0, 10);
  showPage('Weekly review', [el('div', { class: 'page-tools' },
    el('button', { type: 'button', text: '← Previous week', onclick: () => pageReview(shift(-7)) }),
    el('strong', { text: `${data.start} – ${data.end}` }),
    el('button', { type: 'button', text: 'Next week →', disabled: data.end >= data.today, onclick: () => pageReview(shift(7)) })), table], 'review');
}
async function pageCalendar(month) {
  const data = await call('/api/calendar' + (month ? `?month=${month}` : ''));
  const grid = el('div', { class: 'cal' }, ...['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => el('div', { class: 'dow', text: d })));
  const first = new Date(data.month + '-01T00:00:00Z');
  const lead = (first.getUTCDay() + 6) % 7;
  for (let i = 0; i < lead; i++) grid.append(el('div'));
  const daysIn = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const names = new Map(data.people.map((p) => [p.id, p.name]));
  for (let d = 1; d <= daysIn; d++) {
    const day = `${data.month}-${String(d).padStart(2, '0')}`;
    const who = data.days[day] || [];
    const adv = data.adventures.filter((a) => a.date === day);
    grid.append(el('div', { class: 'day' + (day === data.today ? ' today' : ''), 'aria-label': `${day}: ${who.length ? who.map((id) => names.get(id)).join(', ') + ' trained' : 'no training logged'}` },
      el('span', { class: 'n', text: String(d) }),
      el('div', { class: 'dots' }, ...who.map((id) => el('span', { title: names.get(id), text: (names.get(id) || '?')[0] }))),
      ...adv.map((a) => el('div', { class: 'adv', text: a.name }))));
  }
  const shift = (n) => { const dt = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + n, 1)); return dt.toISOString().slice(0, 7); };
  const label = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(first);
  showPage('Calendar', [el('div', { class: 'page-tools' },
    el('button', { type: 'button', text: '← Previous', onclick: () => pageCalendar(shift(-1)) }), el('strong', { text: label }),
    el('button', { type: 'button', text: 'Next →', onclick: () => pageCalendar(shift(1)) })), grid], 'calendar');
}
function pageSettings() {
  const adminUrl = location.origin + '/admin';
  showPage('Settings', [el('div', { class: 'settings-grid' },
    el('section', {}, el('h3', { text: 'Desktop admin' }), el('p', { text: 'Open this address on a laptop to change people, goals, targets, missions, apps, the board PIN and backups:' }), el('p', { class: 'admin-url', text: adminUrl }), el('p', { class: 'muted', text: 'Admin changes appear here automatically within a few seconds.' })),
    el('section', {}, el('h3', { text: 'Display' }),
      el('p', { text: `Theme: ${state.board.theme} · View: ${state.board.view === 'all' ? 'All goals' : 'Overview'} · Time zone: ${state.timezone}` }),
      el('p', { text: `Screen: ${window.innerWidth} × ${window.innerHeight} browser pixels · board shown at ${Math.round(screenScale * 100)}%` }),
      el('div', { class: 'actions', style: 'justify-content:flex-start' },
        el('button', { type: 'button', text: 'Toggle theme', onclick: toggleTheme }),
        el('button', { type: 'button', text: 'Sleep now', onclick: () => { goHome(); sleep(); } }))),
    el('section', {}, el('h3', { text: 'Board access' }),
      el('p', { text: state.pinEnabled ? 'A board PIN is on. The board locks after sleep or a manual lock.' : 'No board PIN. The board stays ready to use. Add one in admin under Apps and board.' }),
      el('div', { class: 'actions', style: 'justify-content:flex-start' },
        state.pinEnabled ? el('button', { type: 'button', class: 'navy', text: 'Lock board now', onclick: async () => { await call('/api/auth/lock', { method: 'POST', body: {} }); goHome(); showLock(); } }) : null,
        el('button', { type: 'button', class: 'danger', text: 'Sign out this board', onclick: async () => { if (!confirm('Sign out this board? You will need a new pairing code.')) return; await api('/api/auth/logout', { method: 'POST', body: { kind: 'board' } }); location.href = '/login'; } }))))], 'settings');
}

document.querySelectorAll('.dock-links button').forEach((b) => b.addEventListener('click', async () => {
  const page = b.dataset.page;
  try {
    if (page === 'home') goHome();
    else if (page === 'milestones') await pageMilestones();
    else if (page === 'adventures') pageAdventures();
    else if (page === 'review') await pageReview();
    else if (page === 'calendar') await pageCalendar();
    else if (page === 'settings') pageSettings();
    else if (page === 'training') openTraining();
    else if (page === 'friends') { renderFriends(); openDialog(friendsDialog); }
    else if (page === 'apps') openApps();
  } catch (err) { toast(err.message); }
}));

// ---------- theme / view ----------
async function toggleTheme() {
  state.board.theme = state.board.theme === 'dark' ? 'light' : 'dark';
  applyTheme();
  try { await call('/api/board/prefs', { method: 'PUT', body: { theme: state.board.theme } }); } catch (err) { toast(err.message); }
}
$('#theme-toggle').addEventListener('click', toggleTheme);
document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', async () => {
  state.board.view = b.dataset.view;
  applyTheme();
  renderCards();
  try { await call('/api/board/prefs', { method: 'PUT', body: { view: state.board.view } }); } catch (err) { toast(err.message); }
}));

// ---------- sleep + lock ----------
async function sleep() {
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  if (state?.pinEnabled && state.board.lockOnSleep !== false) {
    try { await api('/api/auth/lock', { method: 'POST', body: {} }); } catch { /* still sleep */ }
  }
  $('#sleep').hidden = false;
}
$('#sleep-btn').addEventListener('click', sleep);
$('#sleep').addEventListener('pointerdown', async () => {
  $('#sleep').hidden = true;
  lastActivity = Date.now();
  await checkVersion(true);
});
const lockInput = $('#lock-input');
buildKeypad($('#lock-keypad'), lockInput, { maxLength: 8 });
function showLock() {
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  lockInput.value = '';
  $('#lock-error').textContent = '';
  $('#lock').hidden = false;
  lockInput.focus();
}
$('#lock-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/auth/unlock', { method: 'POST', body: { pin: lockInput.value } });
    $('#lock').hidden = true;
    await refresh();
  } catch (err) { $('#lock-error').textContent = err.message; lockInput.value = ''; }
});

// ---------- live updates (poll the D1 version counter) ----------
async function checkVersion(force = false) {
  try {
    const v = await api('/api/version');
    if (v.locked) { if ($('#lock').hidden) showLock(); return; }
    if (!$('#lock').hidden) $('#lock').hidden = true;
    if (force || v.version !== version) {
      await refresh();
      if (profileDialog.open && profile) await openProfile(profile.person.id);
    }
  } catch (err) {
    if (err.status === 401) location.href = '/login';
  }
}
setInterval(() => { if (document.visibilityState === 'visible' && $('#sleep').hidden) checkVersion(); }, 4000);
setInterval(renderClock, 10000);
setInterval(() => {
  const mins = Number(state?.board.sleepMinutes || 0);
  if (mins > 0 && $('#sleep').hidden && Date.now() - lastActivity > mins * 60000 && !document.querySelector('dialog[open]')) sleep();
}, 30000);
for (const ev of ['pointerdown', 'keydown']) document.addEventListener(ev, () => { lastActivity = Date.now(); }, { passive: true });
window.addEventListener('online', () => checkVersion(true));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkVersion(); });

initPlanEditor({ call, toast, openDialog, closeDialog, onSaved: async (personId) => { await openProfile(personId); } });
initTraining({
  call, toast, getState: () => state, openDialog, closeDialog, progressMessage,
  openPlan: (person) => openPlanEditor({ person, generate: true }).catch((err) => toast(err.message)),
  onChange: (n) => {
    const b = $('#dock-training');
    b.textContent = n ? `Training (${n})` : 'Training';
    b.classList.toggle('active', n > 0);
  },
});

(async function start() {
  try {
    const v = await api('/api/version');
    if (v.locked) { showLock(); return; }
    await refresh();
  } catch (err) {
    if (err.status === 401) location.href = '/login';
    else if (err.status === 423) showLock();
    else toast('Could not load the board. Retrying…');
  }
})();
