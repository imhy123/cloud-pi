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
  assert.ok(
    answer === toolB + 2 && plain[toolB + 1] === "",
    "assistant block after tool block should have one blank separator row",
  );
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

test("ChatFrameProvider merges parallel tool calls with live/committed results and retires in order without replay", async () => {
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

  const assistantEntry = {
    id: "2",
    kind: "pi.assistant",
    role: "assistant" as const,
    status: "committed" as const,
    text: "Checking files",
    blocks: [
      { type: "thinking" as const, thinking: "inspecting two files" },
      { type: "markdown" as const, markdown: "Running checks." },
      { type: "tool_call" as const, callId: "call-a", name: "bash", arguments: { command: "echo alpha" } },
      { type: "tool_call" as const, callId: "call-b", name: "read", arguments: { path: "README.md" } },
    ],
  };

  // 1. Assistant entry commits while pending=true: prose retires via append, both tool calls stay live as single cards.
  provider.applyChatState({
    entries: [{ id: "1", kind: "pi.user", role: "user", status: "committed", text: "check" }, assistantEntry],
    pending: true,
  });
  const step1 = provider.renderFrame({ columns: 100, rows: 30 });
  assert.equal(step1.history?.kind, "append");
  const hist1 = stripRows(step1.history!.rows).join("\n");
  assert.match(hist1, /Running checks\./);
  assert.doesNotMatch(hist1, /echo alpha/);
  const vp1 = stripRows(step1.viewport).join("\n");
  assert.match(vp1, /Bash/);
  assert.match(vp1, /\$ echo alpha/);
  assert.match(vp1, /Read: README\.md/);
  provider.acknowledgeHistory(step1.history!.id);

  // 2. Live streaming output arrives for call-a: updates card A in-place, no history batch or duplicate card.
  provider.applyChatState({
    entries: [
      { id: "1", kind: "pi.user", role: "user", status: "committed", text: "check" },
      assistantEntry,
      {
        id: "live:tool:7",
        kind: "live",
        role: "tool",
        status: "streaming",
        text: "alpha-stream",
        blocks: [{ type: "tool_result", callId: "call-a", toolName: "bash", text: "alpha-stream\n" }],
      },
    ],
    pending: true,
  });
  const step2 = provider.renderFrame({ columns: 100, rows: 30 });
  assert.equal(step2.history, undefined);
  const vp2 = stripRows(step2.viewport).join("\n");
  assert.match(vp2, /Bash.*running…/);
  assert.match(vp2, /alpha-stream/);
  assert.equal(vp2.match(/Bash/g)?.length, 1);

  // 3. Tool B commits BEFORE Tool A finishes: B settles in viewport without retiring out of order.
  const resultB = {
    id: "3",
    kind: "pi.tool-result",
    role: "tool" as const,
    status: "committed" as const,
    text: "readme body",
    blocks: [{ type: "tool_result" as const, callId: "call-b", toolName: "read", text: "readme body", isError: false }],
  };
  provider.applyChatState({
    entries: [
      { id: "1", kind: "pi.user", role: "user", status: "committed", text: "check" },
      assistantEntry,
      resultB,
      {
        id: "live:tool:7",
        kind: "live",
        role: "tool",
        status: "streaming",
        text: "alpha-stream",
        blocks: [{ type: "tool_result", callId: "call-a", toolName: "bash", text: "alpha-stream\n" }],
      },
    ],
    pending: true,
  });
  const step3 = provider.renderFrame({ columns: 100, rows: 30 });
  assert.equal(step3.history, undefined);
  const vp3 = stripRows(step3.viewport).join("\n");
  assert.match(vp3, /Read: README\.md.*1 line/);
  assert.match(vp3, /readme body/);

  // 4. Tool A commits (+ orphan tool_result with unknown callId): A then B retire in original order via append (never replay).
  const resultA = {
    id: "4",
    kind: "pi.tool-result",
    role: "tool" as const,
    status: "committed" as const,
    text: "alpha-done",
    blocks: [
      { type: "tool_result" as const, callId: "call-a", toolName: "bash", text: "alpha-done\n", isError: false },
    ],
  };
  const orphanResult = {
    id: "5",
    kind: "pi.tool-result",
    role: "tool" as const,
    status: "committed" as const,
    text: "orphan-out",
    blocks: [
      { type: "tool_result" as const, callId: "call-orphan", toolName: "edit", text: "orphan-out", isError: false },
    ],
  };
  provider.applyChatState({
    entries: [
      { id: "1", kind: "pi.user", role: "user", status: "committed", text: "check" },
      assistantEntry,
      resultB,
      resultA,
      orphanResult,
    ],
    pending: false,
  });
  const step4 = provider.renderFrame({ columns: 100, rows: 30 });
  assert.equal(step4.history?.kind, "append");
  const hist4 = stripRows(step4.history!.rows).join("\n");
  const posA = hist4.indexOf("$ echo alpha");
  const posB = hist4.indexOf("README.md");
  const posOrphan = hist4.indexOf("orphan-out");
  assert.ok(posA >= 0 && posB > posA && posOrphan > posB, "expected A, B, and orphan to retire in original order");
  assert.equal(hist4.match(/alpha-done/g)?.length, 1);
  provider.acknowledgeHistory(step4.history!.id);

  // 5. Committed assistant call without result when session is idle/aborted retires cleanly as aborted.
  provider.applyChatState({
    entries: [
      {
        id: "6",
        kind: "pi.assistant",
        role: "assistant",
        status: "committed",
        stopReason: "aborted",
        text: "cancelled",
        blocks: [{ type: "tool_call", callId: "call-c", name: "bash", arguments: { command: "sleep 10" } }],
      },
    ],
    pending: false,
  });
  const step5 = provider.renderFrame({ columns: 100, rows: 30 });
  assert.equal(step5.history?.kind, "append");
  const hist5 = stripRows(step5.history!.rows).join("\n");
  assert.match(hist5, /Bash.*aborted/);
});
