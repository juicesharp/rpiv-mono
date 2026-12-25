# rpiv-todo / tool

## Responsibility
The LLM-facing tool contract surface: declares tool identity strings, the TypeBox parameter schema (whose `description` fields double as prompt copy), and builds the dual-channel response envelope — human-readable `content` text plus the machine-readable `details` consumed by post-compaction replay.

## Dependencies
- **`typebox`** (`peerDependencies: "*"`, host-provided): `Type`, `Static` for `TodoParamsSchema`. Pi supplies and aliases `typebox` at load time, so a `dependencies` entry is never needed and triggers the host's duplicate-module warning (v2.12.0, #282)
- **`@earendil-works/pi-ai`** (peer): `StringEnum` for `action` and `status` literal unions
- **Internal**: `../state/state.ts` (`TaskState`), `../state/state-reducer.ts` (`Op`), `../state/task-graph.ts` (`deriveBlocks`)

## Inbound / Outbound
- **Imported by** `../todo.ts`: registers the `todo` tool using `TOOL_NAME`, `TodoParamsSchema`, `prepareTodoArguments`, and `buildToolResult`; and by `../view/format.ts` (`sanitizeTerminalText`, alongside its existing type-only import of `types.ts`)
- **No outbound** to Pi runtime — pure schema + formatter layer

## Module Structure
```
types.ts                — Identity constants (TOOL_NAME, TOOL_LABEL, COMMAND_NAME, STATE_ENTRY_TYPE), error strings,
                           public domain types (Task, TaskStatus, TaskAction, TaskDetails, TaskChangeDetails, TaskMutationParams),
                           and TodoParamsSchema TypeBox shape (incl. the batch-create `tasks[]` item schema)
normalize-params.ts     — prepareTodoArguments: Pi's prepareArguments hook; decodes a double-encoded `tasks[]`
                           (the array or its items sent as JSON strings) before schema validation — the same
                           fix rpiv-ask-user-question applies to `questions` (#244)
response-envelope.ts    — Pure formatters (formatListLine, formatGetLines, formatContent) closed-switching over
                           the Op tagged union, plus buildToolResult envelope constructor
response-envelope.test.ts — Snapshot coverage of every Op branch and the envelope shape
sanitize.ts             — sanitizeTerminalText: strips CSI/OSC sequences, C0/C1 controls, and bidi overrides
                           from model-controlled task text (subject/description/activeForm/owner) before it
                           reaches terminal rendering; lives here (not view/) so the dependency direction
                           stays view → tool
sanitize.test.ts        — Unit coverage of the sanitizer's escape-sequence and control-character classes
```

## Response Envelope (dual-channel)
```ts
export function buildToolResult(action: TaskAction, params: TaskMutationParams, state: TaskState, op: Op, previous: TaskState) {
    const text = formatContent(op, state);          // LLM-visible text channel
    const details: TaskDetails | TaskChangeDetails = {
        action,
        params: params as Record<string, unknown>,
        ...(op.kind === "clear" ? { tasks: state.tasks } : { changedTasks: selectChangedTasks(previous, state) }),
        nextId: state.nextId,
        ...(op.kind === "error" ? { error: op.message } : {}),
    };
    return { content: [{ type: "text", text }], details };
}
```
**No-op updates are surfaced, not silently echoed**: `formatContent`'s `update` branch checks `op.changed` and returns `No change: #N already matches the requested values (status: ...)` instead of `Updated #N` — the content channel telling the model an update had no effect stops it re-issuing the same no-op in a loop.

## `details` Payload Carries the Change (replay-survival)
```ts
export interface TaskDetails {        // `clear`, and every call saved by versions up to 2.16
    action: TaskAction;
    params: Record<string, unknown>;
    tasks: Task[];        // full task list AFTER the mutation
    nextId: number;       // ID counter snapshot
    error?: string;
}

export interface TaskChangeDetails extends Omit<TaskDetails, "tasks"> {   // every other call
    changedTasks: Task[]; // the tasks this call created or updated, each one complete
}
```
**Critical**: `changedTasks` holds whole tasks, not field diffs or params. Post-compaction reconstruct puts them into the list by id, in branch order — **never a reducer replay**.

## Types Surface
- `TaskAction = "create" | "update" | "list" | "get" | "delete" | "clear"`
- `TaskStatus = "pending" | "in_progress" | "completed" | "deleted"`
- `TodoParamsSchema` enumerates the action via `StringEnum`, plus optional `subject/description/activeForm/status/blockedBy/addBlockedBy/removeBlockedBy/owner/metadata/id/includeDeleted/tasks` — every field's `description` is LLM-facing prompt copy. `tasks[]` is batch create, one-of with `subject`; each item requires `subject` and carries its own create fields (#44)

## Symmetry with `rpiv-ask-user-question/tool/`
Both packages share the `{ content: [{ type:"text", text }], details }` envelope contract and the TypeBox-params + types split. **Divergence**: todo is leaner (schema + envelope + argument decoding) because state lives in `../state/`; AUQ's tool layer adds `format-answer.ts` and `validate-questionnaire.ts` because its surface is richer.

## Reconstruct Flow Connection
`details` is persisted twice: in the `todo` toolResult, and — for every state change — as a `STATE_ENTRY_TYPE` (`"rpiv-todo-state"`) custom entry that `../todo.ts` appends via `pi.appendEntry`, so calls made through another tool (`ctx.executeTool`, e.g. codemode) also survive. `replayFromBranch` in `../state/replay.ts` walks the branch and applies each state entry in order, on top of the last `todo` toolResult snapshot that precedes the first one (legacy sessions). The result is fed to the per-session `replaceState(sessionId, next)` in `../state/store.ts` from `../index.ts` — the `session_start` handler plus the shared `replayAndRefresh` handler for `session_compact` / `session_tree` — so every session replays into its own store slot keyed by `sid(ctx)`; `../todo.ts` no longer participates in replay.

## Architectural Boundaries
- **`TOOL_NAME` and `STATE_ENTRY_TYPE` are preserved verbatim** — renaming breaks session-history replay (replay filters on `toolResult.toolName` and the custom entry type)
- **`details.tasks` is a SNAPSHOT, `details.changedTasks` is not** — a separate field, so a reader of `tasks` never takes a change for the whole list; replay is last-writer-wins per task, no reducer re-execution
- **Replay-survival is scoped per session** — each session reconstructs into its own store slot, so a detached or child session never reads or overwrites another session's tasks
- **Errors are values** — `op.kind === "error"` puts the message in `details.error`; never throws across the tool boundary
