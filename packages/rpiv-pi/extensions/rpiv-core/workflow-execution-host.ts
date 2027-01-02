/**
 * workflow-execution-host — wires rpiv-pi's SDK-backed detached executor into
 * rpiv-workflow's execution-host seam.
 *
 * `registerWorkflowExecutionHostProvider` registers a provider with the sibling's
 * `/startup` seam. Per `/wf` run, `createWorkflowExecution` builds a
 * `SdkWorkflowHost` from the live observer ctx (closing over the
 * `session_start`-captured `modelRegistry` + `uiContext`) and wires the ESC/Ctrl-C
 * abort tap: the ONLY working interrupt trigger during orchestration is
 * `ctx.ui.onTerminalInput` (ahead of the editor) — `ctx.signal` is dead while no
 * agent run is active. The tap fires a per-run `AbortController` whose
 * `signal` the runner threads onto `RunContext.signal`, interrupting in-flight
 * children; `dispose` unsubscribes the keystroke tap in the runner's `finally`.
 *
 * The provider replaces the retired workflow-path model lifecycle latch:
 * per-child models are now resolved through `resolveModel` and applied at child
 * session creation by `SdkWorkflowHost` — no global `pi.setModel()` flip.
 */

import type { Model } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext, ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import type { BranchEntry, ModelSelection, WorkflowHostContext } from "@juicesharp/rpiv-workflow";
import { isLaneRelayUiContext } from "./lane-relay-ui.ts";
import { loadModelsConfig, resolveMaxConcurrency, resolveStageModel } from "./models-config.ts";
import { getFocusedRun, getLane, recordRun, retireRun, setLaneAbort } from "./run-lane-registry.ts";
import { SdkWorkflowHost } from "./sdk-workflow-host.ts";
import { getCapturedModelRegistry, getCapturedUiContext } from "./session-capture.ts";
import { isModuleNotFound, isStaleCtxError } from "./utils.ts";

/** Build the detached executor + abort tap from the live observer ctx + run identity. */
type WorkflowExecution = {
	host: WorkflowHostContext;
	signal?: AbortSignal;
	dispose?: () => void;
};

/**
 * Background-lane concurrency cap, re-exported from models-config.ts (the single
 * source of truth alongside `resolveMaxConcurrency`). Re-exported here to
 * preserve the tested public surface; the live cap is driven through
 * `resolveMaxConcurrency(loadModelsConfig())` at the consumer below.
 */
export { DEFAULT_MAX_CONCURRENCY } from "./models-config.ts";

/**
 * Map the config layer's `ResolvedModelConfig` ({ model?, thinking? }) to the
 * Pi-agnostic domain `ModelSelection` ({ model?, thinking? }). Identity-shaped
 * today, but the explicit boundary keeps rpiv-workflow free of the config type.
 */
export function toModelSelection(
	r: { model?: string; thinking?: ModelSelection["thinking"] } | undefined,
): ModelSelection | undefined {
	if (!r || (r.model === undefined && r.thinking === undefined)) return undefined;
	return { model: r.model, thinking: r.thinking };
}

/**
 * Launching session's model + thinking level snapshotted once at `/wf` start.
 * Passed to `SdkWorkflowHost` as per-field fallbacks after `models.json`.
 */
export interface LauncherModelDefaults {
	defaultModel?: Model<any>;
	defaultThinkingLevel?: ModelSelection["thinking"];
}

/**
 * Snapshot the launching Pi session's live `model` and `thinkingLevel` once
 * when `/wf` builds the host so unconfigured stages inherit the session's
 * current selection (`--model`/`/model`/`/thinking`) fixed for the whole run.
 * Non-Pi observers omit both fields; a stale ctx degrades to an empty snapshot.
 */
export function snapshotLauncherDefaults(observer: WorkflowHostContext): LauncherModelDefaults {
	try {
		const ctx = observer as Partial<Pick<ExtensionContext, "model" | "thinkingLevel">>;
		const defaultModel = ctx.model;
		const defaultThinkingLevel = ctx.thinkingLevel;
		return {
			...(defaultModel !== undefined ? { defaultModel } : {}),
			...(defaultThinkingLevel !== undefined ? { defaultThinkingLevel } : {}),
		};
	} catch (e) {
		if (isStaleCtxError(e)) return {};
		throw e;
	}
}

/**
 * Build the per-run detached executor + cancellation handle. Called lazily by
 * `runWorkflow` (via the provider) — by the first `/wf` the `session_start`
 * capture has populated `modelRegistry` + `uiContext`.
 *
 * Tap raw keystrokes ahead of the editor for the ONLY working interrupt
 * during orchestration; `ctx.signal` is dead here (no active agent run).
 * `onTerminalInput` (types.d.ts:77) is a REQUIRED method that ALWAYS returns an
 * unsubscribe fn, so gating on `observer.hasUI` (the codebase convention,
 * session-hooks.ts:125) — not the always-truthy `onTerminalInput` return — is
 * what degrades a headless/RPC run to `signal: undefined`.
 */
export function createWorkflowExecution(
	observer: WorkflowHostContext,
	{
		runId,
		childSessionsDir,
		name,
		workflow,
		input,
	}: { runId: string; childSessionsDir: string; name?: string; workflow?: string; input?: string },
): WorkflowExecution {
	// session_start capture — uiContext also backs the abort tap, modelRegistry
	// resolves per-child models. A miss here means session_start never ran (an
	// embedder without the hook, or a registration-ordering bug); fail with a
	// named, actionable error at the boundary instead of an opaque NPE deep in
	// SdkWorkflowHost.
	const uiContext = getCapturedUiContext();
	const modelRegistry = getCapturedModelRegistry();
	if (!uiContext || !modelRegistry) {
		throw new Error(
			"rpiv: session_start capture missing — ensure registerSessionCapture runs before the first /wf run",
		);
	}
	const launcherDefaults = snapshotLauncherDefaults(observer);
	const host = new SdkWorkflowHost({
		live: observer,
		modelRegistry, // session_start capture (real ctx field)
		uiContext, // foreground-child UI binding
		...launcherDefaults,
		// authStorage + resourceLoader intentionally NOT passed — createAgentSession
		// defaults them per child: auth from disk, own resourceLoader per child.
		cwd: observer.cwd,
		runId,
		childSessionsDir, // resolved by the runner; rpiv-pi does not synthesize the path
		maxConcurrency: resolveMaxConcurrency(loadModelsConfig()), // config-driven background-lane cap (default 6)
	});

	// Record this run as a switchable lane at launch (appears in the ambient
	// overlay while in-flight). Done unconditionally (headless too) so eviction is symmetric.
	recordRun(runId, name ?? runId, { workflow, input });

	// Abort tap — FOCUS-GATED (the float fix). Pre-float, /wf awaited and the run
	// WAS the foreground, so a global ESC/Ctrl-C abort was correct. Once the run
	// floats, the editor is the foreground and N runs can be in-flight at
	// once — a global tap would (a) steal the editor's ESC/Ctrl-C and (b) abort an
	// arbitrary one of N runs. So: consume Ctrl-C ONLY when THIS run is the lane the
	// user has switched into (getFocusedRun() === runId); abort then targets exactly
	// the run on screen. ESC is never consumed here — it belongs to the editor at
	// root and to the viewer (esc = back to root) when switched in. At root
	// (focus undefined) every keystroke passes through untouched.
	const ac = new AbortController();
	const off = observer.hasUI
		? uiContext.onTerminalInput((data: string) => {
				if (data === "\x03" && getFocusedRun() === runId) {
					// Ctrl-C while switched into THIS lane — abort IS the interrupt.
					ac.abort();
					return { consume: true };
				}
				return undefined; // pass through (editor / focused overlay / sibling taps)
			})
		: undefined;
	// Expose this run's abort so the manager can cancel it WITHOUT the user
	// switching in (the Ctrl-C tap above is focus-gated). Headless runs have no tap, so
	// only wire it with a UI.
	if (observer.hasUI) setLaneAbort(runId, () => ac.abort());

	// dispose runs in the runner's `finally` when the (floated) run settles — unsubscribe
	// the keystroke tap. The lane is RETAINED on terminal status: `onWorkflowEnd`
	// is the normal retirement path; this is the fallback for a throw/crash that bypassed it
	// (a still-"running" lane at dispose means no terminal event fired → retire as aborted),
	// so a lane can never be stranded "running" forever.
	const dispose = () => {
		off?.();
		if (getLane(runId)?.status === "running") retireRun(runId, "aborted");
	};
	return { host, signal: observer.hasUI ? ac.signal : undefined, dispose };
}

/**
 * Wire the execution-host provider to the ROOT launcher's session_start.
 *
 * The provider lives in a process-global, last-writer-wins box
 * (rpiv-workflow/execution-host.ts). A detached child re-loads rpiv-core, so if
 * it registered the provider it would OVERWRITE the box with its own
 * `createWorkflowExecution` closure — and the next /wf would then dispatch through
 * the child instance (reading the child's empty session_start capture → a thrown
 * "capture missing"), while the first run's lane vanished into a duplicate
 * registry. So registration is gated to the root launcher: skipped for a
 * foreground child (its `ctx.ui` is a branded lane relay) and for any non-UI
 * session (`!hasUI` — a background fanout child, which can never own the box
 * either; /wf is interactive-only, command-run.ts). Registering on session_start
 * (not the module-load IIFE) keeps the box pointed at the CURRENT root instance
 * across `/reload` — last-writer-wins, but only the root ever writes.
 */
export function registerWorkflowExecutionHostProviderHook(pi: ExtensionAPI): void {
	pi.on("session_start", async (_event: unknown, ctx: { hasUI?: boolean; ui?: ExtensionUIContext }) => {
		if (!ctx.hasUI || isLaneRelayUiContext(ctx.ui)) return; // root launcher only
		await registerWorkflowExecutionHostProvider().catch((err) =>
			console.error("[rpiv-core] failed to register workflow execution host:", err),
		);
	});
}

/**
 * Register the SDK execution-host provider with the rpiv-workflow `/startup`
 * seam. Invoked from the root-gated session_start hook above; degrades silently
 * when the sibling is absent (the missing-sibling banner + /rpiv-setup guide the user).
 */
export async function registerWorkflowExecutionHostProvider(): Promise<void> {
	try {
		// Thin `/startup` entry — keeps the loader/DSL/runner graph off startup.
		const { registerWorkflowExecutionHost } = await import("@juicesharp/rpiv-workflow/startup");
		registerWorkflowExecutionHost({
			createHost: createWorkflowExecution,
			resolveModel: ({ workflow, stage, skill }) =>
				toModelSelection(resolveStageModel(loadModelsConfig(), { workflow, stage, skill })),
			// Death-scene reader — re-open the just-failed session's persisted JSONL
			// and return its branch, narrowed to the workflow-owned BranchEntry shape
			// (the SDK's SessionEntry union carries private discriminators — the
			// `as unknown as` double-cast is duplicated by necessity, not a mirror:
			// this module sits on the entry graph, so sibling-import-graph.test.ts
			// forbids a value-import of `readBranch` from the peer
			// packages/rpiv-workflow/transcript.ts. That twin cast stays untouched —
			// peer package, out of write scope). Fail-soft: any open/read error ⇒ undefined.
			readSessionBranch: (file: string) => {
				try {
					return SessionManager.open(file).getBranch() as unknown as BranchEntry[] | undefined;
				} catch {
					return undefined;
				}
			},
		});
	} catch (err) {
		if (isModuleNotFound(err)) return; // sibling absent — /rpiv-setup guides the user
		throw err;
	}
}
