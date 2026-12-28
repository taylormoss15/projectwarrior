# Warrior Kid Way

A private, touch-first family gym wall for the Moss Family’s 75-inch landscape display, with a keyboard-friendly desktop admin. Built on **Cloudflare Workers + static assets + one D1 database**. The kiosk and the admin are two pages of the same Worker and read and write the same D1 database.

- `/` is the family wall (kiosk). It needs a paired board session or an admin session.
- `/admin` is the desktop admin. It needs the admin password.
- `/login` handles first-time setup, admin sign-in, and board pairing. It is the only public page.

Design references, including the build brief, the interactive preview, and the layout reference, are in [`reference/`](reference/).

## Contents

- [How it fits together](#how-it-fits-together)
- [Local development with sample data](#local-development-with-sample-data)
- [Tests](#tests)
- [Deploy to Cloudflare](#deploy-to-cloudflare)
- [Launch the kiosk](#launch-the-kiosk)
- [Open the desktop admin](#open-the-desktop-admin)
- [Security model](#security-model)
- [Database migrations](#database-migrations)
- [Backups and recovery](#backups-and-recovery)
- [Acceptance checks](#acceptance-checks)

## How it fits together

```
public/            static assets (served only after the Worker checks auth)
  index.html       family wall          js/board.js, css/board.css, js/chart.js
  admin.html       desktop admin        js/admin.js, css/admin.css
  login.html       setup / sign-in / pairing   js/login.js
  js/units.js      shared parsing and formatting (used by the Worker and the browser)
src/
  worker.js        router, auth gate, security headers
  auth.js          PBKDF2 verifiers, sessions, pairing, rate limits
  store.js         D1 queries and derived board state
  logic.js         pure rules: bests, monthly totals, target completion, trends
  routes-board.js  everyday board API (logging, corrections, targets, workouts, friends)
  routes-admin.js  admin API (roster, bulk goals, templates, settings, PIN, backups)
migrations/        versioned D1 schema (wrangler d1 migrations)
seed/              sample data for LOCAL development only
test/              unit tests and end-to-end tests against wrangler dev
```

- **Storage.** Stored values are integers: reps, seconds, and hundredths of a mile. Results keep `performed_at` separately from `saved_at`. Every target is a dated version (`effective_at`, `ended_at`, `completed_at`, `completed_result_id`). Completion is recomputed after every save, edit, delete, and undo. Saves carry an idempotent `submission_id`, so a retry never duplicates a result or replays a celebration.
- **Live updates.** Every write increments a version counter in D1. The board checks `/api/version` every 4 seconds, and whenever it reconnects or comes back into view, then reloads its state. Admin changes appear on the wall without a restart.
- **Time zone.** Daily counts, monthly mileage, and the weekly mission use the gym time zone set in admin.

## Local development with sample data

Requirements: Node.js 20 or newer.

```bash
npm install
```

```bash
cp .dev.vars.example .dev.vars
```

```bash
npm run db:reset:local
```

```bash
npm run dev
```

`db:reset:local` deletes the local D1 state, applies all migrations, and loads `seed/sample-data.sql`: the seven family members, the preview’s illustrative results, two earlier milestones for Recent Wins, a weekly push-up mission, and the Mt. Carlyle adventure. The board shows a small “Sample data” label until you turn it off in admin under **Data**.

Then open <http://localhost:8787/login>. Complete first-time setup with the setup token from `.dev.vars` (`local-setup-token`) and choose an admin password. You land in the admin. To see the wall, use one of these:

- In another browser profile, open `http://localhost:8787/`, choose **Pair this board**, and enter a code from **Admin → Apps and board → Create pairing code**.
- Or choose **Admin sign-in → Sign in this device as the family board**.

`npm run dev` listens on all interfaces, so a tablet or the kiosk on the same network can open `http://<your-computer-ip>:8787/` for a touch test.

Useful commands:

| Command | What it does |
| --- | --- |
| `npm run db:migrate:local` | Apply any new migrations to the local database |
| `npm run db:seed:local` | Load sample data into the local database (run once, on an empty database) |
| `npm run db:reset:local` | Wipe the local database, migrate, and seed |
| `node seed/generate-sample.mjs > seed/sample-data.sql` | Regenerate the sample SQL after editing the generator |

## Tests

```bash
npm test
```

- `npm run test:unit` covers the pure rules: time and distance parsing, bests, monthly totals across a time-zone month boundary, target completion and undo, and ticks.
- `npm run test:e2e` starts `wrangler dev` (workerd and a local D1) on a **fresh temporary database** with migrations and sample data. It then runs the acceptance checks over HTTP and in Chromium through Playwright. Your own `.wrangler` dev data is never touched. Playwright must be installed (`npm i -D playwright && npx playwright install chromium`) unless it is already available.

## Deploy to Cloudflare

No domain is needed. Cloudflare gives the Worker a free `*.workers.dev` address, and a free account is enough to start.

### Connect GitHub (recommended)

Cloudflare builds and deploys every time you push. The deploy command (`npm run deploy`, which runs `scripts/deploy.sh`) creates the D1 database on the first run and applies any new migrations each time, so there is no database setup to do by hand.

1. In the [Cloudflare dashboard](https://dash.cloudflare.com), go to **Workers & Pages → Create → Import a repository**. Connect GitHub and pick this repository.
2. Use these settings:
   - **Project name:** `projectwarrior`. It must match `name` in `wrangler.jsonc`.
   - **Production branch:** the branch you deploy from (currently `claude/practical-cray-t19qji`, or `main` if you merge into it).
   - **Build command:** leave empty. Dependencies install automatically.
   - **Deploy command:** `npm run deploy`
3. Choose **Save and Deploy** and wait for the build log to finish. It prints the Worker's address.
4. Add the setup token: **your Worker → Settings → Variables and Secrets → Add**. Set type **Secret**, name `SETUP_TOKEN`, and a long random value. Keep it private: anyone who has it before you finish setup could claim the admin account. Secrets survive later deploys.
5. On a laptop, open `https://<your-worker>.workers.dev/login`. Enter the setup token, create the admin password (and an optional board PIN), confirm the seven names and the time zone, and continue to **People and goals**.

From then on, every push to the production branch redeploys. Open boards pick up the new version on their next check. **Do not** load `seed/sample-data.sql` into production: the deploy never does.

### Deploy from your computer instead

```bash
npx wrangler login
```

```bash
npm run deploy
```

```bash
npx wrangler secret put SETUP_TOKEN
```

Then complete step 5 above.

### Options

- **Custom domain:** **Workers → your Worker → Settings → Domains & Routes**. This needs a domain on your Cloudflare account.
- **Cloudflare Access:** an extra sign-in gate, for example family email addresses, in front of the app’s own sign-in.
- **CPU limit on the free plan:** password and PIN checks are deliberately slow, and the free Workers plan allows little CPU time per request. If sign-in, setup or unlock fails with Error 1102 (CPU time exceeded), switch to Workers Paid ($5/month) or lower `ITERATIONS` in `src/auth.js`. Normal use fits the free limits.

## Launch the kiosk

1. On the touchscreen computer, open `https://<your-worker>/` in Chrome or Edge.
2. Choose **Pair this board**. On a laptop, open **Admin → Apps and board → Create pairing code**, then type the 6 digits on the touchscreen keypad. The board stays signed in for about a year, or until you choose **Sign out all boards** in admin.
   - **If the TV forgets its sign-in when it powers off** (common on TV browsers, especially with private browsing on): in admin, **Apps and board → Keep the board signed in → Create board link**. Open that link on the TV and save it as a favorite or as the browser's home page. It signs the board straight back in, and creating a new link or turning it off revokes the old one. Keep it private: it opens the board, never admin.
   - Or tick **Let the board PIN sign a board in**: the sign-in page then shows a PIN keypad instead of asking for a pairing code. Wrong PINs are limited to 5 per device every 15 minutes and 20 across the site per hour.
3. Make it full screen. The simplest way is the **Full screen** button in the board’s header: tap it once after the page loads. Browsers leave full screen when the page reloads, so tap it again after a restart. For a screen that starts full screen on its own, launch the browser in app or kiosk mode instead. Pick one:
   - Chrome app window: `chrome --app=https://<your-worker>/ --start-fullscreen --noerrdialogs --disable-session-crashed-bubble --overscroll-history-navigation=0`
   - Fully locked kiosk: add `--kiosk`. In `--kiosk` mode, apps set to **New tab** are hard to leave. Set TV and Videos to **Panel on the board** (the site must allow embedding, for example YouTube embed or playlist links), or use the app-window mode above so the OS tab switcher stays available.
4. Check that the display scaling gives a CSS viewport of about 1920×1080. In the browser console, `innerWidth` × `innerHeight` should report it. A 4K panel at 200% scaling is ideal. The layout fits with no scrolling at 1920×1080 or larger and switches to two columns below 1100 px.
5. Optional: set **Sleep after idle minutes** in admin. **Sleep** dims the screen to black and a tap wakes it. With a board PIN and “Lock with PIN when the board sleeps”, waking asks for the PIN.

The wall’s **Settings** button shows the admin address, so nobody needs to type on the touchscreen.

## Change goals on the board

No laptop needed for everyday goal changes:

- **Change a target:** tap a goal row, then **Change target**. The old target stays on the chart as a dated tick.
- **Featured goal:** open **+ Log activity** and tap **Feature** next to the goal that should show on the card in Overview.
- **Remove an exercise:** **+ Log activity → Remove**. Its results stay under **Past exercises** and **Restore** brings it back.
- **Add an exercise:** **+ Log activity → Add exercise**. The library includes Bench press, Back squat and Deadlift (heaviest single rep, in pounds). For anything else, choose **Custom exercise** with units **Weight (lb)**. Weights take one decimal, such as 247.5.

## Timers and training mode

- **Timer** (bottom bar → **Start timer**):
  - **Stopwatch** counts 3-2-1 with beeps, then counts up and calls out every minute ("1 minute", "2 minutes", …).
  - **Rest timer** starts with one tap on 0:30, 1:00, 1:30, 2:00 or 3:00, has **+30s**, and alarms and says "Rest over" at zero.
  - **🔊 Sound on/off** is remembered on the kiosk. Spoken callouts use the browser's built-in voice; where a TV browser has none, you still get the beeps.
- **Entering times:** use the **0: 1: 2: 3:** quick keys, or type digits like a microwave (`45` = 0:45, `130` = 1:30). This works for results, targets and rest times.
- **Training mode** (bottom bar → **Training**, or **+ Log activity → ▶ workout**): pick a person and one of their saved workouts.
  - The board shows the current set with the planned reps and weight. Adjust them if needed and tap **Done ✓**.
  - Rest starts automatically, using the rest time set for that exercise (default 1:30), and **Up next** shows what follows.
  - Several people can train at once, each in their own column, and the board calls out "Taylor, rest over" by name.
  - Training survives a reload or a trip back to the Family Wall, and the button shows **Training (2)** while people are mid-workout.
  - **Finish & save** stores only the sets marked done, in the person's workout history.
- **Training plans** are each person's saved workouts. Build and edit them on the board (**+ Log activity → ✨ Plan from goals**, **+ New workout**, or **Edit**) or in admin. Each exercise is reps or a timed hold, with sets, optional weight, rest and **Auto +**. **Quick log** still records a whole workout at once.

### How generated plans work

**✨ Plan from goals** builds a starting workout from each goal's current best (or its target when there's no best yet). The rules are fixed, so the same goals always give the same plan:

| Goal | Plan | Auto + after a full session |
| --- | --- | --- |
| Reps (pushups, pullups…) | 4 × 60% of best; 5 singles when the best is 3 or less | +1 rep |
| Holds (plank, wall sit, dead hang) | 3 holds at 70% of best, rounded to 5 s, at least 0:10 | +5 s |
| Lifts in pounds | 3 × 5 at 75% of best, rounded to 5 lb | +5 lb (+2.5 lb under 50 lb) |

With no best yet, a plan starts from the target: 40% of the target reps, half the target hold, or half the target weight. Mile time, miles run and check-in challenges stay goals only. The editor shows why each number was chosen, and you can change anything before saving. When every planned set of an exercise is done at or above the plan, that exercise moves up by its **Auto +** step for next time, and the save message says so (for example "Next time: Squat 245 → 250 lb"). Exercises with Auto + off never change on their own.

## Open the desktop admin

From a laptop, open `https://<your-worker>/admin` and sign in with the admin password. Sections:

- **People and goals:** roster and card order, the bulk assignment grid (assign, target, starting result, ★ featured; copy one exercise to several people; nothing saves until **Save all changes**), the exercise library, saved workouts per person, and history with corrections.
- **Home and missions:** Our Way, default habits, the family mission (exercise, week or month, target), adventures, and the default theme, view, and accent.
- **Apps and board:** pairing codes, paired boards, board PIN, board name and time zone, sleep and lock, Lifting Log, TV, and Videos (https only; **New tab** or **Panel**), and the admin password.
- **Data:** download a backup, restore with a preview and typed confirmation, and the sample-data label.

## Security model

- Every request goes through the Worker first (`assets.run_worker_first`). Without a session, `/` and `/admin` redirect to `/login`, other static files return 404, and the API returns 401. Only `/login` and its own CSS and JS are public.
- **Admin:** the password is stored as a PBKDF2-SHA256 verifier (100,000 iterations, random salt). The session is an HttpOnly, Secure, `SameSite=Strict` cookie that expires 12 hours after last use. Settings, backups, restores, PIN changes, pairing, and bulk edits are all `/api/admin/*` routes and need the admin session.
- **Board:** a paired-device session (HttpOnly cookie; only a SHA-256 of the token is stored). It allows everyday actions only: viewing, timing, logging, corrections, habits, next targets, exercise swaps, friends, and workouts.
- **Optional board PIN:** a PBKDF2 verifier. When it is on, a paired board locks after sleep or a manual lock, and every board API call except unlock returns 423 until the PIN is entered. The PIN never grants admin access. Setting or changing the PIN locks all paired boards.
- **Rate limits:** 5 failed attempts per 15 minutes per IP for setup, admin sign-in, pairing, and PIN.
- **First-time setup** needs the `SETUP_TOKEN` secret and works only while no admin password exists.
- **Writes** must come from the same origin (Origin check plus SameSite cookies). Responses send a strict Content-Security-Policy, `frame-ancestors 'none'`, `no-referrer`, and `nosniff`.

## Database migrations

Schema changes are numbered SQL files in `migrations/`. Wrangler tracks which have run in the `d1_migrations` table.

```bash
npx wrangler d1 migrations create warrior-kid-db describe_change
```

```bash
npm run db:migrate:local
```

Production migrations run automatically on every deploy. To apply them by hand:

```bash
npm run db:migrate:remote
```

- `0001_initial_schema.sql`: tables for people, metrics, assignments, dated targets, results, habits, workout templates and sessions, auth sessions, pairing codes, and rate limits.
- `0002_exercise_library_and_defaults.sql`: the built-in exercise library and default board settings. This is not sample data.

Never edit a migration that has already run in production. Add a new one instead.

## Backups and recovery

- **Backups:** **Admin → Data → Download backup** saves a JSON file of every family table and setting, without passwords or PINs. **Restore** shows what will be replaced and needs you to type `REPLACE`. D1 also keeps its own point-in-time history: see `npx wrangler d1 time-travel --help`.
- **Recover a lost admin password.** This needs access to the Cloudflare account, so only the owner can do it.

  1. Remove the password verifier and sign out admin sessions. Family data, results, and paired boards are kept.

     ```bash
     npx wrangler d1 execute warrior-kid-db --remote --command "DELETE FROM meta WHERE key='admin_hash'; DELETE FROM auth_sessions WHERE kind='admin';"
     ```

  2. Optionally rotate the setup token.

     ```bash
     npx wrangler secret put SETUP_TOKEN
     ```

  3. Open `/login`. Setup appears again. Enter the setup token and choose a new password. The existing roster is kept: setup only adds family members when there are none.

- **Forgot the board PIN?** Change or turn it off in **Admin → Apps and board**.

## Acceptance checks

See [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md) for each check, how it is verified, the latest results, and which checks need the physical touchscreen.

## Deferred, by design

- Exercise badges, Warrior Ranks, and crossover badges stay inactive until the artwork and criteria are approved. The Milestones page shows a placeholder shield.
- Lifting app integration with the family stat waits until a lifting app is chosen and its data access confirmed.
