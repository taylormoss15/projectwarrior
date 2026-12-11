# Warrior Kid Way handoff

A private gym dashboard for the Moss Family’s 75-inch landscape touchscreen.

- [design-preview.html](design-preview.html) is the interactive reference. It opens to the revised family wall in light mode. Switch to dark mode from the header. Use **View → All goals** to show every goal on the cards and hide the habit checkboxes, or switch back to **Overview**. Open **Log activity** for the full goal list, including Plank and Wall sit. To try a different movement, choose **Replace exercise**, select the old and new exercises, and set a starting target. Find the previous exercise under **Past exercises**. Try **Start timer** from home or start the stopwatch inside a timed goal. Try logging 50 pushups for Taylor, then set 60 and reopen the chart to see the previous target tick. Preview entries, friend names, settings, and targets reset on reload.
- [layout-reference.png](layout-reference.png) is the supplied layout reference.
- [WARRIOR-KID-BUILD.md](WARRIOR-KID-BUILD.md) is the consolidated implementation brief and acceptance checks.

## Prompt for Claude Code

Copy this folder into the project workspace and give Claude Code this prompt.

> Build Warrior Kid Way from `WARRIOR-KID-BUILD.md`. Use `layout-reference.png` for the home layout and `design-preview.html` for the updated styling and interactions. Follow the existing workspace stack and conventions if present.
>
> Build the password-protected desktop admin, optional board PIN, and per-person saved workout templates in the first pass. Expose templates through Log activity and support confirming or adjusting actual sets and reps. Defer guided workout mode. Build the light and dark themes, live family mission and adventure views, per-person configurable goals and habits, separate Friends directory and profiles, Apps launcher, and the shared stopwatch with a three-second countdown and optional duration entry. Build durable results, corrections and undo, milestone confetti and kudos, next-target setup, and dated goal history ticks. Keep the seven family positions fixed. Treat illustrative preview values as sample data.
>
> Run the acceptance checks, document how to run the app, and identify the checks that require the physical touchscreen.
