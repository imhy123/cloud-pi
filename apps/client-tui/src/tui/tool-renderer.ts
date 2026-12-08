// cloud-pi client-tui: adapted from oh-my-pi packages/tui/src/chat/tool-execution.ts and
// packages/tui/src/tools/{bash,read,write,edit,default-renderer}.ts (commit e325ffc73ab8; v18.18.7).
// Uses @cloud-pi/tui/render primitives (framedToolCard, renderStatusLine, formatOutputPaneLines)
// to render protocol ToolCall/ToolResult blocks with collapsible previews and error highlighting.
import type {
  ConversationMessageStatus,
  StatusContentBlock,
  ToolCallContentBlock,
  ToolResultContentBlock,
} from "@cloud-pi/protocol";
import { Text, theme, type Component } from "@cloud-pi/tui";
import {
  capPreviewLines,
  DEFAULT_TERMINAL_PREVIEW_LINES,
  formatOutputPaneLines,
  framedToolCard,
  renderStatusLine,
  replaceTabs,
  shortenPath,
  splitTerminalOutputLines,
  type OutputPaneEdge,
  type ToolCardPhase,
  type ToolCardSection,
} from "@cloud-pi/tui/render";

const READ_PREVIEW_LINES = 6;
const WRITE_EDIT_PREVIEW_LINES = 8;
const DEFAULT_TOOL_PREVIEW_LINES = 6;
const BASH_COMMAND_PREVIEW_LINES = 6;
const EXPANDED_MAX_LINES = 200;
const MAX_SUMMARY_CHARS = 120;

const HARNESS_ERROR_RE = /<harness>\s*\[error\]\s*([\s\S]*?)\s*<\/harness>/gi;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function truncateSummary(text: string, maxChars = MAX_SUMMARY_CHARS): string {
  const singleLine = text.replace(/\r?\n/g, " ↵ ").trim();
  if (singleLine.length <= maxChars) return singleLine;
  return `${singleLine.slice(0, Math.max(1, maxChars - 1))}…`;
}

function toolDisplayTitle(name: string): string {
  switch (name.toLowerCase()) {
    case "bash":
      return "Bash";
    case "read":
      return "Read";
    case "write":
      return "Write";
    case "edit":
      return "Edit";
    default:
      return name;
  }
}

// Format a human-readable single-line summary of a tool call's arguments without Markdown parsing.
export function formatToolCallDescription(name: string, args: unknown): string | undefined {
  if (!isRecord(args)) {
    return args === undefined || args === null ? undefined : truncateSummary(String(args));
  }
  const lower = name.toLowerCase();
  if (lower === "bash") {
    const cmd = typeof args.command === "string" ? args.command : undefined;
    return cmd ? `$ ${truncateSummary(replaceTabs(cmd))}` : undefined;
  }
  if (lower === "read" || lower === "write" || lower === "edit") {
    const rawPath =
      typeof args.path === "string" ? args.path : typeof args.file_path === "string" ? args.file_path : undefined;
    if (!rawPath) return undefined;
    const short = shortenPath(rawPath);
    if (lower === "read") {
      const offset =
        typeof args.offset === "number" ? args.offset : typeof args.startLine === "number" ? args.startLine : undefined;
      const limit =
        typeof args.limit === "number" ? args.limit : typeof args.endLine === "number" ? args.endLine : undefined;
      if (offset !== undefined || limit !== undefined) {
        const range = offset !== undefined && limit !== undefined ? `${offset}+${limit}` : `${offset ?? limit}`;
        return `${short} (${range})`;
      }
    }
    return short;
  }
  const entries = Object.entries(args).slice(0, 3);
  if (entries.length === 0) return undefined;
  const summary = entries
    .map(([key, value]) => `${key}=${typeof value === "string" ? value : JSON.stringify(value)}`)
    .join(", ");
  return truncateSummary(summary);
}

// Render a single tool call invocation line without feeding raw arguments through Markdown.
export function createToolCallComponent(block: ToolCallContentBlock): Component {
  const description = formatToolCallDescription(block.name, block.arguments);
  const line = renderStatusLine(
    {
      icon: "pending",
      title: toolDisplayTitle(block.name),
      titleColor: "toolTitle",
      ...(description ? { description } : {}),
    },
    theme,
  );
  return new Text(line, 1, 0);
}

// Strip pi-durable's raw <harness>[error]...</harness> wrapper and detect embedded error markers.
export function sanitizeToolOutput(text: string, explicitError?: boolean): { text: string; isError: boolean } {
  let detectedError = explicitError === true;
  const cleaned = text
    .replace(HARNESS_ERROR_RE, (_match, inner: string) => {
      detectedError = true;
      const message = inner.trim();
      return message ? `Error: ${message}` : "Error";
    })
    .trimEnd();
  return { text: cleaned, isError: detectedError };
}

function previewPolicyForTool(toolName: string): { edge: OutputPaneEdge; collapsedMaxLines: number } {
  switch (toolName.toLowerCase()) {
    case "bash":
      return { edge: "tail", collapsedMaxLines: DEFAULT_TERMINAL_PREVIEW_LINES };
    case "read":
      return { edge: "head", collapsedMaxLines: READ_PREVIEW_LINES };
    case "write":
    case "edit":
      return { edge: "head", collapsedMaxLines: WRITE_EDIT_PREVIEW_LINES };
    default:
      return { edge: "head", collapsedMaxLines: DEFAULT_TOOL_PREVIEW_LINES };
  }
}

export interface ToolResultRenderOptions {
  readonly status?: ConversationMessageStatus;
  readonly expanded: boolean;
}

export interface ToolExecutionView {
  readonly callId?: string;
  readonly name: string;
  readonly arguments?: unknown;
  readonly result?: ToolResultContentBlock;
  readonly phase: "pending" | "running" | "success" | "error" | "aborted";
}

function formatBashCommandLines(args: unknown): string[] {
  if (!isRecord(args) || typeof args.command !== "string") return [];
  const trimmed = args.command.trim();
  if (!trimmed) return [];
  return trimmed.split(/\r?\n/u).map((line, index) => {
    const prefix = index === 0 ? "$ " : "  ";
    return theme.fg("toolTitle", `${prefix}${replaceTabs(line)}`);
  });
}

// Render a merged tool_call + optional tool_result as a single omp-styled framedToolCard.
export function createToolExecutionComponent(
  execution: ToolExecutionView,
  options: { readonly expanded: boolean },
): Component {
  const rawText = execution.result?.text ?? "";
  const { text: cleanedText, isError } = sanitizeToolOutput(
    rawText,
    execution.result?.isError === true || execution.phase === "error",
  );
  let phase: ToolCardPhase;
  let icon: "pending" | "running" | "success" | "error" | "warning";
  if (execution.phase === "running") {
    phase = "running";
    icon = "running";
  } else if (execution.phase === "pending") {
    phase = "pending";
    icon = "pending";
  } else if (execution.phase === "aborted") {
    phase = "warning";
    icon = "warning";
  } else if (isError) {
    phase = "error";
    icon = "error";
  } else {
    phase = "success";
    icon = "success";
  }

  const rawLines = cleanedText.length > 0 ? splitTerminalOutputLines(cleanedText) : [];
  const policy = previewPolicyForTool(execution.name);
  const lineLabel = rawLines.length > 0 ? `${rawLines.length} ${rawLines.length === 1 ? "line" : "lines"}` : undefined;
  const metaParts: string[] = [];
  if (execution.phase === "running") metaParts.push("running…");
  else if (execution.phase === "aborted") metaParts.push("aborted");
  if (lineLabel) metaParts.push(lineLabel);
  const meta = metaParts.length > 0 ? metaParts : undefined;

  const isBash = execution.name.toLowerCase() === "bash";
  const cmdLines = isBash ? formatBashCommandLines(execution.arguments) : [];
  const title = toolDisplayTitle(execution.name);
  const titleColor = phase === "error" ? "error" : "toolTitle";

  return framedToolCard(theme, ({ contentWidth }) => {
    const formatted =
      rawLines.length > 0
        ? formatOutputPaneLines(
            {
              lines: rawLines,
              expanded: options.expanded,
              collapsedMaxLines: policy.collapsedMaxLines,
              expandedMaxLines: EXPANDED_MAX_LINES,
              edge: policy.edge,
              visual: true,
              width: contentWidth,
              showHiddenMarker: true,
              showExpandHint: true,
              styleLine: line => theme.fg(phase === "error" ? "error" : "toolOutput", replaceTabs(line)),
            },
            theme,
          )
        : undefined;

    if (isBash) {
      const sections: ToolCardSection[] = [];
      if (cmdLines.length > 0) {
        sections.push({
          content: capPreviewLines(cmdLines, theme, {
            max: BASH_COMMAND_PREVIEW_LINES,
            expanded: options.expanded,
          }),
        });
      }
      if (formatted) {
        sections.push({
          label: theme.fg("toolTitle", "Output"),
          content: formatted.lines,
        });
      }
      return {
        phase,
        applyBg: false,
        ...(phase === "success" ? { borderColor: "dim" as const } : {}),
        status: {
          icon,
          title,
          titleColor,
          ...(cmdLines.length === 0 && phase === "running" && !meta ? { description: "running…" } : {}),
          ...(meta ? { meta } : {}),
        },
        ...(sections.length > 0 ? { sections } : {}),
      };
    }

    const description = formatToolCallDescription(execution.name, execution.arguments);
    return {
      phase,
      status: {
        icon,
        title,
        titleColor,
        ...(description ? { description } : {}),
        ...(meta ? { meta } : {}),
      },
      ...(formatted ? { body: formatted.lines } : {}),
    };
  });
}

// Render a ToolResultContentBlock or live StatusContentBlock as an omp-styled framedToolCard.
export function createToolResultComponent(
  block: ToolResultContentBlock | StatusContentBlock,
  options: ToolResultRenderOptions,
): Component {
  const isStreaming = options.status === "streaming";
  if (block.type === "status") {
    const rawName = block.text.replace(/…+$/, "").trim() || "tool";
    return framedToolCard(theme, () => ({
      phase: "running",
      status: {
        icon: "running",
        title: toolDisplayTitle(rawName),
        titleColor: "toolTitle",
        description: "running…",
      },
    }));
  }

  const { text: cleanedText, isError } = sanitizeToolOutput(block.text, block.isError);
  const phase: ToolCardPhase = isStreaming ? "running" : isError ? "error" : "success";
  const icon = isStreaming ? "running" : isError ? "error" : "success";
  const rawLines = cleanedText.length > 0 ? splitTerminalOutputLines(cleanedText) : [];
  const policy = previewPolicyForTool(block.toolName);
  const meta = rawLines.length > 0 ? [`${rawLines.length} ${rawLines.length === 1 ? "line" : "lines"}`] : undefined;

  return framedToolCard(theme, ({ contentWidth }) => {
    if (rawLines.length === 0) {
      return {
        phase,
        status: {
          icon,
          title: toolDisplayTitle(block.toolName),
          titleColor: isError ? "error" : "toolTitle",
          ...(isStreaming ? { description: "running…" } : {}),
        },
      };
    }
    const formatted = formatOutputPaneLines(
      {
        lines: rawLines,
        expanded: options.expanded,
        collapsedMaxLines: policy.collapsedMaxLines,
        expandedMaxLines: EXPANDED_MAX_LINES,
        edge: policy.edge,
        visual: true,
        width: contentWidth,
        showHiddenMarker: true,
        showExpandHint: true,
        styleLine: line => theme.fg(isError ? "error" : "toolOutput", replaceTabs(line)),
      },
      theme,
    );
    return {
      phase,
      status: {
        icon,
        title: toolDisplayTitle(block.toolName),
        titleColor: isError ? "error" : "toolTitle",
        ...(meta ? { meta } : {}),
      },
      body: formatted.lines,
    };
  });
}
