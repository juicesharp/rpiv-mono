import type { TodoParams } from "./types.ts";

/**
 * Pi's `prepareArguments` hook, two repairs before schema validation.
 *
 * 1. Undo a double-encoded `tasks[]`. Some tool-call parsers (vLLM/LiteLLM-served
 *    GLM/Qwen-class models) emit nested structures as JSON strings — `tasks` itself,
 *    or its items — the same shape rpiv-ask-user-question decodes for `questions`
 *    (#244). Only a string at an array/object position is decoded, and only when it
 *    parses to the expected shape; anything else is passed through untouched so
 *    validation still reports the real problem.
 * 2. Infer a missing `action` from the shape (#264). Models trained on flat task
 *    tools regularly send `{ subject, description }` or a batch `{ tasks: [...] }`
 *    with no discriminator, and the rejection costs a round-trip the model does not
 *    always retry. The shape decides: `subject` or `tasks[]` means `create`; `id`
 *    together with a mutable field means `update`. A bare `id`, or no shape at all,
 *    is left for validation to report, and an explicit `action` is never overridden.
 *
 * Well-formed arguments are returned as-is.
 */
export function prepareTodoArguments(args: unknown): TodoParams {
	if (!isRecord(args)) return args as TodoParams;
	const prepared = decodeTasks(args);
	return inferAction(prepared);
}

const UPDATE_FIELDS = [
	"subject",
	"description",
	"activeForm",
	"status",
	"addBlockedBy",
	"removeBlockedBy",
	"owner",
	"metadata",
] as const;

function decodeTasks(args: Record<string, unknown>): Record<string, unknown> {
	if (args.tasks === undefined) return args;
	const tasks = decodeArray(args.tasks);
	if (!Array.isArray(tasks)) return args;
	const decoded = tasks.map(decodeObject);
	if (tasks === args.tasks && decoded.every((item, i) => item === tasks[i])) return args;
	return { ...args, tasks: decoded };
}

function inferAction(args: Record<string, unknown>): TodoParams {
	if (args.action !== undefined) return args as TodoParams;
	const inferred =
		Array.isArray(args.tasks) || typeof args.subject === "string"
			? "create"
			: typeof args.id === "number" && UPDATE_FIELDS.some((field) => args[field] !== undefined)
				? "update"
				: undefined;
	return inferred === undefined ? (args as TodoParams) : ({ ...args, action: inferred } as TodoParams);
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
