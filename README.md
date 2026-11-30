# Microscape Minion

A browser extension for [Microscape](https://microscape.cc/play/) that watches your character in real time and shows you:

- **Idle alerts** — get notified the moment your character stops working
- **Material runout** — see how many cycles of materials you have left and when they'll run out
- **Goal tracker** — set a target item and quantity and get an ETA including bank trips

Microscape Minion only sends input to the game when you explicitly press **Set Queue** (members only). Otherwise it only watches.

Available for Chrome and Firefox.

---

## Installation

### Chrome

Extensions from outside the Chrome Web Store need to be loaded manually. This takes about two minutes.

**Step 1 — Download the extension**

1. Go to the [Releases](https://github.com/jcarvin/MicroscapeMinion/releases) page on GitHub
2. Download the latest `microscape-minion-*.zip` file
3. Unzip it somewhere you'll remember — your Desktop or Documents folder works fine

> **Important:** Don't move or delete the unzipped folder after installing. Chrome loads the extension directly from that folder every time it starts.

**Step 2 — Open Chrome's Extensions page**

In Chrome, navigate to:

```
chrome://extensions
```

**Step 3 — Turn on Developer Mode**

In the top-right corner of the Extensions page, turn on the **Developer mode** toggle. Three buttons will appear: **Load unpacked**, Pack extension, and Update.

**Step 4 — Load the extension**

1. Click **Load unpacked**
2. Navigate to the folder you unzipped in Step 1
3. Select that folder and click **Open**

Microscape Minion will appear in your extensions list with a green toggle.

**Step 5 — Pin it to your toolbar (recommended)**

1. Click the puzzle-piece icon (🧩) in the top-right corner of Chrome
2. Find **Microscape Minion** and click the pin icon next to it

---

### Firefox

Firefox extensions from outside AMO can be loaded temporarily for testing. For a permanent install, use the Firefox Add-ons store once it's listed.

**Step 1 — Download the extension**

1. Go to the [Releases](https://github.com/jcarvin/MicroscapeMinion/releases) page on GitHub
2. Download the latest `microscape-minion-firefox-*.xpi` file

**Step 2 — Install the XPI**

Open Firefox and navigate to:

```
about:addons
```

Click the gear icon → **Install Add-on From File…** → select the `.xpi` file. Click **Add** when prompted.

Microscape Minion will appear in your extensions list and remain installed permanently.

---

## How to use it

1. Open [Microscape](https://microscape.cc/play/) and log in
2. Click the Microscape Minion icon in your toolbar
3. The popup shows your current activity status and any active alerts

**Goal tracker:** While your character is doing an activity, click the item dropdown in the Goal Tracker section, pick what you're producing, enter a target quantity, and hit **Set**. The extension will calculate how long it'll take including bank trips.

**Material runout:** This appears automatically when your materials are running low. No setup needed.

---

## Updating

**Chrome:** Download the new zip from the Releases page, replace the contents of your existing folder, then go to `chrome://extensions` and click the refresh icon on the Microscape Minion card.

**Firefox:** Download and install the new `.xpi` file the same way you installed the original. Firefox will update the existing installation automatically.

---

## Release notes

<details>
<summary>Release notes</summary>

### v0.1.41

- Fix: **Build plan queue stop conditions and bulk fill detection now work correctly regardless of live activity IDs.** `activityQueueStepFromGoalPlan` now uses `goal.targetCount` for all build-plan steps (identified by an explicit `activityId`) instead of the planner's `achievableTarget`, which could be as low as 1 when ingredients haven't been purchased yet (e.g. apple pie showing "≥ 1" instead of "≥ 500"). `splitFillStepsForRemainder` now detects fill steps by `inventoryChanges` rather than activity ID string comparison, so live activity IDs (which may differ from bundled def names) are correctly recognised and upgraded to their bulk variant. Live unit fill activities are also preferred over bundled-only ones for the remainder step, ensuring the queued activity is one the game accepts.

### v0.1.40

- Fix: **Build Plan queue now correctly uses bulk fill activities and includes assemble steps.** `normalizeGoals` now preserves the `activityId` set by the build plan, so the bulk fill variant (e.g. `gather-water-10`) chosen by `splitFillStepsForRemainder` is no longer silently dropped. Queue steps for activities the planner marks as pending (such as `assemble-apple-pie` for Uncooked Apple Pie when ingredients are limited) are no longer skipped when the goal has an explicitly-set `activityId`; the stop condition uses `goal.targetCount` rather than the planner's `achievableTarget` (which could be 0) in those cases.

### v0.1.39

- Fix: **Goal tracker no longer falsely checks off duplicate same-item goals simultaneously.** When a build plan creates multiple goals for the same item (e.g. two "Water Bucket x500" batches interleaved with Dough), the second batch's goal is now deferred until the next detection cycle. By then the game has consumed the first batch's inventory, so the second goal correctly stays active until its own batch runs.

### v0.1.38

- Fix: **Build Plan queue now uses bulk fill activities efficiently.** When setting a queue from Build Plan, fill steps (e.g. "fill bucket") are split into a bulk step (`gather-water-10`, stops at the nearest multiple of 10) followed by a single-unit remainder step (`gather-water`, stops at the exact target). For example, 502 water buckets now queues 50 × fill-10 then 2 × fill-1 instead of 502 × fill-1. The stored activity preference is threaded through goal rows so `planGoals`' alphabetic tiebreaker no longer overrides the dependency tree's higher-efficiency selection.

### v0.1.37

- Fix: **Build Plan container reuse now works correctly.** Returned containers (e.g. the bucket returned by `shape-pot`) are credited to the ledger after a recipe's inputs are fully resolved, so sibling steps that run later in the queue can reuse them without stalling. Users with enough total containers (bucket + waterBucket ≥ need) see no change; users with limited containers get the plan split into interleaved batches (fill N → craft N → fill N → craft N …) sized to what they can hold.
- New: **Receptacle warnings in the Build Plan dialog.** The planner detects refillable containers automatically (any activity that converts one item type to another 1:1, confirmed when the filled version is returned from a downstream activity). If you have fewer than 10 total containers, the dialog warns the plan cannot proceed; if you have fewer than 500, it suggests buying more for efficiency.

### v0.1.36

- Fix: **Build Plan now resolves the full ingredient tree.** Four root-cause bugs were causing the plan to stop early or mis-route: (1) byproduct container returns (pot, bucket) were being credited to the ledger before their own upstream inputs were resolved, so the planner incorrectly treated them as already available; (2) container-return activities (e.g. `process-bread-dough → bucket`) were selected as production routes for the item they return, looping back to an ancestor; (3) stale seed recipes (e.g. `craft-pot-unfired` for a `softClay` input that no longer exists) were shadowing live recipes (e.g. `shape-pot`); (4) shared ingredients were not debited from the ledger so a single owned stack could satisfy multiple sibling branches. All four are fixed: byproduct crediting is removed, backtracking discards circular routes, live-parsed activities take precedence over seed-only ones, and the ledger is properly debited at each step. The flattened queue now emits every occurrence of a repeated ingredient in dependency order rather than collapsing them to a single max-quantity entry.
- Fix: **Build Plan dialog shows an incomplete-plan warning** when any leaf requires purchasing from the bazaar or is blocked by a missing level requirement, with item names and quantities listed.
- New: `npm run defs:fetch` regenerates `src/activity-defs.json` from the live game bundle.

### v0.1.35

- New (members): **Build Plan.** When a goal is limited by missing materials, a "Build Plan" button now appears on the goal card. Clicking it resolves the full ingredient dependency tree and shows every item needed — craftable and gatherable items are listed normally, while purchase-only items are highlighted in amber. Combat-drop items are included as queueable steps if your combat level is sufficient, or flagged as purchase-only with the required combat level if not. Clicking "Set Queue" inserts all dependency goals into your Goal Tracker (merging quantities for existing goals) and opens the queue preview to put the whole chain in motion.

### v0.1.34

- Fix: material limitations now show correctly for Manual goals whose crafting activity has no bundled equivalent (e.g. Dough).

### v0.1.33

- New: **Post-launch pet gallery update.** Scraped the official-release game bundle to add 11 new pets (Murk, Mossy, Ember, Crumpet, Sandy, Scribble, Chia, Amber, Mercy, Gloop, Greta) to the animated sprite gallery. Beta-era pets are now labelled with a "Beta" tag to distinguish them from release additions.

### v0.1.32

- New (members): **Fallback activity notification.** When your activity queue finishes and the game switches to your configured fallback activity (instead of going idle), you now receive a one-time OS notification — "Microscape: Fallback active!" — so you know the queue has run out of steps.
- New: **Total ETA in the Goal Tracker.** When two or more incomplete goals have ETAs, a running total now appears below the goal list, summing the active goal's live ETA and each other goal's preliminary ETA. A `+` suffix is shown when some ETAs are still warming up.

### v0.1.31

- Fix: shorten manifest description to comply with the 132-character Chrome Web Store limit.

### v0.1.30

- Fix: notification chime no longer logs an "AudioContext was not allowed to start" browser warning when the Microscape tab has not yet received a user gesture.

### v0.1.29

- New (members): **Skill activities now appear as drop sources.** Items obtainable as rare drops from skilling activities (e.g. Snape Grass from Trout or Salmon fishing) now appear in the Set Queue source picker alongside combat options. The picker shows the required skill level for each activity, highlighted in red when the player's current level is too low.
- Fix: the source picker now correctly selects the default monster based on the player's actual combat level, excluding mobs whose level exceeds the player's even when no explicit dungeon gate is set (e.g. Druid Warrior no longer defaults for low-level players).
- Fix: all source options now show their level requirement in the hint consistently, not only entries where the player is under-leveled.
- Fix: drop chance for gem drops from mining (Uncut Diamond, etc.) now correctly shows "1 in 1000" instead of "always". The game bundle uses scientific notation (1e3) which parseInt truncated to 1.

### v0.1.28

- Add an unofficial animated Microscape pet gallery, including all standard and members-only pet sprites, deployed as a static GitHub Pages site.

### v0.1.27

- New (members): **Set Queue** button in the Goal Tracker header translates your ordered goals into in-game activity queue steps. The modal shows a preview, lets you choose a location for any step that needs one, and remembers your choices. Non-members do not see the button. The extension now sends input to the game only when you explicitly press Confirm in the Set Queue dialog.
- Fix: zone parsing now uses a structural walk instead of a regex, finding all zones including those with unquoted keys or properties that appear before `name:`. Previously 8 zones were silently missed, causing some ETAs to use an incorrect bank-trip distance.

### v0.1.26

- Fix: goal ETA no longer shows "ETA <1s" and gets stuck when crafting an item that is also consumed as material for another goal. The high-water mark (used to keep the ETA stable during banking) was never reduced when the goal item was consumed during a work activity, causing the ETA formula to treat the goal as already complete. The high-water mark is now lowered to the current count whenever a goal item drops during a work activity (consumption), while remaining stable during banking and travel (deposits).

### v0.1.25

- Internal: no user-facing changes (version bumped as part of a partially-reverted release).

### v0.1.24

- Fix: item dropdown in the goal row now appears above the footer instead of being clipped behind it. The dropdown list is rendered via a React portal at a fixed position so it escapes the scroll container's overflow clipping context. The dropdown also flips upward automatically when there is not enough space below the input.

### v0.1.23

- Fix: clicking the "+" insert button on goal row dividers now works correctly. The global button `:active` style was overriding the centering transform, shifting the button away from the cursor mid-click so the click never registered.

### v0.1.22

- Visual overhaul: redesign the popup UI to match the Microscape game aesthetic — deep forest green background with parchment card panels, brown borders, and RPG-style controls.
- Section headings (STATUS, GOAL TRACKER, etc.) now sit directly on the green background above their parchment cards, matching the game's HUD layout.
- Progress bars now use a hard-edged game stat bar style (brown track, moss green fill) instead of pill-shaped bars.
- Source selector tabs (Any / Craft / Drops) and the Max button now render as physical RPG inventory buttons with active/inactive states.
- Typography: Pixelify Sans for headings and labels; IBM Plex Mono for body text and numbers.
- Popup width increased to 350px.

### v0.1.21

- Replace the default scrollbar with a slim 4px overlay scrollbar that floats over content without shifting layout, styled to match the dark theme.
- Add a collapsible toggle to each goal row: a `▾` chevron below the drag handle rotates 90° and hides the progress bar, source selector, plan notes, and XP projection when clicked.

### v0.1.20

- Internal: decompose large components (GoalSection, DebugSection) into focused sub-components with co-located styles, and extract shared logic into reusable hooks (useClickOutside, useTransientLabel, useDelayedTooltip, useNthClick, usePolledStatus, useChromeStorageState, useDragReorder). No user-facing changes.

### v0.1.19

- Internal: migrate popup styles from a monolithic CSS file to styled-components, co-locating styles with each component.

### v0.1.18

- Add a source selector (Any / Manual / Drops) for pure gathering items such as ore and logs, defaulting to Manual so XP projection is shown by default.
- Show a Max button for bait-fishing goals (sardine, trout, salmon): the target caps at available bait quantity and the limiting item is named.
- Items that cannot be purchased no longer show the Any option in the source selector.
- Show XP projection whenever a skill level is achievable and XP is non-zero, even when materials only partially cover the goal (e.g. bait fishing with partial bait stock).
- Fix: the planner now prefers activities that yield skill XP over higher-yield alternatives when multiple activities produce the same item.
- Fix: pre-calibration ETA no longer includes unrelated chest-opening or combat activities that incidentally drop the goal item, preventing wildly optimistic estimates before calibration warms up.

### v0.1.17

- Remind you every five minutes when a completed item goal is still associated with your current activity, until you switch activities or remove the goal.
- Fix reminder eligibility for items available from multiple sources, such as Iron Ore completed through mining even when drops are also available.
- Add debug tools to send a test notification, immediately check completed-goal reminders, and inspect or copy reminder diagnostics.

### v0.1.16

- When a goal is reached but the player is still on the same activity, fire a repeat notification every 5 minutes as a reminder. The nag stops when the goal is removed or the player switches to an unrelated activity.

### v0.1.15

- Add a subtle "Support the dev" link in the bottom-right corner of the popup that opens the ko-fi page in a new tab.

### v0.1.14

- Show "X remaining" below the progress count for in-progress goals, with a vertical divider separating the count from the ETA.
- Add an insert button between goal rows (hover the divider to reveal +), so goals can be added mid-list without drag-and-drop.
- "Add goal" now prepends to the top of the list.
- Show the source selector (Any / Craft / Drops) for single-source items, not just items with multiple acquisition routes.
- Show a preliminary `~ETA` for goals whose activity is not the currently active one; the estimate is frozen until actual progress is made, so it doesn't drift down on every poll.
- Fix goal ETA for items with multiple batch-size activities (e.g. gather-water vs gather-water-10): use the highest-yield variant first, then fill the remainder with the lower-yield variant, and count loot-bag slots per cycle rather than total item quantity.
- Fix the game-bundle activity-def parser to accept extra numeric or boolean fields between `entity` and `inventoryChanges`, preventing batch activities from being silently dropped from the activity registry.

### v0.1.13

- Add a master notifications toggle (🔔/🔕) in the extension header that mutes all browser notifications and chimes in one click, with the preference persisted across sessions.

### v0.1.12

- Fix chained goals where a completed goal kept re-simulating production in the ledger, causing downstream Max targets to grow each cycle and become unreachable.
- Completed goals are now frozen in the planner and rendered greyed-out in the UI; the × button dismisses them.

### v0.1.11

- Add Max craftable targets with ordered material planning, batch and co-product support, and limiting-item warnings.
- Project skill XP and expected levels across goals, including level-lock warnings at the point each activity is planned.
- Add persistent Any, Craft, and Drops choices for items with multiple acquisition routes, with chance-drop-aware planning.
- Keep required levels and combat drop routes accurate when bundled, cached, and live activity definitions load in different orders.

### v0.1.10

- Fix equipment and loot items (e.g. Black Armor, Black Full Helm) being falsely classified as combat consumables when transitioning from combat to banking or travel.
- Hide depleted consumables (count = 0) from the Combat Consumables panel instead of showing "ETA calibrating...".
- Add a per-consumable "Notify when empty" toggle that fires a browser notification and chime the first time each tracked item hits 0.

### v0.1.9

- Track multiple persistent item goals with per-goal progress, ETA calibration, and completion notifications.
- Search the full known item catalog, with outputs from the current activity listed first and ETA shown only for related goals.
- Add, remove, edit, and drag to reorder goal rows, with a subtle highlight on goals related to the current activity.
- Persist goals and their order across browser and extension restarts while preserving existing single-goal data during migration.

### v0.1.8

- Refactor `background.js` into 14 focused ES modules (constants, state, patch, activity utilities, inventory, runout, calibration, rate tracking, ETA calculation, notifications, debug log, and status).
- Fix build pipeline: `vite.config.js` previously only copied four hardcoded files to dist, so the new modules were never shipped and the service worker failed to load silently.

### v0.1.7

- Fix bank-trip ETA accounting so in-progress banking and travel are not charged as a future trip.
- Extend ETA warmup to 5 minutes and show a subtle live `Calibrating...` countdown on warming ETAs.
- Clear goal tracking when switching work activities while preserving warmed goal calibration when updating the same goal item.

### v0.1.6

- Improve ETA calibration with warmed observed rates for goal accumulation, material runout, skill levels, and combat consumable depletion.
- Reset stale ETA rate windows after long gaps or inventory refills so idle time and restocks do not skew estimates.
- Add background tests for rate-based goal, runout, skill, and combat-consumable ETAs.

### v0.1.5

- Add Firefox extension support with a Firefox-specific manifest and build flow.
- Update packaging so Chrome and Firefox artifacts are generated into `artifacts/` with browser-specific filenames.
- Expand README installation, development, and publishing instructions for both browsers.

### v0.1.4

- Add a controlled ETA information tooltip with clearer estimate caveats.

### v0.1.3

- Add piety training material runout support.
- Add level goal tracking for piety training.

### v0.1.2

- Show required materials for the selected level goal in the runout card.

### v0.1.1

- Ship the React and Vite popup refactor as the first explicit version bump.

### v0.1.0

- Establish the package-based extension build and initial `0.1.0` version metadata.

</details>

---

## Troubleshooting

**The popup shows "Not connected"**
Make sure you have Microscape open in a tab and you're logged in. The extension connects automatically when it detects the game.

**Chrome: the extension disappeared after an update**
Chrome occasionally disables unpacked extensions after updates. Go to `chrome://extensions`, find Microscape Minion, and turn its toggle back on. If it's gone entirely, repeat the load steps above.

**Chrome: I get a warning about "Developer mode extensions"**
This is a normal Chrome notice about extensions loaded outside the Web Store. Click the X to dismiss it — it's safe to ignore.

---

## Development

### Prerequisites

- Node 22 (`nvm use` will pick the right version from `.nvmrc`)
- `npm install`

### Chrome

```bash
# Build (outputs to dist-chrome/)
npm run build:chrome

# Build and watch for changes
npm run dev

# Load in Chrome
# 1. Go to chrome://extensions
# 2. Enable Developer mode
# 3. Click "Load unpacked" and select the dist-chrome/ folder
# 4. After rebuilding, click the refresh icon on the extension card
```

### Firefox

```bash
# Build (outputs to dist-firefox/)
npm run build:firefox

# Launch Firefox with the extension pre-loaded (auto-reloads on rebuild)
npm run firefox:run

# Or load manually:
# 1. Go to about:debugging → "This Firefox"
# 2. Click "Load Temporary Add-on…"
# 3. Select dist-firefox/manifest.json

# Validate the extension against Firefox's linter
npm run firefox:lint
```

### Tests

```bash
npm test
npm run test:ui   # opens Vitest UI
```

---

## Publishing

Run `npm run zip:all` to build both zips in one step. They land in `artifacts/`.

### Chrome Web Store

```bash
npm run zip:chrome
```

This builds and packages the extension into `artifacts/microscape-minion-<version>-chrome.zip`. Upload that file to the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole).

### Firefox Add-ons (AMO)

```bash
npm run zip:firefox
```

This produces `artifacts/microscape-minion-<version>-firefox.zip`. Upload that to [addons.mozilla.org](https://addons.mozilla.org/developers/).

AMO requires a source code submission alongside the built extension because this project uses Vite. Create the source ZIP with:

```bash
zip -r microscape-minion-source-<version>.zip . \
  -x 'node_modules/*' -x 'dist-chrome/*' -x 'dist-firefox/*' \
  -x 'artifacts/*' -x '*.DS_Store' -x '.git/*'
```

Include this reviewer note in the AMO submission form:

> Run `npm ci && npm run build:firefox` to reproduce the extension. Node version is in `.nvmrc` (22.14.0).

### Versioning

Before publishing a new release or opening a PR, bump the version in all versioned files and add a matching entry at the top of the collapsible release notes section:

- `package.json`
- `package-lock.json`
- `manifest.json`
- `manifest.firefox.json`

Run `npm run check:release` to verify the versions match and the README has release notes for the new version.
