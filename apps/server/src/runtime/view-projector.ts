// cloud-pi: new file. Projects pi-durable conversation entries and pi.live documents into typed protocol messages.
import type { ContentBlock, ConversationMessage } from "@cloud-pi/protocol";

interface RawEntry {
  id?: unknown;
  kind?: unknown;
  model?: unknown;
}

interface RawLiveTool {
  taskId?: unknown;
  callId?: unknown;
  status?: unknown;
  name?: unknown;
  output?: unknown;
}

interface RawLiveDoc {
  generation?: { message?: { content?: unknown } };
  tools?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

// Normalize a pi-durable entry ID (positive integers in production; non-empty strings in fixtures).
function normalizeEntryId(rawId: unknown): string | undefined {
  if (typeof rawId === "number" && Number.isSafeInteger(rawId) && rawId > 0) return String(rawId);
  if (typeof rawId === "string" && rawId !== "") return rawId;
  return undefined;
}

// Extract plain text from a string or array of model content parts.
function extractPlainText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const item of content) {
    if (!isRecord(item)) continue;
    if (item.type === "text" && typeof item.text === "string") parts.push(item.text);
    else if (item.type === "thinking" && typeof item.thinking === "string") parts.push(item.thinking);
  }
  return parts.join("\n");
}

// Project assistant content parts into structured protocol ContentBlock items.
function projectAssistantBlocks(content: unknown): ContentBlock[] {
  if (typeof content === "string") {
    return content ? [{ type: "markdown", markdown: content }] : [];
  }
  if (!Array.isArray(content)) return [];
  const blocks: ContentBlock[] = [];
  for (const item of content) {
    if (!isRecord(item)) continue;
    if (item.type === "text" && typeof item.text === "string") {
      if (item.text) blocks.push({ type: "markdown", markdown: item.text });
    } else if (item.type === "thinking" && typeof item.thinking === "string") {
      if (item.thinking) blocks.push({ type: "thinking", thinking: item.thinking });
    } else if (item.type === "toolCall") {
      const name = typeof item.name === "string" && item.name ? item.name : "?";
      const callId = typeof item.id === "string" && item.id ? item.id : undefined;
      blocks.push({
        type: "tool_call",
        ...(callId ? { callId } : {}),
        name,
        arguments: item.arguments ?? {},
      });
    } else if (item.type === "image" && typeof item.mimeType === "string" && item.mimeType) {
      blocks.push({
        type: "image",
        mimeType: item.mimeType,
        ...(typeof item.data === "string" ? { data: item.data } : {}),
        ...(typeof item.url === "string" ? { url: item.url } : {}),
      });
    }
  }
  return blocks;
}

// Project committed pi-durable entries into typed protocol ConversationMessage records.
export function projectConversationEntries(rawEntries: unknown): ConversationMessage[] {
  if (!Array.isArray(rawEntries)) return [];
  const messages: ConversationMessage[] = [];
  for (const raw of rawEntries) {
    if (!isRecord(raw)) continue;
    const entry = raw as RawEntry;
    if (typeof entry.kind !== "string") continue;
    const id = normalizeEntryId(entry.id);
    if (!id) continue;
    if (!Array.isArray(entry.model) || !isRecord(entry.model[0])) continue;
    const modelMessage = entry.model[0];
    if (entry.kind === "pi.user") {
      const text = extractPlainText(modelMessage.content);
      messages.push({
        id,
        role: "user",
        status: "committed",
        kind: entry.kind,
        blocks: [{ type: "text", text }],
      });
    } else if (entry.kind === "pi.assistant") {
      const blocks = projectAssistantBlocks(modelMessage.content);
      const stopReason =
        typeof modelMessage.stopReason === "string" && modelMessage.stopReason ? modelMessage.stopReason : undefined;
      const rawUsage = isRecord(modelMessage.usage) ? modelMessage.usage : undefined;
      const usage =
        rawUsage &&
        typeof rawUsage.input === "number" &&
        Number.isSafeInteger(rawUsage.input) &&
        rawUsage.input >= 0 &&
        typeof rawUsage.output === "number" &&
        Number.isSafeInteger(rawUsage.output) &&
        rawUsage.output >= 0 &&
        typeof rawUsage.totalTokens === "number" &&
        Number.isSafeInteger(rawUsage.totalTokens) &&
        rawUsage.totalTokens >= 0
          ? { input: rawUsage.input, output: rawUsage.output, totalTokens: rawUsage.totalTokens }
          : undefined;
      messages.push({
        id,
        role: "assistant",
        status: "committed",
        kind: entry.kind,
        blocks,
        ...(stopReason ? { stopReason } : {}),
        ...(usage ? { usage } : {}),
      });
    } else if (entry.kind === "pi.tool-result") {
      const toolName =
        typeof modelMessage.toolName === "string" && modelMessage.toolName ? modelMessage.toolName : "tool";
      const text = extractPlainText(modelMessage.content);
      const callId =
        typeof modelMessage.toolCallId === "string" && modelMessage.toolCallId ? modelMessage.toolCallId : undefined;
      const isError = typeof modelMessage.isError === "boolean" ? modelMessage.isError : undefined;
      messages.push({
        id,
        role: "tool",
        status: "committed",
        kind: entry.kind,
        blocks: [
          {
            type: "tool_result",
            ...(callId ? { callId } : {}),
            toolName,
            text,
            ...(isError !== undefined ? { isError } : {}),
          },
        ],
      });
    }
  }
  return messages;
}

// Project server-committed pi.live document into streaming ConversationMessage records.
export function projectLiveMessages(rawLive: unknown): ConversationMessage[] {
  if (!isRecord(rawLive)) return [];
  const live = rawLive as RawLiveDoc;
  const messages: ConversationMessage[] = [];
  const genBlocks = projectAssistantBlocks(live.generation?.message?.content);
  if (genBlocks.length > 0) {
    messages.push({
      id: "live:generation",
      role: "assistant",
      status: "streaming",
      kind: "live",
      blocks: genBlocks,
    });
  }
  if (Array.isArray(live.tools)) {
    for (const item of live.tools) {
      if (!isRecord(item)) continue;
      const tool = item as RawLiveTool;
      if (tool.status === "done") continue;
      const name = typeof tool.name === "string" && tool.name ? tool.name : "tool";
      const output = typeof tool.output === "string" ? tool.output : "";
      const callId = typeof tool.callId === "string" && tool.callId ? tool.callId : undefined;
      const taskId = tool.taskId === undefined || tool.taskId === null ? "unknown" : String(tool.taskId);
      messages.push({
        id: `live:tool:${taskId}`,
        role: "tool",
        status: "streaming",
        kind: "live",
        blocks:
          callId !== undefined || output
            ? [{ type: "tool_result", ...(callId ? { callId } : {}), toolName: name, text: output }]
            : [{ type: "status", text: `${name}…` }],
      });
    }
  }
  return messages;
}

// Project a full pi-durable ConversationView into typed committed entries and streaming live messages.
export function projectConversationView(rawView: unknown): {
  readonly entries: ConversationMessage[];
  readonly live: ConversationMessage[];
} {
  if (!isRecord(rawView)) return { entries: [], live: [] };
  const docs = isRecord(rawView.docs) ? rawView.docs : undefined;
  return {
    entries: projectConversationEntries(rawView.entries),
    live: projectLiveMessages(docs?.["pi.live"]),
  };
}
