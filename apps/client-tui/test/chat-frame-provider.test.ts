// cloud-pi client-tui: new file. Tests separatorRows spacing, history retirement handshake, live isolation, and /clear.
import assert from "node:assert/strict";
import { test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import { Container, initTheme, Text } from "@cloud-pi/tui";
import { ChatFrameProvider } from "../src/tui/chat-frame-provider.ts";
import { createTranscriptBlock, renderBlocksWithSeparators, separatorRows } from "../src/tui/transcript-blocks.ts";

function stripRows(rows: readonly string[]): string[] {
	return rows.map(row => stripVTControlCharacters(row).trimEnd());
}

test("separatorRows inserts one blank row between non-compact blocks and none between consecutive compact blocks", async () => {
	await initTheme(false);
	assert.equal(separatorRows(undefined, false), 0);
	assert.equal(separatorRows(undefined, true), 0);
	assert.equal(separatorRows(false, false), 1);
	assert.equal(separatorRows(false, true), 1);
	assert.equal(separatorRows(true, false), 1);
	assert.equal(separatorRows(true, true), 0);

	const blocks = [
		createTranscriptBlock({ id: "1", kind: "pi.user", role: "user", text: "hi" }, t => `[tool] ${t}`),
		createTranscriptBlock({ id: "2", kind: "pi.tool-result", role: "tool", text: "read a.ts" }, t => `[tool] ${t}`),
		createTranscriptBlock({ id: "3", kind: "pi.tool-result", role: "tool", text: "read b.ts" }, t => `[tool] ${t}`),
		createTranscriptBlock({ id: "4", kind: "pi.assistant", role: "assistant", text: "Done." }, t => `[tool] ${t}`),
	];
	const { rows } = renderBlocksWithSeparators(blocks, 60);
	const plain = stripRows(rows);
	const toolA = plain.findIndex(line => line.includes("[tool] read a.ts"));
	const toolB = plain.findIndex(line => line.includes("[tool] read b.ts"));
	const answer = plain.findIndex(line => line.includes("Done."));
	assert.ok(toolA >= 0 && toolB === toolA + 1, "consecutive compact tool blocks should have no blank row between them");
	assert.ok(answer === toolB + 2 && plain[toolB + 1] === "", "assistant block after tool block should have one blank separator row");
});

test("ChatFrameProvider retires committed entries once and keeps live streaming isolated in viewport", async () => {
	await initTheme(false);
	let introStopped = false;
	const welcome = Object.assign(new Text("WELCOME", 0, 0), {
		stopIntro() {
			introStopped = true;
		},
	});
	const footer = new Container();
	footer.addChild(new Text("FOOTER", 0, 0));

	const provider = new ChatFrameProvider({
		welcome,
		footer,
		formatTool: text => `[tool] ${text}`,
		formatPending: () => "Thinking...",
		formatError: error => `Error: ${error}`,
	});

	// Before any chat activity, welcome stays in viewport with no history batch.
	const idlePlan = provider.renderFrame({ columns: 80, rows: 24 });
	assert.equal(idlePlan.history, undefined);
	assert.ok(stripRows(idlePlan.viewport).some(line => line.includes("WELCOME")));
	assert.ok(stripRows(idlePlan.viewport).some(line => line.includes("FOOTER")));
	assert.equal(introStopped, false);

	// First committed user entry retires welcome + user entry in one append batch.
	provider.applyChatState({
		entries: [
			{ id: "1", kind: "pi.user", role: "user", text: "hello" },
			{ id: "live:generation", kind: "live", role: "assistant", text: "Part 1" },
		],
		pending: true,
	});
	const firstPlan = provider.renderFrame({ columns: 80, rows: 24 });
	assert.equal(introStopped, true);
	assert.ok(firstPlan.history);
	assert.equal(firstPlan.history.kind, "append");
	const histText = stripRows(firstPlan.history.rows).join("\n");
	assert.match(histText, /WELCOME/);
	assert.match(histText, /hello/);
	assert.doesNotMatch(histText, /Part 1/);

	// Unacknowledged batch is re-offered identically until acknowledged.
	const retryPlan = provider.renderFrame({ columns: 80, rows: 24 });
	assert.equal(retryPlan.history?.id, firstPlan.history.id);

	// Acknowledge history; subsequent live updates emit no history batch and only update viewport.
	provider.acknowledgeHistory(firstPlan.history.id);
	provider.applyChatState({
		entries: [
			{ id: "1", kind: "pi.user", role: "user", text: "hello" },
			{ id: "live:generation", kind: "live", role: "assistant", text: "Part 1 **bold**" },
		],
		pending: true,
	});
	const streamPlan = provider.renderFrame({ columns: 80, rows: 24 });
	assert.equal(streamPlan.history, undefined);
	const vpText = stripRows(streamPlan.viewport).join("\n");
	assert.match(vpText, /Part 1 bold/);
	assert.match(vpText, /Thinking\.\.\./);
	assert.doesNotMatch(vpText, /hello/);
});

test("clearCommitted hides committed entries via replay without suppressing live streaming", async () => {
	await initTheme(false);
	const welcome = new Text("WELCOME", 0, 0);
	const footer = new Container();
	footer.addChild(new Text("FOOTER", 0, 0));
	const provider = new ChatFrameProvider({
		welcome,
		footer,
		formatTool: text => `[tool] ${text}`,
		formatPending: () => "Thinking...",
		formatError: error => `Error: ${error}`,
	});

	provider.applyChatState({
		entries: [
			{ id: "1", kind: "pi.user", role: "user", text: "old prompt" },
			{ id: "live:generation", kind: "live", role: "assistant", text: "streaming now" },
		],
		pending: true,
	});
	const beforeClear = provider.renderFrame({ columns: 80, rows: 24 });
	provider.acknowledgeHistory(beforeClear.history!.id);

	provider.clearCommitted();
	provider.applyChatState({
		entries: [
			{ id: "1", kind: "pi.user", role: "user", text: "old prompt" },
			{ id: "live:generation", kind: "live", role: "assistant", text: "still streaming" },
		],
		pending: true,
	});
	const afterClear = provider.renderFrame({ columns: 80, rows: 24 });
	assert.equal(afterClear.history?.kind, "replay");
	const replayed = stripRows(afterClear.history?.rows ?? []).join("\n");
	assert.doesNotMatch(replayed, /old prompt/);
	const vp = stripRows(afterClear.viewport).join("\n");
	assert.match(vp, /still streaming/);
});
