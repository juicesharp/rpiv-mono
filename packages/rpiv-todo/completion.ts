import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { commitState, getState } from "./state/store.ts";
import { sanitizeTerminalText } from "./tool/sanitize.ts";
import { STATE_ENTRY_TYPE, type Task, type TaskDetails } from "./tool/types.ts";

export interface TodoCompletion {
	toolCallId: string;
	before: Task;
	after: Task;
}

type Session = ExtensionContext["sessionManager"];
type OnCommitted = (reopen: () => boolean) => void;
type Decision = { allow: false; reason: string } | { allow: true; onCommitted?: OnCommitted };
export type TodoCompletionGuard = (candidate: TodoCompletion) => Decision;

// Pi can load the same package separately for the tool and the consumer. Share
// only the registration table, keyed by the actual manager, not a reusable id.
const key = Symbol.for("@juicesharp/rpiv-todo:completion-guards");
const registry = globalThis as typeof globalThis & { [key]?: WeakMap<Session, Set<TodoCompletionGuard>> };

/** Register on session_start. Disposing also revokes outstanding reopen handles. */
export function registerTodoCompletionGuard(session: Session, guard: TodoCompletionGuard): () => void {
	registry[key] ??= new WeakMap();
	const guards = registry[key].get(session) ?? new Set<TodoCompletionGuard>();
	// Each registration has its own lifetime, even for the same function.
	const check: TodoCompletionGuard = (candidate) => guard(candidate);
	guards.add(check);
	registry[key].set(session, guards);
	return () => {
		guards.delete(check);
	};
}

export function clearCompletionGuards(session: Session): void {
	registry[key]?.get(session)?.clear();
	registry[key]?.delete(session);
}

/** Run admission synchronously: no other tool call can slip in across an await. */
export function checkCompletion(session: Session, candidate: TodoCompletion): string | OnCommitted[] {
	const guards = registry[key]?.get(session);
	const committed: OnCommitted[] = [];
	if (!guards?.size) return committed;
	const failed = `Completion check failed for #${candidate.after.id}`;
	for (const guard of [...guards]) {
		try {
			const decision = guard(structuredClone(candidate));
			if (decision instanceof Promise) {
				// An accidental async guard must neither approve nor leak an unhandled rejection.
				void decision.catch(() => {});
				return failed;
			}
			if (decision.allow === false) return sanitizeTerminalText(decision.reason).trim() || failed;
			if (decision.allow !== true) return failed;
			const notify = decision.onCommitted;
			if (notify !== undefined) {
				if (typeof notify !== "function") return failed;
				committed.push(async (reopen) => {
					if (!guards.has(guard)) return;
					const undo = () => guards.has(guard) && reopen();
					try {
						await notify(undo);
					} catch {
						undo();
					}
				});
			}
		} catch {
			return failed;
		}
	}
	return committed;
}

/** Each real edit replaces the row. Its identity survives edits to other rows,
 * but not a replay, a deletion, or clear followed by reuse of the same id. */
export function notifyCompletion(
	pi: ExtensionAPI,
	sessionId: string,
	task: Task,
	callbacks: OnCommitted[],
	onReopen: () => void,
): void {
	function reopen(): boolean {
		const current = getState(sessionId);
		const index = current.tasks.indexOf(task);
		if (index < 0) return false;
		const tasks = [...current.tasks];
		tasks[index] = { ...task, status: "pending" };
		const next = { tasks, nextId: current.nextId };
		const details: TaskDetails = { action: "update", params: { id: task.id, status: "pending" }, ...next };
		pi.appendEntry(STATE_ENTRY_TYPE, details);
		commitState(sessionId, next);
		onReopen();
		return true;
	}

	for (const notify of callbacks) {
		if (!getState(sessionId).tasks.includes(task)) break;
		void Promise.resolve(notify(reopen)).catch(() => console.warn("[rpiv-todo] Could not reopen task"));
	}
}
