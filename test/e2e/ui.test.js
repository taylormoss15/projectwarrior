// Browser acceptance checks: desktop admin and the kiosk wall in Chromium (Playwright),
// both talking to the same Worker + local D1.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { startServer, SETUP_TOKEN, ADMIN_PASSWORD } from './harness.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const SHOTS = process.env.WK_SCREENSHOTS; // optional directory for screenshots
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

let server, browser, adminPage, boardPage, boardCtx;
const errors = [];
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const card = (name) => boardPage.locator('.card', { has: boardPage.locator('h2', { hasText: new RegExp(`^${name}$`) }) });
const row = (person, goal) => card(person).locator('.goal-row', { has: boardPage.locator('.name', { hasText: new RegExp(`^${goal}$`) }) });
const openRow = async (person, goal) => {
  await row(person, goal).click();
  await boardPage.waitForFunction((t) => document.querySelector('#goal-dialog').open && document.querySelector('#goal-title').textContent === t, `${person} · ${goal}`);
};
const pressKeys = async (dialog, keys) => { for (const k of keys) await boardPage.locator(`${dialog} button`, { hasText: new RegExp(`^${k === '⌫' ? '⌫' : k.replace('.', '\\.')}$`) }).click(); };

before(async () => {
  server = await startServer();
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await server?.stop();
});

test('first-time setup and bulk assignment from the desktop admin', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  adminPage = await ctx.newPage();
  adminPage.setDefaultTimeout(10000);
  adminPage.on('pageerror', (e) => errors.push('admin: ' + e.message));
  await adminPage.goto(server.base + '/');
  await adminPage.waitForURL(/\/login/);
  await adminPage.fill('input[name=setupToken]', SETUP_TOKEN);
  await adminPage.fill('input[name=password]', ADMIN_PASSWORD);
  await adminPage.fill('input[name=confirm]', ADMIN_PASSWORD);
  await adminPage.fill('input[name=timezone]', 'America/Denver');
  await adminPage.click('#setup-form button[type=submit]');
  await adminPage.waitForURL(/\/admin/);
  await adminPage.waitForSelector('.grid-wrap');
  // Copy dead hang (target 0:30) to Luke and Levi in one pass, plus a custom target for Emma.
  await adminPage.click('summary:has-text("Copy one exercise to several people")');
  await adminPage.selectOption('select[aria-label="Exercise to copy"]', 'dead-hang');
  await adminPage.fill('input[aria-label="Target to copy"]', '0:30');
  await adminPage.check('input[aria-label="Copy to Luke"]');
  await adminPage.check('input[aria-label="Copy to Levi"]');
  await adminPage.click('button:has-text("Apply to the grid")');
  await adminPage.fill('input[aria-label="Emma Pushups target"]', '45');
  await adminPage.click('#save-grid');
  await adminPage.waitForSelector('.flash:has-text("Saved 3 changes")');
  await shot(adminPage, 'admin-people');
});

test('pair the kiosk with a code; the wall fits 1920×1080 with four cards over three', async () => {
  await adminPage.goto(server.base + '/admin#apps');
  await adminPage.click('button:has-text("Create pairing code")');
  const code = (await adminPage.locator('.code').textContent()).trim();
  boardCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, hasTouch: true });
  boardPage = await boardCtx.newPage();
  boardPage.setDefaultTimeout(10000);
  boardPage.on('pageerror', (e) => errors.push('board: ' + e.message));
  await boardPage.goto(server.base + '/');
  await boardPage.waitForURL(/\/login/);
  for (const d of code) await boardPage.locator('#pair-keypad button', { hasText: new RegExp(`^${d}$`) }).click();
  await boardPage.click('#pair-form button[type=submit]');
  await boardPage.waitForSelector('.card');
  assert.equal(await boardPage.locator('.card').count(), 7);
  const fits = await boardPage.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth);
  assert.ok(fits, 'no page scrolling at the kiosk viewport');
  for (const sel of ['.ethos', '.mission', '.dock']) assert.ok(await boardPage.locator(sel).isVisible(), sel + ' visible');
  const tops = await boardPage.locator('.card').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  assert.equal(new Set(tops.slice(0, 4)).size, 1, 'first four cards share a row');
  assert.equal(new Set(tops.slice(4)).size, 1, 'last three cards share a row');
  assert.ok(tops[4] > tops[0]);
  await shot(boardPage, 'board-overview-light');
});

test('Overview and All goals keep card positions; rows open the right member and goal', async () => {
  const before = await boardPage.locator('.card').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)]; }));
  assert.equal(await card('Taylor').locator('.goal-row').count(), 1, 'Overview shows one featured goal');
  assert.ok(await card('Taylor').locator('.habits').isVisible());
  await boardPage.click('[data-view=all]');
  const after = await boardPage.locator('.card').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)]; }));
  assert.deepEqual(after.map((p) => p[0]), before.map((p) => p[0]), 'same columns');
  assert.equal(await card('Taylor').locator('.goal-row').count(), 6);
  assert.equal(await card('Levi').locator('.goal-row').count(), 7, 'admin assignment appears on the wall');
  assert.equal(await card('Taylor').locator('.habits').isVisible(), false, 'habits hidden in All goals');
  await shot(boardPage, 'board-all-goals-light');
  await openRow('Levi', 'Dead hang');
  await assert.doesNotReject(boardPage.waitForSelector('#goal-dialog[open]'));
  assert.equal(await boardPage.textContent('#goal-title'), 'Levi · Dead hang');
  assert.equal(await boardPage.textContent('#entry-unit'), '(m:ss)');
  assert.match(await boardPage.textContent('#goal-summary'), /0:30/);
  await boardPage.click('#goal-dialog [data-close]');
});

test('tapping outside a dialog closes it; tapping inside does not', async () => {
  await openRow('Taylor', 'Pushups');
  await boardPage.click('#goal-title');
  assert.ok(await boardPage.locator('#goal-dialog').evaluate((d) => d.open), 'click inside keeps it open');
  await boardPage.mouse.click(8, 8);
  assert.equal(await boardPage.locator('#goal-dialog').evaluate((d) => d.open), false, 'click on the backdrop closes it');
  await boardPage.click('.dock-links [data-page=apps]');
  await boardPage.waitForSelector('#apps-dialog[open]');
  await boardPage.mouse.click(1910, 1070);
  assert.equal(await boardPage.locator('#apps-dialog').evaluate((d) => d.open), false);
});

test('full screen button enters and leaves full screen', async () => {
  const btn = boardPage.locator('#fullscreen-toggle');
  assert.ok(await btn.isVisible());
  await btn.click();
  await boardPage.waitForFunction(() => !!document.fullscreenElement);
  assert.equal(await btn.textContent(), 'Exit full screen');
  await btn.click();
  await boardPage.waitForFunction(() => !document.fullscreenElement);
  assert.equal(await btn.textContent(), 'Full screen');
});

test('every card fits completely on common TV screen sizes', async () => {
  for (const view of ['overview', 'all']) for (const [w, h] of [[1920, 1080], [1536, 864], [1366, 768], [1280, 720], [1920, 960], [2560, 1440]]) {
    await boardPage.click(`[data-view=${view}]`);
    await boardPage.setViewportSize({ width: w, height: h });
    await boardPage.waitForTimeout(150);
    const problems = await boardPage.evaluate(() => {
      const out = [];
      if (document.documentElement.scrollHeight > innerHeight + 1) out.push('page scrolls');
      for (const card of document.querySelectorAll('.card')) {
        const c = card.getBoundingClientRect();
        const btn = card.querySelector('.log-btn').getBoundingClientRect();
        if (btn.bottom > c.bottom + 1) out.push(card.getAttribute('aria-label') + ' button clipped');
        if (c.bottom > innerHeight + 1 || c.right > innerWidth + 1) out.push(card.getAttribute('aria-label') + ' off screen');
      }
      return out;
    });
    assert.deepEqual(problems, [], `${view} ${w}×${h}`);
  }
  await boardPage.setViewportSize({ width: 1920, height: 1080 });
});

test('result entry and add-exercise pop-ups fit without scrolling', async () => {
  const scrolls = (sel) => boardPage.evaluate((s) => { const d = document.querySelector(s); return d.scrollHeight > d.clientHeight + 1; }, sel);
  for (const [w, h] of [[1920, 1080], [1536, 864], [1280, 720]]) {
    await boardPage.setViewportSize({ width: w, height: h });
    await openRow('Taylor', 'Plank');
    assert.equal(await scrolls('#goal-dialog'), false, `goal entry ${w}×${h}`);
    const save = await boardPage.locator('#save-result').boundingBox();
    assert.ok(save.y + save.height <= h, `Save visible ${w}×${h}`);
    await boardPage.click('#goal-dialog [data-close]');
    await card('Taylor').locator('.log-btn').click();
    await boardPage.click('#profile-dialog button:has-text("Add exercise")');
    await boardPage.selectOption('#incoming', '__custom');
    assert.equal(await scrolls('#replace-dialog'), false, `add exercise ${w}×${h}`);
    await boardPage.click('#replace-dialog [data-close]');
    await boardPage.click('#profile-dialog [data-close]');
  }
  await boardPage.setViewportSize({ width: 1920, height: 1080 });
});

test('touch logging: 37 pushups, toast with Undo, then keyboard entry reaches 50 with kudos', async () => {
  await openRow('Taylor', 'Pushups');
  await pressKeys('#entry-keypad', ['3', '7']);
  await boardPage.click('#save-result');
  await boardPage.waitForSelector('#toast:has-text("New best! 37 reps for Taylor · Pushups")');
  await boardPage.click('#goal-dialog [data-close]');
  assert.match(await row('Taylor', 'Pushups').textContent(), /37\s*\/ 50/);
  await boardPage.click('#toast-undo');
  await boardPage.waitForFunction(() => /35\s*\/ 50/.test([...document.querySelectorAll('.card')][0].textContent));
  // Physical keyboard path.
  await openRow('Taylor', 'Pushups');
  await boardPage.focus('#entry-input');
  await boardPage.keyboard.type('50');
  await boardPage.keyboard.press('Enter');
  await boardPage.waitForSelector('#celebrate-dialog[open]');
  assert.equal(await boardPage.textContent('#celebrate-title'), 'Kudos, Taylor!');
  assert.match(await boardPage.textContent('#celebrate-text'), /Goal reached · Pushups · 50 reps/);
  assert.ok(await boardPage.locator('.confetti i').count() > 10);
  await shot(boardPage, 'celebration');
  await boardPage.click('#later-btn');
  assert.match(await boardPage.textContent('.recent-wins'), /Taylor · Pushups goal reached · 50 reps/);
  // Set next goal from the goal details later.
  await openRow('Taylor', 'Pushups');
  await boardPage.waitForSelector('#next-goal-btn:not([hidden])');
  await boardPage.click('#next-goal-btn');
  await pressKeys('#next-keypad', ['6', '0']);
  await boardPage.click('#next-form button[type=submit]');
  await boardPage.waitForFunction(() => /50\s*\/ 60/.test([...document.querySelectorAll('.card')][0].textContent));
  await openRow('Taylor', 'Pushups');
  assert.match(await boardPage.textContent('#target-history'), /50 reps · set .* · reached/);
  assert.equal(await boardPage.locator('#goal-chart circle title', { hasText: 'Target 50 · reached' }).count(), 1, 'chart keeps the 50 tick');
  await shot(boardPage, 'goal-detail');
  await boardPage.click('#goal-dialog [data-close]');
});

test('stopwatch: 3-2-1-Start, stop, Use time fills the entry, nothing saved until confirmed', async () => {
  await openRow('Taylor', 'Plank');
  const historyBefore = await boardPage.locator('#history-list li').count();
  await boardPage.click('#goal-stopwatch');
  await boardPage.click('#clock-action');
  assert.equal((await boardPage.textContent('#clock-phase')).trim(), '3');
  await boardPage.waitForFunction(() => document.querySelector('#clock-phase').textContent === 'Start!', null, { timeout: 5000 });
  await boardPage.waitForTimeout(1200);
  await boardPage.click('#clock-action'); // Stop
  assert.match(await boardPage.textContent('#clock-phase'), /Stopped at 0:0[1-2]/);
  assert.equal(await boardPage.textContent('#clock-action'), 'Use time');
  await boardPage.click('#clock-action');
  assert.match(await boardPage.inputValue('#entry-input'), /^0:0[1-2]$/);
  assert.equal(await boardPage.evaluate(() => document.activeElement.id), 'entry-input', 'focus returns to entry');
  await boardPage.click('#goal-dialog [data-close]');
  await openRow('Taylor', 'Plank');
  assert.equal(await boardPage.locator('#history-list li').count(), historyBefore, 'stopwatch alone saved nothing');
  await boardPage.click('#goal-dialog [data-close]');
  // Standalone timer: cancel during countdown.
  await boardPage.click('#start-timer');
  await boardPage.click('#clock-action');
  await boardPage.click('#clock-action');
  assert.equal(await boardPage.textContent('#clock-phase'), 'Countdown canceled');
  await boardPage.click('#clock-close');
});

test('saved workout from Log activity: 8, 8, 6 at 245 lb', async () => {
  const people = await (await adminPage.request.get(server.base + '/api/admin/overview')).json();
  const taylor = people.people.find((p) => p.name === 'Taylor');
  const r = await adminPage.request.post(server.base + '/api/admin/templates', { headers: { Origin: server.base }, data: { personId: taylor.id, name: 'Leg day', exercises: [{ exercise: 'Squat', sets: 3, reps: 8, load: 245, unit: 'lb' }] } });
  assert.equal(r.status(), 200);
  await card('Taylor').locator('.log-btn').click();
  await boardPage.click('#profile-dialog button[aria-label="Quick log Leg day"]');
  await boardPage.click('button[aria-label="Decrease Squat set 3 reps"]');
  await boardPage.click('button[aria-label="Decrease Squat set 3 reps"]');
  await shot(boardPage, 'saved-workout');
  await boardPage.click('#workout-save');
  await boardPage.waitForSelector('#profile-dialog[open] .workout-log:has-text("Squat 8 @ 245 lb · Squat 8 @ 245 lb · Squat 6 @ 245 lb")');
  assert.match(await boardPage.textContent('#profile-dialog'), /Squat 3×8 @ 245 lb/, 'template still 3 × 8 at 245');
  await boardPage.click('#profile-dialog [data-close]');
  assert.doesNotMatch(await boardPage.textContent('#cards'), /Squat/);
});

test('time quick keys, rest timer presets, and the stopwatch mode switch', async () => {
  await openRow('Taylor', 'Plank');
  await boardPage.click('#entry-keypad .quick button:has-text("1:")');
  await pressKeys('#entry-keypad', ['3', '0']);
  assert.equal(await boardPage.inputValue('#entry-input'), '1:30');
  await boardPage.click('#goal-dialog [data-close]');
  await boardPage.click('#start-timer');
  await boardPage.waitForSelector('#stopwatch-dialog[open]');
  await boardPage.click('#timer-modes [data-mode=rest]');
  await boardPage.click('#rest-presets [data-rest="60"]');
  assert.equal(await boardPage.textContent('#clock-phase'), 'Resting 1:00');
  assert.match(await boardPage.textContent('#clock'), /^(1:00|0:59)$/);
  assert.ok(await boardPage.locator('#rest-plus').isVisible());
  await boardPage.click('#rest-plus');
  await boardPage.waitForFunction(() => /^1:(2|3)\d$/.test(document.querySelector('#clock').textContent));
  await boardPage.click('#clock-action');
  assert.equal(await boardPage.textContent('#clock-phase'), 'Rest canceled');
  await boardPage.click('#timer-modes [data-mode=stopwatch]');
  assert.equal(await boardPage.textContent('#clock-action'), 'Start');
  await boardPage.click('#clock-close');
});

test('training mode walks two people through their workouts at the same time', async () => {
  const ov = await (await adminPage.request.get(server.base + '/api/admin/overview')).json();
  const heather = ov.people.find((p) => p.name === 'Heather');
  await adminPage.request.post(server.base + '/api/admin/templates', { headers: { Origin: server.base }, data: { personId: heather.id, name: 'Upper', exercises: [{ exercise: 'Bench', sets: 1, reps: 5, load: 95, unit: 'lb', rest: '1:00' }] } });
  boardPage.on('dialog', (d) => d.accept());
  await boardPage.click('.dock-links [data-page=training]');
  await boardPage.waitForSelector('#training:not([hidden]) .lane-empty');
  for (const [person, workout] of [['Taylor', 'Leg day'], ['Heather', 'Upper']]) {
    await boardPage.click('#training-add');
    await boardPage.click(`#train-pick-list button:has-text("${person}")`);
    await boardPage.click(`#train-pick-list button:has-text("${workout}")`);
  }
  assert.equal(await boardPage.locator('.lane').count(), 2);
  assert.equal(await boardPage.textContent('#dock-training'), 'Training (2)');
  const taylor = boardPage.locator('.lane', { has: boardPage.locator('h3', { hasText: 'Taylor' }) });
  assert.match(await taylor.textContent(), /Squat.*Set 1 of 3 · plan 8 reps @ 245 lb/);
  await taylor.locator('button:has-text("Done ✓")').click();
  assert.match(await taylor.locator('.rest-left').textContent(), /^1:(30|29|28)$/, 'default rest 1:30 starts');
  assert.match(await taylor.textContent(), /Next: Squat · set 2 of 3/);
  // Heather keeps her own place while Taylor rests.
  const heatherLane = boardPage.locator('.lane', { has: boardPage.locator('h3', { hasText: 'Heather' }) });
  assert.match(await heatherLane.textContent(), /Bench.*Set 1 of 1/);
  // Lanes survive a reload of the board.
  await boardPage.reload();
  await boardPage.waitForSelector('.card');
  assert.equal(await boardPage.textContent('#dock-training'), 'Training (2)');
  await boardPage.click('.dock-links [data-page=training]');
  await taylor.locator('button:has-text("Skip rest")').click();
  await taylor.locator('button:has-text("Done ✓")').click();
  await taylor.locator('button:has-text("Skip rest")').click();
  await taylor.locator('button[aria-label="Decrease Taylor reps"]').click();
  await taylor.locator('button[aria-label="Decrease Taylor reps"]').click();
  await taylor.locator('button:has-text("Done ✓")').click();
  await taylor.locator('button:has-text("Save workout")').click();
  await boardPage.waitForSelector('#toast:has-text("Saved Leg day for Taylor · 3 sets")');
  assert.equal(await boardPage.locator('.lane').count(), 1);
  await heatherLane.locator('button[aria-label="End Heather\'s training"]').click();
  await boardPage.waitForSelector('.lane-empty');
  assert.equal(await boardPage.textContent('#dock-training'), 'Training');
  boardPage.removeAllListeners('dialog');
  await boardPage.click('#training .back-home');
  await card('Taylor').locator('.log-btn').click();
  await boardPage.waitForSelector('#profile-dialog[open] .workout-log');
  assert.match(await boardPage.locator('#profile-dialog .workout-log li').first().textContent(), /Leg day.*Squat 8 @ 245 lb · Squat 8 @ 245 lb · Squat 6 @ 245 lb/);
  await boardPage.click('#profile-dialog [data-close]');
});

test('build a plan from goals on the board, edit it, and train a hold', async () => {
  boardPage.on('dialog', (d) => d.accept());
  await card('Levi').locator('.log-btn').click();
  await boardPage.click('#profile-dialog button:has-text("Plan from goals")');
  await boardPage.waitForSelector('#plan-dialog[open] #plan-notes:not([hidden])');
  assert.match(await boardPage.textContent('#plan-title'), /Levi · Plan from goals/);
  assert.match(await boardPage.textContent('#plan-notes'), /Pushups: 4 × \d+ is 60% of best/);
  assert.ok(await boardPage.locator('.plan-row').count() >= 3);
  // Tweak: one more set of pushups, then save.
  const pushRow = boardPage.locator('.plan-row', { has: boardPage.locator('input[value="Pushups"]') });
  const setsBefore = Number(await pushRow.locator('input[aria-label$="sets"]').inputValue());
  await pushRow.locator('button[aria-label^="Increase"][aria-label$="sets"]').click();
  await boardPage.click('#plan-save');
  await boardPage.waitForSelector(`#profile-dialog[open] button:has-text("Levi's plan")`);
  assert.match(await boardPage.textContent('#profile-dialog'), new RegExp(`Pushups ${setsBefore + 1}×`));
  // Edit: rename and add a hold exercise.
  await boardPage.click(`#profile-dialog button[aria-label="Edit Levi's plan"]`);
  await boardPage.fill('#plan-name', 'Levi strength');
  await boardPage.click('#plan-add');
  const last = boardPage.locator('.plan-row').last();
  await last.locator('input[aria-label$="name"]').fill('Side plank');
  await last.locator('select[aria-label$="type"]').selectOption('hold');
  await boardPage.click('#plan-save');
  await boardPage.waitForSelector('#profile-dialog[open] button:has-text("Levi strength")');
  assert.match(await boardPage.textContent('#profile-dialog'), /Side plank \d+×0:30/);
  // Train it: a hold step has its own countdown.
  await boardPage.click('#profile-dialog button[aria-label="Train Levi strength step by step"]');
  await boardPage.waitForSelector('#training:not([hidden]) .lane');
  const lane = boardPage.locator('.lane', { has: boardPage.locator('h3', { hasText: 'Levi' }) });
  for (let i = 0; i < 40 && !(await lane.locator('.lane-hold').count()); i++) {
    await lane.locator('button:has-text("Skip set")').click();
  }
  assert.ok(await lane.locator('.lane-hold').count(), 'reached a hold step');
  await lane.locator('button:has-text("Start")').click();
  assert.match(await lane.locator('button.lane-main.navy').textContent(), /Stop hold/);
  await lane.locator('button:has-text("Stop hold")').click();
  await lane.locator('button:has-text("Done ✓")').click();
  await lane.locator('button[aria-label="End Levi\'s training"]').click();
  await boardPage.waitForSelector('.lane-empty');
  boardPage.removeAllListeners('dialog');
  await boardPage.click('#training .back-home');
});

test('replace Will’s pullups with a 20-second dead hang; pullups stay under Past exercises', async () => {
  await card('Will').locator('.log-btn').click();
  await boardPage.click('#profile-dialog button:has-text("Replace exercise")');
  await boardPage.selectOption('#outgoing', 'pullups');
  await boardPage.selectOption('#incoming', 'dead-hang');
  await boardPage.fill('#replace-target', '0:20');
  await boardPage.click('#replace-submit');
  await boardPage.waitForSelector('#profile-dialog[open] h3:has-text("Past exercises")');
  assert.ok(await boardPage.locator('#profile-dialog button:has-text("Pullups history")').isVisible());
  await boardPage.click('#profile-dialog button:has-text("Pullups history")');
  await boardPage.waitForSelector('#readonly-box:not([hidden])');
  assert.equal(await boardPage.textContent('#goal-title'), 'Will · Pullups');
  await boardPage.click('#back-to-profile');
  await boardPage.click('#profile-dialog [data-close]');
  assert.equal(await row('Will', 'Pullups').count(), 0);
  assert.match(await row('Will', 'Dead hang').textContent(), /—\s*\/ 0:20/);
});

test('change a target and feature a goal from the board', async () => {
  await openRow('Taylor', 'Pushups');
  await boardPage.click('#change-target-btn');
  await boardPage.waitForSelector('#celebrate-dialog[open]');
  assert.match(await boardPage.textContent('#celebrate-title'), /Change pushups target/);
  assert.equal(await boardPage.locator('.confetti i').count(), 0, 'no confetti for a plain change');
  await pressKeys('#next-keypad', ['7', '0']);
  await boardPage.click('#next-form button[type=submit]');
  await boardPage.waitForFunction(() => /50\s*\/ 70/.test([...document.querySelectorAll('.card')][0].textContent));
  await card('Taylor').locator('.log-btn').click();
  await boardPage.waitForSelector('#profile-dialog[open]');
  await boardPage.click('button[aria-label="Feature Mile time on Taylor\'s card"]');
  await boardPage.waitForSelector('#profile-dialog[open] button:has-text("Mile time ★")');
  await boardPage.click('#profile-dialog [data-close]');
  await boardPage.click('[data-view=overview]');
  assert.match(await card('Taylor').locator('.goal-row').textContent(), /Mile time/);
  await boardPage.click('[data-view=all]');
});

test('admin changes reach the open board without a reload; theme persists after reload', async () => {
  await adminPage.goto(server.base + '/admin#apps');
  await adminPage.fill('label:has-text("Board name") input', 'Moss Gym');
  await adminPage.click('button:has-text("Save board")');
  await boardPage.waitForFunction(() => document.querySelector('#board-name').textContent === 'Moss Gym', null, { timeout: 10000 });
  await boardPage.click('#theme-toggle');
  await boardPage.waitForTimeout(400);
  await boardPage.reload();
  await boardPage.waitForSelector('.card');
  assert.equal(await boardPage.evaluate(() => document.documentElement.className), 'theme-dark');
  assert.equal(await boardPage.getAttribute('[data-view=all]', 'aria-pressed'), 'true', 'view remembered');
  await shot(boardPage, 'board-all-goals-dark');
  await boardPage.click('[data-view=overview]');
  await shot(boardPage, 'board-overview-dark');
  assert.match(await row('Taylor', 'Pushups').count().then(() => card('Taylor').textContent()), /Taylor/);
});

test('apps launcher opens the configured shortcut and the wall keeps running', async () => {
  await adminPage.request.put(server.base + '/api/admin/settings', { headers: { Origin: server.base }, data: { apps: [
    { key: 'lifting', label: 'Lifting Log', url: 'https://lifting.example/', mode: 'tab' },
    { key: 'tv', label: 'TV', url: '', mode: 'tab' },
    { key: 'videos', label: 'Videos', url: 'https://videos.example/embed', mode: 'panel' },
  ] } });
  await boardPage.waitForTimeout(4500);
  await boardPage.click('.dock-links [data-page=apps]');
  assert.ok(await boardPage.locator('#apps-list button:has-text("TV")').isDisabled(), 'unconfigured app stays in setup state');
  await boardCtx.route('https://lifting.example/**', (r) => r.fulfill({ body: '<h1>Lifting</h1>', contentType: 'text/html' }));
  const [popup] = await Promise.all([boardCtx.waitForEvent('page'), boardPage.click('#apps-list button:has-text("Lifting Log")')]);
  await popup.waitForLoadState();
  assert.equal(popup.url(), 'https://lifting.example/');
  await popup.close();
  assert.ok(await boardPage.locator('.card').first().isVisible(), 'wall still running');
  await boardPage.click('.dock-links [data-page=apps]');
  await boardPage.route('https://videos.example/**', (r) => r.fulfill({ body: '<h1>Videos</h1>', contentType: 'text/html' }));
  await boardPage.click('#apps-list button:has-text("Videos")');
  assert.ok(await boardPage.locator('#app-panel').isVisible());
  await boardPage.click('#panel-back');
  assert.ok(await boardPage.locator('#app-panel').isHidden(), 'Family Wall return path');
});

test('dock destinations, sleep and touch wake, and PIN lock', async () => {
  for (const [page, title] of [['milestones', 'Milestones'], ['adventures', 'Adventures'], ['review', 'Weekly review'], ['calendar', 'Calendar'], ['settings', 'Settings']]) {
    await boardPage.click(`.dock-links [data-page=${page}]`);
    await boardPage.waitForSelector(`#page:not([hidden]) #page-title:has-text("${title}")`);
    if (page === 'settings') assert.match(await boardPage.textContent('#page-body'), new RegExp(server.base.replace(/[.:/]/g, '\\$&') + '/admin'));
    if (page === 'milestones') assert.match(await boardPage.textContent('#page-body'), /pending approved artwork/);
    await boardPage.click('#page .back-home');
  }
  await boardPage.click('.dock-links [data-page=friends]');
  await boardPage.fill('#friend-name', 'Jordan');
  await boardPage.click('#friend-form button[type=submit]');
  await boardPage.waitForSelector('#friend-list:has-text("Jordan")');
  await boardPage.click('#friends-dialog [data-close]');
  assert.equal(await boardPage.locator('.card').count(), 7, 'friends never add home cards');
  await boardPage.click('#sleep-btn');
  assert.ok(await boardPage.locator('#sleep').isVisible());
  await boardPage.locator('#sleep').dispatchEvent('pointerdown');
  assert.ok(await boardPage.locator('#sleep').isHidden());
  // PIN: admin turns it on; the board locks and the PIN unlocks everyday use.
  await adminPage.goto(server.base + '/admin#apps');
  await adminPage.fill('input[aria-label="New board PIN"]', '2468');
  await adminPage.click('button:has-text("Turn on PIN")');
  await boardPage.waitForSelector('#lock:not([hidden])', { timeout: 10000 });
  for (const d of '1111') await boardPage.locator('#lock-keypad button', { hasText: new RegExp(`^${d}$`) }).click();
  await boardPage.click('#lock-form button[type=submit]');
  await boardPage.waitForSelector('#lock-error:has-text("incorrect")');
  for (const d of '2468') await boardPage.locator('#lock-keypad button', { hasText: new RegExp(`^${d}$`) }).click();
  await boardPage.click('#lock-form button[type=submit]');
  await boardPage.waitForSelector('#lock', { state: 'hidden' });
  // Sleep now locks because a PIN is set.
  await boardPage.click('#sleep-btn');
  await boardPage.locator('#sleep').dispatchEvent('pointerdown');
  await boardPage.waitForSelector('#lock:not([hidden])');
  const adminFromBoard = await boardPage.request.get(server.base + '/api/admin/overview');
  assert.equal(adminFromBoard.status(), 401, 'board session never grants admin');
});

test('reduced motion hides confetti; small screens use a two-column grid', async () => {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 1100 }, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto(server.base + '/login?mode=admin');
  await page.click('#tab-admin');
  await page.fill('#login-form input[name=password]', ADMIN_PASSWORD);
  await page.check('input[value=board]');
  await page.click('#login-form button[type=submit]');
  await page.waitForSelector('.card');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.confetti')).display), 'none');
  const lefts = await page.locator('.card').evaluateAll((els) => [...new Set(els.map((e) => Math.round(e.getBoundingClientRect().left)))]);
  assert.equal(lefts.length, 2, 'two columns');
  await shot(page, 'board-small');
  await ctx.close();
  assert.deepEqual(errors, [], 'no page errors');
});

test('a TV that forgot its sign-in gets back in with the board link or the PIN', async () => {
  // Admin creates the board link from the Apps and board page.
  await adminPage.goto(server.base + '/admin#apps');
  await adminPage.click('button:has-text("Create board link")');
  const link = await adminPage.inputValue('input[aria-label="Board link"]');
  assert.match(link, /\/b\/[0-9a-f]{64}$/);
  const tv = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await tv.newPage();
  await page.goto(link);
  await page.waitForSelector('.card');
  assert.equal(new URL(page.url()).pathname, '/');
  await tv.close();
  // PIN sign-in (the PIN 2468 is on from the earlier test).
  await adminPage.goto(server.base + '/admin#apps');
  await adminPage.check('input[aria-label="Let the board PIN sign a board in"]');
  await adminPage.click('.card:has(h3:has-text("Keep the board signed in")) button:has-text("Save")');
  await adminPage.waitForSelector('.flash:has-text("PIN sign-in is on")');
  const tv2 = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const p2 = await tv2.newPage();
  await p2.goto(server.base + '/');
  await p2.waitForSelector('#pin:not([hidden])');
  for (const d of '2468') await p2.locator('#pin-keypad button', { hasText: new RegExp(`^${d}$`) }).click();
  await p2.click('#pin-form button[type=submit]');
  await p2.waitForSelector('.card');
  await tv2.close();
});
