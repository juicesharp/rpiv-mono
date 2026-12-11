import { describe, expect, it } from "vitest";
import { prepareTodoArguments } from "./normalize-params.ts";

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

describe("prepareTodoArguments — status sent as the action", () => {
	it("moves a status from the action slot into status", () => {
		expect(prepareTodoArguments({ action: "completed", id: 4 })).toEqual({
			action: "update",
			status: "completed",
			id: 4,
		});
		expect(prepareTodoArguments({ action: "in_progress", activeForm: "working", id: 5 })).toEqual({
			action: "update",
			status: "in_progress",
			activeForm: "working",
			id: 5,
		});
	});

	it("leaves an explicit status in place", () => {
		const args = { action: "completed", status: "pending", id: 4 };
		expect(prepareTodoArguments(args)).toBe(args);
	});

	it("passes action names and other shapes through by identity", () => {
		const update = { action: "update", id: 4, status: "completed" };
		expect(prepareTodoArguments(update)).toBe(update);
		const create = { action: "create", subject: "a" };
		expect(prepareTodoArguments(create)).toBe(create);
		const list = { action: "list", status: "completed", includeDeleted: true };
		expect(prepareTodoArguments(list)).toBe(list);
		expect(prepareTodoArguments("not a record")).toBe("not a record");
	});

	it("normalizes the action and still decodes a string tasks[]", () => {
		expect(prepareTodoArguments({ action: "create", status: "pending", tasks: [{ subject: "a" }] })).toEqual({
			action: "create",
			status: "pending",
			tasks: [{ subject: "a" }],
		});
	});
});
