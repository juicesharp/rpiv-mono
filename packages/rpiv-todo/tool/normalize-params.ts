import type { TodoParams } from "./types.ts";

/**
 * Pi's `prepareArguments` hook: repair two model shapes before schema validation.
 *
 * 1. A task status sent in the `action` slot (`{"action":"completed","id":4}`) is
 *    moved into `status`, making the call the `{"action":"update", …}` shape it
 *    meant (see `normalizeStatusAction`).
 * 2. A double-encoded `tasks[]` is undone. Some tool-call parsers (vLLM/LiteLLM-
 *    served GLM/Qwen-class models) emit nested structures as JSON strings — `tasks`
 *    itself, or its items — the same shape rpiv-ask-user-question decodes for
 *    `questions` (#244). Only a string at an array/object position is decoded, and
 *    only when it parses to the expected shape; anything else is passed through
 *    untouched so validation still reports the real problem.
 *
 * Well-formed arguments are returned as-is (identity preserved).
 */
export function prepareTodoArguments(args: unknown): TodoParams {
	if (!isRecord(args)) return args as TodoParams;
	const normalized = normalizeStatusAction(args);
	if (normalized.tasks === undefined) return normalized as TodoParams;
	const tasks = decodeArray(normalized.tasks);
	if (!Array.isArray(tasks)) return normalized as TodoParams;
	const decoded = tasks.map(decodeObject);
	if (tasks === normalized.tasks && decoded.every((item, i) => item === tasks[i])) {
		return normalized as TodoParams;
	}
	return { ...normalized, tasks: decoded } as unknown as TodoParams;
}

/**
 * The four task statuses, mirroring `state/replay.ts`'s `TASK_STATUSES` — kept a
 * local literal like there, so the tool layer imports no state-layer value.
 */
const TASK_STATUSES: ReadonlySet<string> = new Set(["pending", "in_progress", "completed", "deleted"]);

/**
 * `{"action":"<status>", …}` → `{"action":"update","status":"<status>", …}`: models
 * sometimes put a task status in the `action` slot, and schema validation rejects
 * the call before `execute` can see it. Status names cannot collide with the action
 * names (create/update/list/get/delete/clear), and an explicit `status` wins, so
 * well-formed arguments pass through by identity.
 */
function normalizeStatusAction(args: Record<string, unknown>): Record<string, unknown> {
	const action = args.action;
	if (typeof action !== "string" || !TASK_STATUSES.has(action)) return args;
	if (args.status !== undefined) return args;
	return { ...args, action: "update", status: action };
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A JSON string holding an array → that array; anything else unchanged. */
function decodeArray(value: unknown): unknown {
	const parsed = typeof value === "string" ? parseJson(value) : value;
	return Array.isArray(parsed) ? parsed : value;
}

/** A JSON string holding an object → that object; anything else unchanged. */
function decodeObject(value: unknown): unknown {
	const parsed = typeof value === "string" ? parseJson(value) : value;
	return isRecord(parsed) ? parsed : value;
}

function parseJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}
