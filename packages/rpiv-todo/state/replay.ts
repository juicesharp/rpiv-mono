import type { Task, TaskChangeDetails, TaskDetails, TaskStatus } from "../tool/types.ts";
import { EMPTY_STATE, type TaskState } from "./state.ts";

const TASK_STATUSES: ReadonlySet<unknown> = new Set<TaskStatus>(["pending", "in_progress", "completed", "deleted"]);

const optional = (value: unknown, valid: (v: unknown) => boolean): boolean => value === undefined || valid(value);
const isString = (v: unknown): boolean => typeof v === "string";

function isTask(value: unknown): value is Task {
	if (!value || typeof value !== "object") return false;
	const t = value as Record<string, unknown>;
	return (
		Number.isSafeInteger(t.id) &&
		typeof t.subject === "string" &&
		TASK_STATUSES.has(t.status) &&
		optional(t.description, isString) &&
		optional(t.activeForm, isString) &&
		optional(t.owner, isString) &&
		optional(t.blockedBy, (v) => Array.isArray(v) && v.every((id) => Number.isSafeInteger(id))) &&
		optional(t.metadata, (v) => typeof v === "object" && v !== null)
	);
}

/**
 * Discriminator for `details` envelopes that match the persisted `TaskDetails`
 * shape, down to every task. Defensive — a snapshot from an older or corrupt
 * session (e.g. a `tasks[]` another extension truncated with a marker string)
 * is skipped whole, so replay keeps the last valid one.
 */
export function isTaskDetails(value: unknown): value is TaskDetails {
	if (!value || typeof value !== "object") return false;
	const v = value as Record<string, unknown>;
	return Array.isArray(v.tasks) && v.tasks.every(isTask) && Number.isSafeInteger(v.nextId);
}

/** Same guard for a saved change: one malformed task skips the whole change. */
function isTaskChangeDetails(value: unknown): value is TaskChangeDetails {
	if (!value || typeof value !== "object") return false;
	const v = value as Record<string, unknown>;
	return Array.isArray(v.changedTasks) && v.changedTasks.every(isTask) && Number.isSafeInteger(v.nextId);
}

/** Fresh `TaskState` from a persisted snapshot — copies each task so replay never aliases branch data. */
function stateOf(details: TaskDetails): TaskState {
	return { tasks: details.tasks.map((t) => ({ ...t })), nextId: details.nextId };
}

/** `state` with the changed tasks put in by id: known ids keep their place, new ones go last. */
function withChange(state: TaskState, change: TaskChangeDetails): TaskState {
	const tasks = new Map(state.tasks.map((t) => [t.id, t]));
	for (const t of change.changedTasks) tasks.set(t.id, { ...t });
	return { tasks: [...tasks.values()], nextId: change.nextId };
}

/**
 * Walk the current branch in chronological order and rebuild the list: a
 * persisted snapshot replaces it, a persisted change updates the tasks it
 * names. Two sources:
 *
 * - `custom` entries of type `"rpiv-todo-state"` (mirrors `STATE_ENTRY_TYPE` in
 *   `tool/types.ts` — a literal here, like `"todo"`, so `state/` keeps no value
 *   import of the Pi-aware tool layer). Written by `todo.ts` for EVERY
 *   state-changing call, including calls made through another tool
 *   (`ctx.executeTool`, e.g. codemode) that never land as a `toolResult`.
 * - `toolResult` messages with `toolName === "todo"` — snapshots only, from
 *   sessions written before entries existed.
 *
 * Once the branch carries any state entry, state entries are authoritative:
 * they are appended at commit time for every change, so a `toolResult`
 * snapshot can only repeat or predate them. Until then the last `toolResult`
 * snapshot counts, and the first change applies on top of it. When neither
 * exists, returns `EMPTY_STATE`.
 *
 * Pure of module state — `index.ts` writes the returned state into the
 * store after this returns. The function explicitly does NOT touch the store
 * cell.
 */
export function replayFromBranch(ctx: { sessionManager: { getBranch(): Iterable<unknown> } }): TaskState {
	let state: TaskState = { tasks: [...EMPTY_STATE.tasks], nextId: EMPTY_STATE.nextId };
	let sawStateEntry = false;
	for (const entry of ctx.sessionManager.getBranch()) {
		const e = entry as {
			type?: string;
			customType?: string;
			data?: unknown;
			message?: { role?: string; toolName?: string; details?: unknown };
		};
		if (e.type === "custom") {
			if (e.customType !== "rpiv-todo-state") continue;
			if (isTaskDetails(e.data)) state = stateOf(e.data);
			else if (isTaskChangeDetails(e.data)) state = withChange(state, e.data);
			else continue;
			sawStateEntry = true;
			continue;
		}
		if (sawStateEntry || e.type !== "message") continue;
		const msg = e.message;
		if (msg?.role !== "toolResult" || msg.toolName !== "todo") continue;
		if (!isTaskDetails(msg.details)) continue;
		state = stateOf(msg.details);
	}
	return state;
}
