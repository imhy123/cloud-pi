// cloud-pi client-tui: new file. Unit tests for typed protocol ConversationMessage -> ChatEntry rendering.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CLIENT_CAPABILITY_PRESETS, resolveDisplayCapabilities } from "@cloud-pi/protocol";
import { renderConversationMessage, renderConversationMessages } from "../src/chat/view-parser.ts";

test("renderConversationMessages formats user, assistant, tool, and image blocks according to capabilities", () => {
  const entries = renderConversationMessages(
    [
      { id: "1", role: "user", status: "committed", kind: "pi.user", blocks: [{ type: "text", text: "hello" }] },
      {
        id: "2",
        role: "assistant",
        status: "committed",
        kind: "pi.assistant",
        blocks: [
          { type: "thinking", thinking: "plan" },
          { type: "tool_call", name: "read", arguments: { path: "a.ts" } },
          { type: "markdown", markdown: "**done**" },
        ],
      },
      {
        id: "3",
        role: "tool",
        status: "committed",
        kind: "pi.tool-result",
        blocks: [{ type: "tool_result", toolName: "read", text: "file body" }],
      },
    ],
    CLIENT_CAPABILITY_PRESETS.tui,
  );

  assert.equal(entries.length, 3);
  assert.equal(entries[0]?.text, "hello");
  assert.equal(entries[0]?.status, "committed");
  assert.equal(entries[1]?.text, '[thinking] plan\n[tool read] {"path":"a.ts"}\n**done**');
  assert.equal(entries[1]?.blocks?.length, 3);
  assert.equal(entries[2]?.text, "read: file body");
  assert.equal(entries[2]?.blocks?.[0]?.type, "tool_result");
});

test("renderConversationMessage hides thinking blocks when thinking capability is disabled", () => {
  const entry = renderConversationMessage(
    {
      id: "live:generation",
      role: "assistant",
      status: "streaming",
      blocks: [
        { type: "thinking", thinking: "hidden" },
        { type: "markdown", markdown: "visible" },
      ],
    },
    resolveDisplayCapabilities("tui", { thinking: false }),
  );
  assert.equal(entry.id, "live:generation");
  assert.equal(entry.kind, "live");
  assert.equal(entry.role, "assistant");
  assert.equal(entry.status, "streaming");
  assert.equal(entry.text, "visible");
  assert.deepEqual(entry.blocks, [{ type: "markdown", markdown: "visible" }]);
});
