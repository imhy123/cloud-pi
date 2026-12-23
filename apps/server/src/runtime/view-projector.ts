// cloud-pi: new file. Projects pi-durable conversation entries and pi.live documents into typed protocol messages.
import { isRecord, nonNegInt, nonNegNum } from "@cloud-pi/utils";
import {
  STATUS_SCHEMA_VERSION,
  type ActiveToolStatus,
  type AttachmentRole,
  type ContentBlock,
  type ConversationMessage,
  type RunPhase,
  type ServerStatus,
  type SessionCapabilities,
  type SessionLocation,
} from "@cloud-pi/protocol";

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

export interface ServerStatusMeta {
  readonly sessionId?: string;
  readonly workspaceId?: string;
  readonly conversationId: string;
  readonly epoch: number;
  readonly role: AttachmentRole;
  readonly capabilities?: SessionCapabilities;
  readonly location?: SessionLocation;
  readonly pending: boolean;
  readonly model?: ServerStatus["model"];
}

function normalizeToolSlotStatus(value: unknown): ActiveToolStatus["status"] {
  if (value === "pending" || value === "running" || value === "sleeping" || value === "waiting") {
    return value;
  }
  return "running";
}

function projectSessionUsage(rawUsageDoc: unknown): ServerStatus["usage"] {
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let totalTokens = 0;
  let costSum = 0;
  let hasCost = false;

  if (isRecord(rawUsageDoc)) {
    for (const bucketName of ["models", "tools"] as const) {
      const bucket = rawUsageDoc[bucketName];
      if (!isRecord(bucket)) continue;
      for (const entry of Object.values(bucket)) {
        if (!isRecord(entry)) continue;
        inputTokens += nonNegInt(entry.input);
        outputTokens += nonNegInt(entry.output);
        cacheReadTokens += nonNegInt(entry.cacheRead);
        cacheWriteTokens += nonNegInt(entry.cacheWrite);
        totalTokens += nonNegInt(entry.totalTokens);
        if (isRecord(entry.cost)) {
          const totalCost = nonNegNum(entry.cost.total);
          if (totalCost !== undefined) {
            costSum += totalCost;
            hasCost = true;
          }
        }
      }
    }
  }

  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens,
    costUsd: hasCost ? costSum : null,
  };
}

function projectContextUsage(rawEntries: unknown, contextWindow: number | null | undefined): ServerStatus["context"] {
  let usedTokens = 0;
  if (Array.isArray(rawEntries)) {
    // Scan backwards and stop at compaction/reset boundaries so context usage reflects only the active window.
    for (let i = rawEntries.length - 1; i >= 0; i--) {
      const raw = rawEntries[i];
      if (!isRecord(raw)) continue;
      const kind = typeof raw.kind === "string" ? raw.kind : "";
      if (kind.includes("compaction") || kind.includes("reset")) break;
      if (kind !== "pi.assistant") continue;
      if (!Array.isArray(raw.model) || !isRecord(raw.model[0])) continue;
      const msg = raw.model[0];
      if (!isRecord(msg.usage)) continue;
      const input = nonNegInt(msg.usage.input);
      const cacheRead = nonNegInt(msg.usage.cacheRead);
      const cacheWrite = nonNegInt(msg.usage.cacheWrite);
      const total = nonNegInt(msg.usage.totalTokens);
      const promptSide = input + cacheRead + cacheWrite;
      const candidate = promptSide > 0 ? promptSide : total;
      if (candidate > 0) {
        usedTokens = candidate;
        break;
      }
    }
  }

  const limitTokens =
    typeof contextWindow === "number" && Number.isFinite(contextWindow) && contextWindow > 0
      ? Math.floor(contextWindow)
      : null;

  if (limitTokens === null) {
    return {
      usedTokens,
      limitTokens: null,
      usedPercent: null,
      remainingPercent: null,
    };
  }

  const usedPercent = Math.min(100, Math.round((usedTokens / limitTokens) * 1000) / 10);
  const remainingPercent = Math.max(0, Math.round((100 - usedPercent) * 10) / 10);
  return {
    usedTokens,
    limitTokens,
    usedPercent,
    remainingPercent,
  };
}

function projectRunStatus(rawLive: unknown, pending: boolean): ServerStatus["run"] {
  const live = isRecord(rawLive) ? rawLive : undefined;
  const rawTools = Array.isArray(live?.tools) ? live.tools : [];
  const activeTools: ActiveToolStatus[] = [];
  for (const item of rawTools) {
    if (!isRecord(item) || item.status === "done") continue;
    const name = typeof item.name === "string" && item.name ? item.name : "tool";
    activeTools.push({ name, status: normalizeToolSlotStatus(item.status) });
  }

  const compactions = Array.isArray(live?.compactions) ? live.compactions : [];
  const compacting = compactions.length > 0;
  const generation = isRecord(live?.generation) ? live.generation : undefined;
  const retryAt = isRecord(generation?.retry) ? nonNegInt(generation.retry.at) : null;

  const runFailure = isRecord(live?.runFailure) ? live.runFailure : undefined;
  const compactionFailure = isRecord(live?.compactionFailure) ? live.compactionFailure : undefined;
  const lastError =
    typeof runFailure?.detail === "string" && runFailure.detail
      ? runFailure.detail
      : typeof runFailure?.reason === "string" && runFailure.reason
        ? runFailure.reason
        : typeof compactionFailure?.error === "string" && compactionFailure.error
          ? compactionFailure.error
          : null;

  const phases: RunPhase[] = [];
  if (compacting) phases.push("compacting");
  if (retryAt !== null) phases.push("retrying");
  if (activeTools.length > 0) phases.push("tools");
  if (pending || isRecord(live?.run)) phases.push("streaming");

  return {
    phases,
    activeTools,
    ...(retryAt !== null ? { retryAt } : {}),
    ...(lastError !== null ? { lastError } : {}),
  };
}

export function projectServerStatus(rawView: unknown, meta: ServerStatusMeta): ServerStatus {
  const view = isRecord(rawView) ? rawView : {};
  const docs = isRecord(view.docs) ? view.docs : {};
  const live = isRecord(docs["pi.live"]) ? docs["pi.live"] : undefined;
  const liveRun = isRecord(live?.run) ? live.run : undefined;
  const turns = nonNegInt(liveRun?.turns);
  const entriesCount = Array.isArray(view.entries) ? view.entries.length : 0;

  return {
    schemaVersion: STATUS_SCHEMA_VERSION,
    session: {
      ...(meta.sessionId !== undefined ? { sessionId: meta.sessionId } : {}),
      ...(meta.workspaceId !== undefined ? { workspaceId: meta.workspaceId } : {}),
      conversationId: meta.conversationId,
      epoch: meta.epoch,
      role: meta.role,
      ...(meta.capabilities ? { capabilities: meta.capabilities } : {}),
      ...(meta.location ? { location: meta.location } : {}),
      turns,
      entriesCount,
    },
    run: projectRunStatus(live, meta.pending),
    ...(meta.model ? { model: meta.model } : {}),
    context: projectContextUsage(view.entries, meta.model?.contextWindow),
    usage: projectSessionUsage(docs["pi.usage"]),
  };
}
