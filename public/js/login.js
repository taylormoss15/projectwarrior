import { buildKeypad } from './keypad.js';

const $ = (s) => document.querySelector(s);
const DEFAULT_NAMES = ['Taylor', 'Heather', 'Will', 'Emma', 'Luke', 'Levi', 'Sarah'];

async function post(path, body) {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

async function init() {
  const status = await (await fetch('/api/auth/status', { cache: 'no-store' })).json();
  const params = new URLSearchParams(location.search);
  $('#title').textContent = status.boardName;
  document.querySelectorAll('.admin-url').forEach((n) => { n.textContent = location.origin + '/admin'; });

  if (status.setupRequired) {
    $('#setup').hidden = false;
    $('#subtitle').textContent = 'Welcome. Let’s set up your family board.';
    const zones = Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [];
    $('#zones').append(...zones.map((z) => Object.assign(document.createElement('option'), { value: z })));
    $('#setup-form').timezone.value = Intl.DateTimeFormat().resolvedOptions().timeZone;
    DEFAULT_NAMES.forEach((n, i) => {
      const label = document.createElement('label');
      label.textContent = `Position ${i + 1}`;
      const input = Object.assign(document.createElement('input'), { name: 'name' + i, value: n, required: true });
      label.append(input);
      $('#names').append(label);
    });
    if (!status.setupTokenConfigured) {
      $('#setup-error').textContent = 'This deployment has no SETUP_TOKEN secret yet. See the README before continuing.';
    }
    $('#setup-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      $('#setup-error').textContent = '';
      if (f.password.value.length < 10) { $('#setup-error').textContent = 'Use an admin password of at least 10 characters.'; return; }
      if (f.password.value !== f.confirm.value) { $('#setup-error').textContent = 'Passwords do not match.'; return; }
      if (f.pin.value && !/^\d{4,8}$/.test(f.pin.value)) { $('#setup-error').textContent = 'The board PIN is 4 to 8 digits.'; return; }
      try {
        await post('/api/auth/setup', {
          setupToken: f.setupToken.value, password: f.password.value, pin: f.pin.value || null,
          boardName: f.boardName.value, familyName: f.familyName.value, timezone: f.timezone.value,
          names: DEFAULT_NAMES.map((_, i) => f['name' + i].value),
        });
        location.href = '/admin#people';
      } catch (err) { $('#setup-error').textContent = err.message; }
    });
    return;
  }

  if (status.admin && params.get('mode') !== 'admin') { location.href = '/admin'; return; }
  if (status.board) { location.href = '/'; return; }
  $('#signin').hidden = false;
  const tabs = { pin: $('#tab-pin'), pair: $('#tab-pair'), admin: $('#tab-admin') };
  const show = (which) => {
    for (const [k, tab] of Object.entries(tabs)) {
      tab.setAttribute('aria-selected', String(k === which));
      $('#' + k).hidden = k !== which;
    }
  };
  for (const [k, tab] of Object.entries(tabs)) tab.addEventListener('click', () => show(k));
  if (status.pinSignIn) { tabs.pin.hidden = false; show('pin'); }
  if (params.get('mode') === 'admin') show('admin');
  const linkProblem = { invalid: 'That board link is no longer valid. Create a new one in admin.', limited: 'Too many tries with a bad link. Wait 15 minutes.' }[params.get('link')];
  if (linkProblem) { $('#link-error').textContent = linkProblem; $('#link-error').hidden = false; }

  buildKeypad($('#pin-keypad'), $('#pin-code'), { maxLength: 8 });
  $('#pin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#pin-error').textContent = '';
    try { location.href = (await post('/api/auth/pin-signin', { pin: $('#pin-code').value })).next; }
    catch (err) { $('#pin-error').textContent = err.message; $('#pin-code').value = ''; }
  });

  buildKeypad($('#pair-keypad'), $('#pair-code'), { maxLength: 6 });
  $('#pair-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#pair-error').textContent = '';
    try { location.href = (await post('/api/auth/pair', { code: $('#pair-code').value, label: 'Gym board' })).next; }
    catch (err) { $('#pair-error').textContent = err.message; }
  });
  $('#forgot-btn').addEventListener('click', () => { $('#login-form').hidden = true; $('#reset-form').hidden = false; $('#reset-form').setupToken.focus(); });
  $('#reset-cancel').addEventListener('click', () => { $('#reset-form').hidden = true; $('#login-form').hidden = false; });
  $('#reset-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    $('#reset-error').textContent = '';
    if (f.password.value.length < 10) { $('#reset-error').textContent = 'Use at least 10 characters.'; return; }
    if (f.password.value !== f.confirm.value) { $('#reset-error').textContent = 'Passwords do not match.'; return; }
    try { location.href = (await post('/api/auth/reset', { setupToken: f.setupToken.value, password: f.password.value })).next; }
    catch (err) { $('#reset-error').textContent = err.message; }
  });
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#login-error').textContent = '';
    try {
      const r = await post('/api/auth/login', { password: e.target.password.value, device: e.target.device.value });
      location.href = r.next;
    } catch (err) { $('#login-error').textContent = err.message; }
  });
}
init();
