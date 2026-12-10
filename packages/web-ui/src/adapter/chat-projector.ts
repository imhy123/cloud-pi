// cloud-pi-web-ui: new file. Pure projector from protocol conversation messages into display nodes.
// See PATCHES.md.
import type { ContentBlock, ConversationMessage, MessageUsage, ToolResultContentBlock } from "@cloud-pi/protocol";

export type ToolResultView = ToolResultContentBlock;

export type ChatBlock =
  | Exclude<ContentBlock, { type: "tool_call" }>
  | {
      readonly type: "tool_call";
      readonly callId?: string;
      readonly name: string;
      readonly arguments: unknown;
      readonly result?: ToolResultView;
      readonly resultStatus?: ConversationMessage["status"];
    };

export interface ChatNode {
  readonly id: string;
  readonly role: ConversationMessage["role"];
  readonly status: ConversationMessage["status"];
  readonly kind?: string;
  readonly blocks: readonly ChatBlock[];
  readonly stopReason?: string;
  readonly usage?: MessageUsage;
}

export function mergeConversation(
  committed: readonly ConversationMessage[],
  live: readonly ConversationMessage[],
): ConversationMessage[] {
  const map = new Map<string, ConversationMessage>();
  for (const message of committed) map.set(message.id, message);
  for (const message of live) map.set(message.id, message);
  return [...map.values()].sort((left, right) => {
    const liveLeft = left.id.startsWith("live:");
    const liveRight = right.id.startsWith("live:");
    if (liveLeft !== liveRight) return liveLeft ? 1 : -1;
    return left.id.localeCompare(right.id, "en", { numeric: true });
  });
}

/**
 * Fold tool results into the assistant tool calls they answer. A result without a
 * call stays visible as its own node; a result consumed by a call is not repeated.
 */
export function projectChat(
  committed: readonly ConversationMessage[],
  live: readonly ConversationMessage[],
): ChatNode[] {
  const messages = mergeConversation(committed, live);
  const results = new Map<string, { readonly block: ToolResultView; readonly status: ConversationMessage["status"] }>();
  const calls = new Set<string>();
  for (const message of messages) {
    for (const block of message.blocks) {
      if (block.type === "tool_result" && block.callId) {
        const existing = results.get(block.callId);
        // Never let a streaming live result overwrite a committed result for the same callId.
        if (!existing || existing.status !== "committed" || message.status === "committed") {
          results.set(block.callId, { block, status: message.status });
        }
      }
      if (block.type === "tool_call" && block.callId) calls.add(block.callId);
    }
  }
  const nodes: ChatNode[] = [];
  for (const message of messages) {
    if (message.role === "tool") {
      const result = message.blocks.find((block): block is ToolResultView => block.type === "tool_result");
      if (result?.callId && calls.has(result.callId)) {
        continue;
      }
      nodes.push({
        id: message.id,
        role: message.role,
        status: message.status,
        ...(message.kind ? { kind: message.kind } : {}),
        blocks: message.blocks as ChatBlock[],
        ...(message.stopReason ? { stopReason: message.stopReason } : {}),
        ...(message.usage ? { usage: message.usage } : {}),
      });
      continue;
    }
    const blocks: ChatBlock[] = message.blocks.map(block => {
      if (block.type !== "tool_call") return block;
      const matched = block.callId ? results.get(block.callId) : undefined;
      return {
        type: "tool_call",
        ...(block.callId ? { callId: block.callId } : {}),
        name: block.name,
        arguments: block.arguments,
        ...(matched ? { result: matched.block, resultStatus: matched.status } : {}),
      };
    });
    nodes.push({
      id: message.id,
      role: message.role,
      status: message.status,
      ...(message.kind ? { kind: message.kind } : {}),
      blocks,
      ...(message.stopReason ? { stopReason: message.stopReason } : {}),
      ...(message.usage ? { usage: message.usage } : {}),
    });
  }
  return nodes;
}
