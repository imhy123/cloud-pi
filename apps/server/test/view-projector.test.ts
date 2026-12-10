// cloud-pi: new test. Unit tests for server-side pi-durable -> protocol ConversationMessage projection.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  projectConversationEntries,
  projectConversationView,
  projectLiveMessages,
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
