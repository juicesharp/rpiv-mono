/**
 * sdk-workflow-host tests — the relocated executor-port tripwire +
 * the behavioral contract of the detached host.
 *
 * The satisfaction assertion (`SdkWorkflowHost ⊨ WorkflowHostContext`) lives
 * HERE, not in rpiv-workflow: rpiv-workflow must not import rpiv-pi, so if the
 * executor port drifts, rpiv-pi's `check` fails on the `_executorOk` line.
 *
 * Behavior is verified against a partial mock of `@earendil-works/pi-coding-agent`
 * that stubs `createAgentSession` + `SessionManager` (everything else stays
 * real). The stub session records every call so we can assert the service
 * sourcing, the deferring-relay UI binding, the no-global-setModel model resolution, the
 * fresh-vs-reattach create/open + prompt split, abort/dispose, and distinct
 * concurrent session files.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import type { WorkflowHostContext } from "@juicesharp/rpiv-workflow";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ---------------------------------------------------------------------------
// SDK mock — stub only createAgentSession + SessionManager; spread the rest.
// ---------------------------------------------------------------------------

interface FakeSession {
	sessionId: string;
	sessionFile: string | undefined;
	isStreaming: boolean;
	messages: unknown[];
	// Present so a FakeSession structurally satisfies the registry's LaneSession
	// (the viewer's transcript source) — the host registers `session` verbatim.
	sessionManager: { getBranch: ReturnType<typeof vi.fn>; getCwd: ReturnType<typeof vi.fn> };
	getAllTools: ReturnType<typeof vi.fn>;
	getToolDefinition: ReturnType<typeof vi.fn>;
	getSessionStats: ReturnType<typeof vi.fn>;
	subscribe: ReturnType<typeof vi.fn>;
	prompt: ReturnType<typeof vi.fn>;
	sendUserMessage: ReturnType<typeof vi.fn>;
	bindExtensions: ReturnType<typeof vi.fn>;
	abort: ReturnType<typeof vi.fn>;
	dispose: ReturnType<typeof vi.fn>;
	hasExtensionHandlers: ReturnType<typeof vi.fn>;
	extensionRunner: { emit: ReturnType<typeof vi.fn> };
}

const sessions: FakeSession[] = [];
let nextSessionSeq = 0;
// Toggle for the (B) teardown tests: whether a child's runner reports a
// `session_shutdown` handler. Reset to true each test in beforeEach.
let shutdownHandlersPresent = true;
// The tool registry a fake child resolves — the harvest test seeds this so
// spawnChild can prove the shared def cache is populated. Reset in beforeEach.
let fakeToolDefs: Record<string, unknown> = {};

function makeFakeSession(): FakeSession {
	const seq = nextSessionSeq++;
	const s: FakeSession = {
		sessionId: `sid-${seq}`,
		sessionFile: `/run/sessions/sid-${seq}.jsonl`,
		isStreaming: false,
		messages: [],
		sessionManager: { getBranch: vi.fn(() => []), getCwd: vi.fn(() => "/work") },
		getAllTools: vi.fn(() => Object.keys(fakeToolDefs).map((name) => ({ name }))),
		getToolDefinition: vi.fn((name: string) => fakeToolDefs[name]),
		getSessionStats: vi.fn(() => ({
			tokens: { input: 1500, output: 800, cacheRead: 500, cacheWrite: 200, total: 3000 },
			cost: 0.05,
		})),
		subscribe: vi.fn(() => () => {}),
		prompt: vi.fn(async () => {}),
		sendUserMessage: vi.fn(async () => {}),
		bindExtensions: vi.fn(async () => {}),
		abort: vi.fn(async () => {}),
		dispose: vi.fn(() => {}),
		hasExtensionHandlers: vi.fn((_event: string) => shutdownHandlersPresent),
		extensionRunner: { emit: vi.fn(async () => ({})) },
	};
	sessions.push(s);
	return s;
}

const createAgentSessionMock = vi.fn(async (_opts: unknown) => ({ session: makeFakeSession() }));
const sessionManagerCreate = vi.fn((_cwd: string, _dir?: string) => ({ kind: "created" }));
const sessionManagerOpen = vi.fn((_file: string, _dir?: string) => ({ kind: "opened" }));
const sessionManagerForkFrom = vi.fn((_file: string, _cwd: string, _dir?: string) => ({ kind: "forked" }));

// Captures every DefaultResourceLoader the host builds for a child, so (A) tests
// can inspect the `extensionsOverride` wired into it. `reload()` is a no-op stub
// — no disk discovery in unit tests.
interface CapturedLoader {
	opts: Record<string, unknown>;
}
const resourceLoaders: CapturedLoader[] = [];
const resourceLoaderReload = vi.fn(async () => {});

vi.mock("@earendil-works/pi-coding-agent", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@earendil-works/pi-coding-agent")>();
	return {
		...actual,
		createAgentSession: (opts: unknown) => createAgentSessionMock(opts),
		SessionManager: {
			create: (cwd: string, dir?: string) => sessionManagerCreate(cwd, dir),
			open: (file: string, dir?: string) => sessionManagerOpen(file, dir),
			forkFrom: (file: string, cwd: string, dir?: string) => sessionManagerForkFrom(file, cwd, dir),
		},
		getAgentDir: () => "/agent",
		SettingsManager: { create: () => ({ kind: "settings" }) },
		DefaultResourceLoader: class {
			opts: Record<string, unknown>;
			reload = resourceLoaderReload;
			constructor(opts: Record<string, unknown>) {
				this.opts = opts;
				resourceLoaders.push(this as unknown as CapturedLoader);
			}
		},
	};
});

import { __resetLaneToolDefs, getCachedToolDef } from "./lane-tool-defs.ts";
import {
	__resetRunLaneRegistry,
	getLane,
	getUnit,
	type LaneSession,
	recordRun,
	retireRun,
	SINGLE_UNIT_KEY,
	setLaneProgress,
} from "./run-lane-registry.ts";
import {
	AMBIENT_OBSERVER_MANIFEST_FLAG,
	CHILD_AMBIENT_EXTENSION_DENYLIST,
	FanoutDepthExceededError,
	isAmbientChildExtension,
	MAX_FANOUT_DEPTH,
	readPiManifestFlag,
	SdkWorkflowHost,
	type SdkWorkflowHostDeps,
	UnresolvedModelError,
	withoutAmbientExtensions,
} from "./sdk-workflow-host.ts";
import { __resetSessionCaptureState, registerSessionCapture } from "./session-capture.ts";
import { getSubagentUsageForRun } from "./subagent-usage.ts";
import { createWorkflowExecution } from "./workflow-execution-host.ts";

// ---------------------------------------------------------------------------
// Compile-time executor-port tripwire. If the port drifts, this won't
// compile and rpiv-pi's `check` goes red here (not in rpiv-workflow).
// ---------------------------------------------------------------------------

type Satisfies<Concrete, Port> = Concrete extends Port ? true : false;
const _executorOk: Satisfies<SdkWorkflowHost, WorkflowHostContext> = true;
void _executorOk;

// ---------------------------------------------------------------------------
// Fixtures.
// ---------------------------------------------------------------------------

function makeDeps(overrides: Partial<SdkWorkflowHostDeps> = {}): {
	deps: SdkWorkflowHostDeps;
	uiCustom: ReturnType<typeof vi.fn>;
	uiNotify: ReturnType<typeof vi.fn>;
	find: ReturnType<typeof vi.fn>;
} {
	const uiCustom = vi.fn(async () => ({ answers: [], cancelled: false }));
	// The launcher uiContext — the replacement-proof raw object every toast
	// routes through (host + child relayUi, and the deferred-questionnaire badge).
	const uiNotify = vi.fn();
	const find = vi.fn((provider: string, modelId: string) => ({ provider, id: modelId, _fake: true }));

	const deps = {
		live: {
			hasUI: true,
			sessionManager: {
				getBranch: () => [],
				getSessionId: () => "live-session",
				getSessionFile: () => "/live/session.jsonl",
			},
		},
		modelRegistry: { find } as unknown as SdkWorkflowHostDeps["modelRegistry"],
		uiContext: { custom: uiCustom, notify: uiNotify } as unknown as SdkWorkflowHostDeps["uiContext"],
		cwd: "/work",
		runId: "run-abc",
		childSessionsDir: "/run/sessions",
		maxConcurrency: 4,
		...overrides,
	} as SdkWorkflowHostDeps;

	return { deps, uiCustom, uiNotify, find };
}

beforeEach(() => {
	sessions.length = 0;
	nextSessionSeq = 0;
	shutdownHandlersPresent = true;
	fakeToolDefs = {};
	resourceLoaders.length = 0;
	createAgentSessionMock.mockClear();
	sessionManagerCreate.mockClear();
	sessionManagerOpen.mockClear();
	sessionManagerForkFrom.mockClear();
	resourceLoaderReload.mockClear();
	__resetRunLaneRegistry();
	__resetLaneToolDefs();
});

afterEach(() => {
	vi.restoreAllMocks();
});

it("SdkWorkflowHost satisfies the executor port (compile-time assert above)", () => {
	expect(_executorOk).toBe(true);
});

describe("spawnChild — fresh child", () => {
	it("borrows only the model services (legacy host: modelRegistry), supplies a filtered resourceLoader, creates a run-scoped session", async () => {
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		await host.spawnChild({
			prompt: "/skill:blueprint x",
			withSession: async () => "ok",
		});

		expect(createAgentSessionMock).toHaveBeenCalledTimes(1);
		const passed = createAgentSessionMock.mock.calls[0][0] as Record<string, unknown>;
		// The fixture registry has no runtime slot (Pi ≤ 0.80.7) → passed through verbatim.
		expect(passed.modelRegistry).toBe(deps.modelRegistry);
		expect(passed).not.toHaveProperty("modelRuntime");
		expect(passed).not.toHaveProperty("authStorage");
		// (A) resourceLoader is now SUPPLIED (filtered + reloaded), not omitted.
		expect(passed.resourceLoader).toBeDefined();
		expect(resourceLoaders).toHaveLength(1);
		expect(resourceLoaderReload).toHaveBeenCalledTimes(1);
		expect(typeof resourceLoaders[0].opts.extensionsOverride).toBe("function");
		expect(passed.cwd).toBe("/work");
		expect(sessionManagerCreate).toHaveBeenCalledWith("/work", "/run/sessions");
		expect(sessionManagerOpen).not.toHaveBeenCalled();
	});

	it("shares the launcher's ModelRuntime on Pi ≥ 0.80.8 (where modelRegistry is ignored)", async () => {
		const runtime = { streamSimple: vi.fn() };
		const find = vi.fn();
		const { deps } = makeDeps({
			modelRegistry: { find, runtime } as unknown as SdkWorkflowHostDeps["modelRegistry"],
		});
		const host = new SdkWorkflowHost(deps);

		await host.spawnChild({ prompt: "p", withSession: async () => undefined });

		const passed = createAgentSessionMock.mock.calls[0][0] as Record<string, unknown>;
		expect(passed.modelRuntime).toBe(runtime);
		expect(passed).not.toHaveProperty("modelRegistry");
	});

	it("harvests the child's tool definitions into the shared disk-fallback cache", async () => {
		const todoDef = { name: "todo", renderCall: () => undefined };
		fakeToolDefs = { todo: todoDef };
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		expect(getCachedToolDef("todo")).toBeUndefined(); // nothing before the spawn
		await host.spawnChild({
			prompt: "/skill:blueprint x",
			withSession: async () => "ok",
		});

		// The def (renderers included) survives the child's teardown — the disk-jsonl
		// transcript fallback resolves it via lane-transcript-disk's RenderSource.
		expect(getCachedToolDef("todo")).toBe(todoDef);
	});

	it("sends the initial prompt exactly once and returns the withSession result", async () => {
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		const result = await host.spawnChild({
			prompt: "/skill:blueprint x",
			withSession: async (child) => {
				expect(child.cwd).toBe("/work");
				return 42;
			},
		});

		expect(result).toBe(42);
		expect(sessions).toHaveLength(1);
		expect(sessions[0].prompt).toHaveBeenCalledTimes(1);
		expect(sessions[0].prompt).toHaveBeenCalledWith("/skill:blueprint x");
	});

	it("disposes the child session in finally even when withSession throws", async () => {
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		await expect(
			host.spawnChild({
				prompt: "p",
				withSession: async () => {
					throw new Error("boom");
				},
			}),
		).rejects.toThrow("boom");

		expect(sessions[0].dispose).toHaveBeenCalledTimes(1);
	});
});

describe("spawnChild — subagent token capture (per-child eventBus)", () => {
	/** The captured `DefaultResourceLoader` opts carry the REAL bus the host created
	 *  (`createEventBus` comes through `...actual` in the module mock), so tests can
	 *  emit on it exactly as a child's pi-subagents instance would. */
	type CapturedBus = {
		on: (channel: string, handler: (data: unknown) => void) => () => void;
		emit: (channel: string, data: unknown) => void;
	};
	const capturedBus = (i = 0): CapturedBus => resourceLoaders[i].opts.eventBus as CapturedBus;

	it("threads a fresh host-created eventBus into each child's resource loader (per-child isolation)", async () => {
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		await host.spawnChild({ prompt: "p", withSession: async () => "ok" });
		await host.spawnChild({ prompt: "p", withSession: async () => "ok" });

		expect(resourceLoaders).toHaveLength(2);
		expect(typeof capturedBus(0).on).toBe("function");
		expect(typeof capturedBus(0).emit).toBe("function");
		// A FRESH bus per child — sharing one would cross-talk pi-subagents' RPC
		// between concurrent children (the design's rejected alternative).
		expect(capturedBus(0)).not.toBe(capturedBus(1));
	});

	it("records subagents:completed AND subagents:failed tokens against the run + current stage", async () => {
		recordRun("run-abc", "ship");
		setLaneProgress("run-abc", { stageName: "research", phase: "running" });
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		await host.spawnChild({
			prompt: "p",
			withSession: async () => {
				// Emit while the child is live — as pi-subagents does on its `pi.events`.
				capturedBus().emit("subagents:completed", { tokens: { input: 100, output: 40, total: 140 } });
				// A failed (error/stopped/aborted) agent's spend still counts — same payload shape.
				capturedBus().emit("subagents:failed", { tokens: { input: 60, output: 10, total: 70 } });
				return "ok";
			},
		});

		const usage = getSubagentUsageForRun("run-abc");
		expect(usage?.input).toBe(160); // 100 (completed) + 60 (failed)
		expect(usage?.output).toBe(50); // 40 + 10
		expect(usage?.cacheRead).toBe(0); // forced 0 (pi-subagents issue #38)
	});

	it("stops recording after the child tears down (both listeners disposed in finally)", async () => {
		recordRun("run-abc", "ship");
		setLaneProgress("run-abc", { stageName: "research", phase: "running" });
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		await host.spawnChild({
			prompt: "p",
			withSession: async () => {
				capturedBus().emit("subagents:completed", { tokens: { input: 100, output: 0, total: 100 } });
				return "ok";
			},
		});

		// The child's finally ran — late emits on its (captured) bus must be inert on BOTH channels.
		capturedBus().emit("subagents:completed", { tokens: { input: 999, output: 999, total: 1998 } });
		capturedBus().emit("subagents:failed", { tokens: { input: 999, output: 999, total: 1998 } });
		expect(getSubagentUsageForRun("run-abc")?.input).toBe(100); // unchanged
	});
});

describe("spawnChild — UI binding (deferring relay)", () => {
	it("binds the DEFERRING relay (its custom enqueues, does not hit the real ctx) and the child inherits hasUI from the live ctx", async () => {
		// Record the run so the relay's custom can enqueue into a live lane.
		recordRun("run-abc", "ship");
		const { deps, uiCustom, uiNotify } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		let childHasUI: boolean | undefined;
		await host.spawnChild({
			prompt: "p",
			withSession: async (child) => {
				childHasUI = child.hasUI;
			},
		});

		expect(childHasUI).toBe(true); // inherits live.hasUI (true in makeDeps)
		const boundArg = sessions[0].bindExtensions.mock.calls[0][0] as { uiContext?: ExtensionUIContext };
		// A relay, NOT the raw uiContext — it forwards everything but `custom`.
		expect(boundArg.uiContext).toBeDefined();
		expect(boundArg.uiContext).not.toBe(deps.uiContext);

		// Its `custom` DEFERS: calling it enqueues the questionnaire into the lane and
		// returns a pending promise — it must NOT reach the real ctx.ui.custom.
		const factory = (() => ({})) as never;
		void boundArg.uiContext?.custom(factory, undefined as never);
		// A non-fan-out single stage has no unitIndex → it lands on the reserved single-unit slot.
		expect(getUnit("run-abc", SINGLE_UNIT_KEY)?.pendingInput).toHaveLength(1);
		expect(getUnit("run-abc", SINGLE_UNIT_KEY)?.pendingInput[0].factory).toBe(factory);
		expect(uiCustom).not.toHaveBeenCalled();
		// Deferring is silent at root: the enqueue notifies the registry (the always-on
		// dock surfaces ⚑), so the relay fires NO redundant chat toast.
		expect(uiNotify).not.toHaveBeenCalled();
	});

	it("still binds the relay but reports hasUI:false under a headless launcher (live.hasUI:false) so UI tools degrade", async () => {
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost({ ...deps, live: { ...deps.live, hasUI: false } });

		let childHasUI: boolean | undefined;
		await host.spawnChild({
			prompt: "p",
			withSession: async (child) => {
				childHasUI = child.hasUI;
			},
		});

		// The relay is bound unconditionally, but hasUI follows the live ctx — a headless
		// launcher yields hasUI:false, so ask_user_question degrades instead of parking
		// on a dock nobody can answer.
		const boundArg = sessions[0].bindExtensions.mock.calls[0][0] as { uiContext?: ExtensionUIContext };
		expect(boundArg.uiContext).toBeDefined();
		expect(childHasUI).toBe(false);
	});
});

describe("spawnChild — model resolution (no global pi.setModel)", () => {
	it("resolves the per-unit model key through the borrowed registry and passes the Model", async () => {
		const { deps, find } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		await host.spawnChild({
			prompt: "p",
			model: { model: "anthropic/claude-opus-4-8", thinking: "high" },
			withSession: async () => undefined,
		});

		expect(find).toHaveBeenCalledWith("anthropic", "claude-opus-4-8");
		const passed = createAgentSessionMock.mock.calls[0][0] as Record<string, unknown>;
		expect(passed.model).toEqual({ provider: "anthropic", id: "claude-opus-4-8", _fake: true });
		expect(passed.thinkingLevel).toBe("high");
	});

	it("passes undefined model when no override is given", async () => {
		const { deps, find } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		await host.spawnChild({ prompt: "p", withSession: async () => undefined });

		expect(find).not.toHaveBeenCalled();
		const passed = createAgentSessionMock.mock.calls[0][0] as Record<string, unknown>;
		expect(passed.model).toBeUndefined();
	});

	it("rejects an unknown explicit model with a typed UnresolvedModelError — no child session, no silent default", async () => {
		const { deps, find } = makeDeps();
		find.mockReturnValue(undefined);
		const host = new SdkWorkflowHost(deps);
		const withSession = vi.fn(async () => undefined);

		const err = await host
			.spawnChild({ prompt: "p", model: { model: "anthropic/does-not-exist" }, withSession })
			.then(
				() => undefined,
				(e) => e,
			);

		expect(err).toBeInstanceOf(UnresolvedModelError);
		expect(err).toMatchObject({ key: "anthropic/does-not-exist" });
		expect((err as Error).message).toMatch(/"anthropic\/does-not-exist" is not available/);
		expect(find).toHaveBeenCalledWith("anthropic", "does-not-exist");
		expect(createAgentSessionMock).not.toHaveBeenCalled();
		expect(resourceLoaders).toHaveLength(0);
		expect(withSession).not.toHaveBeenCalled();
	});

	it("rejects a malformed explicit model key without consulting the registry", async () => {
		const { deps, find } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		await expect(
			host.spawnChild({ prompt: "p", model: { model: "no-provider" }, withSession: async () => undefined }),
		).rejects.toBeInstanceOf(UnresolvedModelError);
		expect(find).not.toHaveBeenCalled();
		expect(createAgentSessionMock).not.toHaveBeenCalled();
	});

	it("applies a thinking-only override without a model key (host default model)", async () => {
		const { deps, find } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		await host.spawnChild({ prompt: "p", model: { thinking: "low" }, withSession: async () => undefined });

		expect(find).not.toHaveBeenCalled();
		const passed = createAgentSessionMock.mock.calls[0][0] as Record<string, unknown>;
		expect(passed.model).toBeUndefined();
		expect(passed.thinkingLevel).toBe("low");
	});

	it("falls back to launcher defaults per field and rejects unknown explicit models", async () => {
		const launcherModel = { provider: "openai", id: "gpt-5.4", _fake: true };
		const { deps, find } = makeDeps();
		const host = new SdkWorkflowHost({ ...deps, defaultModel: launcherModel as never, defaultThinkingLevel: "high" });
		const noop = async () => undefined;
		await host.spawnChild({ prompt: "p0", withSession: noop });
		expect(find).not.toHaveBeenCalled();
		expect(createAgentSessionMock.mock.calls[0][0]).toMatchObject({ model: launcherModel, thinkingLevel: "high" });
		await host.spawnChild({ prompt: "p1", model: { thinking: "low" }, withSession: noop });
		expect(createAgentSessionMock.mock.calls[1][0]).toMatchObject({ model: launcherModel, thinkingLevel: "low" });
		await host.spawnChild({ prompt: "p2", model: { model: "anthropic/claude-opus-4-8" }, withSession: noop });
		expect(createAgentSessionMock.mock.calls[2][0]).toMatchObject({
			model: { provider: "anthropic", id: "claude-opus-4-8", _fake: true },
			thinkingLevel: "high",
		});
		find.mockReturnValueOnce(undefined);
		await expect(
			host.spawnChild({ prompt: "p3", model: { model: "anthropic/missing" }, withSession: noop }),
		).rejects.toBeInstanceOf(UnresolvedModelError);
		expect(createAgentSessionMock).toHaveBeenCalledTimes(3);
	});
	it("skips launcher defaults on reattach and fork while keeping explicit models.json overrides", async () => {
		const launcherModel = { provider: "openai", id: "gpt-5.4", _fake: true };
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost({ ...deps, defaultModel: launcherModel as never, defaultThinkingLevel: "high" });
		const noop = async () => undefined;
		const prior = { sessionFile: "/run/sessions/prior.jsonl" };
		await host.spawnChild({ prompt: "x", reattach: prior, withSession: noop });
		expect(createAgentSessionMock.mock.calls[0][0]).toMatchObject({ model: undefined, thinkingLevel: undefined });
		await host.spawnChild({ prompt: "x", fork: prior, withSession: noop });
		expect(createAgentSessionMock.mock.calls[1][0]).toMatchObject({ model: undefined, thinkingLevel: undefined });
		await host.spawnChild({
			prompt: "x",
			reattach: prior,
			model: { model: "anthropic/claude-opus-4-8", thinking: "low" },
			withSession: noop,
		});
		expect(createAgentSessionMock.mock.calls[2][0]).toMatchObject({
			model: { provider: "anthropic", id: "claude-opus-4-8", _fake: true },
			thinkingLevel: "low",
		});
		await host.spawnChild({ prompt: "x", fork: prior, model: { thinking: "low" }, withSession: noop });
		expect(createAgentSessionMock.mock.calls[3][0]).toMatchObject({ model: undefined, thinkingLevel: "low" });
	});
	it("createWorkflowExecution snapshots launcher model/thinking once and ignores mid-run changes", async () => {
		__resetSessionCaptureState();
		const { deps } = makeDeps();
		let onStart: ((ev: unknown, ctx: unknown) => unknown) | undefined;
		registerSessionCapture({
			on: (_e: string, h: (ev: unknown, ctx: unknown) => unknown) => {
				onStart = h;
			},
		} as never);
		await onStart?.({}, { modelRegistry: deps.modelRegistry, ui: deps.uiContext });
		const modelA = { provider: "openai", id: "gpt-5.4", _fake: true };
		const modelB = { provider: "anthropic", id: "claude-sonnet-4", _fake: true };
		const observer = {
			cwd: "/work",
			hasUI: false,
			ui: { notify: vi.fn() },
			sessionManager: deps.live.sessionManager,
			waitForIdle: async () => {},
			model: modelA,
			thinkingLevel: "high",
		} as unknown as WorkflowHostContext & { model: unknown; thinkingLevel: string };
		const exec = createWorkflowExecution(observer, { runId: "run-snap", childSessionsDir: "/run/sessions" });
		observer.model = modelB;
		observer.thinkingLevel = "low";
		await exec.host.spawnChild({ prompt: "stage-1", withSession: async () => undefined });
		expect(createAgentSessionMock.mock.calls[0][0]).toMatchObject({ model: modelA, thinkingLevel: "high" });
		exec.dispose?.();
	});
});

describe("spawnChild — reattach", () => {
	it("opens the persisted session and does NOT replay prompt", async () => {
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		await host.spawnChild({
			prompt: "should-not-be-sent",
			reattach: { sessionFile: "/run/sessions/prior.jsonl" },
			withSession: async () => undefined,
		});

		expect(sessionManagerOpen).toHaveBeenCalledWith("/run/sessions/prior.jsonl", "/run/sessions");
		expect(sessionManagerCreate).not.toHaveBeenCalled();
		expect(sessions[0].prompt).not.toHaveBeenCalled();
	});
});

describe("spawnChild — abort", () => {
	it("calls session.abort() on the in-flight child when the signal fires", async () => {
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);
		const ac = new AbortController();

		await host.spawnChild({
			prompt: "p",
			signal: ac.signal,
			withSession: async () => {
				ac.abort();
			},
		});

		expect(sessions[0].abort).toHaveBeenCalledTimes(1);
		// the listener is removed in finally — disposing leaves no dangling handler
		expect(sessions[0].dispose).toHaveBeenCalledTimes(1);
	});
});

describe("concurrency + observer relay", () => {
	it("two concurrent background spawns write distinct session files", async () => {
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		const [a, b] = await Promise.all([
			host.spawnChild({
				prompt: "a",
				withSession: async (c) => c.sessionManager.getSessionFile(),
			}),
			host.spawnChild({
				prompt: "b",
				withSession: async (c) => c.sessionManager.getSessionFile(),
			}),
		]);

		expect(a).toBeDefined();
		expect(b).toBeDefined();
		expect(a).not.toBe(b);
		expect(createAgentSessionMock).toHaveBeenCalledTimes(2);
	});

	it("the host delegates sessionManager reads to the live observer (never swaps it)", () => {
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);
		expect(host.sessionManager).toBe(deps.live.sessionManager);
		expect(host.cwd).toBe("/work");
		expect(host.hasUI).toBe(true);
		expect(host.maxConcurrency).toBe(4);
	});

	it("ui notifies through the session_start-captured uiContext — the replacement-proof channel", () => {
		const { deps, uiNotify } = makeDeps();
		const host = new SdkWorkflowHost(deps);
		host.ui.notify("hello", "warning");
		expect(uiNotify).toHaveBeenCalledWith("hello", "warning");
	});

	// Regression: the stale-ctx uncaughtException. Every `live` member is a pi
	// getter that throws once the launcher session is replaced mid-run; a
	// floated run's progress/completion toast must not read one. Simulate a
	// post-replacement launcher whose every getter throws stale — notify must
	// still land on the captured uiContext.
	it("toasts survive launcher session replacement (stale live ctx)", () => {
		const { deps, uiNotify } = makeDeps();
		const stale = () => {
			throw new Error("This extension ctx is stale after session replacement or reload.");
		};
		const staleLive = {} as SdkWorkflowHostDeps["live"];
		Object.defineProperty(staleLive, "hasUI", { get: stale });
		Object.defineProperty(staleLive, "sessionManager", { get: stale });
		const host = new SdkWorkflowHost(deps);
		// Replacement happens AFTER construction — swap live's getters to stale.
		Object.assign(deps, { live: staleLive });
		host.ui.notify("run complete", "info");
		expect(uiNotify).toHaveBeenCalledWith("run complete", "info");
	});
});

// ---------------------------------------------------------------------------
// (A) Children must NOT load launcher-only ambient observer extensions. This is
// the regression guard for the rpiv-warp stale-ctx crash: warp arms a 300ms
// idle timer on agent_end; loading it into a child and then disposing the child
// orphaned that timer, which fired against the invalidated runner reading
// ctx.cwd → uncaughtException.
// ---------------------------------------------------------------------------

describe("child extension filtering (A)", () => {
	const ext = (path: string) => ({ path, resolvedPath: path });

	it("denylists rpiv-warp by path; tool/skill extensions pass", () => {
		expect(CHILD_AMBIENT_EXTENSION_DENYLIST).toContain("rpiv-warp");
		expect(isAmbientChildExtension(ext("/repo/packages/rpiv-warp/index.ts"))).toBe(true);
		expect(isAmbientChildExtension(ext("/x/node_modules/@juicesharp/rpiv-warp/index.ts"))).toBe(true);
		expect(isAmbientChildExtension(ext("/repo/packages/rpiv-ask-user-question/index.ts"))).toBe(false);
		expect(isAmbientChildExtension(ext("/repo/packages/rpiv-web-tools/index.ts"))).toBe(false);
	});

	it("withoutAmbientExtensions drops warp, keeps the rest, and preserves the shared runtime/errors", () => {
		const base = {
			extensions: [ext("/p/rpiv-warp/index.ts"), ext("/p/rpiv-web-tools/index.ts"), ext("/p/rpiv-todo/index.ts")],
			errors: [{ path: "x", error: "e" }],
			runtime: { sentinel: true },
		} as unknown as Parameters<typeof withoutAmbientExtensions>[0];

		const filtered = withoutAmbientExtensions(base);

		expect((filtered.extensions as Array<{ path: string }>).map((e) => e.path)).toEqual([
			"/p/rpiv-web-tools/index.ts",
			"/p/rpiv-todo/index.ts",
		]);
		// non-extension fields pass through by reference (shared runtime must NOT be cloned).
		expect(filtered.runtime).toBe(base.runtime);
		expect(filtered.errors).toBe(base.errors);
	});

	it("the loader spawnChild builds wires withoutAmbientExtensions as its extensionsOverride", async () => {
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);
		await host.spawnChild({ prompt: "p", withSession: async () => undefined });

		const override = resourceLoaders[0].opts.extensionsOverride as (b: unknown) => {
			extensions: Array<{ path: string }>;
		};
		const out = override({
			extensions: [
				{ path: "rpiv-warp/i.ts", resolvedPath: "rpiv-warp/i.ts" },
				{ path: "rpiv-todo/i.ts", resolvedPath: "rpiv-todo/i.ts" },
			],
			errors: [],
			runtime: {},
		});
		expect(out.extensions.map((e) => e.path)).toEqual(["rpiv-todo/i.ts"]);
	});
});

// ---------------------------------------------------------------------------
// (B) Child teardown emits session_shutdown BEFORE dispose, so extension cleanup
// (timer cancellation, terminal restore) runs while the runner is still live.
// dispose() alone only invalidates the runner — it never fires session_shutdown.
// ---------------------------------------------------------------------------

describe("child teardown (B) — session_shutdown before dispose", () => {
	it("emits session_shutdown then disposes (cleanup precedes runner invalidation)", async () => {
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		await host.spawnChild({ prompt: "p", withSession: async () => undefined });

		const s = sessions[0];
		expect(s.hasExtensionHandlers).toHaveBeenCalledWith("session_shutdown");
		expect(s.extensionRunner.emit).toHaveBeenCalledWith({ type: "session_shutdown", reason: "quit" });
		expect(s.dispose).toHaveBeenCalledTimes(1);
		const emitOrder = s.extensionRunner.emit.mock.invocationCallOrder[0];
		const disposeOrder = s.dispose.mock.invocationCallOrder[0];
		expect(emitOrder).toBeLessThan(disposeOrder);
	});

	it("still emits shutdown then disposes when withSession throws", async () => {
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		await expect(
			host.spawnChild({
				prompt: "p",
				withSession: async () => {
					throw new Error("boom");
				},
			}),
		).rejects.toThrow("boom");

		const s = sessions[0];
		expect(s.extensionRunner.emit).toHaveBeenCalledWith({ type: "session_shutdown", reason: "quit" });
		expect(s.dispose).toHaveBeenCalledTimes(1);
	});

	it("skips the emit when no session_shutdown handlers exist, but still disposes", async () => {
		shutdownHandlersPresent = false;
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		await host.spawnChild({ prompt: "p", withSession: async () => undefined });

		const s = sessions[0];
		expect(s.hasExtensionHandlers).toHaveBeenCalledWith("session_shutdown");
		expect(s.extensionRunner.emit).not.toHaveBeenCalled();
		expect(s.dispose).toHaveBeenCalledTimes(1);
	});

	it("disposes even if a session_shutdown handler throws (best-effort teardown)", async () => {
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		await host.spawnChild({
			prompt: "p",
			withSession: async (_child) => {
				sessions[0].extensionRunner.emit.mockRejectedValueOnce(new Error("handler blew up"));
			},
		});

		// the rejected shutdown emit is swallowed; dispose still runs.
		expect(sessions[0].dispose).toHaveBeenCalledTimes(1);
	});
});

// ---------------------------------------------------------------------------
// Nested fan-out is depth-bounded. A child carries the full executor
// surface, so a skill in a child could recurse fanout → spawnChild forever; the
// guard caps it and rejects BEFORE a child session is created.
// ---------------------------------------------------------------------------

describe("spawnChild — nested fan-out depth guard", () => {
	it("allows nesting up to MAX_FANOUT_DEPTH", async () => {
		expect(MAX_FANOUT_DEPTH).toBe(2);
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		// depth 0 → 1 → 2 (== cap), all succeed
		const result = await host.spawnChild({
			prompt: "p",
			withSession: (c1) =>
				c1.spawnChild({
					prompt: "p",
					withSession: (c2) => c2.spawnChild({ prompt: "p", withSession: async () => "deep-ok" }),
				}),
		});

		expect(result).toBe("deep-ok");
		expect(createAgentSessionMock).toHaveBeenCalledTimes(3); // one per allowed level
	});

	it("rejects beyond MAX_FANOUT_DEPTH with a typed FanoutDepthExceededError, no over-deep child session", async () => {
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		// Capture the rejection ONCE (a second spawn would double the session count).
		const err = await host
			.spawnChild({
				prompt: "p",
				withSession: (c1) =>
					c1.spawnChild({
						prompt: "p",
						withSession: (c2) =>
							c2.spawnChild({
								prompt: "p",
								withSession: (c3) => c3.spawnChild({ prompt: "p", withSession: async () => "too-deep" }),
							}),
					}),
			})
			.then(
				() => undefined,
				(e) => e,
			);

		// Typed (not a bare Error) so a catcher distinguishes a host POLICY violation
		// from an unexpected worker bug; carries the offending depth + cap.
		expect(err).toBeInstanceOf(FanoutDepthExceededError);
		expect(err).toMatchObject({ depth: 3, max: MAX_FANOUT_DEPTH });
		expect((err as Error).message).toMatch(/nested fan-out depth/i);

		// depths 0,1,2 created sessions (3); depth 3 threw before createAgentSession.
		expect(createAgentSessionMock).toHaveBeenCalledTimes(3);
	});
});

// ---------------------------------------------------------------------------
// Self-declared ambient-observer manifest marker. A sibling opts itself
// out of child loading via `pi.ambientObserver:true` in its package.json, read
// pre-factory from resolvedPath. The name denylist is a transitional backstop.
// ---------------------------------------------------------------------------

describe("ambient-observer manifest marker", () => {
	let tmp: string;
	afterEach(() => {
		if (tmp) rmSync(tmp, { recursive: true, force: true });
	});

	it("readPiManifestFlag reads pi.<flag> from the nearest package.json (fail-soft otherwise)", () => {
		tmp = mkdtempSync(join(tmpdir(), "rpiv-marker-"));
		writeFileSync(join(tmp, "package.json"), JSON.stringify({ name: "x", pi: { ambientObserver: true } }));
		expect(readPiManifestFlag(join(tmp, "nested", "index.ts"), AMBIENT_OBSERVER_MANIFEST_FLAG)).toBe(true);
		// A path with no resolvable manifest fails soft.
		expect(readPiManifestFlag("/nonexistent/deep/index.ts", AMBIENT_OBSERVER_MANIFEST_FLAG)).toBe(false);
		expect(readPiManifestFlag("", AMBIENT_OBSERVER_MANIFEST_FLAG)).toBe(false);
	});

	it("isAmbientChildExtension honors the marker regardless of package name", () => {
		tmp = mkdtempSync(join(tmpdir(), "rpiv-marker-"));
		writeFileSync(
			join(tmp, "package.json"),
			JSON.stringify({ name: "rpiv-totally-fine", pi: { ambientObserver: true } }),
		);
		const resolvedPath = join(tmp, "index.ts");
		// Marked → filtered, even though the name is NOT on the denylist.
		expect(isAmbientChildExtension({ path: resolvedPath, resolvedPath })).toBe(true);
	});

	it("falls back to the name denylist for a marker-less extension", () => {
		// Synthetic paths resolve no real package.json → marker false → denylist decides.
		expect(
			isAmbientChildExtension({
				path: "/repo/packages/rpiv-warp/index.ts",
				resolvedPath: "/repo/packages/rpiv-warp/index.ts",
			}),
		).toBe(true);
		expect(
			isAmbientChildExtension({
				path: "/repo/packages/rpiv-todo/index.ts",
				resolvedPath: "/repo/packages/rpiv-todo/index.ts",
			}),
		).toBe(false);
	});

	it("the real rpiv-warp package.json declares the ambientObserver marker", () => {
		const warpPkg = fileURLToPath(new URL("../../../rpiv-warp/package.json", import.meta.url));
		const pkg = JSON.parse(readFileSync(warpPkg, "utf8")) as { pi?: { ambientObserver?: boolean } };
		expect(pkg.pi?.ambientObserver).toBe(true);
		// And rpiv-pi's own package (the launcher) is NOT marked.
		const selfPkg = fileURLToPath(new URL("../../package.json", import.meta.url));
		const self = JSON.parse(readFileSync(selfPkg, "utf8")) as { pi?: { ambientObserver?: boolean } };
		expect(self.pi?.ambientObserver ?? false).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// Retain the run's currently-live child as the viewer's transcript
// source: set-on-spawn / clear-on-teardown, plus the fanout ownership
// guard (a sibling's teardown must not clobber a later-spawned sibling).
// ---------------------------------------------------------------------------

describe("spawnChild — lane current-session retention", () => {
	it("points the lane at the live child during the stage and clears it on teardown", async () => {
		recordRun("run-abc", "ship");
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		let liveDuringStage: LaneSession | undefined;
		await host.spawnChild({
			prompt: "p",
			withSession: async () => {
				liveDuringStage = getUnit("run-abc", SINGLE_UNIT_KEY)?.currentSession;
			},
		});

		// The unit exposed a STREAMING VIEW over the live child — same session identity, now
		// carrying the getStreamingMessage accessor; after the finally it's cleared.
		expect(liveDuringStage?.sessionId).toBe(sessions[0].sessionId);
		expect(typeof liveDuringStage?.getStreamingMessage).toBe("function");
		expect(getUnit("run-abc", SINGLE_UNIT_KEY)?.currentSession).toBeUndefined();
	});

	it("each unit owns its own key — a sibling's teardown never clobbers another unit's currentSession", async () => {
		recordRun("run-abc", "ship");
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		// Two concurrent fan-out units at declared indices 0 and 1. Each publishes under
		// its OWN registry key, so there is no shared slot for a teardown to clobber.
		// Sequence them deterministically: unit 0 created first (sessions[0]), then unit 1
		// (sessions[1]); unit 0 tears down while unit 1 is still live.
		let aReached!: () => void;
		const aReachedP = new Promise<void>((r) => (aReached = r));
		let releaseA!: () => void;
		const aMayReturn = new Promise<void>((r) => (releaseA = r));
		let bReached!: () => void;
		const bReachedP = new Promise<void>((r) => (bReached = r));
		let releaseB!: () => void;
		const bMayReturn = new Promise<void>((r) => (releaseB = r));

		const aP = host.spawnChild({
			prompt: "a",
			unitIndex: 0,
			withSession: async () => {
				aReached();
				await aMayReturn;
			},
		});
		await aReachedP; // unit 0 created → sessions[0]

		const bP = host.spawnChild({
			prompt: "b",
			unitIndex: 1,
			withSession: async () => {
				bReached();
				await bMayReturn;
			},
		});
		await bReachedP; // unit 1 created → sessions[1]

		// Both live concurrently, each pinned to its OWN key — no last-wins collapse.
		expect(getUnit("run-abc", 0)?.currentSession?.sessionId).toBe(sessions[0].sessionId);
		expect(getUnit("run-abc", 1)?.currentSession?.sessionId).toBe(sessions[1].sessionId);

		// Unit 0 tears down while unit 1 is still live — only its own key clears; unit 1 intact.
		releaseA();
		await aP;
		expect(getUnit("run-abc", 0)?.currentSession).toBeUndefined();
		expect(getUnit("run-abc", 1)?.currentSession?.sessionId).toBe(sessions[1].sessionId);

		// Unit 1 tears down → its own key clears.
		releaseB();
		await bP;
		expect(getUnit("run-abc", 1)?.currentSession).toBeUndefined();
	});

	// setCurrentSession may fire before the run is recorded (createWorkflowExecution
	// records the lane asynchronously after spawnChild begins) — it must stay a no-op
	// rather than throwing on an unrecorded lane.
	it("setCurrentSession before the run is recorded is a no-op", async () => {
		// deps.runId ("run-abc") is intentionally NOT recorded.
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		await expect(host.spawnChild({ prompt: "p", withSession: async () => "ok" })).resolves.toBe("ok");

		// No lane was created as a side effect; setCurrentSession silently ignored it.
		expect(getLane("run-abc")).toBeUndefined();
	});
});

// ---------------------------------------------------------------------------
// The transcript snapshot must be captured WHILE the child session is
// alive — in the per-stage finally, before currentSession is dropped + the session
// disposed — so the runner's later onWorkflowEnd → retireRun (which sees no live
// session) keeps a viewable transcript instead of snapshotting undefined.
// ---------------------------------------------------------------------------

describe("spawnChild — final snapshot + session file", () => {
	const branch = [{ type: "message", message: { role: "assistant", content: [{ type: "text", text: "DONE" }] } }];

	it("captures finalBranch before teardown; a post-teardown retire preserves it", async () => {
		recordRun("run-abc", "ship");
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		await host.spawnChild({
			prompt: "p",
			withSession: async () => {
				// The child's branch is non-empty by the time the stage finishes.
				sessions[0].sessionManager.getBranch.mockReturnValue(branch);
			},
		});

		// The finally cleared the live session but captured the snapshot first (per unit).
		const unit = getUnit("run-abc", SINGLE_UNIT_KEY);
		expect(unit?.currentSession).toBeUndefined();
		expect(unit?.finalBranch).toEqual(branch);
		expect(unit?.finalCwd).toBe("/work");

		// The runner's terminal onWorkflowEnd fires AFTER teardown, with no live session —
		// it must NOT clobber the captured snapshot (the original bug).
		retireRun("run-abc", "completed");
		expect(getUnit("run-abc", SINGLE_UNIT_KEY)?.finalBranch).toEqual(branch);
	});

	it("records lastSessionFile from the child's sessionFile (durable disk-fallback seed)", async () => {
		recordRun("run-abc", "ship");
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		await host.spawnChild({ prompt: "p", withSession: async () => undefined });

		expect(getUnit("run-abc", SINGLE_UNIT_KEY)?.lastSessionFile).toBe(sessions[0].sessionFile);
	});

	it("each unit seeds its own lastSessionFile from its own child (no shared slot)", async () => {
		recordRun("run-abc", "ship");
		const { deps } = makeDeps();
		const host = new SdkWorkflowHost(deps);

		// Same deterministic two-unit sequencing as the currentSession per-key test:
		// unit 0 created first (sessions[0]), then unit 1 (sessions[1]).
		let aReached!: () => void;
		const aReachedP = new Promise<void>((r) => (aReached = r));
		let releaseA!: () => void;
		const aMayReturn = new Promise<void>((r) => (releaseA = r));
		let bReached!: () => void;
		const bReachedP = new Promise<void>((r) => (bReached = r));
		let releaseB!: () => void;
		const bMayReturn = new Promise<void>((r) => (releaseB = r));

		const aP = host.spawnChild({
			prompt: "a",
			unitIndex: 0,
			withSession: async () => {
				aReached();
				await aMayReturn;
			},
		});
		await aReachedP; // unit 0 created → sessions[0]

		const bP = host.spawnChild({
			prompt: "b",
			unitIndex: 1,
			withSession: async () => {
				bReached();
				await bMayReturn;
			},
		});
		await bReachedP; // unit 1 created → sessions[1]

		// Unit 0 tears down → seeds ONLY its own key, from its own child's file.
		// Unit 1 is still live, so its key carries no seed yet.
		releaseA();
		await aP;
		expect(getUnit("run-abc", 0)?.lastSessionFile).toBe(sessions[0].sessionFile);
		expect(getUnit("run-abc", 1)?.lastSessionFile).toBeUndefined();

		// Unit 1 tears down → seeds its own key from its own file, coherent with the
		// finalBranch snapshot captured in the same per-unit finally.
		releaseB();
		await bP;
		expect(getUnit("run-abc", 1)?.lastSessionFile).toBe(sessions[1].sessionFile);
	});
});
