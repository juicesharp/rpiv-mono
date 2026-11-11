# @juicesharp/rpiv-workflow

## [Unreleased]

## [2.16.0] - 2026-11-26

### Added

- **Support for jujutsu (jj) working copies in the workflow VCS readers.** The git-commit outcome, the workspace-diff collector and the worktree digest now detect the backend once (`jj root`, else the git toplevel) and read jj's working copy in git's grammar, so a jj workspace reports the same landed-commit, changed-artifact and digest signals a git checkout does.
- **`LoopStartInfo.settled` on a resumed fanout.** When a resume re-announces a partially-finished fanout, `onLoopStart` now lists the slots already filled from the trail (`{ index, failed }`, where `failed` marks a collected soft-halt). Those units are replayed, not re-run, so they fire no `onUnitStart`/`onUnitEnd`; listeners read their state here. The field is absent on a live entry. New exported type `SettledUnit`.

## [2.15.0] - 2026-10-24

## [2.14.2] - 2026-10-23

## [2.14.1] - 2026-10-23

## [2.14.0] - 2026-10-23

## [2.13.10] - 2026-10-23

## [2.13.9] - 2026-10-17

### Changed

- Faster extension startup: relative imports now name the published `.ts` files instead of nonexistent `.js` targets, so Pi's loader (jiti) no longer runs fallback resolution for each of them on every launch. Runtime behavior is unchanged. Thanks @ry4nyu for #306, and @szastupov for #304.
- TypeScript projects that type-check this package's sources with `tsc` now need `allowImportingTsExtensions: true` (with `noEmit` or `emitDeclarationOnly`); without it `tsc` reports TS5097 on the `.ts` import paths. Pi itself loads the sources through jiti and is unaffected.

## [2.13.8] - 2026-10-12

## [2.13.7] - 2026-10-12

## [2.13.6] - 2026-10-12

### Fixed

- **Overlay files can import the authoring DSL and `typebox` in a standard Pi install.** `config.ts` and `packs/*.ts` overlays are loaded by rpiv-workflow's own jiti, outside Pi's extension module mapping, so `import … from "@juicesharp/rpiv-workflow"` failed with `Cannot find module`, and so did `typebox`, which Pi provides to extensions rather than installing. It only worked when another package happened to leave a physical `typebox` in `node_modules`. The overlay loader now maps `@juicesharp/rpiv-workflow` (and `/registration`, `/startup`, `/runner`) to the running package and `typebox` (`/value`, `/compile`) to the copy Pi supplies, the same way Pi's loader does for extensions. ([#298](https://github.com/juicesharp/rpiv-mono/issues/298))

## [2.13.5] - 2026-10-12

## [2.13.4] - 2026-10-11

## [2.13.3] - 2026-10-11

## [2.13.2] - 2026-10-11

## [2.13.1] - 2026-10-11

## [2.13.0] - 2026-10-11

### Fixed

- **A budget-exhausted gate halt no longer tells the user to resume.** `FAIL_GATE_STOP` previously printed "fix and resume with `/wf @<runId>`" for every gate stop. That is correct for a `match`-no-fallback stop (resume re-grades the repaired tree and routes onward), but wrong for a meta unit-graph exhaustion halt: the round/generation counters are derived from the persisted trail and nothing in the resume path resets them, so `/wf @<id>` re-reads the spent budget and re-decides the identical stop — an observed "cannot restart" dead end. `FAIL_GATE_STOP` now recognizes the exhaustion vocabulary (`N/M rounds spent`, `the same failures survived a correction`, `<unit> FATAL — …`, `integrity stop`) and, for those, points at a fresh run instead of resume and drops the "matched no branch" phrasing (wrong for a halt that routed to `stop` deliberately). `match`-no-fallback stops keep the resume remedy unchanged.

## [2.12.0] - 2026-09-30

### Fixed

- **`typebox` is declared as a `peerDependencies: "*"` entry, no longer a `dependencies` entry.** Pi provides `typebox` to extensions and aliases the bare specifier to its own bundled copy at load time, so the copy this manifest installed was dead weight at best and a second live instance at worst. Pi 0.99.1 warns at every startup about the old shape ("Host-provided extension packages must be declared in peerDependencies with a \"*\" range, not dependencies: typebox"); this clears it once the release is installed. Contributed in #282; reported in #266, #268, #272 and #277.

## [2.11.0] - 2026-09-21

## [2.10.1] - 2026-09-13

## [2.10.0] - 2026-09-12

### Fixed

- **The tool-argument fallback now reads the branch shape Pi actually emits.** `iterToolUses` (the walker behind `textScanCollector`/`transcriptPathCollector`'s fallback and `toolCallCollector`) recognised only `{ type: "tool_use", input }` — the Anthropic wire spelling — while `@earendil-works/pi-ai` emits `{ type: "toolCall", arguments }` and every persisted session carries that shape. In production the fallback therefore never fired and `toolCallCollector` never yielded: a stage that wrote its artifact through the `write` tool but omitted the path from its closing message still fataled with "scanned assistant text and tool-call arguments" (run 2026-09-08_16-29-43-b393, code (phase 7/8) — a complete 68 KB elaboration re-done from scratch). Both spellings are now normalised to `{ name, input }`; the collector fixtures gained the live shape beside the old one.
- **`/wf <flags> <workflow>` previews that workflow instead of the generic list.** The preview branch re-tested the RAW line against the workflow names, so a bare workflow token beside any flag (`/wf --max-jumps 6 review`, `/wf review --name r1`) fell through to the full listing. `parseArgs` now returns a `preview` kind — decided on the flag-stripped residual: empty ⇒ the listing, exactly one workflow name ⇒ that workflow's details — and a `run` always carries non-empty input; the command layer never re-reads the raw line. A malformed `--name` on a preview still refuses, as before.
- **A repeated `/wf` flag no longer hijacks workflow resolution.** `/wf --max-jumps 6 --max-jumps 9 research fix X` stripped the first `--max-jumps` and skipped the second, leaving `--max-jumps 9 research fix X` as the residual — `--max-jumps` is not a workflow name, so the whole line (the intended `research` token included) ran as prompt input to the DEFAULT workflow, silently. The flag extractor now consumes a repeated leading/trailing flag (`--name`, `--max-jumps`, `--max-laps`): the first-typed value wins in every slot (occurrences are ranked by their offset in the line, not by extraction order — a trailing run peels from the end and a head flag can mask a leading match for a pass), the rest are stripped, and `/wf` warns once per repeated token. A doubled `--name` follows the same rule (it used to stay in the input as prompt text with the mid-input warning).
- **`/wf` warns when `--max-jumps` is at or above the lap ceiling.** The ceiling counts every re-entry and is arbitrated first, so a cap at or above it can never trip — `--max-jumps 20` alone still delivered at most 8 re-entries with no hint why. The warning names the effective pair (an absent flag is its default) on both the run and `@resume` arms; the run proceeds, bounded by the ceiling. Raise `--max-laps` beside the cap to widen a run.
- **Programmatic budget options are validated pre-flight.** `runWorkflow` / `resumeWorkflow` refuse a `maxBackwardJumps`, `maxLaps`, or `maxIterations` that is not a non-negative integer (`NaN`, `Infinity`, a negative, a fraction) with a pre-flight envelope before any row is written — `??` passed `NaN` straight to the ledgers, where `laps > NaN` is always false, so the ceiling documented as "always halts" failed OPEN under an always-`"improved"` hook. `buildRunContext` throws on the same check as the backstop. `validateRunBudgets`, `RunBudgetOptions`, and the three defaults (`MAX_BACKWARD_JUMPS`, `MAX_LAPS`, `MAX_ITERATIONS`) are exported from both the root entry and `/runner`, so an embedder can pre-validate and read the defaults the refusal math uses.
- **Floated `/wf` runs survive launcher session replacement.** The float settle tails in `command-run.ts` notify via `notifyOrDropIfStale` — the per-package twin of the `isStaleCtxError` guards in rpiv-core, btw and todo — swallowing only the stale-ctx phrase; a genuine error still propagates. Previously the `.catch` tail read `ctx.ui` itself, so a ctx invalidated by `/new`, resume, `/reload`, quit or auto-compaction converted a handled rejection into an uncaughtException that killed pi.

### Added

- **`argKeys` on `textScanCollector` / `transcriptPathCollector`** narrows the tool-argument fallback to named argument keys of a matching call (e.g. `argKeys: ["path"]`), so a `write` call's `content` — which may quote a sibling artifact's path — can never outrank the path it wrote to. Absent ⇒ every string argument is scanned, as before. Validated at construction (non-empty array of strings).
- **`/wf … --max-laps <n>` sets an absolute per-destination ceiling on decision-edge re-entries (`MAX_LAPS = 8`), on a fresh run and on a resume.** The backward-jump cap is waive-aware — a stage whose `progress` hook keeps reporting `"improved"` re-enters past `--max-jumps` — while the lap ceiling counts every re-entry, waived or counted, so even an all-improving loop halts on the `maxLaps + 1`-th re-entry of one stage. When both limits would trip on the same re-entry, the ceiling is arbitrated first. Like the cap, the ledger is per invocation (a resume starts both re-entry budgets fresh), and the flag is honored in the leading or trailing position like `--max-jumps`/`--name` — in any relative order among them — with a mid-position token staying as input text.
- **`/wf … --max-jumps <n>` sets the backward-jump cap per run, on a fresh run and on a resume.** The cap (`MAX_BACKWARD_JUMPS = 3` per re-entered stage) was an embedder-only option; a fix loop that converges slowly — a code panel climbing 55 → 70 → 90 → 92 across four rounds with one finding left — hit it one lap short. The budget is per invocation (a resume starts a fresh count), so the flag is for giving a single invocation more room. It is honored in the leading or trailing position like `--name`; a mid-position token stays as input text.
- **`unitLabel` on the session and disk-first verdict collection.** A session that *is* one loop unit now carries the unit's display label, so a collector can narrow collection to it (the disk-first verdict collector's determined-name tightness); single stages and unlabeled wirings degrade to the loose shapes they accepted before. `retryHaltedUnits` on a collect-all loop re-dispatches a soft-halted unit (a failed sentinel in its slot) up to N more times as a whole attempt — unit start, pre-attempt snapshot, session build, execution — with the attempt-1 failure memo riding the re-dispatch prompt; the fold sees only the final attempt. Inert under `failFast`.
- **`routingNotes` on the run recap.** The recap carries every note-bearing forward routing row's `note`, verbatim in trail order, on every outcome (set only when non-empty); a stop row's note renders once as the stopped refinement's `failureReason`, never twice. A gate that explained itself before a later stage failed keeps its explanation.

### Changed

- **The resume fold trusts the trail for fanout generations that already closed with every unit done.** A closed, fully-done generation dispatches nothing on resume, yet the fold re-ran its unit source and refused (`ERR_RESUME_LOOP_MISMATCH`) whenever that source read state the run had since moved past — a grade panel's roster consults the basename-keyed prior snapshot, overwritten every fix round, so replaying round 1 read round 4's bytes. The recorded unit tags now stand in for the recompute on such generations; a generation at the trail's tail, one with a pending or hard-failed slot, or one followed by its parent's own halt/abort marker still recomputes, so a mid-flight abort re-dispatches exactly its pending units as before.

- **Run trails move to schema v3 — the resume fold becomes budget-aware over `retryHaltedUnits`.** Collected soft-halt rows now carry the failed attempt's 1-based `attemptOrdinal` (stamped by the parallel dispatcher, written by `recordUnitHalt`), and the resume fold re-dispatches an under-budget halted unit — its slot stays unfilled, exactly like a pending one — instead of folding its sentinel, so a run interrupted inside a unit's retry window picks the retries up on resume instead of permanently collecting the halt. A final-attempt row (ordinal beyond budget, or absent) still folds the sentinel, byte-identical to v2. The retry budget is fresh per resume invocation (ordinals restart at 1, bounded only by human-initiated resumes — the accepted semantics). v1 and v2 trails refuse resume with a version mismatch ("start a fresh run"): there is no in-place migration.

## [2.9.0] - 2026-09-01

### Fixed

- **`resolveModel` now receives the workflow name — the per-preset model-tiering rung is reachable from the run path.** The seam (`WorkflowExecutionProvider.resolveModel`, `RunContext.resolveModel`, and the runner/loop dispatch sites) passed only `{ stage, skill }`, so an embedder cascade keyed on the workflow — rpiv-pi's documented `presets.<workflow>.stages.<stage>` rung — could never match and silently fell through to the flat rungs. The id is now `{ workflow, stage, skill }` (required — the runner always knows `run.workflow.name`, and an optional field would invite the same silent-omission bug back), threaded at both dispatch sites (`run-stage`, the fanout unit path) and through resume.

### Added

- **`fanout({ haltWhenAllFailed: true })` — an opt-in terminal halt when a fanout generation closes with every unit failed.** Observed shape (rpiv-pi's build): four dead design units still dispatched design-review twice over an empty `designs` channel — collect-all faithfully advanced a generation whose fan-in read had nothing to read. The knob narrows the generation CLOSE, not the collection (per-unit rows keep flowing through the collect-all soft-halt path, so resume still rebuilds sentinels instead of re-running dead units); when every declared slot is filled and every one a failed sentinel, the run halts at the loop stage with a parent-attributed `FAIL_FANOUT_ALL_FAILED` row (the `FAIL_LOOP_CAP_HALT` recording shape, so the resume fold's halt-marker predicate keeps the generation open and a later resume re-derives the halt with zero new resume code). Strict by construction: an over-cap-advancing generation never qualifies (beyond-cap slots stay unfilled), and `failFast` wins when both flags are set. Covered: constructor carry/omit twins, the collect-all probe (the flag still collects), the live halt suite (all-failed halts at close with the fan-in never dispatched, one-survivor proceeds, over-cap advance unaffected, flagless contrast unchanged), and both resume re-derivation paths (all-sentinel trail → zero re-dispatch + one fresh halt row; partial trail → only pending units re-run, then halt).

### Fixed

- **A side-effect stage with a NAMED outcome now publishes onto its `state.named` channel — the `Outcome.name` contract honored for acts stages.** Review 2026-08-28_12-11-57 (I5, confirmed against the code): the only `state.named` writers were the `kind === "produces"`-gated pushes plus the judge-panel publisher, so an acts outcome's channel was never written — `validate-fix`'s `remediation` digest existed on the stage output but the gates folding the CHANNEL (the fix-round cap and the unchanged-tree stop) read a slot no code path populated: the cap could never trip and the unchanged-tree backstop was inert since it shipped, leaving the loop bounded only by the backward-jump guard. `applyCompletedStage` now pushes an acts output onto `def.outcome.name`'s channel (explicit name ONLY — never the record-key fallback, so unnamed acts stages like `implement` stay silent and `reads:` semantics don't widen), the load-time publish scan (`publishedNamesOf`) matches the write rule, and the rolling primary stays governed by the acts rules (a side-effect outcome never rolls it). Resume replays identically by construction (the fold shares `applyCompletedStage`). Covered at three levels: unit (publish/silent/accumulate), e2e cap loop (a channel-length budget stops a real runner fix loop after exactly one round), and e2e live halt+resume (the unchanged digest forms the `[stop, halt]` pair through the real runner and resume dispatches the onward target — the side-effect re-measure arm, previously unreachable for built-ins, exercised end to end).
- **A multi-target side-effect gate-stop resumes by RE-ROUTING, never by replaying the arm** (review I2): when the halted gate declares several onward targets (reachable from user-authored workflows only), the resume entry now re-fires the edge over the replayed channels — an idempotent re-stop or a live branch — instead of falling through to the cold re-dispatch of the side-effect stage, which is exactly the replay the arm exists to prevent. The halt toast's `/wf @<runId>` remedy is now pinned by a test.

### Changed

- **Resuming a gate-halted run now re-measures instead of replaying a stale verdict.** Real-run analysis (2026-08-13 → 2026-08-20 corpus) showed a red gate's biggest cost is recovery: after a halt, users re-ran the whole workflow from scratch — full re-runs of research+plan for a one-line citation fix, and one run stranded ~50 minutes of verified implementation behind a terminal validate nit. Three seams close this. (1) The resume fold now treats a routed-stop `RoutingDecision` as a GENERATION SEPARATOR (`readAllStagesForResume` returns `stopBefore`): the halted fanout generation closes and projects at the stop, exactly as the live driver had before its route fired — so resuming a halted fanout gate (a grade panel) cold re-dispatches the whole loop for a fresh judgment instead of re-folding the stale verdicts into a second identical halt, and a post-resume trail with two same-parent generations replays without drift. (2) A gate-stop halt on a SIDE-EFFECT stage (a remediation arm whose own progress gate stopped it) resumes at the gate's sole non-stop onward target rather than replaying the arm — re-running remediate against a hand-fixed tree no-ops and re-trips the very unchanged-tree gate that halted it, a permanent livelock; the onward dispatch re-verifies the repaired tree end-to-end instead. A produces gate stage keeps today's behavior deliberately: its halt row is sessionless by construction, so the failed-trailer arm already re-runs the gate cold — the re-measure. (3) The `FAIL_GATE_STOP` toast now names the remedy: "fix and resume with `/wf @<runId>`" — the old "fix and re-run" read as "start over", which is exactly what users did.

## [2.7.1] - 2026-08-24

## [2.7.0] - 2026-08-21

## [2.6.4] - 2026-08-20

## [2.6.3] - 2026-08-20

## [2.6.2] - 2026-08-18

## [2.6.1] - 2026-08-17

### Added

- Package card cover on pi.dev: `package.json` now declares `pi.image` pointing at the package's `docs/cover.png`.

## [2.6.0] - 2026-08-15

### Added

- Allow hosts to carry Pi's `max` thinking level through workflow model selections.

## [2.5.2] - 2026-08-14

## [2.5.1] - 2026-08-14

## [2.5.0] - 2026-08-13

### Added

- **`summarizeRun()` + `RunRecap`** — a terminal-state projection of a run's
  outcome, artifacts, and failure reason, composing
  `readLastStage`/`readHeader`/`listArtifacts` (fail-soft by inheritance).
  Exported via `state/index.ts`, `registration.ts`, and the thin `startup.ts`
  entry; consumed by rpiv-pi's lane recap.

- **`RunRecap` outcome `"stopped"` — a gate-routed stop no longer reads as
  success.** A run whose trail ends with a `RoutingDecision` of `"stop"` (a
  stop-on-fail gate fired before the chain's natural end) was
  indistinguishable from a clean completion: the runner terminates it
  `"completed"` and no stage row carries an `errMsg`. `summarizeRun` now
  refines that shape to outcome `"stopped"` with `failureReason` `"stopped at
  <stage>[: <note>]"`, sourcing the reason from the stopping edge's persisted
  routing note. New `setRouteNote(fn, note)` (exported from `registration.ts`)
  lets bespoke `defineRoute` gates attach that note the way `gate`/`match`
  already attach their no-match diagnostics; `takeRouteNote` joins the
  test-only `internal.ts` surface.

### Fixed

- A non-terminal `collected:true` collect-all fanout halt no longer reads as
  the run's terminal `"failed"` outcome. A loop-final run's last stage row can
  be the halt while the run actually completed; `summarizeRun` now reads such a
  row as `"completed"` (no `failureReason`) and scans the trail once for the
  outcome, artifacts, and workflow.

## [2.4.0] - 2026-08-03

### Fixed

- Docs corrected to the live backward-jump default. `docs/embedding.md`'s
  `RunWorkflowOptions` table and `docs/workflow-basics.md`'s caps table both
  still documented `maxBackwardJumps` as `2` per destination stage (and "at
  most 3 executions"), stale since the budget was raised to `3` in v2.2.0 —
  they now match `MAX_BACKWARD_JUMPS` in `runner/run-context.ts`, so a stage
  runs once and may be re-entered up to 3 more times (at most 4 executions).
  Documentation only; no runtime behavior changed.

## [2.3.1] - 2026-07-31

### Changed

- Programming-by-intention readability pass across the package's longest
  methods and condition-heaviest guards — all decomposed into named predicates
  and dispatchers, behavior-preserving (the full suite passes unchanged): the
  resume fold (`foldUnitRow` four-way dispatch + `reconstructState`),
  `assessStrategy.pull`, the `retryUntilValid` retry hooks, the `postStage`
  abort cascade (`classifyAndHandleAbort`), `checkLoopInvariants`,
  `gateValidationRedispatch`, `publishPanelVerdict`/`finishLoop`,
  `ensureUpstreamArtifact`, and the `advanceChain` stop branch.

### Added

- Direct test group for `classifyAndHandleAbort`'s four abort-disposition arms
  (fired cooperative signal, aborted stop without a watchdog, strike-backed
  retry, strike-exhausted timeout halt) in the co-located
  `sessions/sessions.test.ts` — the signal-abort arm previously had no
  coverage of any kind.

## [2.3.0] - 2026-07-31

## [2.2.0] - 2026-07-29

### Fixed

- Worktree digest hardened after review: each git subprocess is bounded by a
  10s timeout (a wedged `git status`/`diff` degrades the digest to `undefined`
  → gates proceed, instead of hanging the runner), `.rpiv/artifacts/failures/`
  is excluded from the artifacts hash (a sibling unit's forensic death-scene
  sidecar no longer flips another unit's unchanged-digest verdict during a
  concurrent fanout), a per-session `worktreeDigest` override now wins even
  when it returns `undefined`, and loop units thread the override like single
  stages do. Death-scene tool-call blocks fence with a delimiter longer than
  any backtick run in the args so tool input cannot break the Markdown fence.

### Added

- **Strike-based bash recovery.** A per-command bash watchdog tool-timeout is
  now a recoverable tool event inside `postStage`'s aborted-stop arm: a bounded
  strike ceiling (default 2, clamped `[1,5]` via `RPIV_BASH_TIMEOUT_STRIKES`)
  lets the same child session retry a hung command after a steering re-prompt,
  reusing `resendIntoChild` + the tail-recursive `postStage`. A strike budget
  exhausted on a single command escalates to the UNCHANGED
  `haltStageOrSoftHalt({ kind: "timeout" })` seam — byte-identical row,
  lifecycle, and resume semantics to a single pre-resilience timeout. The host
  port gains `resetToolTimeout?()` beside `toolTimeout?()` so a resumed turn's
  new bash call re-arms a fresh per-`toolCallId` timer.
- **Watchdog steering message (FR2).** On each consumed strike the recovering
  unit is re-prompted with an explicit diagnostic: the killed-command snippet
  + ceiling seconds (sourced from the host `reason`), strikes remaining, and
  guidance that the command appears hung rather than slow, must not be rerun
  verbatim, and should be diagnosed or reported; the final strike carries a
  "rerunning consumes the final strike" warning.
- **Strike-history observability (FR1.5).** A stage that recovers and completes
  records an additive optional `bashTimeoutStrikes: { count; reasons }` field
  on its existing completed `WorkflowStage` row (NOT a new row kind — zero
  strikes ⇒ field omitted ⇒ byte-identical row; shape-filtered resume readers
  ignore it like `errMsg`, so no `STATE_SCHEMA_VERSION` bump).
- **Failure memo propagation (FR3).** A bounded failure memo is appended at the
  two failure-record writers (`recordTerminalFailure`, `recordUnitHalt`) and
  rendered as an additive prompt suffix at the two session-construction
  chokepoints (`buildSingleStageSession`, `buildUnitSession`). Zero memos ⇒
  empty suffix ⇒ byte-identical prompt; memos cap at a bounded count,
  newest-first, each `errMsg` length-capped.
- **Death-scene artifact (FR4).** On any stage/unit transition to failed, a
  forensic Markdown artifact is written at
  `<cwd>/.rpiv/artifacts/failures/<runId>_<stageNumber>_<unitId-or-stage>.md`
  carrying runId, stage, unit, errMsg, the last N tool calls (name + truncated
  args), the final assistant text, and the absolute on-disk session-file path —
  sourced purely from the persisted session JSONL via a host-injected
  `readSessionBranch` reader. Synchronous, fail-soft, never masks the original
  failure; skipped on success and on sessionless failures. Sidecar `.md`, never
  a JSONL row, never read by resume.
- **Validation-retry gate (FR5).** A schema-validated `produces()` stage no
  longer blind-retries against an unchanged worktree. Mechanism-1 aborts an
  in-session schema retry when the agent edits nothing observable across
  `askAgentToFix`; mechanism-2 records a terminal failure on re-dispatching a
  qualifying stage whose `lastGatedDispatch` matches. The worktree digest is
  widened to cover tracked files AND the `.rpiv/artifacts/` tree so a
  gitignored-only artifact fix is not missed; both gates degrade to
  always-proceed when the digest is `undefined` (non-repo / git missing).

## [2.1.0] - 2026-07-23

### Changed
- README rewritten to follow the documentation standard shared across all packages.
- npm tarball now includes the versioned `docs/` reference and no longer ships cover or screenshot art.

## [2.0.0] - 2026-07-21

### Added

- Detached execution: every stage runs in its own child session with the interactive session acting as launcher and observer, fan-out units dispatch in bounded parallel, per-skill models apply per child session, and a terminal keystroke aborts the run including in-flight units.
- A failed collect-all fan-out unit yields a sentinel slot so the run survives and fan-in skips the failure instead of aborting the whole stage.
- `fanin()` read modifier to consume every accumulated unit of a fan-out channel, with a validation warning nudging authors away from latest-wins reads and a fan-in marker in the workflow preview.
- `sessionPolicy: "continue"` to fork a stage's session from its predecessor.
- Dependency-ordered fan-out waves: units may declare dependencies so each dispatches only after its upstream units finish, and `depArtifactFlag` injects each dependency's published artifact path into the dependent unit's prompt.
- Optional `concurrency` field on fan-out loops to cap in-flight units below the host ceiling; a value of 1 serializes the loop.
- `onUnitHalt` lifecycle event fired when a collect-all fan-out unit soft-halts, so progress surfaces can mark the unit failed immediately.
- `onRoute` now receives a `bypassed` argument listing not-taken recovery arms on decision edges, letting progress bridges credit skipped failure loops as covered.
- Lifecycle contexts on resumed runs expose the reconstructed set of previously visited stages, so progress counters no longer restart from zero after a resume.
- Watchdog tool timeouts route to the soft-halt gate: a timed-out collect-all unit records a non-terminal failure and the fan-out still finalizes, while a genuine user or run abort still re-dispatches on resume.

### Changed

- Questions from any stage, including parallel fan-out units, queue through the deferring relay and surface in the lane dock instead of grabbing the live UI; headless runs still degrade UI-requiring tools.
- Run state trails are recorded under a new schema; resuming a run recorded under the previous schema is refused with a version mismatch instead of being mis-replayed.

### Removed

- The foreground/background stage distinction and the `interaction` skill-contract field, along with the validator that rejected fan-outs over foreground skills.
- The legacy status line and the per-stage, per-unit, validation-retry, and unit-failed notification toasts; the lane dock is now the live progress surface.

### Fixed

- Resuming a fan-out aborted mid-flight replays completed units from their journaled output and re-dispatches only genuinely pending units, instead of re-running every unit and duplicating artifacts.
- Backward-jump retry budgets are counted per destination stage, so unrelated loops no longer share a streak, multi-hop cycles keep their full budget, and the exhaustion message names the refused stage.
- A stage that produces multiple commits records every commit in the trail instead of collapsing them to the head commit.
- Built-in workflow provider failures are reported as load warnings instead of being thrown, honoring the never-throws loading contract.
- Panel-member verdict channels are now indexed by load-time reads-contract validation instead of being silently missed.
- The typebox runtime dependency is declared directly, so installs that do not materialize peer dependencies no longer fail to register tools.
- Published tarballs no longer include test files whose private fixture imports broke standalone consumers.

### Breaking / Upgrade Notes

- Host implementations must replace the session-swap methods with the child-spawn port and supply a maximum-concurrency value on the host context.
- Runs recorded under the previous state trail schema cannot be resumed; there is no in-place migration, so finish or discard in-flight runs before upgrading.
- Remove `interaction` from skill contracts and frontmatter; every stage now runs detached and user questions defer through the relay.
- The host UI contract is notify-only; drop any status-line implementation from host contexts.

## [1.20.0] - 2026-06-15

### Consumer extension points — bucket-kind mappings + provider refresh

#### Added
- **`registerBucketKindMapping(artifactKind, bucket)` / `getBucketKindMappings()`** — a `Symbol.for`-anchored registry letting consumers extend the `artifactKind → bucket` ontology used by outcome derivation (user-installed skills with novel artifact kinds). Idempotent on kind (re-register replaces); cleared by `__resetSkillContracts`. Exported from `registration`, `startup`, and the internal test surface.

#### Changed
- **`OutcomeDeriverFn` takes a 4th parameter.** The loader now passes the registered bucket-kind mappings (`bucketKindMappings: ReadonlyMap<string, string>`) into every deriver call, so derivers are pure functions of their arguments instead of reading the registry through a side channel.
- **Lazy provider registries re-flush post-flush registrations.** `lazyProviderRegistry.flush()` (built-in workflows + skill contracts) is no longer a one-shot process latch: each provider still runs at most once, but providers registered after a flush run on the next one, chained in order. A provider throw (no-`onError` variant) rejects only that flush — the chain recovers, so later registrations still run. `/reload` re-registration now actually refreshes registries — a skill installed mid-session gets its contract on the next `/wf` load, and the owner-scoped prune-on-reload semantics of `registerSkillContracts` can fire.

### Session-backed stage rows + fine-grained resume (issue #70)

#### Added
- **Session provenance on every stage row.** `WorkflowStage` gains a REQUIRED `session: SessionRef | null` — the Pi session that backed the activation (`{ id, file?, branchOffset? }`, captured via the new `readSessionRef`), or `null` as an explicit "no session involved" (script stages, preflight halts, seam aborts, drift failures, pre-open cancellations). The `SessionRef` type is exported from the public barrel.
- **Promotion on resume.** `/wf @id` over a failed/aborted session-backed stage now adopts the interrupted session's branch (`switchSession`) and runs the existing collector → parser → contract pipeline over it — if the artifact already landed, the stage completes WITHOUT re-running and the chain advances. Closes issue #70 with zero user input.
- **Reattach on promotion miss.** If the adopted branch carries no artifact, the stage continues inside its original session from the leaf (full prior context) via a nudge prompt (`REATTACH_PROMPT`), then the standard post-session pipeline. A second failure writes a session-backed failure row, so the run stays resumable.
- **Graceful fallback ladder.** Every precondition miss (sessionless row, host without `switchSession`, session file gone/different machine) notifies (`MSG_RESUME_SESSION_FALLBACK`) and degrades to today's cold re-run. `sessions/locate.ts` resolves id → file with a three-rung fallback (exact hint → `*_<id>.jsonl` filename search → bounded header scan).
- **Port widenings (type-only; Pi already satisfies them):** `WorkflowHostContext.sessionManager` picks up `getSessionId`/`getSessionFile`; optional `switchSession` added beside `newSession`. Tripwire extended.

#### Changed
- **BREAKING (dev-local only — v1 never shipped):** the resume reader refuses stage rows missing the `session` key (`malformed-row`). Pre-feature dev-local run files can't be resumed; wipe `.rpiv/workflows/runs/` to clear. Display readers stay lenient and render old rows unchanged.

### Post-review hardening (remediation review I6/Q1)

#### Fixed
- **Stale `names.json` entries self-heal.** A failed `releaseName` rollback (the header write failed AND the rollback write failed) left `names.json` pointing at a run that never existed — blocking the name forever (`claimName` reported a collision against a nonexistent run) and evading the index-rebuild recovery, which is gated on the name being *absent* from the index. Now `resolveRun` treats an index hit whose header is unreadable as positive evidence of staleness (rebuilds + retries once, pruning the dead entry as a side effect), and `claimName` only reports a collision when the holding run's file actually exists on disk.
- **Corrupted loop cursors fail with stage attribution.** The assess strategy's `cursor.lastProduce!` / `lp.artifact!` dereferences are now guarded: a cursor state the state machine forbids throws a stage-attributed `StagePreflightError` (new `MSG_LOOP_CURSOR_CORRUPT`) instead of a bare `TypeError`. Defensive only — `advanceCursor` makes these states unreachable and the resume fold's shape guards refuse corrupted trails before they reach the driver.

### Phase 5 — naming + documentation alignment

#### Changed
- **BREAKING — `ContractSource` is now `"declared" | "harvested"`.** The `"inferred"` member was produced by nothing and silently dropped by the contracts banner; it's removed rather than left as a trap. Externally supplied contracts (`registerSkillContracts` / a provider) carry source `"declared"` — JSDoc now uses one term ("registered") for the act of supplying them.
- Internal module renames (no import-path impact — deep imports are unsupported): `runner/stage-lifecycle.ts` → `runner/run-stage.ts`, `lifecycle.ts` → `events.ts`, `control-flow.ts` → `loop-constructors.ts`, `skill-contracts/registries.ts` → `skill-contracts/extension-points.ts` (reset fns → `__resetContractRegistry` / `__resetExtensionPoints`, both private to `__resetSkillContracts`).
- README gains a **Glossary** pinning one name per concept (workflow / stage / kind-vs-factory / run / chain / output / outcome / verdict / contract); the `untilDone` documentation alias for `assess` is dropped. `index.ts`'s drift-prone symbol catalog is replaced by an audience map — `registration.ts` is the single public-surface enumeration.

### Phase 2 — public-surface decisions (pre-release freeze)

#### Added
- **JSONL schema version.** New run headers carry `v` (`STATE_SCHEMA_VERSION`, currently 1). `reconstructState` refuses to resume a run written under any other version (`reason: "version-mismatch"`) instead of silently mis-replaying it; an absent `v` is treated as version 1, so files written by earlier builds keep resuming. The trail is documented as resume's system of record, not a debug artifact.
- **`RunTermination`** — run termination is now a discriminated union (`running | completed | failed | aborted | cancelled`, with `error` on the failure arms) written through one `terminate()` mutator. `RunWorkflowResult` gains a `termination` field carrying it (absent only for pre-flight rejections, same rule as `runId`); the `success`/`error` fields remain as projections. User cancellation is now first-class (`status: "cancelled"`) instead of being smuggled through the error string.
- **`RunView`** — the deep-readonly view of a run's data channels (`originalInput`, `output`, `named`) that every user-facing context (`EdgeContext`, `ScriptContext`, `FanoutContext`, `IterateContext`, `FeedForwardContext`, `JudgeContext`, `SnapshotCtx`/`CollectCtx`/`ParseCtx`, `LifecycleContext`) now exposes as `state`.
- **`gate` fallback audit note.** When no branch matches, the routing-audit row records a `note` ("no branch matched value X — fell back to ..."), via the new `RoutingDecision.note` field. No-match fallback is now a visible event.
- **`runFileFor(cwd, run)`** — opaque display path of a run's JSONL file; the one layout projection on the public surface.
- **`Verdict`** type alias (`= Output`) — names a judge's graded envelope; **`JudgedRepetition`** — the shared base vocabulary behind `AssessLoop` and `VerifySpec`; judge dispatch-arm types **`SkillJudge`** / **`PromptJudge`** / **`NamedOutcome`** / **`JudgePromptFn`**; **`STATE_SCHEMA_VERSION`**.

#### Changed
- **BREAKING — `gate(field, branches, otherwise)`.** The no-match fallback is now an explicit third argument instead of the last *declared* branch key (routing correctness no longer depends on object-literal property order). Integer-like branch keys (`"2"`) are rejected at construction — JS reorders them ahead of declaration order. `otherwise` is included in the route's `.targets`.
- **BREAKING — user contexts expose `RunView`, and `RunState` is runner-private.** `Readonly<RunState>` was shallow (an edge fn could legally mutate `state.named` and corrupt an audited run) and leaked runner bookkeeping (`telemetry`, `lastAllocatedStageNumber`, `primaryArtifact`, `termination`). Code reading those fields from a context must switch to the supported channels (`output`, `named`, the result envelope). `RunState` is no longer exported from the package barrels (test fixtures: `@juicesharp/rpiv-workflow/internal`).
- **BREAKING — `canCompose` / `legalNextSkills` require the `contracts` map.** The zero-arg default consulted the global registry, which silently excludes harvested contracts — the convenient call was the wrong one. Pass `loaded.skillContracts` (effective view) or `getSkillContracts()` (declared/injected slice) explicitly.
- **BREAKING — `runsDir` / `stateFilePath` removed from the public surface.** The on-disk layout is private; use `runFileFor` for display, or the JSONL read API (`listRuns`, `readHeader`, `readAllStages`, `listArtifacts`) for content. Test fixtures that write synthetic run files import the helpers from `@juicesharp/rpiv-workflow/internal`.
- **BREAKING — `Judge` is a discriminated union** (`SkillJudge | PromptJudge`): skill XOR prompt and the named verdict outcome (`outcome.name` required) are now enforced by the type system on typed call sites, not just at runtime. `judgeShapeIssues` / `verifyShapeIssues` now take `unknown` (they exist for untyped jiti-loaded literals).
- **BREAKING — `VerifySpec` field names unified with `AssessLoop`** via the shared `JudgedRepetition` base: `pass` → `done`, `maxAttempts` → `max`. `StageShape.verify` reports `max` accordingly.
- **Renamed: `OutputSpec` → `Outcome`** (matches the `StageDef.outcome` field, the `outcomes/` directory, and the `*Outcome` instances). **Renamed: `Predicate` → `NumericPredicate`** (the bare name collided with route predicates). Both old names ship as deprecated aliases for one release.
- `output-spec.ts` is the single canonical home of the producer-side authoring surface (`Outcome`, `ArtifactCollector`, `ArtifactParser`, `CollectCtx`/`CollectResult`, `ParseCtx`/`ParseResult`, `SnapshotCtx`); `output.ts` keeps only the envelope (`Output`, `OutputMeta`, kind aliases, `Verdict`, `RunView`). Package-root imports are unaffected.
- **`workspaceDiffCollector`: a mid-stage git break is now fatal.** When `git status` worked at snapshot time and fails after the stage, the collector returns `fatal` with the cause instead of `ok []` — "git broke" is no longer conflated with "no changes". A snapshot that found no working git still degrades to `ok []` (the stage legitimately ran outside a repo). The collector-wide "nothing found" convention is documented on `CollectResult`; `gitCommitOutcome`'s always-one-sentinel-artifact shape is the documented exception.
- **Typing model documented (decision).** Inter-stage typing is runtime-contract-based; the `StageDef<TIn, TOut>` generics are local inference helpers that erase at the `Workflow.stages` boundary and must not be relied on for cross-stage safety. A typed builder API is a roadmap item, not part of this release.

### Added
- `Judge` is now a first-class type with a valid-by-construction `judge({ skill | prompt, outcome })` factory. A judge names a dispatchable grading session — `skill` (`/skill:<skill> <producerHandle>`, producer artifact auto-injected) XOR `prompt` (raw text) — whose verdict is validated by `outcome` and published to its own dedicated `state.named` channel. The collector must materialize ≥1 artifact (zero is a fatal halt). `judgeShapeIssues` is the single shape-rule source shared by the factory and load-time validation.
- Structured unit-row JSONL fields (`parent` / `role` / `unitId` / `unitIndex`) on every loop-unit row, plus a `{type:"loop-cap"}` telemetry row (`appendLoopCap` / `readLoopCaps`) written when an `onCap: "advance"` soft-stop trips. Readers shape-filter on `stageNumber`, so the new rows are skipped by existing stage/telemetry readers.
- Unit-generic lifecycle hooks `onLoopStart` / `onUnitStart` / `onUnitEnd` / `onLoopCap` (payloads `LoopStartInfo` / `UnitEvent` / `LoopCapInfo`). `onUnitStart` fires uniformly for produce AND judge units — the race-free seam (units run strictly sequentially) a model-override listener flips the model on, resolving per-unit models through the existing `models.json` `skills.<name>` cascade.
- **`verify` — per-stage post-condition judge.** A `produces` stage can declare `verify: verify({ judge, done, feedForward?, max? })`: after each attempt, the judge session grades the attempt's artifact and `done(verdict)` gates advancement — fail retries with `feedForward` feedback up to `max` attempts (default 1 = gate-only), then halts with "verification failed" (a pass on the final attempt is a normal completion). Implemented as a desugar into the unified loop driver (`onCap: "halt"`, `result: "last"`), so verify inherits the pair-restore, per-attempt snapshot, and crash-resume machinery (pending verify re-runs; recovered verdicts recompute `pass`; predicate drift refuses). New exports: `verify()`, `verifyShapeIssues`, `judgeSpecOf`, `type VerifySpec`, `type JudgeSpec`. Attempts/verdicts land as unit rows (`role: "produce"` / `role: "verify"`, labels `a{n}·attempt` / `a{n}·verify`); the verdict publishes to its own `state.named[judge.outcome.name]` channel for declarative fallback routing; preview decorates `verify(skill:<name>)` / `verify(prompt)`; `StageShape` gains a `verify` projection.

### Changed
- **BREAKING** — the three organically-grown loop primitives are replaced by ONE `loop:` field on `StageDef`, authored via the `fanout()` / `iterate()` / `assess()` constructors. The old `fanout:` / `iterate:` / `assess:` `StageDef` fields and the `fanoutOver(spec)` / `iterateOver(spec)` wrappers are **removed**. Every unit now runs the identical stage-session path with a structured unit identity; one declared `result` projection (`"entry"` / `"last"`) replaces three implicit state semantics; one async resume fold with a full-row drift guard replaces three folds + three re-entry modules. `loopSpecOf(stage.loop)` is the single introspection channel; `describeFlow` reports `control.mode: "single" | "fanout" | "iterate" | "assess"` from the `loop` field. Constructors validate at construction (`max` must be an integer ≥ 1; assess defaults `max` to 8, `onCap` to `"advance"`); the same rules are re-checked at load for hand-rolled literals.
- **BREAKING** — the `onFanoutStart` / `onFanoutUnitStart` / `onFanoutUnitEnd` lifecycle hooks are removed; observe loops via `onLoopStart` / `onUnitStart` / `onUnitEnd` / `onLoopCap`. TS consumers of the removed hooks get compile errors (intended).
- One resume contract for all loop kinds: a unit source must be deterministic w.r.t. the fold-replayed run state + this generation's accumulated outputs. The resume fold re-checks every folded unit and refuses (terminal failure) rather than re-run a different unit than the run recorded.
- Preflight checks now run uniformly for every loop kind before unit 1: `ensureNamedReads` + `ensureSkillRegistered` for all loops, plus `ensureUpstreamArtifact` and the judge-skill registry check for assess. A fanout/iterate stage with a missing named read or an unregistered skill now halts at preflight where it previously attempted execution (behavior tightening).
- `UnitRole` gains `"verify"` and `LoopStartInfo.kind` gains `"verify"` (additive union extensions; verified stages follow loop semantics — `onLoopStart` reports `kind: "verify"`, units fire `onUnitStart`/`onUnitEnd`, no `onStageEnd`).
- `assess` no longer rejects `reads:` (the v1 restriction is lifted) — round-0 producer args are now derived by a single authority (`stageEntryArgs`) and frozen by the resume fold at loop-generation open, so labelled-flag projections survive resume for every assess-kind loop.
- Load validation now recognizes judge verdict channels (from `loop` and `verify`) as published names — `reads:` of a verdict channel no longer false-errors, and a signed judge skill's contract joins the named-channel compat adjudication.
- **`prompt` dispatch now composes with `assess` loops and `verify`** (the v1 exclusion is lifted for the assess-kind producer; the loop driver's producer arm gains the skill-XOR-prompt polymorphism its judge arm already had). Round/attempt 0 sends the stage's resolved `prompt` raw (re-resolved on resume — a `PromptFn` on a loop stage joins the loop determinism contract); retry rounds send `feedForward(...)`'s output as the COMPLETE message (no `/skill:` prefix). `fanout`/`iterate` × `prompt` stays excluded (principled: units own their prompts), with a clearer per-kind error. `produces.prompt({...})` accepts `loop` (narrowed to `AssessLoop`) and `verify`; the shared `resolveStagePrompt` resolver moves to internal-utils (consumed by both the single-shot path and the driver), and the `stageEntryArgs` authority returns `""` for prompt stages so a prompt verify stage with no upstream primary resumes attempt 0 without a false missing-artifact refusal.

### Fixed
- A user function throwing during loop resume (the `hasPendingUnit` probe or the driver's pull — iterate `next`, assess `done`/`feedForward`, dynamic judge prompts) now records a parent-attributed terminal failure row and returns the normal result envelope, instead of escaping `resumeWorkflow` as an unhandled rejection that skipped `onWorkflowEnd`. The route-onward resume entry (completed trailer) gets the same guard for throwing route predicates.
- A downstream stage reading an assess judge's verdict channel (`reads: ["<verdict>"]`) falsely errored at load ("no produces stage publishes it") even though the runtime preflight passed.

### Removed
- No migration for in-flight runs. Runs recorded before this version carry decorated `stage` keys with no `parent` field on their unit rows, so `reconstructState` refuses to resume them with the existing `stage-gone` message. There is no on-disk migration for pre-redesign runs; from this release the trail is a versioned contract (see the schema-version entry below).

## [1.19.1] - 2026-06-10

## [1.19.0] - 2026-06-09

### Added
- Control-flow as data — `fanoutOver(spec)` / `iterateOver(spec)` wrap a `FanoutFn`/`IterateFn` with a declarative `.spec` (`source` channel, `unit` selector `{ by, pattern }`, `max`, and `kind`/`dependsOnPrior`), attached structurally like `defineRoute`'s `.targets` so the runner still calls the function while introspectors read the pattern. `fanoutSpecOf`/`iterateSpecOf` read a stage's spec (`undefined` for a raw/opaque fn); `describeFlow(workflow)` projects each stage's control-flow mode (`single`/`fanout`/`iterate` + spec) and edge mode (`linear`/`route`/`terminal` + targets) from attached metadata alone. The framework ships no conventions — the `run` detector and the `unit.by` vocabulary stay consumer-owned; a raw `FanoutFn`/`IterateFn` keeps working and reads as opaque.
- `checkFanoutSource` load-time validation — WARNS (never errors) when a fanout/iterate `spec.source` channel is published by no `produces` stage in the workflow (same publisher model as `checkReadsReferences`). Its unique coverage is the `iterate`/closure-sourced case that declares no `reads:`; sources already in a stage's `reads` defer to `checkReadsReferences`, and raw fanouts (no `.spec`) degrade silently.
- Skill-contract registry — skills inject JSON-Schema-shaped `consumes`/`produces` contracts into the framework via a provider pattern. A load-time `checkEdgeSchemaCompat` pass WARNS on incompatible adjacent stages, and a runtime `ensureContractInputValid` mirror halts on a clean data-vs-schema mismatch while degrading on opaque/malformed contracts. Adds a `canCompose` / `legalNextSkills` query API and a contracts-coverage banner.
- Reads-channel compatibility is enforced at load time against *all* publishers of a channel (`checkReadsChannelCompat`), and per-channel composition comparators (`registerCompositionComparator`) let consumers adjudicate named-channel metadata (e.g. `artifactKind`) without the framework interpreting the ontology.
- `OutcomeDeriverFn` extension point — consumers can auto-wire `produces`-stage outcomes from the contract registry at load time, after `buildEffectiveContracts` and before validation.
- A `produces` stage with no explicit `outputSchema` now sources it from the dispatched skill's contract `produces.data` (`effectiveOutputSchema`), the input-side mirror of `ensureContractInputValid`; fail-soft when contracts are absent.
- `/wf --name <slug>` assigns a human-readable alias to a run, and `@<name>` resumes it. The alias is stored in the JSONL header and a sidecar `names.json` index under `.rpiv/workflows/runs/`; `resolveRun` resolves a name to its run in O(1) and falls back to a literal run-id lookup, so existing `@<run-id>` resumes are unchanged. Names must match `/^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/`. Surfaced on `RunSummary.name` / `WorkflowHeader.name` (optional — legacy unnamed runs parse unchanged). `--name` is rejected on `@resume` (the ref already identifies the run, so it's ignored with a warning).
- `claimName(cwd, name, runId)` (state layer) — the single transactional door for reserving a name: validate → collision-check → persist, claimed before the JSONL header so the collision guard can never lag the header. Returns a tagged `ClaimResult` (`ok` / `invalid` / `collision` / `write-failed`) and writes nothing on failure. Also exports `isValidName`, `VALID_NAME`, `readNamesIndex`, `addNameToIndex`, and `rebuildIndex` (rebuilds the index from JSONL headers and warns on duplicate name claims). New `RunWorkflowOptions.name` is validated and collision-checked at the runner entry point, so programmatic callers get the same guarantees as `/wf`.

### Changed
- `resolveRun` (and therefore `/wf @<ref>`) now accepts a path to a run's JSONL, not just the bare run-id slug. The run-id fallback normalizes the ref to a slug — drops any directory prefix (`basename`) and strips a trailing `.jsonl` — so `@<id>`, `@<id>.jsonl`, and `@/abs/or/rel/path/.rpiv/workflows/runs/<id>.jsonl` resolve interchangeably, making the editor's `@` file-autosuggestion usable for resume. Name lookup still matches the raw ref (a run name is never a path). The `MSG_RESUME_USAGE` hint now reads `/wf @<run-id | name | path-to.jsonl>`.
- Schema-validation failures now name the offending value and the allowed enum values — e.g. `status: must be one of "ready" - got "done"` instead of `/status - must be equal to one of the allowed values` — via a shared `describeFailure` formatter across extraction, stage-lifecycle, and script-stage.

### Fixed
- Semantically-identical contracts registered via different code paths no longer raise a spurious cross-owner collision warning — a structural `deepEqual` replaces the key-order-dependent `JSON.stringify` compare.
- Root-level type mismatches between schemas (e.g. `string` vs `number`) are now flagged by `isSchemaCompatible` instead of silently passing.

## [1.18.2] - 2026-06-04

## [1.18.1] - 2026-06-04

## [1.18.0] - 2026-06-04

### Added
- `runWorkflowByName` — one-shot helper that loads, finds, and runs a workflow by name: refuses on error-severity load issues and returns a failure envelope (never throws) when the name is unknown.
- `resumeWorkflowByRunId` — the resume-side counterpart to `runWorkflowByName`. Folds `resolveRun → loadWorkflows → findWorkflow → resumeWorkflow` into one call keyed on a run-id (the `<run-id>` slug from `RunSummary.runId`); returns a failure envelope (never throws) for an unresolvable run-id, error-severity load issues, or a workflow that's no longer registered. New exported type `ResumeWorkflowByRunIdOptions`.
- New exported types `WorkflowHostContext`, `WorkflowSessionContext`, and `RunWorkflowByNameOptions`.
- `RunWorkflowOptions.signal` / `ResumeWorkflowOptions.signal` — optional `AbortSignal` for cooperative cancellation. The runner checks it at the between-stage seam (before the start stage and before every routed next stage); an aborted signal records an `"aborted"` terminal row for the stage about to run and returns `{ success: false }`. It does not interrupt a stage already streaming (Pi owns the live session), so cancellation takes effect at the next stage boundary. Threads through `runWorkflowByName` / `resumeWorkflowByRunId` unchanged.
- Resuming a run that died inside an **iterate** stage. `reconstructState` folds the persisted iterate-unit rows back into accumulation (rolling primary, `state.named`, the trailing generation's `accumulated` prefix + frozen entry artifact), and a new `resumeIterateStage` re-enters `runIterate` at the next not-yet-completed unit — re-pulling the failed unit plus the units after it, then routing onward. A cleanly-finished iterate resumes as a no-op; a process that died between units resumes at the next pull. Resume guards the one checkable boundary: if the `IterateFn` recomputes a different unit than the run recorded at the resume point (a non-deterministic generator), it refuses with a terminal failure rather than running the wrong unit. (Replaces the previous "iterate is unsupported on resume" reconstruct refusal.)
- Resuming a **looped** fanout or iterate stage (a corrective back-edge that re-enters the stage) now continues only the **trailing** generation. The reconstruction fold tracks generations, so a stage that died mid-second-pass resumes that pass instead of comparing against a prefix concatenated across all passes.
- New package entry points: `@juicesharp/rpiv-workflow/registration` (the full public API minus the execution engine) and `@juicesharp/rpiv-workflow/startup` (the `registerLifecycle` / `registerBuiltIns` / `registerBuiltInsProvider` registrars only). Siblings that wire up at extension load import these to keep the ~530ms runner off the startup path. New `registerBuiltInsProvider(thunk)` contributes built-ins lazily — the thunk runs on the first `loadWorkflows` (first `/wf`), so a sibling's workflow definitions are constructed on first use rather than at registration.

### Changed
- The Pi extension entry is now a thin `extension.ts` (pointed to by `pi.extensions`) rather than the public API barrel, and `/wf` loads the runner + loader graph lazily on first invocation. Loading the extension no longer evaluates the execution engine (~530ms); the main `@juicesharp/rpiv-workflow` entry is unchanged for embedders.
- `resumeWorkflow` no longer self-notifies its reconstruct refusals (no-rows / stage-gone) — it returns a pure `RunWorkflowResult` envelope like `runWorkflow`'s pre-flight rejections, with `runId` absent on every no-JSONL refusal. The caller surfaces `result.error` (the `/wf` command notifies no-JSONL refusals via the `!result.runId` discriminator). This unifies the run and resume families on one notify contract. (`resumeWorkflow` is unreleased — no prior published behavior changes.)
- The `STOP` terminal-edge sentinel is now re-exported from the package entry, matching its long-standing mention in the authoring docstring. Authors can write `edges: { commit: STOP }` for a typed terminal edge; the bare `"stop"` literal remains valid (`EdgeTarget = string | typeof STOP | EdgeFn`).
- The workflow host-context type is unified under a single `WorkflowHostContext` port (re-exported from the package entry) and threaded through the runner, sessions, fanout, lifecycle, and `/wf` layers.

### Breaking / Upgrade Notes
- The exported `WorkflowContext` type is renamed to `WorkflowHostContext`. Update embedders that type host handles against `WorkflowContext`.

## [1.17.1] - 2026-06-01

## [1.17.0] - 2026-06-01

### BREAKING CHANGES
- Project workflow config moved from `.rpiv-workflow/` to the unified `.rpiv/workflows/` tree, and the three concerns now each have their own subfolder:
  - `.rpiv-workflow/workflows.config.ts` → `.rpiv/workflows/config.ts`
  - `.rpiv-workflow/workflows/*.ts` → `.rpiv/workflows/packs/*.ts`
  - run state `.rpiv/workflows/<run-id>.jsonl` → `.rpiv/workflows/runs/<run-id>.jsonl`

  The user layer's inner names are aligned for symmetry: `~/.config/rpiv-workflow/{config.ts, packs/}`. The new paths are the **only** locations read — there is no legacy fallback. One-time load-time warnings fire when a stale layout is detected (each advisory, never blocking): a legacy project `.rpiv-workflow/` directory, orphaned top-level `.rpiv/workflows/*.jsonl` run files written before the `runs/` relocation, and a legacy user-layer `~/.config/rpiv-workflow/workflows.config.ts`. Each points at the matching `mv`. Migrate:

  ```sh
  mkdir -p .rpiv/workflows
  mv .rpiv-workflow/workflows.config.ts .rpiv/workflows/config.ts
  mv .rpiv-workflow/workflows .rpiv/workflows/packs
  ```

- **`.rpiv/workflows/` is commonly gitignored** (it holds ephemeral run state), so the moved project `config.ts` + `packs/` may be **silently uncommittable** — `git add .rpiv/workflows/config.ts` is a no-op with no error. Teams that version-control their workflow config must un-ignore the config surface, e.g. add `!.rpiv/workflows/config.ts` and `!.rpiv/workflows/packs/` to `.gitignore`. The legacy-overlay load warning now carries this advisory inline.

- The public `workflowsDir` export is renamed `runsDir` and now points at `.rpiv/workflows/runs` (was `.rpiv/workflows`). Update any direct importers.

### Added
- New `skillAliases` config field — declaratively remap skill names across **all** workflows (built-in + user + project) at load time, without redeclaring any workflow or touching the runner. In `config.ts`:

  ```ts
  export default { skillAliases: { commit: "attributed-commit" } }
  ```

  Every dispatching stage whose effective skill (`stage.skill ?? stageName`) matches an alias key is remapped — implicit skills are materialised. One hop only (no transitive chains); `run`/`prompt` stages are skipped; aliases merge project-over-user per key. Surfaced in `/wf` preview as a `Skill aliases in effect: …` banner; an alias key matching no dispatched skill emits a load-time warning (no-op). The `{ workflows, default?, skillAliases? }` envelope now makes `workflows` optional (an alias-only config is valid); packs still reject the envelope. New export: `aliasSkills`; `LoadedWorkflows` gains `skillAliases` (the merged, applied map).

### Fixed
- The in-product legacy-`.rpiv-workflow/` migration shell now creates the destination directory and globs `packs/*.ts`, so the suggested commands succeed on a clean repo and the packs directory lands directly under `.rpiv/workflows/packs/` instead of being nested under `packs/workflows/`.
- A present-but-non-array `workflows` field in an envelope-shaped `config.ts` is now reported as a load error instead of crashing the loader with `TypeError`, restoring the "loader never throws" contract.

## [1.16.1] - 2026-05-30

### Fixed
- Add `iterate.ts` to the published `files` allowlist. It was introduced in 1.16.0 but omitted from the package manifest, so the published tarball shipped `runner/stage-lifecycle.ts` (which imports `../iterate.js`) without the module it requires. Loading the extension from an npm install failed with `Cannot find module '../iterate.js'`. Source builds and tests were unaffected because the file is git-tracked, which is why it slipped past CI.

## [1.16.0] - 2026-05-30

### Added
- Typed dispatch builders `produces.prompt({ … })` / `acts.prompt({ … })` (mirroring `produces.script`) — narrowed options that structurally omit `skill`/`run`/`fanout`/`iterate`/`reads`, so an invalid dispatch combo fails to compile instead of only failing load validation.
- New `prompt` stage dispatch — the third dispatch alongside skill (`/skill:<name>`) and script `run`. A stage with `prompt: string | PromptFn` sends raw text straight to the model with no skill body and no skill-registry check. Orthogonal to `kind` and to `sessionPolicy` — `continue` + `prompt` is a follow-up turn that builds on a session a prior stage populated. Validated at load + preflight. New export: `PromptFn`. See the authoring guide's "Prompt stages (raw-text dispatch)" section.
- New `iterate` stage mode — the sequential, accumulating dual of `fanout`. A `produces` stage with `iterate: IterateFn` pulls units one at a time, feeding each generator call the validated outputs of all prior units; each unit runs the stage's `outcome` collector and accumulates into `state.named[outcome.name]`. Validated at load + preflight. Backstopped by a run-wide `maxIterations` cap (default 32, configurable via `RunWorkflowOptions.maxIterations`). New exports: `IterateFn`, `IterateContext`, `IterateUnit`. See the authoring guide's "iterate (sequential accumulation)" section.

### Changed
- Document `prompt` stage dispatch and `iterate` mode in the authoring guide.

## [1.15.0] - 2026-05-28

## [1.14.7] - 2026-05-28

## [1.14.6] - 2026-05-28

## [1.14.5] - 2026-05-28

### Changed
- Clarify bundled workflow names in README to match actual `ship`, `build`, `arch`, and `vet` workflows.

### Fixed
- Align `/wf list` output into properly padded columns so names, stage counts, and layer tags line up correctly.

## [1.14.4] - 2026-05-28

## [1.14.3] - 2026-05-28

## [1.14.2] - 2026-05-28

### Fixed
- Promote `jiti` and `@juicesharp/rpiv-config` from `peerDependencies` to `dependencies`. Both are runtime value imports (`load/cache.ts` and `load/paths.ts`), but Pi's installer (`pi install`) does not auto-install peer dependencies into `~/.pi/agent/npm/node_modules`, so fresh installs failed with `Cannot find module 'jiti'` when the extension loaded.

## [1.14.1] - 2026-05-28

### Fixed
- Include `handle.ts` and `predicates.ts` in the published tarball. They were omitted from `package.json#files` in 1.14.0, breaking installs with `Cannot find module './handle.js'` when loaded as a Pi extension.

## [1.14.0] - 2026-05-28

### Added
- Initial release as a standalone Pi extension.
- Skill-agnostic workflow runtime — chain Pi skills into typed multi-stage workflows with audited JSONL state, predicate routing, and per-stage output validation.
- `/wf` command — preview, inspect, and run workflows.
- Layered config loader merging five layers (built-in → user packs → user config → project packs → project config) with jiti TypeScript loading.
- Config vs pack split — packs cannot set `default`, making installable workflow bundles safe to share.
- Authoring DSL: `defineWorkflow`, `produces`, `acts`, `terminal`, `gate`, `defineRoute`.
- Standalone predicate helpers (`gt`, `gte`, `lt`, `lte`, `eq`) — can also use a pure TS function in place of predicates.
- Multi-input stages via `reads:` and the named-publish registry (`OutputSpec.name`, `StageDef.reads`).
- Script stages (`produces.script`, `acts.script`, `terminal.script`) for stages that run TypeScript without a Pi session.
- User-supplied `FanoutFn` for custom fanout strategies.
- Continue session policy for stages that reuse the prior session.
- `registerLifecycle` for cross-package stage observers (widgets, metrics, side-effect bridges).
- Bundled collector catalog: transcript path, directory path, URL, tool call, workspace diff, git commit, union, and noop collectors.
- Bundled parser catalog: JSON body and git commit parsers.
- Handle constructors (`fs`, `url`, `opaque`, `inline`) and `handleToString` serialiser.
- Sync and async schema validator support (Standard Schema v1 — TypeBox, Zod, Valibot, ArkType, or hand-rolled).
- Workflow descriptions in `/wf` compact list view.
