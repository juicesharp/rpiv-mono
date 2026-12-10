# Changelog

All notable changes to `@juicesharp/rpiv-todo` are documented here.

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versioning: [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **The model is told the task list again when a compaction has removed it from its context.** The tasks themselves always survived — replay restores them from the branch — but a compaction replaces the messages before its boundary with a summary, so the `todo` results the model was working from are gone, and it kept issuing `update` calls against a list it could no longer see. Statuses drifted while the overlay looked correct. `session_start`, `session_compact` and `session_tree` now check whether the model can still see the list (a `custom` state entry is never sent to the model, and a `todo` result before a compaction boundary no longer is) and arm a one-shot resync only when it cannot. A plain `/resume` of a complete transcript stays untouched — a live `pi -c` run showed that appending the list there was pure duplicate cost. The text is rendered by the `context_with_system` hook rather than written to the session, so it cannot be summarized away and never grows the branch. ([#222](https://github.com/juicesharp/rpiv-mono/issues/222))
- **A stale list is nudged back into view.** After `staleAfterTurns` (default 12) turns without a successful `todo` call, the next request carries the outstanding tasks and a reconcile instruction, subject to `reminderCooldownTurns` (default 12). When the run is about to settle with that reminder still armed, Pi is asked for exactly one continuation so the reconcile is not silently dropped; the guard is single-shot per reminder, so it cannot loop, and a later reminder re-opens it so an ignored one does not latch the guard for the rest of the session. Nothing is ever auto-completed: a reminder never changes a task's status. ([#159](https://github.com/juicesharp/rpiv-mono/issues/159))
- Three configuration keys: `contextSync` (master switch, default `true`), `staleAfterTurns`, and `reminderCooldownTurns`. See `docs/configuration.md`.

## [2.16.0] - 2026-11-26

### Added

- **`maxWidgetLines: 0` turns the overlay off.** The panel above the editor is no longer drawn, while the `todo` tool and `/todos` keep working. Like any other `maxWidgetLines` value, it applies on the next repaint, without `/reload`.
- **Clicking the panel heading collapses and expands it.** This helps in terminals where the collapse shortcut never arrives. Only a plain left click on the heading row counts; task rows, modified clicks, drags and the mouse wheel work as before, and it works with `collapseKey: "off"`. It needs Pi's fullscreen TUI mode (`tuiMode: "fullscreen"`, the default), which turns on mouse tracking. Thanks @summer-tt ([#323](https://github.com/juicesharp/rpiv-mono/pull/323)).

### Fixed

- **Completed rows no longer vanish when a subagent starts.** A completed task stays visible until the foreground session starts its next agent run, but a child session's start, such as a subagent's, also cleared them. Only the foreground session's own run hides them now. When the hidden rows were the last ones, the panel now disappears instead of leaving an empty frame. Thanks @AxelMrak ([#326](https://github.com/juicesharp/rpiv-mono/pull/326)).

### Changed

- **The `action` parameter now has a schema description.** It was the only `todo` parameter without one. The description says that every call needs it and what each action does, so a model is less likely to send the task fields alone on its first call and be rejected. Thanks @JohannesBertens ([#320](https://github.com/juicesharp/rpiv-mono/pull/320)).

## [2.15.0] - 2026-10-24

### Fixed

- **Resuming a session no longer crashes on a corrupted todo snapshot.** Replay checked only that a saved snapshot had a `tasks` array, not what was in it. A session whose saved task list another extension had truncated with a marker string (`[output-policy: array truncated, …]`) restored that string as a task, and the overlay crashed while drawing it. Replay now checks every saved task and skips a snapshot with a malformed one, keeping the last valid list. Thanks @pstanton237 ([#230](https://github.com/juicesharp/rpiv-mono/pull/230)).

## [2.14.2] - 2026-10-23

### Fixed

- **A failed `todo` call no longer shows as a success.** A call missing `action` rendered as `todo undefined ✓`, and a call the reducer rejected (an unknown id, an invalid transition) echoed the requested status, e.g. `● completed`. The call card now shows just `todo` when there is no action, and the result card shows `✗` with the first line of the error. Only the transcript display changes; what the model receives is unchanged. Thanks @catch6. ([#175](https://github.com/juicesharp/rpiv-mono/issues/175))

## [2.14.1] - 2026-10-23

## [2.14.0] - 2026-10-23

### Added

- **Batch create.** `create` accepts `tasks[]` instead of `subject`, so a whole plan lands in one call: `{"action":"create","tasks":[{"subject":"Inspect"},{"subject":"Test"}]}`. The batch is all-or-nothing: every item is validated first, and one bad item fails the call with the list unchanged. Each item carries its own `description`, `activeForm`, `blockedBy`, `owner` and `metadata`; the same fields at the top level of a batch, or a `subject` next to `tasks[]`, are rejected rather than dropped. Items cannot `blockedBy` each other, since their ids do not exist until the call commits; create the prerequisite first, then the dependent with `blockedBy`. A `tasks[]` sent as a JSON string, as some vLLM/LiteLLM-served models do, is decoded before validation. Single create is unchanged. Thanks @0xbentang. ([#44](https://github.com/juicesharp/rpiv-mono/issues/44), [#193](https://github.com/juicesharp/rpiv-mono/pull/193))

### Changed

- The reducer's `create` result reports `taskIds: number[]` instead of `taskId: number`, so code calling the re-exported `applyTaskMutation` directly must read the new field. The tool's output and saved snapshots are unaffected.
- A new ninth built-in prompt guideline teaches batch create. A `guidance.promptGuidelines` override replaces the built-ins as before, so it does not include the new line; the `tasks` field description still documents batch create.

## [2.13.10] - 2026-10-23

## [2.13.9] - 2026-10-17

### Changed

- Faster extension startup: relative imports now name the published `.ts` files instead of nonexistent `.js` targets, so Pi's loader (jiti) no longer runs fallback resolution for each of them on every launch. Runtime behavior is unchanged. Thanks @ry4nyu for #306, and @szastupov for #304.

## [2.13.8] - 2026-10-12

## [2.13.7] - 2026-10-12

## [2.13.6] - 2026-10-12

## [2.13.5] - 2026-10-12

### Fixed

- **Tasks changed from codemode scripts survive resume, reload, tree navigation and compaction.** A `todo` call made through another tool (Pi's codemode, or any `ctx.executeTool` caller) never becomes a standalone tool result on the session branch, so replay could not see it. Tasks created only that way came back empty, and a task completed that way rolled back to its last directly recorded status. Every call that changes the list now also saves its snapshot as a `rpiv-todo-state` custom entry (never sent to the model), and replay restores from the latest one. Sessions saved before this change still replay from tool results. ([#290](https://github.com/juicesharp/rpiv-mono/issues/290))

## [2.13.4] - 2026-10-11

## [2.13.3] - 2026-10-11

## [2.13.2] - 2026-10-11

## [2.13.1] - 2026-10-11

## [2.13.0] - 2026-10-11

## [2.12.0] - 2026-09-30

### Fixed

- **`typebox` is declared as a `peerDependencies: "*"` entry, no longer a `dependencies` entry.** Pi provides `typebox` to extensions and aliases the bare specifier to its own bundled copy at load time, so the copy this manifest installed was dead weight at best and a second live instance at worst. Pi 0.99.1 warns at every startup about the old shape ("Host-provided extension packages must be declared in peerDependencies with a \"*\" range, not dependencies: typebox"); this clears it once the release is installed. Contributed in #282; reported in #266, #268, #272 and #277.

## [2.11.0] - 2026-09-21

## [2.10.1] - 2026-09-13

## [2.10.0] - 2026-09-12

## [2.9.0] - 2026-09-01

## [2.8.0] - 2026-08-29

## [2.7.1] - 2026-08-24

## [2.7.0] - 2026-08-21

## [2.6.4] - 2026-08-20

## [2.6.3] - 2026-08-20

## [2.6.2] - 2026-08-18

### Changed

- The todo overlay now follows Pi's tool-output expansion mode: expanding shows every task instead of retaining the `+N more` summary, while collapsing reapplies `maxWidgetLines`.

### Fixed

- The in_progress prompt guideline now says "a task from the todo list" instead of "any task", so it no longer overrides the "skip it for single trivial tasks" rule in Pi's flat guideline list and pushes the model into one-item todo lists for every request (#154).

## [2.6.1] - 2026-08-17

### Added

- Package card cover on pi.dev: `package.json` now declares `pi.image` pointing at the package's `docs/cover.png`.

## [2.6.0] - 2026-08-15

## [2.5.2] - 2026-08-14

## [2.5.1] - 2026-08-14

## [2.5.0] - 2026-08-13

### Fixed
- Terminal control characters (ANSI/C1 escape sequences, newlines, bidi overrides) in model-controlled task text — subject, description, activeForm, owner — are now stripped before terminal rendering (#151, #152).

## [2.4.0] - 2026-08-03

## [2.3.1] - 2026-07-31

## [2.3.0] - 2026-07-31

## [2.2.0] - 2026-07-29

### Changed
- The todo overlay is now lazy-loaded, deferring its module cost from session start to first render (#108).

### Fixed
- A model no longer gets trapped in a failure loop when it omits the `status` field from an `update` call after context compaction: the error message now enumerates the mutable fields, the `status` parameter description leads with its mutation role instead of reading like a list filter, and a prompt guideline carries the literal `update {id, status: 'completed'}` call shape as a durable recipe (#137).
- A transient overlay-load failure during tool execution no longer surfaces as an extension error: the tool result stands, a `[rpiv-todo]`-prefixed warning is logged, and the overlay retries on the next event. A rejected overlay import is no longer cached for the process lifetime, so a late first load after dependency churn recovers instead of staying broken.

## [2.1.0] - 2026-07-23

### Changed
- README rewritten to follow the documentation standard shared across all packages.
- npm tarball now includes the versioned `docs/` reference and no longer ships cover or screenshot art.

### Fixed
- The todo overlay now follows theme changes live instead of keeping colors from the theme active when it was first rendered, and its color semantics are clearer: in-progress subjects are highlighted, task IDs and metadata are dimmed, and completed/deleted tasks are muted.

## [2.0.0] - 2026-07-21

### Added
- Configurable collapse/expand shortcut for the todo overlay via the new `collapseKey` config field (default `ctrl+shift+t`; `off` disables it).
- Configurable overlay height via the new `maxWidgetLines` config field (default 12, applied on the next repaint).
- Todo state is now isolated per session, so a detached or child session can no longer read or overwrite another session's tasks.
- Honor `XDG_CONFIG_HOME` when locating the config file, falling back to the legacy `~/.config` location when the new one is absent.

### Fixed
- An update that changes nothing now reports `No change` instead of `Updated`, so a model no longer re-issues the same no-op update in a loop.
- Session shutdown tears the overlay down cleanly even when disposal races a stale terminal context, instead of leaving it rendering empty.
- Tool registration no longer fails with a missing-module error under package installers that do not materialise peer dependencies.

## [1.20.0] - 2026-06-15

### Added
- Chinese (`zh`) translations (`locales/zh.json`) (#68).

## [1.19.1] - 2026-06-10

## [1.19.0] - 2026-06-09

### Fixed
- The todos overlay renders a trailing blank line so its last row no longer sits flush against the input box. (#65)

## [1.18.2] - 2026-06-04

## [1.18.1] - 2026-06-04

## [1.18.0] - 2026-06-04

### Fixed
- Stale extension context after auto-compaction no longer causes spurious warnings during overlay replay.

## [1.17.1] - 2026-06-01

## [1.17.0] - 2026-06-01

## [1.16.1] - 2026-05-30

## [1.16.0] - 2026-05-30

## [1.15.0] - 2026-05-28

## [1.14.7] - 2026-05-28

## [1.14.6] - 2026-05-28

## [1.14.5] - 2026-05-28

## [1.14.4] - 2026-05-28

## [1.14.3] - 2026-05-28

## [1.14.2] - 2026-05-28

## [1.14.1] - 2026-05-28

## [1.14.0] - 2026-05-28

## [1.13.0] - 2026-05-25

## [1.12.0] - 2026-05-21

## [1.11.0] - 2026-05-20

### Changed
- Relocate npm + MIT badges from the cover area to the License section in README.

## [1.10.2] - 2026-05-20

### Changed
- Refresh npm cover (`docs/cover.{svg,png}`) to share the unified card layout used across the `@juicesharp/rpiv-*` family.

## [1.10.1] - 2026-05-19

## [1.10.0] - 2026-05-19

## [1.9.2] - 2026-05-19

### Changed
- Adding a translated locale no longer requires editing the extension entry — drop `locales/<code>.json` next to the existing files and it loads automatically on next start.

## [1.9.1] - 2026-05-19

## [1.9.0] - 2026-05-18

## [1.8.3] - 2026-05-18

## [1.8.2] - 2026-05-17

## [1.8.1] - 2026-05-17

## [1.8.0] - 2026-05-16

## [1.7.0] - 2026-05-15

## [1.6.1] - 2026-05-14

## [1.6.0] - 2026-05-14

## [1.5.2] - 2026-05-13

### Added
- Configurable LLM guidance overrides via package config.

## [1.5.1] - 2026-05-13

## [1.5.0] - 2026-05-12

## [1.4.2] - 2026-05-11

## [1.4.1] - 2026-05-11

## [1.4.0] - 2026-05-10

## [1.3.1] - 2026-05-10

## [1.3.0] - 2026-05-08

## [1.2.1] - 2026-05-07

## [1.2.0] - 2026-05-07

## [1.1.5] - 2026-05-05

### Changed
- Overlay UX: completed todo items now stay visible until the next agent response starts, then disappear from later overlay renders. Replay-driven lifecycle events (`session_start`, `session_compact`, `session_tree`) reset that per-overlay display memory so replayed completed items can be shown once again.

## [1.1.4] - 2026-05-03

### Added
- Localized TUI chrome (overlay heading, `/todos` section headers, status words) via `@juicesharp/rpiv-i18n`. 8 locales out of the box (de, en, es, fr, pt, pt-BR, ru, uk). LLM-facing strings (response envelope, reducer errors) stay English.

### Changed
- `@juicesharp/rpiv-i18n` is now a soft optional peer (`peerDependenciesMeta.optional: true`). The bridge and module-init `registerStrings` call use a dynamic `await import()` inside try/catch, so a standalone install of just `rpiv-todo` no longer fails with `Cannot find module '@juicesharp/rpiv-i18n'` — the extension stays online with English-only UI when the SDK isn't present, and lights up localization automatically when it is.

## [1.1.3] - 2026-05-03

## [1.1.2] - 2026-05-03

## [1.1.1] - 2026-05-03

## [1.1.0] - 2026-05-03

## [1.0.19] - 2026-05-03

## [1.0.18] - 2026-05-02

## [1.0.17] - 2026-05-02

## [1.0.16] - 2026-05-02

## [1.0.15] - 2026-05-02

## [1.0.14] - 2026-05-01

### Changed
- Cover redesigned as a macOS-style terminal-window screenshot mimicking the real `Todos (2/7)` overlay.

## [1.0.13] - 2026-05-01

### Added
- `docs/vertical-cover.{svg,png}` — portrait-orientation hero artwork (1280×800 canvas; PNG downscaled to 320×711).

### Changed
- Cover canvas extended from 1280×640 to 1280×800 with refreshed crop marks/footer.
- README hero swapped from `docs/cover.png` to `docs/vertical-cover.png`, rendered at `width="160"`. The `<a>` wrapper around the `<picture>` was removed so the image is no longer a clickable link to the package directory.

## [1.0.12] - 2026-05-01

### Added
- `docs/cover.png` — package hero (rasterized from `docs/cover.svg` via `rsvg-convert`, 1280×640).

### Changed
- README hero: open with a `<picture>`-wrapped `cover.png` above the shield badges so pi.dev's package-card image extractor picks the friendly artwork instead of the npm version shield. Existing `docs/overlay.jpg` screenshot retained below the description.

## [1.0.11] - 2026-04-30

### Changed
- Internal refactor: `todo.ts` split into layered modules under `state/`, `tool/`, and `view/`. The reducer, store, replay, task-graph, response envelope, schema, and view formatters each live in their own file; `todo.ts` is now a thin registration shell that re-exports the pre-refactor public surface so `index.ts`, the overlay, and existing tests keep importing from `./todo.js`. `package.json` `files` array updated to ship the new modules (16 production files in the tarball).
- README rewritten with a user-outcome opener and a new `## Features` section (live overlay, survives `/reload` and compaction, status states, dependency tracking with cycle detection, smart truncation). `package.json` `description` synced.

### Added
- `ship-manifest.test.ts` — verifies `package.json` `files` covers every production `.ts` module across the package tree, so future module additions can't silently fall out of the npm tarball.

## [1.0.10] - 2026-04-30

## [1.0.9] - 2026-04-30

## [1.0.8] - 2026-04-29

## [1.0.7] - 2026-04-29

## [1.0.6] - 2026-04-29

## [1.0.5] - 2026-04-29

## [1.0.4] - 2026-04-28

## [1.0.3] - 2026-04-28

## [1.0.2] - 2026-04-28

## [1.0.1] - 2026-04-28

## [1.0.0] - 2026-04-28

## [0.13.0] - 2026-04-28

## [0.12.7] - 2026-04-26

## [0.12.6] - 2026-04-26

## [0.12.5] - 2026-04-24

## [0.12.4] - 2026-04-24

## [0.12.3] - 2026-04-24

## [0.12.2] - 2026-04-24

## [0.12.1] - 2026-04-24

## [0.12.0] - 2026-04-24

## [0.11.7] - 2026-04-23

## [0.11.6] - 2026-04-22

## [0.11.5] - 2026-04-22

## [0.11.4] - 2026-04-21

## [0.11.3] - 2026-04-21

## [0.11.2] - 2026-04-21

## [0.11.1] - 2026-04-20

## [0.11.0] - 2026-04-20

## [0.10.0] - 2026-04-20

### Added
- Testability exports: `__resetState()` resets module-level `tasks` + `nextId` to their initial state; `getNextId()` exposes the current id counter alongside existing `getTodos()`. Follows the sibling reset convention (`invalidateSkillIndex`, `clearInjectionState`) used elsewhere in the monorepo. Production behaviour unchanged.
- Canonical reducer + replay test suites (`todo.reducer.test.ts`, `todo.replay.test.ts`) validating the full Vitest harness shape for downstream packages to follow.

## [0.9.1] - 2026-04-20

## [0.9.0] - 2026-04-19

## [0.8.3] - 2026-04-19

## [0.8.2] - 2026-04-19

## [0.8.1] - 2026-04-19

## [0.8.0] - 2026-04-19

## [0.7.0] - 2026-04-18

## [0.6.1] - 2026-04-18

## [0.6.0] — 2026-04-18

### Changed
- Consolidated into the `juicesharp/rpiv-mono` monorepo. Version aligned to the rpiv-pi family lockstep starting point. No runtime behavior change from `0.1.2`.
