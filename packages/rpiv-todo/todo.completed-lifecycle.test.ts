import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { createMockCtx, createMockPi, createMockUI, makeCustomEntry } from "@juicesharp/rpiv-test-utils";
import { describe, expect, it, vi } from "vitest";
import registerTodo from "./index.ts";
import { commitState, getRenderState, setActiveRenderSession } from "./state/store.ts";
import { TodoOverlay } from "./todo-overlay.ts";

const theme = {
	fg: (_color: string, text: string) => text,
	strikethrough: (text: string) => text,
};

function mount(ui: ExtensionUIContext) {
	const setWidget = ui.setWidget as ReturnType<typeof vi.fn>;
	const factory = setWidget.mock.calls[0][1] as (
		tui: { requestRender: () => void },
		factoryTheme: typeof theme,
	) => { render: (width: number) => string[] };
	return factory({ requestRender: vi.fn() }, theme);
}

async function completedParent() {
	const { pi, captured } = createMockPi();
	registerTodo(pi);
	const parent = createMockCtx({ hasUI: true, sessionId: "parent" });
	const emit = async (name: string, ctx = parent) => {
		for (const handler of captured.events.get(name) ?? []) {
			await handler({} as never, ctx as never);
		}
	};
	await emit("session_start");
	const tool = captured.tools.get("todo")!;
	for (const params of [
		{ action: "create", subject: "finished parent task" },
		{ action: "update", id: 1, status: "completed" },
	]) {
		await tool.execute?.("tc", params as never, undefined as never, undefined as never, parent);
	}
	for (const handler of captured.events.get("tool_execution_end") ?? []) {
		await handler({ toolName: "todo", isError: false } as never, parent as never);
	}
	const widget = mount(parent.ui);
	expect(widget.render(100).join("\n")).toContain("finished parent task");
	return { emit, parent, widget };
}

describe("completed todo visibility", () => {
	it("hides displayed completions when the foreground session starts its next agent run", async () => {
		const { emit, widget } = await completedParent();
		await emit("agent_start");
		expect(widget.render(100)).toEqual([]);
	});

	it("does not let a child session's agent start hide foreground completions", async () => {
		const { emit, widget } = await completedParent();
		const child = createMockCtx({ hasUI: true, sessionId: "child" });
		await emit("agent_start", child);
		expect(widget.render(100).join("\n")).toContain("finished parent task");
		await emit("agent_start");
		expect(widget.render(100)).toEqual([]);
	});

	it("unregisters the panel when its last displayed completion is hidden", () => {
		setActiveRenderSession("parent");
		commitState("parent", {
			tasks: [{ id: 1, subject: "finished", status: "completed" }],
			nextId: 2,
		});
		const overlay = new TodoOverlay();
		const ui = createMockUI() as unknown as ExtensionUIContext;
		overlay.setUICtx(ui);
		overlay.update();
		mount(ui).render(100);
		overlay.hideCompletedTasksFromPreviousTurn();
		expect(overlay.isRegistered()).toBe(false);
		expect(ui.setWidget).toHaveBeenLastCalledWith("rpiv-todos", undefined);
	});

	it("hides replayed completed tasks after session reload without deleting history", async () => {
		const { pi, captured } = createMockPi();
		registerTodo(pi);
		setActiveRenderSession("parent");
		const tasks = [{ id: 1, subject: "finished", status: "completed" }];
		const ctx = createMockCtx({
			hasUI: true,
			sessionId: "parent",
			branch: [makeCustomEntry("rpiv-todo-state", { tasks, nextId: 2 })],
		});
		const emit = async (name: string) => {
			for (const handler of captured.events.get(name) ?? []) {
				await handler({} as never, ctx as never);
			}
		};

		await emit("session_start");

		expect(ctx.ui.setWidget).toHaveBeenLastCalledWith("rpiv-todos", undefined);
		expect(getRenderState().tasks).toEqual(tasks);
	});

	it.each(["session_compact", "session_tree"])(
		"hides replayed completions after %s while keeping unfinished tasks visible",
		async (eventName) => {
			const { pi, captured } = createMockPi();
			registerTodo(pi);
			setActiveRenderSession("parent");
			const beforeReplay = [
				{ id: 1, subject: "finished task", status: "pending" },
				{ id: 2, subject: "still working", status: "pending" },
			];
			const replayedTasks = [
				{ id: 1, subject: "finished task", status: "completed" },
				{ id: 2, subject: "still working", status: "pending" },
			];
			const branch = [makeCustomEntry("rpiv-todo-state", { tasks: beforeReplay, nextId: 3 })];
			const ctx = createMockCtx({ hasUI: true, sessionId: "parent", branch });
			const emit = async (name: string) => {
				for (const handler of captured.events.get(name) ?? []) {
					await handler({} as never, ctx as never);
				}
			};

			await emit("session_start");
			const widget = mount(ctx.ui);
			expect(widget.render(100).join("\n")).toContain("finished task");
			branch[0] = makeCustomEntry("rpiv-todo-state", { tasks: replayedTasks, nextId: 3 });
			await emit(eventName);

			const rendered = widget.render(100).join("\n");
			expect(rendered).not.toContain("finished task");
			expect(rendered).toContain("still working");
			expect(getRenderState().tasks).toEqual(replayedTasks);
		},
	);

	it("keeps unfinished tasks visible after hiding replayed completions", async () => {
		const { pi, captured } = createMockPi();
		registerTodo(pi);
		setActiveRenderSession("parent");
		const tasks = [
			{ id: 1, subject: "finished", status: "completed" },
			{ id: 2, subject: "still working", status: "pending" },
		];
		const ctx = createMockCtx({
			hasUI: true,
			sessionId: "parent",
			branch: [makeCustomEntry("rpiv-todo-state", { tasks, nextId: 3 })],
		});
		for (const handler of captured.events.get("session_start") ?? []) {
			await handler({} as never, ctx as never);
		}

		const rendered = mount(ctx.ui).render(100).join("\n");
		expect(rendered).toContain("still working");
		expect(rendered).not.toContain("finished");
		expect(getRenderState().tasks).toEqual(tasks);
	});

	it("does not hide a task completed while a replay overlay is loading", async () => {
		const { pi, captured } = createMockPi();
		let resolveOverlay: ((module: typeof import("./todo-overlay.ts")) => void) | undefined;
		const importOverlay = () =>
			new Promise<typeof import("./todo-overlay.ts")>((resolve) => {
				resolveOverlay = resolve;
			});
		registerTodo(pi, importOverlay);
		setActiveRenderSession("parent");
		const ctx = createMockCtx({
			hasUI: true,
			sessionId: "parent",
			branch: [
				makeCustomEntry("rpiv-todo-state", {
					tasks: [{ id: 1, subject: "completed during reload", status: "pending" }],
					nextId: 2,
				}),
			],
		});
		const emit = async (name: string, event: unknown = {}) => {
			for (const handler of captured.events.get(name) ?? []) {
				await handler(event as never, ctx as never);
			}
		};

		const sessionStart = emit("session_start");
		const tool = captured.tools.get("todo");
		expect(tool).toBeDefined();
		if (!tool) return;
		await tool.execute?.(
			"tc",
			{ action: "update", id: 1, status: "completed" } as never,
			undefined as never,
			undefined as never,
			ctx as never,
		);
		const toolRefresh = emit("tool_execution_end", { toolName: "todo", isError: false });
		expect(resolveOverlay).toBeTypeOf("function");
		if (!resolveOverlay) return;
		resolveOverlay(await import("./todo-overlay.ts"));
		await Promise.all([sessionStart, toolRefresh]);

		expect(mount(ctx.ui).render(100).join("\n")).toContain("completed during reload");
		expect(getRenderState().tasks[0]?.status).toBe("completed");
	});
});
