// cloud-pi client-tui: new file. Unit tests for omp-aligned assistant block rendering, tool cards, and Ctrl+O expand toggle.
import assert from "node:assert/strict";
import { test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import { Container, initTheme, Text } from "@cloud-pi/tui";
import { ChatFrameProvider } from "../src/tui/chat-frame-provider.ts";
import { createToolExecutionBlock, createTranscriptBlock } from "../src/tui/transcript-blocks.ts";
import {
  createToolExecutionComponent,
  formatToolCallDescription,
  sanitizeToolOutput,
} from "../src/tui/tool-renderer.ts";

function plainText(lines: readonly string[]): string {
  return lines.map(line => stripVTControlCharacters(line).trimEnd()).join("\n");
}

test("tool_call arguments preserve glob asterisks and quotes instead of being eaten by Markdown", async () => {
  await initTheme(false);
  const block = createTranscriptBlock(
    {
      id: "10",
      kind: "pi.assistant",
      role: "assistant",
      status: "committed",
      text: "fallback",
      blocks: [
        { type: "markdown", markdown: "Checking **files**." },
        {
          type: "tool_call",
          name: "bash",
          arguments: { command: 'find . -maxdepth 2 -name "*.md" -o -name "*.toml" && ls -d */' },
        },
        {
          type: "tool_call",
          name: "read",
          arguments: { path: "AGENTS.md" },
        },
      ],
    },
    t => t,
  );
  const rendered = plainText(block.component.render(120));
  assert.match(rendered, /Checking files\./);
  assert.match(rendered, /\*\.md/);
  assert.match(rendered, /\*\.toml/);
  assert.match(rendered, /ls -d \*\//);
  assert.match(rendered, /Read: AGENTS\.md/);
  assert.equal(
    formatToolCallDescription("read", { path: "src/index.ts", offset: 1, limit: 50 }),
    "src/index.ts (1+50)",
  );
});

test("thinking block collapses to preview by default and expands when expanded=true", async () => {
  await initTheme(false);
  const entry = {
    id: "11",
    kind: "pi.assistant",
    role: "assistant" as const,
    status: "committed" as const,
    text: "answer",
    blocks: [
      { type: "thinking" as const, thinking: "line 1\nline 2\nline 3\nline 4\nline 5" },
      { type: "markdown" as const, markdown: "Final answer." },
    ],
  };
  const collapsed = createTranscriptBlock(entry, t => t, { expanded: false });
  const collapsedText = plainText(collapsed.component.render(100));
  assert.match(collapsedText, /Thought/);
  assert.match(collapsedText, /line 1/);
  assert.match(collapsedText, /2 more lines/);
  assert.doesNotMatch(collapsedText, /line 5/);

  collapsed.refreshTheme(t => t, true);
  const expandedText = plainText(collapsed.component.render(100));
  assert.match(expandedText, /line 5/);
  assert.match(expandedText, /Final answer\./);
});

test("tool_result renders framedToolCard with tail preview for bash, head preview for read, and strips <harness> errors", async () => {
  await initTheme(false);
  const bashLines = Array.from({ length: 12 }, (_, i) => `bash-out-${i + 1}`).join("\n");
  const bashBlock = createTranscriptBlock(
    {
      id: "12",
      kind: "pi.tool-result",
      role: "tool",
      status: "committed",
      text: `bash: ${bashLines}`,
      blocks: [{ type: "tool_result", toolName: "bash", text: bashLines, isError: false }],
    },
    t => t,
    { expanded: false },
  );
  const bashCollapsed = plainText(bashBlock.component.render(100));
  assert.match(bashCollapsed, /Bash/);
  assert.match(bashCollapsed, /12 lines/);
  assert.match(bashCollapsed, /bash-out-12/);
  assert.doesNotMatch(bashCollapsed, /bash-out-1\b/);
  assert.doesNotMatch(bashCollapsed, /Tool: bash:/);

  bashBlock.refreshTheme(t => t, true);
  const bashExpanded = plainText(bashBlock.component.render(100));
  assert.match(bashExpanded, /bash-out-1\b/);
  assert.match(bashExpanded, /bash-out-12/);

  const sanitized = sanitizeToolOutput("<harness>\n[error] Command exited with code 1\n</harness>");
  assert.equal(sanitized.isError, true);
  assert.equal(sanitized.text, "Error: Command exited with code 1");
});

test("ChatFrameProvider.toggleExpanded flips expanded state and schedules history replay", async () => {
  await initTheme(false);
  const welcome = new Text("WELCOME", 0, 0);
  const footer = new Container();
  footer.addChild(new Text("FOOTER", 0, 0));
  const provider = new ChatFrameProvider({
    welcome,
    footer,
    formatTool: t => t,
    formatPending: () => "Thinking...",
    formatError: err => err,
  });
  const lines = Array.from({ length: 10 }, (_, i) => `row-${i + 1}`).join("\n");
  provider.applyChatState({
    entries: [
      {
        id: "1",
        kind: "pi.tool-result",
        role: "tool",
        status: "committed",
        text: lines,
        blocks: [{ type: "tool_result", toolName: "read", text: lines }],
      },
    ],
    pending: false,
  });
  const initial = provider.renderFrame({ columns: 100, rows: 24 });
  assert.equal(provider.expanded, false);
  assert.ok(initial.history);
  const collapsedHist = plainText(initial.history.rows);
  assert.match(collapsedHist, /row-1\b/);
  assert.doesNotMatch(collapsedHist, /row-10\b/);
  provider.acknowledgeHistory(initial.history.id);

  assert.equal(provider.toggleExpanded(), true);
  const replayed = provider.renderFrame({ columns: 100, rows: 24 });
  assert.equal(replayed.history?.kind, "replay");
  const expandedHist = plainText(replayed.history!.rows);
  assert.match(expandedHist, /row-10\b/);
});

test("createToolExecutionComponent renders two-section Bash cards, compact Read cards, and visual-width clamping", async () => {
  await initTheme(false);
  const bashOutput = Array.from({ length: 12 }, (_, i) => `line-${i + 1}`).join("\n");
  const bashBlock = createToolExecutionBlock(
    "tool:bash-1",
    {
      callId: "bash-1",
      name: "bash",
      arguments: { command: "echo one\necho two" },
      result: { type: "tool_result", callId: "bash-1", toolName: "bash", text: bashOutput, isError: false },
      phase: "success",
    },
    { expanded: false },
  );
  const bashText = plainText(bashBlock.component.render(90));
  assert.match(bashText, /Bash.*12 lines/);
  assert.match(bashText, /\$ echo one/);
  assert.match(bashText, /echo two/);
  assert.match(bashText, /Output/);
  assert.match(bashText, /line-12/);
  assert.doesNotMatch(bashText, /\bline-1\b/);

  bashBlock.refreshTheme(t => t, true);
  const bashExpanded = plainText(bashBlock.component.render(90));
  assert.match(bashExpanded, /\bline-1\b/);
  assert.match(bashExpanded, /\bline-12\b/);

  const runningText = plainText(
    createToolExecutionComponent(
      {
        callId: "bash-run",
        name: "bash",
        arguments: { command: "sleep 1" },
        result: { type: "tool_result", callId: "bash-run", toolName: "bash", text: "partial\n" },
        phase: "running",
      },
      { expanded: false },
    ).render(80),
  );
  assert.match(runningText, /Bash.*running…/);
  assert.match(runningText, /\$ sleep 1/);
  assert.match(runningText, /partial/);

  const abortedText = plainText(
    createToolExecutionComponent(
      {
        callId: "bash-abort",
        name: "bash",
        arguments: { command: "pwd" },
        phase: "aborted",
      },
      { expanded: false },
    ).render(80),
  );
  assert.match(abortedText, /Bash.*aborted/);

  const readText = plainText(
    createToolExecutionComponent(
      {
        callId: "read-1",
        name: "read",
        arguments: { path: "src/index.ts", offset: 1, limit: 20 },
        result: { type: "tool_result", callId: "read-1", toolName: "read", text: "export const ok = true;\n" },
        phase: "success",
      },
      { expanded: false },
    ).render(100),
  );
  assert.match(readText, /Read: src\/index\.ts \(1\+20\).*1 line/);
  assert.match(readText, /export const ok = true;/);

  // A single unwrapped line much wider than contentWidth must be capped visually in collapsed mode.
  const wideLine = "x".repeat(600);
  const clampedRows = createToolExecutionComponent(
    {
      callId: "bash-wide",
      name: "bash",
      arguments: { command: "cat wide.json" },
      result: { type: "tool_result", callId: "bash-wide", toolName: "bash", text: wideLine },
      phase: "success",
    },
    { expanded: false },
  ).render(50);
  assert.ok(clampedRows.length <= 16, `expected visual cap to keep card compact, got ${clampedRows.length} rows`);
});
