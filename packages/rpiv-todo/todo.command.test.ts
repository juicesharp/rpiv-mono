import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createMockCommandCtx, createMockCtx, createMockPi, makeCustomEntry } from "@juicesharp/rpiv-test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { replayFromBranch } from "./state/replay.ts";
import { __resetState, registerTodosCommand, registerTodoTool, TOOL_NAME } from "./todo.ts";
import { STATE_ENTRY_TYPE } from "./tool/types.ts";

function setup() {
	__resetState();
	const onStateChanged = vi.fn(async () => {});
	const { pi, captured } = createMockPi();
	registerTodoTool(pi);
	registerTodosCommand(pi, onStateChanged);
	const tool = captured.tools.get(TOOL_NAME);
	if (!tool) throw new Error("tool not registered");
	const cmd = captured.commands.get("todos");
	if (!cmd) throw new Error("command not registered");
	return { tool, cmd, captured, onStateChanged };
}

async function seed(tool: ReturnType<typeof setup>["tool"], actions: Array<Record<string, unknown>>) {
	const ctx = createMockCtx();
	for (const p of actions) {
		await tool.execute?.("tc", p as never, undefined as never, undefined as never, ctx as never);
	}
}

beforeEach(() => {
	__resetState();
});
afterEach(() => {
	__resetState();
	vi.restoreAllMocks();
});

describe("/todos command — registration", () => {
	it("registers a command named 'todos' with a description and argument completion", () => {
		const { cmd } = setup();
		expect(cmd.description).toContain("todos");
		expect(cmd.getArgumentCompletions?.("")).toEqual([expect.objectContaining({ value: "clear", label: "clear" })]);
		expect(cmd.getArgumentCompletions?.("cl")).toEqual([expect.objectContaining({ value: "clear", label: "clear" })]);
		expect(cmd.getArgumentCompletions?.("unknown")).toBeNull();
	});
});

describe("/todos command — guard branches", () => {
	it("notifies an error when the session has no UI", async () => {
		const { cmd } = setup();
		const ctx = createMockCtx({ hasUI: false });
		await cmd.handler("", ctx as never);
		const notify = ctx.ui.notify as ReturnType<typeof vi.fn>;
		expect(notify).toHaveBeenCalledTimes(1);
		expect(notify).toHaveBeenCalledWith(expect.stringContaining("interactive"), "error");
	});

	it("notifies an info message when there are no visible tasks", async () => {
		const { cmd } = setup();
		const ctx = createMockCtx({ hasUI: true });
		await cmd.handler("", ctx as never);
		const notify = ctx.ui.notify as ReturnType<typeof vi.fn>;
		expect(notify).toHaveBeenCalledWith(expect.stringContaining("No todos"), "info");
	});

	it("treats all-deleted tasks as empty (info notify, not group render)", async () => {
		const { tool, cmd } = setup();
		await seed(tool, [
			{ action: "create", subject: "a" },
			{ action: "update", id: 1, status: "deleted" },
		]);
		const ctx = createMockCtx({ hasUI: true });
		await cmd.handler("", ctx as never);
		const notify = ctx.ui.notify as ReturnType<typeof vi.fn>;
		expect(notify).toHaveBeenCalledWith(expect.stringContaining("No todos"), "info");
	});
});

describe("/todos command — grouped output", () => {
	function grabOutput(ctx: ExtensionContext): string {
		const notify = ctx.ui.notify as ReturnType<typeof vi.fn>;
		expect(notify).toHaveBeenCalledTimes(1);
		const [text, level] = notify.mock.calls[0];
		expect(level).toBe("info");
		return text as string;
	}

	it("renders 'Pending' group with ○ glyph and task id", async () => {
		const { tool, cmd } = setup();
		await seed(tool, [{ action: "create", subject: "research" }]);
		const ctx = createMockCtx({ hasUI: true });
		await cmd.handler("", ctx as never);
		const out = grabOutput(ctx);
		expect(out).toContain("── Pending ──");
		expect(out).toContain("○ #1 research");
		expect(out).toContain("1 pending");
	});

	it("renders 'In Progress' group with ◐ glyph and activeForm suffix", async () => {
		const { tool, cmd } = setup();
		await seed(tool, [
			{ action: "create", subject: "build", activeForm: "Building" },
			{ action: "update", id: 1, status: "in_progress" },
		]);
		const ctx = createMockCtx({ hasUI: true });
		await cmd.handler("", ctx as never);
		const out = grabOutput(ctx);
		expect(out).toContain("── In Progress ──");
		expect(out).toContain("◐ #1 build (Building)");
		expect(out).toContain("1 in progress");
	});

	it("renders 'Completed' group with ✓ glyph and 'N/M completed' header", async () => {
		const { tool, cmd } = setup();
		await seed(tool, [
			{ action: "create", subject: "ship" },
			{ action: "update", id: 1, status: "completed" },
		]);
		const ctx = createMockCtx({ hasUI: true });
		await cmd.handler("", ctx as never);
		const out = grabOutput(ctx);
		expect(out).toContain("── Completed ──");
		expect(out).toContain("✓ #1 ship");
		expect(out).toContain("1/1 completed");
	});

	it("emits the header parts in 'completed · in progress · pending' order", async () => {
		const { tool, cmd } = setup();
		await seed(tool, [
			{ action: "create", subject: "p" },
			{ action: "create", subject: "ip" },
			{ action: "update", id: 2, status: "in_progress" },
			{ action: "create", subject: "done" },
			{ action: "update", id: 3, status: "completed" },
		]);
		const ctx = createMockCtx({ hasUI: true });
		await cmd.handler("", ctx as never);
		const out = grabOutput(ctx);
		const header = out.split("\n")[0];
		const iC = header.indexOf("completed");
		const iIP = header.indexOf("in progress");
		const iP = header.indexOf("pending");
		expect(iC).toBeGreaterThanOrEqual(0);
		expect(iIP).toBeGreaterThan(iC);
		expect(iP).toBeGreaterThan(iIP);
	});

	it("appends '⛓ #deps' suffix for tasks with blockedBy", async () => {
		const { tool, cmd } = setup();
		await seed(tool, [
			{ action: "create", subject: "base" },
			{ action: "create", subject: "follow-up", blockedBy: [1] },
		]);
		const ctx = createMockCtx({ hasUI: true });
		await cmd.handler("", ctx as never);
		const out = grabOutput(ctx);
		expect(out).toContain("⛓ #1");
	});

	it("omits deleted tombstones from the grouped output", async () => {
		const { tool, cmd } = setup();
		await seed(tool, [
			{ action: "create", subject: "keep" },
			{ action: "create", subject: "drop" },
			{ action: "update", id: 2, status: "deleted" },
		]);
		const ctx = createMockCtx({ hasUI: true });
		await cmd.handler("", ctx as never);
		const out = grabOutput(ctx);
		expect(out).toContain("keep");
		expect(out).not.toContain("drop");
	});
});

describe("/todos clear", () => {
	it("clears tasks, resets nextId to 1, persists state entry, and triggers onStateChanged", async () => {
		const { tool, cmd, captured, onStateChanged } = setup();
		await seed(tool, [
			{ action: "create", subject: "first" },
			{ action: "create", subject: "second" },
		]);
		captured.entries.length = 0;

		const ctx = createMockCommandCtx({ hasUI: true });
		await cmd.handler("  CLEAR  ", ctx as never);

		expect(ctx.waitForIdle).toHaveBeenCalledTimes(1);
		expect(onStateChanged).toHaveBeenCalledWith(ctx);
		expect(captured.entries).toEqual([
			{
				customType: STATE_ENTRY_TYPE,
				data: { action: "clear", params: {}, tasks: [], nextId: 1 },
			},
		]);

		const notify = ctx.ui.notify as ReturnType<typeof vi.fn>;
		expect(notify).toHaveBeenCalledWith("Cleared 2 tasks", "info");

		// Replays as empty from persisted entries
		const replayCtx = createMockCtx({
			branch: [makeCustomEntry(STATE_ENTRY_TYPE, captured.entries[0]?.data)],
		});
		expect(replayFromBranch(replayCtx)).toEqual({ tasks: [], nextId: 1 });

		// Subsequent /todos shows empty, and next created task starts at #1
		await cmd.handler("", ctx as never);
		expect(notify).toHaveBeenLastCalledWith(expect.stringContaining("No todos"), "info");

		const created = await tool.execute?.(
			"tc-after",
			{ action: "create", subject: "fresh start" } as never,
			undefined as never,
			undefined as never,
			ctx as never,
		);
		expect(created?.content[0]).toMatchObject({ text: expect.stringContaining("Created #1") });
	});

	it("notifies empty message without writing a redundant entry when list is already empty", async () => {
		const { cmd, captured, onStateChanged } = setup();
		const ctx = createMockCommandCtx({ hasUI: true });

		await cmd.handler("clear", ctx as never);

		expect(captured.entries).toEqual([]);
		expect(onStateChanged).not.toHaveBeenCalled();
		const notify = ctx.ui.notify as ReturnType<typeof vi.fn>;
		expect(notify).toHaveBeenCalledWith(expect.stringContaining("No todos"), "info");
	});

	it("resets hidden tombstones quietly without claiming visible tasks were cleared", async () => {
		const { tool, cmd, captured, onStateChanged } = setup();
		await seed(tool, [
			{ action: "create", subject: "gone" },
			{ action: "delete", id: 1 },
		]);
		captured.entries.length = 0;

		const ctx = createMockCommandCtx({ hasUI: true });
		await cmd.handler("clear", ctx as never);

		expect(onStateChanged).toHaveBeenCalledWith(ctx);
		expect(captured.entries).toEqual([
			{
				customType: STATE_ENTRY_TYPE,
				data: { action: "clear", params: {}, tasks: [], nextId: 1 },
			},
		]);
		const notify = ctx.ui.notify as ReturnType<typeof vi.fn>;
		expect(notify).toHaveBeenCalledWith(expect.stringContaining("No todos"), "info");
	});

	it("rejects non-interactive sessions without mutating state", async () => {
		const { tool, cmd, captured, onStateChanged } = setup();
		await seed(tool, [{ action: "create", subject: "keep me" }]);
		captured.entries.length = 0;

		const ctx = createMockCommandCtx({ hasUI: false });
		await cmd.handler("clear", ctx as never);

		expect(captured.entries).toEqual([]);
		expect(onStateChanged).not.toHaveBeenCalled();
		const notify = ctx.ui.notify as ReturnType<typeof vi.fn>;
		expect(notify).toHaveBeenCalledWith(expect.stringContaining("interactive"), "error");

		// Tasks still intact
		const listCtx = createMockCommandCtx({ hasUI: true });
		await cmd.handler("", listCtx as never);
		expect(listCtx.ui.notify).toHaveBeenCalledWith(expect.stringContaining("keep me"), "info");
	});
});
