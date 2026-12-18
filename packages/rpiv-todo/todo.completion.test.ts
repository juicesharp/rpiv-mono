import { createMockCtx, createMockPi, makeCustomEntry } from "@juicesharp/rpiv-test-utils";
import { describe, expect, it } from "vitest";
import { registerTodoCompletionGuard, type TodoCompletion } from "./completion.ts";
import registerTodo from "./index.ts";
import { replayFromBranch } from "./state/replay.ts";
import type { TaskDetails } from "./todo.ts";

function session(sessionId = "parent") {
	const ctx = createMockCtx({ sessionId });
	const { pi, captured } = createMockPi();
	ctx.sessionManager.getBranch = () => captured.entries.map((e) => makeCustomEntry(e.customType, e.data));
	registerTodo(pi);
	const tool = captured.tools.get("todo")!;
	const call = async (args: Record<string, unknown>) => {
		const result = await tool.execute!("call-1", args as never, undefined, undefined, ctx);
		return result.details as TaskDetails;
	};
	return {
		call,
		manager: ctx.sessionManager,
		entries: captured.entries,
		lifecycle: (event: string) => captured.events.get(event)![0]({}, ctx),
		replay: () => replayFromBranch(ctx),
	};
}

const complete = { action: "update", id: 1, status: "completed" };

describe("todo completion guards", () => {
	it("checks the merged candidate, but a veto publishes none of the update", async () => {
		const { call, manager, entries, replay } = session();
		await call({ action: "create", subject: "Verify", metadata: { keep: 1, drop: 2 } });
		await call({ action: "create", subject: "Build" });
		const start = await call({ action: "update", id: 1, status: "in_progress" });
		const persisted = structuredClone(entries);
		const seen: TodoCompletion[] = [];
		registerTodoCompletionGuard(manager, (candidate) => {
			seen.push(candidate);
			return { allow: false, reason: "\x1b[31mMissing\nproof\x1b[0m" };
		});
		const result = await call({
			...complete,
			subject: "Verified",
			addBlockedBy: [2],
			metadata: { drop: null, add: 3 },
		});
		expect(seen).toEqual([
			{
				toolCallId: "call-1",
				before: start.tasks[0],
				after: { id: 1, subject: "Verified", status: "completed", blockedBy: [2], metadata: { keep: 1, add: 3 } },
			},
		]);
		expect(result.error).toContain("Missing proof");
		expect(result.tasks).toEqual(start.tasks);
		expect(entries).toEqual(persisted);
		expect(replay()).toEqual({ tasks: start.tasks, nextId: 3 });
		expect((await call({ action: "list" })).tasks).toEqual(start.tasks);
	});

	it("isolates guards, requires unanimous approval and disposes a guard without affecting another session", async () => {
		const { call, manager } = session();
		const child = session("child");
		const create = { action: "create", subject: "Verify", metadata: { nested: { proof: true } } };
		await call(create);
		await child.call(create);
		const committed: string[] = [];
		registerTodoCompletionGuard(manager, ({ before, after }) => {
			for (const task of [before, after]) (task.metadata!.nested as { proof: boolean }).proof = false;
			return { allow: true, onCommitted: () => committed.push("approved") };
		});
		const remove = registerTodoCompletionGuard(manager, ({ after }) => ({
			allow: false,
			reason: JSON.stringify(after.metadata),
		}));
		expect((await child.call(complete)).tasks[0].status).toBe("completed");
		expect((await call(complete)).error).toContain('"proof":true');
		expect(committed).toEqual([]);
		remove();
		expect((await call(complete)).tasks[0]).toMatchObject({
			status: "completed",
			metadata: { nested: { proof: true } },
		});
		expect(committed).toEqual(["approved"]);
	});

	it("only checks legal open-to-completed transitions, not idempotent updates or edits", async () => {
		const { call, manager } = session();
		const transitions: string[] = [];
		registerTodoCompletionGuard(manager, ({ before }) => {
			transitions.push(before.status);
			return { allow: true };
		});
		await call({ action: "create", subject: "Verify" });
		expect((await call({ ...complete, addBlockedBy: [99] })).error).toContain("not found");
		await call(complete);
		await call(complete);
		await call({ ...complete, description: "Added later" });
		expect((await call({ ...complete, status: "pending" })).error).toContain("illegal transition");
		await call({ action: "delete", id: 1 });
		expect((await call(complete)).error).toContain("illegal transition");
		expect(transitions).toEqual(["pending"]);
	});

	it("fails closed without leaking a thrown exception or accepting a malformed reply", async () => {
		const { call, manager, replay } = session();
		await call({ action: "create", subject: "Verify" });
		const remove = registerTodoCompletionGuard(manager, () => {
			throw new Error("private details");
		});
		const result = await call(complete);
		expect(result.error).toBeTruthy();
		expect(result.error).not.toContain("private details");
		remove();
		registerTodoCompletionGuard(manager, () => undefined as never);
		expect((await call(complete)).error).toBeTruthy();
		expect(replay().tasks[0].status).toBe("pending");
	});

	it("lets a later check reopen just its own completion without rolling back newer work", async () => {
		const { call, manager, replay } = session();
		let reopen!: () => boolean;
		registerTodoCompletionGuard(manager, () => ({
			allow: true,
			onCommitted: (undo) => {
				reopen = undo;
			},
		}));
		await call({ action: "create", subject: "Verify" });
		const done = await call({ ...complete, owner: "QA" });
		expect(done.tasks[0].status).toBe("completed");
		expect(replay().tasks).toEqual(done.tasks);
		await call(complete);
		await call({ action: "create", subject: "Next", blockedBy: [1] });
		const next = await call({ action: "update", id: 2, status: "in_progress" });
		expect(reopen()).toBe(true);
		expect(reopen()).toBe(false);
		const expected = [{ ...done.tasks[0], status: "pending" }, next.tasks[1]];
		expect((await call({ action: "list" })).tasks).toEqual(expected);
		expect(replay()).toEqual({ tasks: expected, nextId: 3 });
		expect(done.tasks[0].status).toBe("completed");
	});

	it("rejects an accidental async guard without running the commit callback", async () => {
		const { call, manager } = session();
		await call({ action: "create", subject: "Verify" });
		registerTodoCompletionGuard(manager, () => Promise.reject(new Error("not synchronous")) as never);
		expect((await call(complete)).error).toBeTruthy();
		expect((await call({ action: "list" })).tasks[0].status).toBe("pending");
	});

	it("does not overwrite a reentrant update during admission", async () => {
		const { call, manager, replay } = session();
		await call({ action: "create", subject: "Verify" });
		registerTodoCompletionGuard(manager, () => {
			void call({ action: "update", id: 1, subject: "Changed" });
			return { allow: true };
		});
		expect((await call(complete)).error).toContain("retry");
		expect(replay().tasks).toEqual([{ id: 1, subject: "Changed", status: "pending" }]);
	});

	it("reopens on a failed post-commit check, unless it has been revoked", async () => {
		const { call, manager, replay } = session();
		await call({ action: "create", subject: "Verify" });
		let reject!: () => void;
		const remove = registerTodoCompletionGuard(manager, () => ({
			allow: true,
			onCommitted: () => {
				return new Promise<void>((_resolve, fail) => {
					reject = fail;
				});
			},
		}));
		await call(complete);
		reject();
		await Promise.resolve();
		expect(replay().tasks[0].status).toBe("pending");
		await call(complete);
		remove();
		reject();
		await Promise.resolve();
		expect(replay().tasks[0].status).toBe("completed");
	});

	it.each(["session_tree", "session_compact"])("does not reuse a handle across %s", async (event) => {
		const { call, manager, lifecycle } = session();
		let reopen!: () => boolean;
		registerTodoCompletionGuard(manager, () => ({
			allow: true,
			onCommitted: (undo) => {
				reopen = undo;
			},
		}));
		await call({ action: "create", subject: "Verify" });
		await call(complete);
		await lifecycle(event);
		expect(reopen()).toBe(false);
		expect((await call({ action: "list" })).tasks[0].status).toBe("completed");
	});

	it("drops guards on shutdown even if a reload reuses the manager", async () => {
		const { call, manager, lifecycle } = session();
		registerTodoCompletionGuard(manager, () => ({ allow: false, reason: "not yet" }));
		await lifecycle("session_shutdown");
		await lifecycle("session_start");
		await call({ action: "create", subject: "Verify" });
		expect((await call(complete)).tasks[0].status).toBe("completed");
	});

	it.each(["edit", "delete", "clear", "unsubscribe"])("invalidates a late correction after %s", async (kind) => {
		const { call, manager, entries } = session();
		const handles: Array<() => boolean> = [];
		const remove = registerTodoCompletionGuard(manager, () => ({
			allow: true,
			onCommitted: (undo) => handles.push(undo),
		}));
		await call({ action: "create", subject: "Verify" });
		await call(complete);
		if (kind === "edit") await call({ action: "update", id: 1, owner: "another" });
		if (kind === "delete") await call({ action: "delete", id: 1 });
		if (kind === "unsubscribe") remove();
		if (kind === "clear") {
			await call({ action: "clear" });
			await call({ action: "create", subject: "Verify" });
			await call(complete);
		}
		const before = structuredClone(entries);
		expect(handles[0]()).toBe(false);
		expect(entries).toEqual(before);
	});
});
