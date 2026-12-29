import type { SearchProvider, SearchResponse, SearchResult } from "./types.ts";

const SEARCHAPI_API_URL = "https://www.searchapi.io/api/v1/search";
const SEARCHAPI_TIMEOUT_MS = 30_000;
// Google serves many organic links as an opaque redirect under this prefix.
const GOOGLE_REDIRECT_PREFIX = "https://www.google.com/goto?";
const INLINE_IMAGE_REGEX = /data:image\/\S*/gi;
// A key outside this range makes fetch() throw an error that quotes the header.
const SENDABLE_KEY_REGEX = /^[\x21-\x7e]+$/;

export const SEARCHAPI_API_KEY_ENV_VAR = "SEARCHAPI_API_KEY";
export const SEARCHAPI_PROVIDER_META = {
	name: "searchapi",
	label: "SearchApi",
	envVar: SEARCHAPI_API_KEY_ENV_VAR,
	roles: ["search"] as const,
} as const;

interface SearchApiRawResponse {
	error?: unknown;
	organic_results?: unknown;
	search_metadata?: { status?: unknown } | null;
}

// Text fields only: a nested value or an inlined base64 image never gets through.
function toText(value: unknown): string {
	return typeof value === "string" ? value.replace(INLINE_IMAGE_REGEX, "").trim() : "";
}

function normalizeSearchApiResults(rows: unknown[]): SearchResult[] {
	return rows.flatMap((row) => {
		const { title: rawTitle, link, snippet, domain } = (row ?? {}) as Record<string, unknown>;
		const url = toText(link);
		if (!/^https?:\/\//.test(url)) return [];
		const title = toText(rawTitle) || url;
		const site = toText(domain);
		return [
			{
				// The redirect hides the publisher, so the title names the site.
				title: site && url.startsWith(GOOGLE_REDIRECT_PREFIX) ? `${title} (${site})` : title,
				url,
				snippet: toText(snippet),
			},
		];
	});
}

export class SearchApiProvider implements SearchProvider {
	readonly name = SEARCHAPI_PROVIDER_META.name;
	readonly label = SEARCHAPI_PROVIDER_META.label;
	readonly envVar = SEARCHAPI_PROVIDER_META.envVar;

	constructor(private readonly apiKey: string) {}

	async search(query: string, maxResults: number, signal?: AbortSignal): Promise<SearchResponse> {
		if (!this.apiKey) {
			throw new Error(`${this.envVar} is not set. Run /web-tools to configure, or export the env var.`);
		}
		if (!SENDABLE_KEY_REGEX.test(this.apiKey)) {
			throw new Error(`${this.envVar} contains invalid characters. Run /web-tools to set it again.`);
		}

		const raw = await this.request(query, signal);
		return { query, results: normalizeSearchApiResults(this.organicRows(raw)).slice(0, maxResults) };
	}

	// Error messages carry the status only: the response body is vendor text that
	// can quote the request back.
	private async request(query: string, signal?: AbortSignal): Promise<SearchApiRawResponse> {
		const timeout = AbortSignal.timeout(SEARCHAPI_TIMEOUT_MS);
		const url = `${SEARCHAPI_API_URL}?${new URLSearchParams({ engine: "google", q: query })}`;
		let res: Response;
		let body: string;
		try {
			res = await fetch(url, {
				headers: { Accept: "application/json", Authorization: `Bearer ${this.apiKey}` },
				redirect: "manual",
				signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
			});
			body = await res.text();
		} catch {
			signal?.throwIfAborted();
			if (timeout.aborted) {
				throw new Error(`${this.label} Search API timed out after ${SEARCHAPI_TIMEOUT_MS / 1000}s`);
			}
			throw new Error(`${this.label} Search API request failed: network error`);
		}

		if (!res.ok) {
			const hint = res.status === 401 || res.status === 403 ? `. Check ${this.envVar} or run /web-tools.` : "";
			throw new Error(`${this.label} Search API error (${res.status})${hint}`);
		}
		try {
			return (JSON.parse(body) ?? {}) as SearchApiRawResponse;
		} catch {
			throw new Error(`${this.label} Search API returned an invalid response`);
		}
	}

	// Google finding nothing arrives as HTTP 200 with an `error` sentence and no
	// rows. That one sentence is an empty result; any other `error` is a failure.
	private organicRows(raw: SearchApiRawResponse): unknown[] {
		if (raw.error) {
			if (typeof raw.error === "string" && raw.error.includes("return any results")) return [];
			throw new Error(`${this.label} Search API reported a search error`);
		}
		if (Array.isArray(raw.organic_results)) return raw.organic_results;
		if (raw.organic_results === undefined && raw.search_metadata?.status === "Success") return [];
		throw new Error(`${this.label} Search API returned an invalid response`);
	}
}
