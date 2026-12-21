import type { Theme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { makeTheme } from "@juicesharp/rpiv-test-utils";
import { describe, expect, it } from "vitest";
import type { QuestionData } from "../../../tool/types.ts";
import { OptionListView } from "../option-list-view.ts";
import type { WrappingSelectItem } from "../wrapping-select.ts";
import { PreviewBlockRenderer } from "./preview-block-renderer.ts";
import { renderBorderedBox } from "./preview-box-renderer.ts";
import { adaptiveLeftWidth } from "./preview-layout-decider.ts";
import { PreviewPane } from "./preview-pane.ts";

// Preview scrolling: Shift+↑/↓ move a window over a preview taller than the rows its box was
// fitted to (#210), and the bottom border reports what is hidden in each direction.
// Real Markdown here (preview-pane.test.ts stubs it to one line).

const theme = makeTheme() as unknown as Theme;
const selectTheme = {
	selectedPrefix: (t: string) => t,
	selectedText: (t: string) => t,
	description: (t: string) => t,
	scrollInfo: (t: string) => t,
};
const identity = (t: string) => t;
const markdownTheme = {
	heading: identity,
	link: identity,
	linkUrl: identity,
	code: identity,
	codeBlock: identity,
	codeBlockBorder: identity,
	quote: identity,
	quoteBorder: identity,
	hr: identity,
	listBullet: identity,
	bold: identity,
	italic: identity,
	strikethrough: identity,
	underline: identity,
} as never;
const strip = (l: string) => l.replace(/\x1b\[[0-9;:]*m/g, "");

const code = (n: number, tag: string) =>
	`\`\`\`\n${Array.from({ length: n }, (_, i) => `${tag}${i + 1}`).join("\n")}\n\`\`\``;

/** 40 content rows; the side-by-side budget is 20 − 2 border − 2 affordance = 16 rows. */
const LONG = 40;
const WINDOW = 16;
const MAX_SCROLL = LONG - WINDOW;

const question: QuestionData = {
	question: "Which layout?",
	header: "Layout",
	options: [
		{ label: "Layout 1", description: "", preview: code(LONG, "P1_") },
		{ label: "Layout 2", description: "", preview: "one line" },
	],
};

const newBlock = () => new PreviewBlockRenderer({ question, theme, markdownTheme, notesKey: "n" });
const clean = (lines: string[]) => lines.map(strip);
const bottomBorder = (lines: string[]) => clean(lines).find((l) => l.startsWith("└")) ?? "";
const body = (lines: string[]) => clean(lines).join("\n");

describe("PreviewBlockRenderer — scrolling a taller-than-fitted preview", () => {
	it("shows the top of the preview and points at the key that scrolls down", () => {
		const block = newBlock();
		const lines = block.renderBlock(60, 0, "side-by-side", "add");
		expect(body(lines)).toContain("P1_1");
		expect(body(lines)).not.toContain(`P1_${WINDOW + 1}`);
		expect(bottomBorder(lines)).toContain(`✂ ${MAX_SCROLL} lines hidden · Shift+↓ ▼`);
		expect(block.lastClampedScroll).toBe(0);
		expect(block.lastMaxScroll).toBe(MAX_SCROLL);
	});

	it("scrolls the window and reports rows above and below", () => {
		const block = newBlock();
		const lines = block.renderBlock(60, 0, "side-by-side", "add", undefined, 10);
		expect(body(lines)).toContain("P1_11");
		expect(body(lines)).not.toContain("P1_10");
		expect(bottomBorder(lines)).toContain(`▲ 10 above · ${MAX_SCROLL - 10} below · Shift+↑/↓ ▼`);
		expect(block.lastClampedScroll).toBe(10);
	});

	it("clamps an offset past the end and says which key scrolls back", () => {
		const block = newBlock();
		const lines = block.renderBlock(60, 0, "side-by-side", "add", undefined, 999);
		expect(body(lines)).toContain(`P1_${LONG}`);
		expect(bottomBorder(lines)).toContain(`▲ ${MAX_SCROLL} lines hidden · Shift+↑`);
		expect(block.lastClampedScroll).toBe(MAX_SCROLL);
		expect(block.lastMaxScroll).toBe(MAX_SCROLL);
	});

	it("keeps the block height stable across offsets", () => {
		const block = newBlock();
		const height = block.blockHeight(60, 0, "side-by-side");
		for (const offset of [0, 10, MAX_SCROLL, 999]) {
			expect(block.renderBlock(60, 0, "side-by-side", "add", undefined, offset).length).toBe(height);
		}
	});

	it("scrolls inside a box fitted to a row allowance", () => {
		const block = newBlock();
		const lines = block.renderBlock(60, 0, "side-by-side", "add", 8, 4);
		expect(lines).toHaveLength(8);
		expect(body(lines)).toContain("P1_5");
		expect(bottomBorder(lines)).toContain("▲ 4 above · 30 below · Shift+↑/↓ ▼");
		expect(block.lastMaxScroll).toBe(LONG - 6);
	});

	it("reports no overflow when the preview fits", () => {
		const block = newBlock();
		const lines = block.renderBlock(60, 1, "side-by-side", "add", undefined, 10);
		expect(block.lastMaxScroll).toBe(0);
		expect(block.lastClampedScroll).toBe(0);
		expect(bottomBorder(lines)).not.toContain("hidden");
	});

	it("reports nothing scrollable when not even one row fits", () => {
		const block = newBlock();
		expect(block.renderBlock(60, 0, "side-by-side", "add", 2, 10)).toEqual([]);
		expect(block.lastMaxScroll).toBe(0);
		expect(block.lastClampedScroll).toBe(0);
	});
});

describe("renderBorderedBox — scroll indicator", () => {
	it("keeps the legacy indicator when no scroll state is passed", () => {
		const out = renderBorderedBox(["a"], 40, (s) => s, 5);
		expect(out.at(-1)).toContain("✂ ── 5 lines hidden ──");
	});

	it("truncates an indicator too wide for the frame instead of widening it", () => {
		const out = renderBorderedBox(["a"], 14, (s) => s, 30, { above: 10, below: 20 });
		const bottom = out.at(-1) ?? "";
		expect(visibleWidth(bottom)).toBe(14);
		expect(bottom.startsWith("└")).toBe(true);
		expect(bottom.endsWith("┘")).toBe(true);
	});
});

function makePane(q: QuestionData, terminalWidth: number, selectedIndex = 0) {
	const items: WrappingSelectItem[] = q.options.map((o) => ({
		kind: "option" as const,
		label: o.label,
		description: o.description,
	}));
	items.push({ kind: "other", label: "Type something." });
	const optionListView = new OptionListView({ items, theme: selectTheme });
	optionListView.setProps({ selectedIndex, focused: true, inputBuffer: "" });
	const previewBlock = new PreviewBlockRenderer({ question: q, theme, markdownTheme, notesKey: "n" });
	const pane = new PreviewPane({
		question: q,
		theme,
		getTerminalWidth: () => terminalWidth,
		optionListView,
		previewBlock,
	});
	pane.setGlobalLeftWidth((paneWidth) => adaptiveLeftWidth(items, items.length, paneWidth));
	pane.setProps({ notesVisible: false, hasNote: false, selectedIndex, focused: true, inputMode: false });
	return { pane, previewBlock };
}

describe("PreviewPane — scrolling the focused option's preview", () => {
	it.each([
		["side-by-side", 120, 116, MAX_SCROLL],
		["stacked", 90, 86, LONG - 11],
	])("scrolls and reports the frame in the %s layout", (_mode, terminalWidth, paneWidth, maxScroll) => {
		const { pane } = makePane(question, terminalWidth);
		pane.setProps({
			notesVisible: false,
			hasNote: false,
			selectedIndex: 0,
			focused: true,
			inputMode: false,
			previewScroll: 999,
		});
		const lines = pane.render(paneWidth);
		expect(body(lines)).toContain(`P1_${LONG}`);
		expect(body(lines)).not.toContain("P1_1\n");
		expect(pane.lastRenderedScroll).toBe(maxScroll);
		expect(pane.lastMaxScroll).toBe(maxScroll);
		expect(pane.renderedScrollForIndex).toBe(0);
	});

	it("clears the report when no preview is rendered (inline input)", () => {
		const { pane } = makePane(question, 120);
		pane.setProps({
			notesVisible: false,
			hasNote: false,
			selectedIndex: 0,
			focused: true,
			inputMode: true,
			previewScroll: MAX_SCROLL,
		});
		pane.render(116);
		expect(pane.lastRenderedScroll).toBe(0);
		expect(pane.lastMaxScroll).toBe(0);
		expect(pane.renderedScrollForIndex).toBe(-1);
	});
});
