import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import { prepareTodoArguments } from "./normalize-params.ts";
import { TodoParamsSchema } from "./types.ts";

describe("prepareTodoArguments — double-encoded tasks[] (#244 shape)", () => {
	it("decodes tasks sent as a JSON string", () => {
		expect(prepareTodoArguments({ action: "create", tasks: '[{"subject":"a"},{"subject":"b"}]' })).toEqual({
			action: "create",
			tasks: [{ subject: "a" }, { subject: "b" }],
		});
	});

	it("decodes items sent as JSON strings", () => {
		expect(prepareTodoArguments({ action: "create", tasks: ['{"subject":"a"}', { subject: "b" }] })).toEqual({
			action: "create",
			tasks: [{ subject: "a" }, { subject: "b" }],
		});
	});

	it("returns well-formed arguments as-is", () => {
		const args = { action: "create", tasks: [{ subject: "a" }] };
		expect(prepareTodoArguments(args)).toBe(args);
		const single = { action: "create", subject: "a" };
		expect(prepareTodoArguments(single)).toBe(single);
	});

	it("leaves strings that are not the expected shape for validation to report", () => {
		expect(prepareTodoArguments({ action: "create", tasks: "not json" })).toEqual({
			action: "create",
			tasks: "not json",
		});
		expect(prepareTodoArguments({ action: "create", tasks: ['"just a string"'] })).toEqual({
			action: "create",
			tasks: ['"just a string"'],
		});
	});
});

describe("prepareTodoArguments — action inferred from the shape (#264)", () => {
	it("a batch without action is a create", () => {
		expect(prepareTodoArguments({ tasks: [{ subject: "a" }, { subject: "b" }] })).toEqual({
			action: "create",
			tasks: [{ subject: "a" }, { subject: "b" }],
		});
	});

	it("the flat first-call shape — subject, description, activeForm, status — is a create", () => {
		const prepared = prepareTodoArguments({
			subject: "Do the thing",
			description: "detail",
			activeForm: "doing it",
			status: "in_progress",
		});
		expect(prepared).toEqual({
			subject: "Do the thing",
			description: "detail",
			activeForm: "doing it",
			status: "in_progress",
			action: "create",
		});
	});

	it("id together with a mutable field is an update", () => {
		expect(prepareTodoArguments({ id: 3, status: "completed", activeForm: "done" })).toEqual({
			id: 3,
			status: "completed",
			activeForm: "done",
			action: "update",
		});
		expect(prepareTodoArguments({ id: 3, addBlockedBy: [4] })).toEqual({
			id: 3,
			addBlockedBy: [4],
			action: "update",
		});
	});

	it("decodes and infers in one pass", () => {
		expect(prepareTodoArguments({ tasks: '[{"subject":"a"}]' })).toEqual({
			action: "create",
			tasks: [{ subject: "a" }],
		});
	});

	it("passes schema validation once inferred", () => {
		expect(Value.Check(TodoParamsSchema, prepareTodoArguments({ tasks: [{ subject: "a" }] }))).toBe(true);
		expect(Value.Check(TodoParamsSchema, prepareTodoArguments({ id: 3, status: "completed" }))).toBe(true);
	});

	it("leaves what the shape cannot decide for validation to report", () => {
		const bareStatus = { status: "pending" };
		expect(prepareTodoArguments(bareStatus)).toBe(bareStatus);
		const bareId = { id: 3 };
		expect(prepareTodoArguments(bareId)).toBe(bareId);
		const stringId = { id: "3", status: "completed" };
		expect(prepareTodoArguments(stringId)).toBe(stringId);
		const nullAction = { action: null, subject: "a" };
		expect(prepareTodoArguments(nullAction)).toBe(nullAction);
		expect(prepareTodoArguments("edit")).toBe("edit");
	});

	it("never overrides an explicit action", () => {
		const listed = { action: "list", status: "pending" };
		expect(prepareTodoArguments(listed)).toBe(listed);
		const cleared = { action: "clear", tasks: [{ subject: "a" }] };
		expect(prepareTodoArguments(cleared)).toBe(cleared);
	});
});
