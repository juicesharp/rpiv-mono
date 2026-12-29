import { createMockCtx, createMockPi, stubFetch } from "@juicesharp/rpiv-test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import registerWebTools from "../index.ts";
import { SearchApiProvider } from "./searchapi.ts";

const KEY = "synthetic-key";
const IMAGE = `data:image/png;base64,${"A".repeat(5_000)}`;
const GOTO = "https://www.google.com/goto?url=opaque";

const FULL_RESPONSE = {
	search_metadata: { id: "search_1", status: "Success" },
	organic_results: [
		{
			title: "Pi agent",
			link: GOTO,
			domain: "example.com",
			snippet: `A coding agent. ${IMAGE}`,
			favicon: IMAGE,
			thumbnail: IMAGE,
			images: [{ src: IMAGE }],
		},
		{ title: { nested: IMAGE }, link: "https://example.com/untitled" },
		{ title: "An image is not a page", link: IMAGE },
		{ title: "No link", snippet: "dropped" },
		null,
		{ title: "Direct", link: "https://example.org/", domain: "example.org" },
	],
	inline_images: [{ thumbnail: IMAGE }],
};

function stubSearchApi(respond: () => Response | Promise<Response>) {
	return stubFetch([{ match: (u) => u.startsWith("https://www.searchapi.io/"), response: respond }]);
}

function json(body: unknown, status = 200) {
	return () => new Response(JSON.stringify(body), { status });
}

// Through the registered tool, so the assertions see what the model sees.
async function runTool(params: { query: string; max_results?: number }) {
	const { pi, captured } = createMockPi();
	registerWebTools(pi);
	return captured.tools
		.get("web_search")
		?.execute?.("tc", params, undefined as never, undefined as never, createMockCtx());
}

beforeEach(() => {
	vi.stubEnv("WEB_SEARCH_PROVIDER", "searchapi");
	vi.stubEnv("SEARCHAPI_API_KEY", KEY);
});

afterEach(() => {
	vi.unstubAllEnvs();
	vi.useRealTimers();
});

describe("searchapi — results", () => {
	it("keeps the key out of the URL and only text fields in the output", async () => {
		const stub = stubSearchApi(json(FULL_RESPONSE));
		const r = await runTool({ query: "pi & agent" });

		const url = new URL(stub.calls[0].url);
		expect(Object.fromEntries(url.searchParams)).toEqual({ engine: "google", q: "pi & agent" });
		expect(stub.calls[0].init?.headers).toMatchObject({ Authorization: `Bearer ${KEY}` });
		expect(JSON.stringify(r)).not.toContain("data:image");
		expect(r?.details).toMatchObject({
			backend: "searchapi",
			results: [
				{ title: "Pi agent (example.com)", url: GOTO, snippet: "A coding agent." },
				{ title: "https://example.com/untitled", url: "https://example.com/untitled", snippet: "" },
				{ title: "Direct", url: "https://example.org/", snippet: "" },
			],
		});
	});

	it("trims the page to max_results", async () => {
		stubSearchApi(json(FULL_RESPONSE));
		const r = await runTool({ query: "x", max_results: 1 });
		expect(r?.details).toMatchObject({ resultCount: 1 });
	});

	it("serves simultaneous searches independently", async () => {
		stubFetch([
			{
				match: (u) => u.startsWith("https://www.searchapi.io/"),
				response: (u) => {
					const q = new URL(u).searchParams.get("q");
					return json({ organic_results: [{ title: q, link: `https://example.org/${q}` }] })();
				},
			},
		]);
		const [one, two] = await Promise.all([runTool({ query: "one" }), runTool({ query: "two" })]);
		expect(one?.details).toMatchObject({ results: [{ title: "one" }] });
		expect(two?.details).toMatchObject({ results: [{ title: "two" }] });
	});

	it.each([
		[{ search_metadata: { status: "Success" }, error: "Google didn't return any results." }],
		[{ search_metadata: { status: "Success" } }],
		[{ organic_results: [] }],
	])("reports a search Google has no answer for as no results (%j)", async (body) => {
		stubSearchApi(json(body));
		const r = await runTool({ query: "x" });
		expect(r?.content[0]).toMatchObject({ text: 'No results found for "x".' });
	});
});

describe("searchapi — failures never look like an empty search", () => {
	const reflected = `upstream detail: Bearer ${KEY}`;
	it.each<[string, () => Response, string]>([
		[
			"401",
			json({ error: reflected }, 401),
			"SearchApi Search API error (401). Check SEARCHAPI_API_KEY or run /web-tools.",
		],
		["429", json({ error: reflected }, 429), "SearchApi Search API error (429)"],
		["307", json({}, 307), "SearchApi Search API error (307)"],
		["error in a 200", json({ error: reflected }), "SearchApi Search API reported a search error"],
		["non-JSON", () => new Response(reflected), "SearchApi Search API returned an invalid response"],
		["JSON null", json(null), "SearchApi Search API returned an invalid response"],
		["wrong shape", json({ organic_results: reflected }), "SearchApi Search API returned an invalid response"],
		[
			"network",
			() => {
				throw new TypeError(reflected);
			},
			"SearchApi Search API request failed: network error",
		],
	])("%s", async (_name, respond, message) => {
		stubSearchApi(respond);
		await expect(runTool({ query: "x" })).rejects.toThrow(new Error(message));
	});

	it.each(["clé", "two words", "line\nbreak"])("refuses an unsendable key without quoting it (%j)", async (key) => {
		vi.stubEnv("SEARCHAPI_API_KEY", key);
		const stub = stubSearchApi(json(FULL_RESPONSE));
		await expect(runTool({ query: "x" })).rejects.toThrow(
			new Error("SEARCHAPI_API_KEY contains invalid characters. Run /web-tools to set it again."),
		);
		expect(stub.calls).toHaveLength(0);
	});
});

describe("searchapi — timeout and cancellation", () => {
	// A body that never ends, so both signals have to reach past the headers.
	function stubEndlessBody() {
		vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
			const body = new ReadableStream({
				start(controller) {
					init.signal?.addEventListener("abort", () => controller.error(init.signal?.reason));
				},
			});
			return new Response(body, { status: 200 });
		});
	}

	it("covers reading the body", async () => {
		vi.spyOn(AbortSignal, "timeout").mockImplementation(() => {
			const controller = new AbortController();
			setTimeout(() => controller.abort(new DOMException("timed out", "TimeoutError")), 5);
			return controller.signal;
		});
		stubEndlessBody();
		await expect(runTool({ query: "x" })).rejects.toThrow(new Error("SearchApi Search API timed out after 30s"));
	});

	it("passes the caller's abort through unchanged", async () => {
		stubEndlessBody();
		const controller = new AbortController();
		const search = new SearchApiProvider(KEY).search("x", 5, controller.signal);
		const reason = new Error("stopped by the user");
		controller.abort(reason);
		await expect(search).rejects.toBe(reason);
	});
});
