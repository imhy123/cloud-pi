// cloud-pi: new test. Unit tests for server-side pi-durable -> protocol ConversationMessage projection.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  projectConversationEntries,
  projectConversationView,
  projectLiveMessages,
  projectServerStatus,
} from "../src/runtime/view-projector.ts";

test("projectConversationEntries normalizes numeric IDs, projects markdown/thinking/tool blocks, and skips non-chat entries", () => {
  const messages = projectConversationEntries([
    null,
    { id: 0, kind: "pi.user", model: [{ content: "ignored zero id" }] },
    { id: 1, kind: "pi.user", model: [{ content: "hello" }] },
    {
      id: 2,
      kind: "pi.assistant",
      model: [
        {
          content: [
            { type: "thinking", thinking: "plan" },
            { type: "toolCall", id: "call-1", name: "read", arguments: { path: "a.ts" } },
            { type: "text", text: "done" },
          ],
        },
      ],
    },
    {
      id: "3",
      kind: "pi.tool-result",
      model: [{ toolCallId: "call-1", toolName: "read", content: "file body", isError: false }],
    },
    { id: 4, kind: "pi.reset", model: [{ content: "non-chat" }] },
  ]);
  assert.deepEqual(messages, [
    { id: "1", role: "user", status: "committed", kind: "pi.user", blocks: [{ type: "text", text: "hello" }] },
    {
      id: "2",
      role: "assistant",
      status: "committed",
      kind: "pi.assistant",
      blocks: [
        { type: "thinking", thinking: "plan" },
        { type: "tool_call", callId: "call-1", name: "read", arguments: { path: "a.ts" } },
        { type: "markdown", markdown: "done" },
      ],
    },
    {
      id: "3",
      role: "tool",
      status: "committed",
      kind: "pi.tool-result",
      blocks: [{ type: "tool_result", callId: "call-1", toolName: "read", text: "file body", isError: false }],
    },
  ]);
});

test("projectLiveMessages and projectConversationView project streaming assistant and tool state safely", () => {
  assert.deepEqual(projectLiveMessages(undefined), []);
  assert.deepEqual(projectConversationView(null), { entries: [], live: [] });

  const projected = projectConversationView({
    entries: [{ id: 10, kind: "pi.user", model: [{ content: "prompt" }] }],
    docs: {
      "pi.live": {
        generation: { message: { content: [{ type: "text", text: "streaming..." }] } },
        tools: [
          { taskId: 7, callId: "call-7", status: "running", name: "bash", output: "ok" },
          { taskId: 8 },
          { taskId: 9, callId: "call-9", status: "running", name: "read", output: "" },
          { taskId: 10, callId: "call-10", status: "done", name: "bash", output: "stale" },
        ],
      },
    },
  });
  assert.deepEqual(projected, {
    entries: [
      { id: "10", role: "user", status: "committed", kind: "pi.user", blocks: [{ type: "text", text: "prompt" }] },
    ],
    live: [
      {
        id: "live:generation",
        role: "assistant",
        status: "streaming",
        kind: "live",
        blocks: [{ type: "markdown", markdown: "streaming..." }],
      },
      {
        id: "live:tool:7",
        role: "tool",
        status: "streaming",
        kind: "live",
        blocks: [{ type: "tool_result", callId: "call-7", toolName: "bash", text: "ok" }],
      },
      {
        id: "live:tool:8",
        role: "tool",
        status: "streaming",
        kind: "live",
        blocks: [{ type: "status", text: "tool…" }],
      },
      {
        id: "live:tool:9",
        role: "tool",
        status: "streaming",
        kind: "live",
        blocks: [{ type: "tool_result", callId: "call-9", toolName: "read", text: "" }],
      },
    ],
  });
});

test("projectServerStatus isolates post-compaction context usage from cumulative usage and collects concurrent phases", () => {
  const status = projectServerStatus(
    {
      entries: [
        {
          id: 1,
          kind: "pi.assistant",
          model: [{ usage: { input: 90_000, output: 1_000, totalTokens: 91_000 } }],
        },
        { id: 2, kind: "pi.compaction-summary", model: [{ content: "summary" }] },
        {
          id: 3,
          kind: "pi.assistant",
          model: [{ usage: { input: 10_000, cacheRead: 20_000, cacheWrite: 2_000, output: 500, totalTokens: 32_500 } }],
        },
      ],
      docs: {
        "pi.usage": {
          models: {
            "fixture/m": {
              input: 100_000,
              output: 1_500,
              cacheRead: 20_000,
              cacheWrite: 2_000,
              totalTokens: 123_500,
              cost: { total: 0.42 },
            },
          },
        },
        "pi.live": {
          run: { turns: 3 },
          compactions: [{ taskId: "c1" }],
          tools: [
            { taskId: 1, name: "bash", status: "running" },
            { taskId: 2, name: "read", status: "done" },
          ],
        },
      },
    },
    {
      conversationId: "7",
      epoch: 2,
      role: "writer",
      pending: true,
      model: { provider: "fixture", id: "m", name: "M", source: "client", contextWindow: 128_000 },
    },
  );
  assert.deepEqual(status.session, {
    conversationId: "7",
    epoch: 2,
    role: "writer",
    turns: 3,
    entriesCount: 3,
  });
  assert.deepEqual(status.run, {
    phases: ["compacting", "tools", "streaming"],
    activeTools: [{ name: "bash", status: "running" }],
  });
  assert.deepEqual(status.context, {
    usedTokens: 32_000,
    limitTokens: 128_000,
    usedPercent: 25,
    remainingPercent: 75,
  });
  assert.deepEqual(status.usage, {
    inputTokens: 100_000,
    outputTokens: 1_500,
    cacheReadTokens: 20_000,
    cacheWriteTokens: 2_000,
    totalTokens: 123_500,
    costUsd: 0.42,
  });

  const afterCompaction = projectServerStatus(
    {
      entries: [
        { id: 1, kind: "pi.assistant", model: [{ usage: { input: 90_000, output: 1_000, totalTokens: 91_000 } }] },
        { id: 2, kind: "pi.compaction", model: [{ content: "compacted" }] },
      ],
      docs: {},
    },
    {
      conversationId: "7",
      epoch: 2,
      role: "writer",
      pending: false,
      model: { provider: "fixture", id: "m", name: "M", source: "client", contextWindow: 128_000 },
    },
  );
  assert.equal(afterCompaction.context.usedTokens, 0);
  assert.equal(afterCompaction.context.usedPercent, 0);
  assert.deepEqual(afterCompaction.run.phases, []);
});
