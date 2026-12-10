// cloud-pi-web-ui: new test. Protocol messages fold into chat nodes with tool results attached.
import { describe, expect, it } from "vitest";
import type { ConversationMessage } from "@cloud-pi/protocol";
import { mergeConversation, projectChat } from "../src/adapter/chat-projector.ts";

const user: ConversationMessage = {
  id: "1",
  role: "user",
  status: "committed",
  blocks: [{ type: "text", text: "hi" }],
};
const assistant: ConversationMessage = {
  id: "2",
  role: "assistant",
  status: "committed",
  blocks: [
    { type: "markdown", markdown: "checking" },
    { type: "tool_call", callId: "call-1", name: "bash", arguments: { command: "ls" } },
  ],
};
const result: ConversationMessage = {
  id: "3",
  role: "tool",
  status: "committed",
  blocks: [{ type: "tool_result", callId: "call-1", toolName: "bash", text: "a.txt", isError: false }],
};
const live: ConversationMessage = {
  id: "live:generation",
  role: "assistant",
  status: "streaming",
  blocks: [{ type: "markdown", markdown: "streaming" }],
};

describe("chat projector", () => {
  it("folds a tool result into its call and keeps live output last", () => {
    const nodes = projectChat([user, assistant, result], [live]);
    expect(nodes.map(node => node.id)).toEqual(["1", "2", "live:generation"]);
    const call = nodes[1]?.blocks[1];
    expect(call?.type).toBe("tool_call");
    if (call?.type === "tool_call") {
      expect(call.result?.text).toBe("a.txt");
      expect(call.arguments).toEqual({ command: "ls" });
    }
  });

  it("keeps an unmatched tool result as its own node", () => {
    const orphan = {
      ...result,
      id: "4",
      blocks: [{ type: "tool_result" as const, callId: "missing", toolName: "read", text: "x" }],
    };
    const nodes = projectChat([orphan], []);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]?.role).toBe("tool");
  });

  it("merges live ids over committed ids", () => {
    const merged = mergeConversation(
      [user],
      [{ ...user, status: "streaming", blocks: [{ type: "text", text: "edit" }] }],
    );
    expect(merged).toHaveLength(1);
    expect(merged[0]?.status).toBe("streaming");
  });

  it("attaches streaming live tool results and lets committed results win", () => {
    const liveTool: ConversationMessage = {
      id: "live:tool:7",
      role: "tool",
      status: "streaming",
      blocks: [{ type: "tool_result", callId: "call-1", toolName: "bash", text: "partial" }],
    };
    const streamingNodes = projectChat([assistant], [liveTool]);
    expect(streamingNodes).toHaveLength(1);
    const streamingCall = streamingNodes[0]?.blocks[1];
    expect(streamingCall?.type).toBe("tool_call");
    if (streamingCall?.type === "tool_call") {
      expect(streamingCall.result?.text).toBe("partial");
      expect(streamingCall.resultStatus).toBe("streaming");
    }

    const committedNodes = projectChat([assistant, result], [liveTool]);
    expect(committedNodes).toHaveLength(1);
    const committedCall = committedNodes[0]?.blocks[1];
    if (committedCall?.type === "tool_call") {
      expect(committedCall.result?.text).toBe("a.txt");
      expect(committedCall.resultStatus).toBe("committed");
    }
  });
});
