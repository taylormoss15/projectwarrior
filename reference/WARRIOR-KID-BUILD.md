# Warrior Kid Way build brief

Implement a private, touch-first family gym wall for the Moss Family’s 75-inch display, with desktop admin on the same private network. Read this file and open the adjacent mockups before implementation. Use the project’s existing stack and conventions if present.

## Mockups and references

- [Interactive family wall](design-preview.html) — Selected layout, light and dark themes, Overview and All goals, timer entry, goal replacement, celebration, and Recent Wins. Preview inputs use sample data and reset on reload.
- [Layout reference](layout-reference.png) — Supplied home-screen composition.

## Start with the core experience

1. Set up durable storage, the seven family positions, and password-protected desktop admin. Include bulk exercise assignment and target entry, exercise history, and backup and restore.
2. Build the family wall in light and dark, with the same positions in Overview and All goals. Include Friends, Apps, and the standalone stopwatch.
3. Build goal logging and timed entry with the three-second countdown, result confirmation, corrections and undo, and dated progress history. Include template-based workout setup and quick logging. 
4. Build milestone kudos and confetti, the next-target prompt, and named Recent Wins within Family Mission. Keep badge finishes easy to change and leave automatic badge awards and rank promotions inactive pending approval. Guided workout mode and crossover badges are deferred.
5. Run the acceptance checks below and document setup and how to launch the kiosk and admin. Identify the checks that need the physical touchscreen.

---

# Warrior Kid | Moss Family gym display

## The family wall

Build a private landscape touchscreen dashboard for Taylor, Heather, Will, Emma, Luke, Levi, and Sarah. Keep all seven fixed family positions. Offer two home views. Overview shows a featured goal, daily habits, and Log activity. All goals shows every active goal assigned to each person in their home card, with each row tappable and the habit checkboxes hidden. Keep the same card positions and Log activity access in both views. Remember the selected view on the kiosk. The roster, targets, featured goal, metric assignments, and habits are configurable. Taylor’s 35 pushups toward 50 is the supplied metric example. Other preview results and the mission and adventure are illustrative.

- **Our Way** shows the six family values across the top of the selected board.
- **Shared stat** shows how many of the seven have trained today. Count one per member per local date with at least one result on the family wall. A future lifting integration can contribute if its entries can be mapped reliably to a family member.
- **App launcher** lives in the top bar and keeps the home screen focused on goals. Show a clear Family Wall return path whenever an app opens.

Each goal row shows the goal name, current result, target, and a small progress bar. A goal is tappable from any pane. Tap a row to open that person's goal history, current result and target, and a large tap keypad. Keep person and goal visible for the full entry flow. For the actual device, place the keypad near the lower middle within reach for the shortest user.

## Selected design

Follow [layout-reference.png](layout-reference.png) for the Warrior Kid Way home layout. Use the full-width Our Way strip, a prominent family mission and next adventure card on the left, four family cards above three wider cards on the right, and a bottom navigation dock. Keep Start timer and the local date and time accessible in the header. The reference shows Home, Milestones, Adventures, Review, Calendar, Apps, Settings, and Sleep. Add Friends to the navigation. Implement working destinations and consolidate lower-frequency items inside a menu if the kiosk width requires it. Sleep dims the display and allows easy touch wake.

Use a warm, near-white background with cool white surfaces, precise grid alignment, and a deep navy mission card in light mode. Dark mode uses midnight navy and layered surfaces with the same layout. Make light and dark selectable and remember the last selection. Supply a bright lime accent (#CAFF45) by default and keep contrast accessible in both themes. Use dark readable text on the lime action fill and retain strong contrast for charts and status on light surfaces.

Make the current result the largest number on the featured goal row, with a quieter target. The family mission score gets the strongest type on home. Keep the habit controls and Log activity easy to touch. In details, keep the member, goal, and units visible. Show a brief saved confirmation and highlight a new personal best with reduced-motion support.

## Goals and how they count

| Goal | Input | Current value and trend |
| --- | --- | --- |
| Pushups | Whole reps for one unbroken set | Highest qualifying set. Trend shows daily bests. Taylor starts at 35 toward 50. |
| Pullups | Whole reps for one unbroken set | Highest qualifying set. Trend shows daily bests. |
| Mile time | Minutes and seconds for one completed mile | Fastest qualifying mile. Trend shows fastest time by day. Lower wins. |
| Miles run | Distance in miles, up to two decimal places | Total this calendar month. Trend shows the month-to-date running total. A mile-time entry only adds distance if its run entry is linked or its distance is explicitly entered. |
| Plank time | Minutes and seconds for one continuous hold | Longest hold. Trend shows daily bests. |
| Wall sit | Minutes and seconds for one continuous hold | Longest hold. Trend shows daily bests. |
| Dead hang | Minutes and seconds for one continuous hang | Longest hold. Trend shows daily bests. |
| Optional confidence challenge | Personal milestone, completed by check-in | Suggested default is “Practice a skill I chose on five different days.” Also support a one-time milestone such as a first pullup. Keep the goal self-chosen and visible in the member detail. |

For higher-is-better goals, the fill is current divided by target, capped at 100%. For mile time, use target divided by best time, capped at 100%, with wording that makes faster-is-better explicit. Always retain the actual value. A completed target gets a visible and text-accessible “Goal reached” state. Personal bests and monthly totals have different time scopes. Label those scopes in the detail view. If a goal has no history, show its target and an invitation to log a first result. Allow a zero-rep baseline in setup while actual logged attempts require a positive result.

## Touch logging and storage

1. Tap a goal row, review the person and measurement rule, and enter the result with the touchscreen keypad or physical keyboard. Give time fields a minutes-and-seconds format with seconds from 00 to 59. Give distance a decimal key.
2. Save once. Validate the input, use an idempotent submission ID, persist the entry, and update the pane, trend, and family stat. Show the saved person and value. Offer Undo and allow corrections through recent history.
3. Plot dated points at their actual positions. For daily bests, default to the latest 30 days and skip dates without results. For mileage, group by the gym time zone and reset the visible total on the first day of the month. Keep older logs available.
4. Store stable member, goal, metric-definition, and result IDs. Store duration in seconds and distance in integer hundredths of a mile. Record the performed timestamp separately from the save timestamp. Recalculate after edit, delete, or undo. Persist across reloads. Keep the display time zone, roster, rules, theme, app shortcuts, and targets in settings.

## Goal milestones and next targets

- Celebrate the first saved result that reaches the active target. Give the member personalized kudos, show the target they reached, and play a short confetti burst. Respect reduced-motion preferences and show the same kudos in text.
- Offer a **Set next goal** action in the celebration using the same metric, units, validation, and keypad as logging. Allow **Set it later** and keep the action available in goal details. Require a target beyond the current result, in the correct direction for the metric.
- Store each target as a dated version with its value, effective date, and optional completion date linked to the qualifying result. Keep earlier versions when setting or editing targets. On the history graph, plot a tick for each prior target in the selected date range at its completion date or, for a superseded target, its end date. Label each with its target value and whether it was reached. Keep older ticks reachable by expanding the date range and include an accessible text list. Show the current target separately as a reference line.
- If a result is undone or corrected, recompute whether and when it qualified using the relevant target and metric window. Retrying a save or opening history must not replay a celebration.

## Exercise badges, Warrior Ranks, and Recent Wins

Badge artwork, exercise badge criteria, and Warrior Rank promotions are pending approval. The intended silhouette is a rounded shield. Leave badge awards and rank promotions inactive until the family supplies the approved artwork and criteria. Overall and crossover badges are deferred.

Put **Recent Wins** inside the Family Mission card. Show recent family members by name alongside their personal milestones and confirmed badge or rank awards. Include the qualifying result where available. Record the win once, update the feed after corrections and undo, and allow a future link to approved badge designs. Mark illustrative preview wins as sample data.

## Desktop admin and board access

Provide a keyboard-friendly admin page at `/admin` in the same app, reachable from a laptop connected to the same private network. Show the admin URL in kiosk Settings so an owner can open it without typing on the touchscreen. Changes saved in admin should appear on the board without restarting it, including after reconnecting. The board and admin share one source of truth.

On initial setup, guide the owner through creating an admin password, optionally setting a separate board PIN, and configuring the basics. Protect settings, backups, and all privileged writes with server-side admin authentication. Store password and PIN verifiers securely and rate-limit attempts. The board PIN, when enabled, unlocks the kiosk after sleep or manual lock. It grants access to everyday board actions such as viewing results, timing, and logging. Keep the PIN optional so the owner can leave the gym display ready to use. Let the owner change or disable the PIN from admin and document an owner-controlled recovery flow for a lost admin password.

Give admin these setup sections:

- **People and goals** — Add or archive family and friends, reorder family cards, assign exercises and starting targets in an editable grid, and copy an exercise template to several people before customizing targets. Keep bulk saves explicit and preserve past results when assignments change. Create and edit each person’s saved workout templates here.
- **Home and missions** — Edit Our Way and daily habits, configure the featured goals, mission target and counting rules, and set the next adventure. Choose the default view, light or dark theme, and accent.
- **Apps and board** — Configure Lifting Log, TV, and Videos, set the board name and time zone, and manage sleep, lock, and board PIN settings.
- **Data** — Export a backup and restore it from admin. Show the owner what a restore will replace and require confirmation before applying it.

Acceptance check: from a laptop, complete initial setup, assign several people different goals in one pass, set a board PIN, and verify the wall picks up the changes. Verify the PIN unlocks everyday kiosk use and admin changes still require the admin password.

## Friends and individual goals

- Add, edit, and archive friend profiles from a Friends menu. Each friend has a separate log, history, and assigned goals. Friend entries stay out of family-only stats and keep the seven home positions fixed.
- Let settings assign, reorder, feature, retire, and set targets for each person’s goals independently. Support age- and ability-appropriate variations such as dead hang in place of pullups, wall sit or plank, and a personal confidence challenge. Keep past logs and target history when a goal is retired or swapped. Retain stable IDs and explicit measurement units. Age and family role labels are optional.

### Replace an exercise

From a person’s goal list, offer **Replace exercise**. Choose the current exercise, pick a replacement from the exercise library or define a custom exercise with a name, measurement rule, units, and scoring direction, then set its starting target. Give the new exercise its own metric ID and history. For example, replace Sarah’s pullups with a 20-second dead hang. Keep the card position and feature the replacement automatically if it replaces the featured goal.

Keep the outgoing exercise, results, and target ticks accessible under **Past exercises**. Restoring a prior exercise resumes its own history. Changing only a target keeps the current exercise and creates a dated target version. Apply exercise replacements to one person at a time.

## Stopwatch and timed goals

- Put Start timer in the home header. Also offer a stopwatch in the logging views for plank, wall sit, dead hang, and mile time alongside manual entry.
- Start with a visible 3, 2, 1, Start countdown. Start measuring at Start, allow cancel during countdown, and use a monotonic clock so the displayed duration follows elapsed time. Stop freezes the reading and offers Use time for the selected goal. Review the result before saving. Standalone stopwatch use has no logging side effects.
- Keep countdown, running, stopped, and canceled states clear on a large touchscreen. Announce countdown and stop states without reading every elapsed update aloud. Respect reduced motion and preserve focus when returning to entry.

## Saved workouts

Let an owner create and edit reusable workouts per person from desktop admin. A workout has a name and one or more ordered exercises, each with planned sets, reps per set, load, and units. For Taylor, use **Squat · 3 sets × 8 reps at 245 lb** as the example. Treat a template as a plan. Keep saved workouts out of the family cards and make them available under **Log activity → Saved workouts** for the selected person.

Opening a saved workout fills in the planned sets. Let the person confirm the plan as performed or change reps and load set by set and skip unperformed sets. Save only the sets confirmed as performed. Store the actual results, exercise, date, and person in workout history. Editing a template affects future logs and preserves past sessions. Keep workout logs separate from wall goal and mission calculations unless an owner explicitly configures a mapping.

Include template setup and quick logging in the first build. A guided workout mode can use the same templates and records later.

Acceptance check: create Taylor’s squat template in desktop admin, open it from Taylor’s Log activity, and log 8, 8, and 6 reps. Verify the history contains the actual results, the template still defaults to three sets of eight at 245 lb, and the home card does not show the workout.

## Lifting and web apps

Use a configurable **Apps** launcher with **Lifting Log**, **TV**, and **Videos**. TV and Videos open user-configured web destinations such as a streaming service or workout playlist. Show setup state until configured. The external Lifting Log shortcut is available for a separate lifting tool. Saved workouts and quick logging are built into Warrior Kid Way. A lifting-log session may need exercise, weight, unit, reps, and sets. The family wall can link out to a browser-based tracker or a separate module when its destination is known.

Configure shortcuts by label and approved HTTPS URL. Test the target app's sign-in, touch controls, and behavior in the kiosk browser. Use a separate browser tab for an external app and leave the wall running. Provide a predictable kiosk-level return action. Leave the shortcut in setup state until it has a real destination. Consider a shared profile and family-stat integration only after choosing the lifting app and confirming its data access.

## Acceptance checks

- At the kiosk viewport, all seven cards, Our Way, the mission, and the navigation appear without scrolling. Use a two-column grid on smaller previews. Test the real browser's CSS viewport and scaling at the mount. Check across-room legibility and whether the shortest intended user can reach the save controls.
- Tapping any row opens the right member, metric, units, target, trend, and input. Physical keyboard and touch both work, with visible focus.
- Taylor logging 37 pushups updates the best to 37 of 50. A subsequent 30 remains in the history while the best stays 37.
- Logging 8:10 against an 8:22 mile best improves it. Logging 8:35 preserves the 8:10 best. A 0:60 input is rejected.
- Adding 2.5 miles to a 14-mile monthly total shows 16.5. The next month starts from its own logs. Undo and corrections also update the cumulative trend.
- Repeated logs for one member add at most one to the daily family count. A second member adds one.
- Reload retains results and settings. The lifting shortcut opens its configured destination and the user can get back to the wall.

- Log 50 pushups for Taylor to trigger kudos and confetti, then set 60. The wall shows 50 / 60 and the chart keeps the 50 tick. Reach 60, set 65, and verify both ticks remain after reload. Test Set it later, reduced motion, and a faster-is-better mile target.

- Add a friend and record a result without changing the seven family cards or family participation count. Assign different goals to two family members and check that both keep their prior history.
- Start a wall sit or plank, see 3, 2, 1, Start, stop the clock, and use the reading in the entry field. Verify the result is saved only after confirmation. Switch themes and reload to confirm the choice persists.

- Switch between Overview and All goals in both themes. Verify each card stays in the same position, All goals shows the member’s assigned goals, and tapping any row opens the correct member and goal. Confirm the kiosk can show the configured goals legibly with touch-sized rows and use scrolling when the available viewport or number of goals requires it.

- Replace a member’s pullups with a dead hang. Verify the member’s other goals and every other person’s goals are unchanged, the new metric starts with no carried-over reps, and past pullup results and target ticks remain accessible. Reload and verify both the new assignment and archived history.
