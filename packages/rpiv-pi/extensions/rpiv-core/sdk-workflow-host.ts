/**
 * sdk-workflow-host — the SOLE module importing the Pi SDK's session machinery.
 *
 * Implements the rpiv-workflow executor port (`WorkflowHostContext`) over
 * `createAgentSession`: every stage / fanout unit runs in a child `AgentSession`
 * this host owns, the interactive session never executes a stage and is never
 * swapped, units run in bounded parallel (`maxConcurrency`), and a fired signal
 * aborts in-flight children.
 *
 * Service sourcing: the host BORROWS only the launcher's model services —
 * `modelRegistry` captured from session_start, handed to each child as the
 * registry's underlying `ModelRuntime` on Pi ≥ 0.80.8 or the registry itself
 * before (`childModelServices`, pi-compat.ts) — so children share the
 * launcher's auth state and registered providers. The `resourceLoader` is
 * SUPPLIED per child (not defaulted) so it can filter out launcher-only ambient
 * extensions — see `withoutAmbientExtensions` (A). The per-unit model is
 * resolved through the borrowed registry and applied at child-session creation
 * — NEVER via global `pi.setModel()`; an explicit key that does not resolve is
 * a terminal `UnresolvedModelError`, never a silent fallback.
 *
 * Child teardown emits `session_shutdown` BEFORE `dispose()` (B) so loaded
 * extensions run their cleanup; `dispose()` alone only invalidates the runner.
 *
 * Every child binds the DEFERRING relay (`createLaneRelayUiContext`): a stage's
 * `ask_user_question` queues + badges its questionnaire in the lane dock instead
 * of grabbing the (possibly hidden) real UI, and the switcher replays it on
 * switch-in. `hasUI` is inherited from the live launcher ctx, so a headless
 * launcher (`live.hasUI:false`) still yields `hasUI:false` ⇒ UI-requiring tools
 * degrade instead of blocking; under an interactive launcher every stage can ask
 * via the dock, and a fanout's questions queue and pace by `maxConcurrency`.
 *
 * The executor-port satisfaction assertion lives in this package's
 * `sdk-workflow-host.test.ts`, NOT in rpiv-workflow (which must not import
 * rpiv-pi).
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Model } from "@earendil-works/pi-ai";
import {
	type AgentSession,
	createAgentSession,
	createEventBus,
	DefaultResourceLoader,
	type EventBus,
	type Extension,
	type ExtensionUIContext,
	getAgentDir,
	type LoadExtensionsResult,
	type ModelRegistry,
	SessionManager,
	type SessionShutdownEvent,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { parseModelKey } from "@juicesharp/rpiv-config";
import type { ModelSelection, WorkflowHostContext, WorkflowSessionContext } from "@juicesharp/rpiv-workflow";
import { armBashWatchdog, type BashWatchdog } from "./bash-timeout.ts";
import { createLaneRelayUiContext } from "./lane-relay-ui.ts";
import { createLaneSessionView } from "./lane-streaming.ts";
import { harvestToolDefs } from "./lane-tool-defs.ts";
import { childModelServices } from "./pi-compat.ts";
import {
	captureFinalSnapshot,
	getLane,
	SINGLE_UNIT_KEY,
	setCurrentSession,
	setLaneSessionFile,
} from "./run-lane-registry.ts";
import { recordSubagentCompletion } from "./subagent-usage.ts";

/**
 * Launcher-only "ambient observer" extensions: they register session-lifecycle
 * handlers + side effects (timers, intervals, OSC/terminal writers, spinners)
 * but expose NO tools or commands a stage skill invokes. A detached child has
 * no terminal of its own, so loading one per child is pure cost AND a hazard —
 * `rpiv-warp` arms a 300ms idle timer on `agent_end` that calls
 * `buildIdlePromptPayload(ctx)` reading `ctx.cwd`; once the child is disposed
 * the orphaned timer fires against the invalidated runner → uncaught stale-ctx
 * crash.
 *
 * An extension opts ITSELF out of child loading by declaring
 * `"pi": { "ambientObserver": true }` in its `package.json` — a self-declared
 * capability marker read pre-factory (see `isAmbientChildExtension`). This list
 * is a TRANSITIONAL backstop matched by package dir anywhere in the extension's
 * path, for siblings that have not yet adopted the marker; drop a name once its
 * package ships the manifest flag. `session_shutdown`-on-teardown (B) is the
 * general safety net for anything missed by both.
 */
export const CHILD_AMBIENT_EXTENSION_DENYLIST: readonly string[] = ["rpiv-warp"];

/** The `pi` manifest flag a sibling sets to opt itself out of child loading. */
export const AMBIENT_OBSERVER_MANIFEST_FLAG = "ambientObserver";

/**
 * Memoized lookup of a boolean `pi.<flag>` from the `package.json` owning
 * `resolvedPath`. Keyed by `resolvedPath::flag`; manifests are immutable for a
 * run so this needs no reset. Fail-soft: any missing file / parse error → false.
 */
const manifestFlagCache = new Map<string, boolean>();

function findPackageJson(startPath: string): string | undefined {
	let dir = dirname(startPath);
	for (let i = 0; i < 32; i++) {
		const candidate = join(dir, "package.json");
		if (existsSync(candidate)) return candidate;
		const parent = dirname(dir);
		if (parent === dir) return undefined; // hit filesystem root
		dir = parent;
	}
	return undefined;
}

/** Read `pi.<flag> === true` from the package owning `resolvedPath` (pre-factory, fail-soft). */
export function readPiManifestFlag(resolvedPath: string, flag: string): boolean {
	if (!resolvedPath) return false;
	const key = `${resolvedPath}::${flag}`;
	const cached = manifestFlagCache.get(key);
	if (cached !== undefined) return cached;
	let result = false;
	try {
		const pkgPath = findPackageJson(resolvedPath);
		if (pkgPath) {
			const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { pi?: Record<string, unknown> };
			result = pkg.pi?.[flag] === true;
		}
	} catch {
		result = false; // fail-soft — a malformed/absent manifest is "not ambient"
	}
	manifestFlagCache.set(key, result);
	return result;
}

/**
 * True when an extension is a launcher-only ambient observer. Prefers the
 * sibling's self-declared `pi.ambientObserver` manifest marker (read pre-factory
 * from its `resolvedPath`); falls back to the transitional name denylist.
 */
export function isAmbientChildExtension(ext: Pick<Extension, "path" | "resolvedPath">): boolean {
	if (readPiManifestFlag(ext.resolvedPath ?? "", AMBIENT_OBSERVER_MANIFEST_FLAG)) return true;
	const haystack = `${ext.path ?? ""}\n${ext.resolvedPath ?? ""}`;
	return CHILD_AMBIENT_EXTENSION_DENYLIST.some((name) => haystack.includes(name));
}

/**
 * `extensionsOverride` for a child's resource loader (A): drop ambient observer
 * extensions BEFORE the runner invokes their factories, so they never register
 * a handler or arm a timer in a child session.
 */
export function withoutAmbientExtensions(base: LoadExtensionsResult): LoadExtensionsResult {
	return { ...base, extensions: base.extensions.filter((e) => !isAmbientChildExtension(e)) };
}

/**
 * What the launcher borrows from the live interactive session + the run
 * identity. Sourcing: ONLY the model services (`modelRegistry`, and on
 * Pi ≥ 0.80.8 the runtime behind it) are borrowed; the `resourceLoader` is
 * built per child, and settings are read per child from disk.
 *
 * `childSessionsDir` is passed in as a RESOLVED STRING, not imported. The
 * layout helper (`state/paths.ts`) stays internal to rpiv-workflow (alongside
 * `runsDir`/`stateFilePath`, deliberately kept off the public barrel so
 * external packages can't synthesize layout-coupled paths). The runner computes
 * the dir from cwd+runId and hands rpiv-pi the concrete path.
 */
export interface SdkWorkflowHostDeps {
	/**
	 * The interactive ctx — observer (sessionManager reads) + the hasUI source.
	 * Deliberately NOT the toast channel: every `live` member is a pi getter that
	 * throws stale once the launcher session is replaced/disposed mid-run, so
	 * toasts route through the raw `uiContext` below instead (see `relayUi`).
	 */
	live: Pick<WorkflowHostContext, "sessionManager" | "hasUI">;
	/** Borrowed at session_start (carries auth/OAuth state + registered providers; see `childModelServices`). */
	modelRegistry: ModelRegistry;
	/** The real launcher UI the deferring relay forwards to (captured at session_start). */
	uiContext: ExtensionUIContext;
	cwd: string;
	runId: string;
	/** Run-scoped persisted-session dir, resolved by the runner. Passed
	 *  verbatim to `SessionManager.create(cwd, dir)` / `SessionManager.open(file, dir)`. */
	childSessionsDir: string;
	maxConcurrency: number;
	/**
	 * Launching session's active model snapshotted at `/wf` start. Used as a
	 * per-field fallback when `models.json` sets no model for a fresh child
	 * (skipped on `reattach`/`fork` so persisted sessions keep their own model).
	 */
	defaultModel?: Model<any>;
	/**
	 * Launching session's active thinking level snapshotted at `/wf` start.
	 * Used as a per-field fallback when `models.json` sets no thinking level
	 * for a fresh child (skipped on `reattach`/`fork`).
	 */
	defaultThinkingLevel?: ModelSelection["thinking"];
}

/**
 * Maximum nested fan-out depth. A child carries the full executor surface, so a
 * skill running in a child could itself `fanout` → `spawnChild` recursively. The
 * host root is depth 0; each child increments. `2` permits host → child →
 * grandchild and rejects the 4th level — a backstop against runaway recursion
 * and unbounded rate-limit blast-radius, not an expected workflow shape.
 */
export const MAX_FANOUT_DEPTH = 2;

/**
 * Nested fan-out exceeded `MAX_FANOUT_DEPTH`. A typed error (not a bare `Error`)
 * so a catcher can `instanceof`-detect a host POLICY violation versus an
 * unexpected worker bug, and tests assert the type rather than a message regex.
 * Carries the offending `depth` + `max` for inspection.
 *
 * Defined HERE (host-local), deliberately NOT a sibling's `WorkflowConfigError`:
 * a value-import of rpiv-workflow from a file on the extension's static graph
 * would break the clean-install contract (`sibling-import-graph.test.ts`). It
 * propagates to the engine as an opaque rejection, where the runner records a
 * terminal failure — the correct outcome (NOT swallowed as an abort, which would
 * re-dispatch on resume and loop forever on an over-deep workflow). The message
 * is operator-grade, so the persisted `errMsg` reads clearly on its own.
 */
export class FanoutDepthExceededError extends Error {
	constructor(
		readonly depth: number,
		readonly max: number,
	) {
		super(`rpiv: nested fan-out depth ${depth} exceeds MAX_FANOUT_DEPTH (${max}) — a child fanned out too deeply`);
		this.name = "FanoutDepthExceededError";
	}
}

/**
 * An explicit per-unit model key did not resolve through the launcher's
 * registry (malformed key, unknown provider/model). Typed and host-local for the
 * same reasons as `FanoutDepthExceededError`: it propagates to the engine as an
 * opaque rejection and the runner records a terminal failure. Thrown BEFORE any
 * child session is created — omitting the model would let Pi silently pick its
 * default, running the stage on a model the user never chose. Carries the
 * offending `key`; the message is operator-grade.
 */
export class UnresolvedModelError extends Error {
	constructor(readonly key: string) {
		super(
			`rpiv: model "${key}" is not available on this Pi host — expected "provider/model-id" for a known model; check rpiv-pi models.json (/rpiv-models)`,
		);
		this.name = "UnresolvedModelError";
	}
}

/**
 * Detached executor host. Every stage / fanout unit runs in a child
 * `AgentSession` this host owns; the interactive session never executes a stage
 * and is never swapped. The model is resolved per child (NO `pi.setModel()`);
 * every child binds the deferring relay (its questionnaires queue in the lane dock).
 */
export class SdkWorkflowHost implements WorkflowHostContext {
	readonly cwd: string;
	readonly hasUI: boolean;
	readonly maxConcurrency: number;

	constructor(private readonly deps: SdkWorkflowHostDeps) {
		this.cwd = deps.cwd;
		this.hasUI = deps.live.hasUI;
		this.maxConcurrency = deps.maxConcurrency;
	}

	/** Host-level ui relays to the launcher (aggregates per-unit). */
	get ui() {
		return this.relayUi();
	}

	/** The outer ctx never backs a stage — delegate reads to the live observer. */
	get sessionManager() {
		return this.deps.live.sessionManager;
	}

	/** Host level is not a session — idle is per child (see the private overload). */
	waitForIdle(): Promise<void> {
		return Promise.resolve();
	}

	spawnChild<T>(options: {
		prompt: string;
		model?: ModelSelection;
		signal?: AbortSignal;
		reattach?: { sessionFile: string };
		fork?: { sessionFile: string };
		unitIndex?: number;
		withSession: (child: WorkflowSessionContext) => Promise<T>;
	}): Promise<T> {
		// The runner's top-level dispatch enters at depth 0; nested fan-out from
		// within a child increments (see `adapt`).
		return this.spawnAtDepth(0, options);
	}

	/**
	 * Spawn one child at a known fan-out depth. The orchestration spine: build the
	 * filtered loader → create the child session → wire abort → bind the relay UI →
	 * dispatch the prompt → run `withSession` → tear down. The depth guard fires
	 * BEFORE any session is created, so an over-deep fan-out costs nothing.
	 */
	private async spawnAtDepth<T>(
		depth: number,
		options: {
			prompt: string;
			model?: ModelSelection;
			signal?: AbortSignal;
			reattach?: { sessionFile: string };
			fork?: { sessionFile: string };
			unitIndex?: number;
			withSession: (child: WorkflowSessionContext) => Promise<T>;
		},
	): Promise<T> {
		if (depth > MAX_FANOUT_DEPTH) {
			throw new FanoutDepthExceededError(depth, MAX_FANOUT_DEPTH);
		}

		// Resolve BEFORE any session exists, so an unresolvable key costs nothing.
		const inheritLauncherDefaults = !options.reattach && !options.fork;
		const model =
			this.resolveModelKey(options.model?.model) ?? (inheritLauncherDefaults ? this.deps.defaultModel : undefined);
		const thinkingLevel =
			options.model?.thinking ?? (inheritLauncherDefaults ? this.deps.defaultThinkingLevel : undefined);
		const childEventBus = createEventBus();
		const resourceLoader = await this.buildChildResourceLoader(childEventBus);
		const { session } = await createAgentSession({
			cwd: this.cwd,
			// Borrow ONLY the launcher's model services (its runtime on Pi ≥ 0.80.8,
			// its registry before) so the child shares auth + registered providers.
			// resourceLoader is SUPPLIED (filtered), not defaulted, so children skip
			// launcher-only observer extensions.
			...childModelServices(this.deps.modelRegistry),
			resourceLoader,
			sessionManager: this.createChildSessionManager(options),
			model,
			thinkingLevel,
		});

		// Harvest the child's full tool-definition registry (renderers included) into
		// the shared cache the disk-jsonl transcript fallback resolves per-tool
		// renderers from (lane-tool-defs.ts). Children load the same extensions as
		// the launcher, so the defs are process-stable; last spawn wins, which picks
		// up a `/reload`ed extension. Fail-soft — never blocks the spawn.
		harvestToolDefs(session);

		// Lane registry: publish this child as the viewer's transcript source under
		// its OWN per-unit slot — a STREAMING VIEW (lane-streaming.ts) so the viewer/dock
		// read the in-flight partial via getStreamingMessage(). The raw `session` stays
		// local for abort + teardown + snapshot. No-op until the run is recorded
		// (createWorkflowExecution).
		const laneView = createLaneSessionView(session);
		// Only depth-0 fan-out units are individually addressable; a nested child
		// (depth>0) collapses onto the reserved single-unit key so its indices never
		// collide with the top-level cousins'. A non-fan-out single stage has no
		// `unitIndex` and also lands on the sentinel.
		const unitKey = depth === 0 ? (options.unitIndex ?? SINGLE_UNIT_KEY) : SINGLE_UNIT_KEY;
		setCurrentSession(this.deps.runId, unitKey, laneView);

		// session.abort() does NOT reject prompt(); the SDK catches the abort,
		// writes a stopReason:"aborted" transcript message, and RESOLVES the run
		// (@earendil-works/pi-agent-core/dist/agent.js). So abort here just
		// interrupts the in-flight model turn; the run continues normally into
		// withSession, where postStage detects the aborted stop and throws
		// WorkflowAbortError (the abort signal of record).
		const onAbort = () => void session.abort();
		options.signal?.addEventListener("abort", onAbort, { once: true });
		// Per-command bash watchdog: a single tool call overrunning the wall-clock ceiling
		// aborts this child and records a reason `adapt` surfaces via `toolTimeout`, so the
		// runner soft-halts the unit instead of letting a runaway command strand the gate.
		const watchdog = armBashWatchdog(session);
		// Subagent token capture: pi-subagents runs each subagent under its own
		// `SessionManager.inMemory(...)` session, so its tokens NEVER reach the
		// orchestrator child's `getSessionStats()`. It emits `subagents:completed` —
		// or `subagents:failed` for error/stopped/aborted agents, SAME payload shape
		// (carrying `{ tokens: { input, output, total } }`) — on the child's OWN
		// eventBus (the one threaded into the resource loader above → `api.events`),
		// so subscribing here attributes each terminal event to this run + the
		// registry's current `progress.stageName` with zero cross-talk between
		// concurrent children. BOTH channels are captured: a subagent that burns
		// tokens and then errors still spent them. Best-effort capture: a
		// missing/malformed `tokens` is a no-op (handled in
		// `recordSubagentCompletion`). Disposed in the finally below so a torn-down
		// child's bus emits no longer mutate the accumulator.
		const recordSubagentTokens = (data: unknown) =>
			recordSubagentCompletion(this.deps.runId, getLane(this.deps.runId)?.progress?.stageName, data);
		const offSubagents = childEventBus.on("subagents:completed", recordSubagentTokens);
		const offSubagentsFailed = childEventBus.on("subagents:failed", recordSubagentTokens);
		try {
			// Every child binds the DEFERRING relay: a floated run's stage queues +
			// badges its questionnaire instead of grabbing the (possibly hidden) real UI;
			// the switcher replays it on switch-in. When the launcher is headless
			// (live.hasUI:false) the child reports hasUI:false (see `adapt`), so
			// ask_user_question degrades instead of parking on a dock nobody can answer.
			await session.bindExtensions({
				uiContext: createLaneRelayUiContext(this.deps.uiContext, this.deps.runId, unitKey),
			});
			await this.dispatchChildPrompt(session, options);
			return await options.withSession(this.adapt(session, depth, watchdog));
		} finally {
			watchdog.dispose(); // unsubscribe + clear pending timers before the session tears down.
			offSubagents(); // stop capturing subagent terminal events for this torn-down child's bus…
			offSubagentsFailed(); // …on BOTH channels (completed + failed).
			options.signal?.removeEventListener("abort", onAbort);
			// Each unit owns its own registry key, so a sibling's teardown can NEVER clobber
			// another's entry — the `currentSession === laneView` slot-owner guard (the
			// single-slot workaround) is gone. Snapshot the transcript off the live child
			// WHILE it is still alive: the runner's onWorkflowEnd → retireRun fires
			// AFTER this teardown, by which point the session is disposed — so capture here,
			// before dropping + disposing it. Captured through the published VIEW (which shares
			// the raw session's sessionManager + delegates getToolDefinition); the snapshot is
			// committed-only (getBranch), so it carries no in-flight partial.
			captureFinalSnapshot(this.deps.runId, unitKey, laneView);
			// Seed the durable disk-fallback pointer from the SAME child whose transcript we just
			// snapshotted, so the disk fallback and finalBranch always agree on which child they
			// represent. Read lazily only for a retired unit with no finalBranch, by which point
			// all children have torn down.
			setLaneSessionFile(this.deps.runId, unitKey, session.sessionFile);
			setCurrentSession(this.deps.runId, unitKey, undefined);
			laneView.dispose(); // tear down the streaming-capture subscription (before session dispose)
			await this.teardownChild(session); // (B) session_shutdown → dispose
		}
	}

	/**
	 * (A) Build the child's resource loader with the SAME discovery
	 * createAgentSession would do when omitted (cwd + agentDir + settings), but
	 * filtered: ambient launcher-only observers (rpiv-warp et al.) are dropped
	 * before their factories run. A FRESH loader per child is mandatory —
	 * `LoadExtensionsResult` carries a shared `runtime`, so reusing one loader
	 * across concurrent children would cross-wire their extension runtimes.
	 */
	private async buildChildResourceLoader(eventBus: EventBus): Promise<DefaultResourceLoader> {
		const agentDir = getAgentDir();
		const resourceLoader = new DefaultResourceLoader({
			cwd: this.cwd,
			agentDir,
			settingsManager: SettingsManager.create(this.cwd, agentDir),
			extensionsOverride: withoutAmbientExtensions,
			// A PER-CHILD eventBus: the resource loader stores this (`this.eventBus`),
			// hands it to every loaded extension factory (`loadExtensionFromFactory(…, eventBus)`
			// → `createExtensionAPI(…, eventBus)` → `api.events = eventBus`), so a child's
			// extensions — including pi-subagents — `pi.events.emit`/`on` against THIS bus.
			// Subscribing on it below attributes each `subagents:completed` to this child's
			// run + current stage with zero cross-talk between concurrent fan-out children.
			eventBus,
		});
		await resourceLoader.reload();
		return resourceLoader;
	}

	/**
	 * Select the child's session source. FRESH: run-scoped persistence (a new file
	 * under childSessionsDir, keyed by the new sessionId). REATTACH: OPEN the
	 * persisted file IN PLACE so the child carries the prior transcript/branch —
	 * the detached replacement for the deleted ctx.switchSession adopt. FORK: copy
	 * a predecessor's persisted session into a NEW file (new id) carrying its full
	 * transcript, leaving the source intact — how `continue` continues its
	 * predecessor's conversation without mutating its file.
	 */
	private createChildSessionManager(options: {
		reattach?: { sessionFile: string };
		fork?: { sessionFile: string };
	}): SessionManager {
		if (options.reattach) return SessionManager.open(options.reattach.sessionFile, this.deps.childSessionsDir);
		if (options.fork) return SessionManager.forkFrom(options.fork.sessionFile, this.cwd, this.deps.childSessionsDir);
		return SessionManager.create(this.cwd, this.deps.childSessionsDir);
	}

	/**
	 * FRESH child: send the initial prompt (/skill: text-expansion; resolves even
	 * on abort). REATTACH/FORK: the loaded transcript already carries the prior
	 * turn(s), so DO NOT replay the prompt — withSession's body promotes from the
	 * branch (reattach) or sends the continuation turn via sendUserMessage after
	 * measuring the inherited prefix (fork). Replaying here would double-run the stage.
	 */
	private async dispatchChildPrompt(
		session: AgentSession,
		options: { prompt: string; reattach?: unknown; fork?: unknown },
	): Promise<void> {
		if (!options.reattach && !options.fork) await session.prompt(options.prompt);
	}

	/**
	 * Tear a child down lifecycle-correctly (B): emit `session_shutdown` so any
	 * loaded extension runs its cleanup (cancel timers/intervals, restore the
	 * terminal) BEFORE `dispose()` invalidates the runner. `dispose()` alone only
	 * calls `extensionRunner.invalidate()` — it never fires `session_shutdown` —
	 * so a captured-ctx timer (e.g. rpiv-warp's idle prompt) would otherwise leak
	 * and fire against a stale ctx. Mirrors the SDK runtime's own teardown order
	 * (shutdown → dispose). Best-effort: a throwing handler must not block
	 * release, and `dispose()` always runs.
	 */
	private async teardownChild(session: AgentSession): Promise<void> {
		try {
			if (session.hasExtensionHandlers("session_shutdown")) {
				const shutdown: SessionShutdownEvent = { type: "session_shutdown", reason: "quit" };
				await session.extensionRunner.emit(shutdown);
			}
		} catch {
			// teardown is best-effort; never block dispose.
		} finally {
			session.dispose();
		}
	}

	/** A child ctx — the guaranteed-in-session surface the stage machinery holds. */
	private adapt(session: AgentSession, depth: number, watchdog: BashWatchdog): WorkflowSessionContext {
		return {
			cwd: this.cwd,
			// Constructor snapshot, not a fresh `live.hasUI` getter read — adapt
			// runs mid-run, when the launcher ctx may already be stale.
			hasUI: this.hasUI,
			ui: this.relayUi(),
			maxConcurrency: this.maxConcurrency,
			// A child may itself fan out — each level increments the depth, bounded
			// by MAX_FANOUT_DEPTH (guarded in spawnAtDepth).
			spawnChild: (opts) => this.spawnAtDepth(depth + 1, opts),
			// The per-command bash watchdog's verdict: a recorded reason here tells the
			// runner THIS child's `aborted` stop was a tool-timeout (→ soft-halt), not a
			// run/user abort. Undefined until/unless the watchdog fires.
			toolTimeout: () => watchdog.timedOut(),
			// Recovery twin: clear the verdict + pending timers so the resumed turn's next
			// bash call re-arms a fresh per-toolCallId timer via the still-live subscribe
			// listener. Same watchdog handle armed once per child; dispose() still runs in finally.
			resetToolTimeout: () => watchdog.reset(),
			sessionManager: {
				// The transcript reader (`transcript.ts`) expects the ENVELOPED branch
				// shape `{ type: "message", message: {...} }` (SessionEntry[]) — the same
				// `sessionManager.getBranch()` returns and the old `ctx.sessionManager`
				// path delivered. `session.messages` is the RAW un-enveloped
				// `AgentMessage[]` ({ role, content, stopReason }), so reading it made
				// `hasAssistantMessage` see zero assistant messages and every stage halt
				// with FAIL_STAGE_NO_RESPONSE even after a full, successful run.
				getBranch: () => session.sessionManager.getBranch(),
				getSessionId: () => session.sessionId,
				getSessionFile: () => session.sessionFile,
			},
			waitForIdle: () => this.waitForChildIdle(session),
			sendUserMessage: (content) => session.sendUserMessage(content),
		};
	}

	/** The idle signal: settle when streaming ends. */
	private waitForChildIdle(session: AgentSession): Promise<void> {
		if (!session.isStreaming) return Promise.resolve();
		return new Promise<void>((resolve) => {
			const unsub = session.subscribe(() => {
				if (!session.isStreaming) {
					unsub();
					resolve();
				}
			});
		});
	}

	/** Model key string → registry Model, applied at session creation — never
	 *  via global `pi.setModel()`. No key ⇒ undefined (host default); a key that
	 *  does not resolve ⇒ `UnresolvedModelError`, never a silent default. */
	private resolveModelKey(key?: string): Model<any> | undefined {
		if (!key) return undefined;
		const parsed = parseModelKey(key);
		const model = parsed
			? (this.deps.modelRegistry.find(parsed.provider, parsed.modelId) as Model<any> | undefined)
			: undefined;
		if (!model) throw new UnresolvedModelError(key);
		return model;
	}

	/**
	 * Toasts go through the session_start-captured RAW uiContext, never a
	 * guarded `live.ui` getter read: the stage machinery and audit paths notify
	 * mid-run — long after `/wf` returned — and pi invalidates every ctx getter
	 * of the old generation on launcher session replacement (/new, resume,
	 * /reload, auto-compaction). The raw object survives replacement and still
	 * points at the persistent TUI, so a floated run's progress/completion
	 * toasts can't throw the stale-ctx error out of the runner.
	 */
	private relayUi() {
		return {
			notify: (message: string, level?: "info" | "warning" | "error") => this.deps.uiContext.notify(message, level),
		};
	}
}
