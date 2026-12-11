# Acceptance checks

How each check from the build brief is verified. **Automated** checks run with `npm test` against `wrangler dev`, which uses workerd and a fresh local D1 database seeded with sample data. API checks are in `test/e2e/api.test.js`. Browser checks run in Chromium at 1920×1080 with touch enabled, in `test/e2e/ui.test.js`. Rule checks are in `test/unit/logic.test.js`.

**Touchscreen** marks checks that only the real 75-inch display can settle.

| Check | How it's verified | Status |
| --- | --- | --- |
| All seven cards, Our Way, mission, and navigation appear without scrolling at the kiosk viewport | Browser at 1920×1080: no page scroll; first four cards share a row and the last three share a row; Our Way, mission, and dock visible | Automated |
| Two-column grid on smaller previews | Browser at 900 px: cards fall into two columns | Automated |
| Real browser CSS viewport and scaling at the mount; across-room legibility; the shortest user can reach Save | Check `innerWidth`/`innerHeight` on the device (aim for about 1920×1080 CSS px). Read the cards from across the room. Have the shortest user open a goal and reach the keypad and **Save result**. The entry sheet docks to the lower middle of the screen. | **Touchscreen** |
| Tapping any row opens the right member, metric, units, target, trend, and input | Browser: Levi · Dead hang opens with `(m:ss)` and target 0:30; title, chart, and keypad present | Automated |
| Physical keyboard and touch both work, with visible focus | Browser: keypad taps, then typing `50` + Enter. All controls use `:focus-visible` outlines. | Automated (touch feel is **Touchscreen**) |
| Taylor 37 pushups → 37 / 50; then 30 stays in history, best stays 37 | API test and browser test | Automated |
| 8:10 beats 8:22; 8:35 keeps 8:10; 0:60 rejected | API test and unit test | Automated |
| 2.5 mi on a 14 mi month shows 16.5; next month starts fresh; undo and corrections update the cumulative trend | API test (save, undo, restore, correct) and unit test (Denver month boundary) | Automated |
| Repeated logs add at most one to the daily family count; a second member adds one | API test | Automated |
| Reload keeps results and settings | Browser reload keeps theme and view; API test restarts the Worker on the same D1 state and compares every goal | Automated |
| Lifting shortcut opens its destination; user can return to the wall | Browser: a configured **New tab** app opens a popup while the wall keeps running; a **Panel** app shows a full-screen frame with **← Family Wall**; an unconfigured app stays disabled | Automated. Test the real app’s sign-in and touch controls in the kiosk browser: **Touchscreen** |
| Log 50 → kudos and confetti → set 60 → 50 / 60 and the chart keeps the 50 tick; reach 60, set 65, both ticks remain after reload | API test (50, 60, 65, both ticks, plus undo/restore recompute) and browser test (kudos, confetti, Set it later, Set next goal, chart tick) | Automated |
| Set it later; reduced motion; faster-is-better mile target | Browser (Set it later; `reducedMotion: 'reduce'` hides confetti) and API (7:25 against a 7:30 target celebrates; a slower next target is refused) | Automated |
| Retrying a save or opening history doesn’t replay a celebration | API test: the same submission ID returns `replay: true` with no celebration and no duplicate result | Automated |
| A friend’s result doesn’t change the seven cards or the family count | API test and browser test | Automated |
| Different goals for two family members; both keep prior history | API bulk test (Levi and Emma) and browser admin grid (Luke and Levi) | Automated |
| Wall sit or plank stopwatch: 3, 2, 1, Start → stop → Use time; saved only after confirmation | Browser: phase reads 3 then Start!; stopped reading fills the entry; history is unchanged until Save; focus returns to entry; standalone cancel works | Automated |
| Switching themes and reloading keeps the choice | Browser | Automated |
| Overview ↔ All goals in both themes: same card positions; All goals shows assigned goals; rows open the right goal; touch-sized rows; scrolling when needed | Browser: card x positions match across views; six rows for Taylor, seven for Levi after admin assignment; rows are at least 44 px; a card scrolls internally when its goals don’t fit | Automated (legibility at distance is **Touchscreen**) |
| Replace pullups with dead hang: other goals unchanged, no carried-over reps, past results and ticks reachable, survives reload | API test (Will: every other person’s goals deep-equal; restore resumes history) and browser (Past exercises → Pullups history) | Automated |
| From a laptop: setup, multi-person goals in one pass, board PIN, wall picks up changes; PIN unlocks the kiosk; admin still needs the password | Browser: setup through the UI, grid copy tool, PIN turned on in admin → board locks → wrong PIN refused → right PIN unlocks; the board session gets 401 on admin APIs | Automated |
| Saved workout: Taylor squat 3 × 8 @ 245 lb, log 8/8/6, history has actual results, template unchanged, not on the card | API test and browser test | Automated |
| Kiosk and admin share one database | API and browser: admin writes appear on the paired board through the same D1 database (version counter, polling) | Automated |
| Routes are protected | API: anonymous `/`, `/admin`, assets, and API are refused; setup needs the token and works once; the board can’t reach admin; cross-site writes refused; sign-in rate-limited | Automated |

## Needs the physical touchscreen

1. **Viewport and scaling at the mount.** Confirm `innerWidth`×`innerHeight` in the kiosk browser, and that nothing scrolls on the home screen.
2. **Reach.** The shortest intended user (Sarah, 4) can reach the keypad and **Save result**. The entry sheet sits at the lower middle. If it is too high on the mount, adjust `dialog.sheet { margin: … }` in `public/css/board.css`.
3. **Across-room legibility** of the featured current result, the mission score, and card names in both themes.
4. **Touch feel.** Keypad hit areas, checkbox targets, no accidental double taps, and that the OS on-screen keyboard does not pop up over the keypad (entry fields use `inputmode="none"`).
5. **Sleep and wake.** **Sleep** blacks out the screen and one tap wakes it. With a PIN, the board asks for it after waking.
6. **External apps.** Lifting Log, TV, and Videos sign-in and controls inside the kiosk browser, and the way back to the wall in the chosen browser mode (see README → Launch the kiosk).
7. **Audio and announcements.** If a screen reader is used, the stopwatch announces 3, 2, 1, Start, and the stop result without reading every second.

## Latest run

Run on 2026-12-11 with `npm test` (Node 22, Wrangler 4.173, local workerd + D1, Chromium):

- Unit: **9 passed, 0 failed**
- End-to-end: **27 passed, 0 failed** (16 API checks + 11 browser checks)

```
ok  everything is protected before and after setup
ok  a paired board reads the same D1 data as admin but cannot use admin routes
ok  admin bulk assignment shows up on the board (shared source of truth)
ok  Taylor pushups: 37 improves best to 37/50, then 30 stays in history
ok  mile time: 8:10 beats 8:22, 8:35 keeps 8:10, 0:60 is rejected
ok  miles: 2.5 on 14 shows 16.5; undo and correction update the total and trend
ok  family count: one per member per day; friends never count
ok  milestones: 50 triggers kudos once, next target 60, ticks persist; mile target faster-is-better
ok  replace Will’s pullups with dead hang: others untouched, history kept, restore resumes
ok  custom exercise replacement gets its own metric and history
ok  saved workout: admin template, board logs 8/8/6, template unchanged, not on the card
ok  board PIN unlocks everyday use; admin still needs the password
ok  theme and view persist in D1; admin settings validate
ok  backup and restore with explicit confirmation
ok  data survives a server restart (durable D1)
ok  rate limiting on admin sign-in
ok  first-time setup and bulk assignment from the desktop admin
ok  pair the kiosk with a code; the wall fits 1920×1080 with four cards over three
ok  Overview and All goals keep card positions; rows open the right member and goal
ok  touch logging: 37 pushups, toast with Undo, then keyboard entry reaches 50 with kudos
ok  stopwatch: 3-2-1-Start, stop, Use time fills the entry, nothing saved until confirmed
ok  saved workout from Log activity: 8, 8, 6 at 245 lb
ok  replace Will’s pullups with a 20-second dead hang; pullups stay under Past exercises
ok  admin changes reach the open board without a reload; theme persists after reload
ok  apps launcher opens the configured shortcut and the wall keeps running
ok  dock destinations, sleep and touch wake, and PIN lock
ok  reduced motion hides confetti; small screens use a two-column grid
```

These checks ran locally, not against a deployed Cloudflare account. Before handing the board to the family, repeat the setup, pairing, logging, and PIN steps once on the deployed URL.

Screenshots from the browser run are in [`screenshots/`](screenshots/). Set `WK_SCREENSHOTS=<dir>` when running `npm run test:e2e` to capture fresh ones.
