// cloud-pi client-tui: new file. Role-aware transcript blocks and omp-compatible separatorRows spacing.
import type { ContentBlock, ToolResultContentBlock } from "@cloud-pi/protocol";
import { Container, getMarkdownTheme, Markdown, Text, theme, type Component } from "@cloud-pi/tui";
import type { ChatEntry } from "../chat/controller.ts";
import { createAssistantMessageComponent } from "./assistant-message.ts";
import {
  createToolExecutionComponent,
  createToolResultComponent,
  sanitizeToolOutput,
  type ToolExecutionView,
} from "./tool-renderer.ts";

// Compactness of the last non-empty block above when its separator is still owed;
// undefined when nothing is above or the previous block already ended in a blank row.
// Matches oh-my-pi packages/tui/src/chrome/transcript-container.ts (`RowsAbove`).
export type RowsAbove = boolean | undefined;

// Blank rows before a non-empty block: one, unless none is owed or both blocks are compact.
// Matches oh-my-pi packages/tui/src/chrome/transcript-container.ts (`separatorRows`).
export function separatorRows(above: RowsAbove, compact: boolean): number {
  return above === undefined || (above && compact) ? 0 : 1;
}

export interface TranscriptBlockOptions {
  readonly expanded?: boolean;
}

// One rendered transcript block with its stable entry identity and compactness metadata.
export interface TranscriptBlock {
  readonly id: string;
  readonly entry: ChatEntry;
  readonly compact: boolean;
  component: Component;
  // Rebuild or invalidate themed/expanded rendering after a theme switch or expand toggle.
  refreshTheme(formatTool: (text: string) => string, expanded?: boolean): void;
}

// Build the styled @cloud-pi/tui component for a single chat entry.
function buildEntryComponent(entry: ChatEntry, formatTool: (text: string) => string, expanded: boolean): Component {
  switch (entry.role) {
    case "user": {
      const component = new Text(entry.text, 1, 1, line => theme.bg("userMessageBg", line));
      component.setStyleFn(value => theme.fg("userMessageText", value));
      return component;
    }
    case "assistant": {
      if (entry.blocks && entry.blocks.length > 0) {
        return createAssistantMessageComponent(entry.blocks, {
          status: entry.status,
          expanded,
        });
      }
      return new Markdown(entry.text, 1, 0, getMarkdownTheme());
    }
    case "tool": {
      if (entry.blocks && entry.blocks.length > 0) {
        const toolBlocks = entry.blocks.filter(block => block.type === "tool_result" || block.type === "status");
        if (toolBlocks.length === 1) {
          return createToolResultComponent(toolBlocks[0], {
            status: entry.status,
            expanded,
          });
        }
        if (toolBlocks.length > 1) {
          const container = new Container();
          for (const block of toolBlocks) {
            container.addChild(createToolResultComponent(block, { status: entry.status, expanded }));
          }
          return container;
        }
      }
      const component = new Text(formatTool(entry.text), 1, 0);
      component.setStyleFn(value => theme.fg("muted", value));
      return component;
    }
    default: {
      const component = new Text(entry.text, 1, 0);
      component.setStyleFn(value => theme.fg("dim", value));
      return component;
    }
  }
}

// Create a TranscriptBlock for a committed or live chat entry.
export function createTranscriptBlock(
  entry: ChatEntry,
  formatTool: (text: string) => string,
  options: TranscriptBlockOptions = {},
): TranscriptBlock {
  const compact = entry.role === "tool" && !(entry.blocks && entry.blocks.length > 0);
  let currentExpanded = options.expanded === true;
  let component = buildEntryComponent(entry, formatTool, currentExpanded);
  return {
    id: entry.id,
    entry,
    compact,
    get component() {
      return component;
    },
    set component(next: Component) {
      component = next;
    },
    refreshTheme(nextFormatTool, nextExpanded) {
      const expandedChanged = nextExpanded !== undefined && nextExpanded !== currentExpanded;
      if (nextExpanded !== undefined) currentExpanded = nextExpanded;
      if (entry.role === "assistant" || entry.role === "tool" || expandedChanged) {
        component = buildEntryComponent(entry, nextFormatTool, currentExpanded);
      } else {
        component.invalidate?.();
      }
    },
  };
}

export type ProjectedTranscriptItem =
  | {
      readonly kind: "entry";
      readonly id: string;
      readonly entry: ChatEntry;
      readonly finalized: boolean;
      readonly compact: boolean;
    }
  | {
      readonly kind: "tool_execution";
      readonly id: string;
      readonly execution: ToolExecutionView;
      readonly finalized: boolean;
      readonly compact: false;
    };

function hasVisibleAssistantBlocks(blocks: readonly ContentBlock[]): boolean {
  for (const block of blocks) {
    switch (block.type) {
      case "thinking":
        if (block.thinking.trim().length > 0) return true;
        break;
      case "markdown":
        if (block.markdown.length > 0) return true;
        break;
      case "text":
        if (block.text.length > 0) return true;
        break;
      case "image":
      case "status":
      case "tool_result":
        return true;
    }
  }
  return false;
}

/**
 * Project raw transcript entries into ordered display items:
 * - Splits assistant prose segments from individual tool calls so prose can retire immediately.
 * - Folds live and committed tool_result blocks into matching tool_call cards by callId.
 * - Marks items finalized only once their lifecycle has settled so scrollback never replays.
 */
export function projectTranscriptItems(entries: readonly ChatEntry[], pending: boolean): ProjectedTranscriptItem[] {
  const committedResults = new Map<string, ToolResultContentBlock>();
  const liveResults = new Map<string, ToolResultContentBlock>();
  const matchedCallIds = new Set<string>();

  for (const entry of entries) {
    if (!entry.blocks) continue;
    const isLive = entry.kind === "live";
    for (const block of entry.blocks) {
      if (block.type === "tool_result" && block.callId) {
        if (isLive) liveResults.set(block.callId, block);
        else committedResults.set(block.callId, block);
      } else if (block.type === "tool_call" && block.callId) {
        matchedCallIds.add(block.callId);
      }
    }
  }

  const items: ProjectedTranscriptItem[] = [];
  for (const entry of entries) {
    const isLive = entry.kind === "live";
    if (entry.role === "assistant" && entry.blocks && entry.blocks.some(block => block.type === "tool_call")) {
      let proseBuffer: ContentBlock[] = [];
      let partIdx = 0;
      let toolIdx = 0;

      const flushProse = () => {
        if (proseBuffer.length === 0) return;
        if (hasVisibleAssistantBlocks(proseBuffer)) {
          const partId = `${entry.id}:part:${partIdx++}`;
          items.push({
            kind: "entry",
            id: partId,
            entry: { ...entry, id: partId, blocks: proseBuffer },
            finalized: !isLive,
            compact: false,
          });
        }
        proseBuffer = [];
      };

      for (const block of entry.blocks) {
        if (block.type !== "tool_call") {
          proseBuffer.push(block);
          continue;
        }
        flushProse();
        const committed = block.callId ? committedResults.get(block.callId) : undefined;
        const live = block.callId ? liveResults.get(block.callId) : undefined;
        let phase: ToolExecutionView["phase"];
        let result: ToolResultContentBlock | undefined;
        let finalized: boolean;
        if (committed) {
          result = committed;
          phase = sanitizeToolOutput(committed.text, committed.isError).isError ? "error" : "success";
          finalized = true;
        } else if (live) {
          result = live;
          phase = "running";
          finalized = false;
        } else if (!isLive && (entry.stopReason === "error" || entry.stopReason === "aborted" || !pending)) {
          phase = "aborted";
          finalized = true;
        } else {
          phase = "pending";
          finalized = false;
        }
        const executionId = block.callId ? `tool:${block.callId}` : `${entry.id}:tool:${toolIdx}`;
        toolIdx++;
        items.push({
          kind: "tool_execution",
          id: executionId,
          execution: {
            ...(block.callId ? { callId: block.callId } : {}),
            name: block.name,
            arguments: block.arguments,
            ...(result ? { result } : {}),
            phase,
          },
          finalized,
          compact: false,
        });
      }
      flushProse();
      continue;
    }

    if (entry.role === "tool" && entry.blocks && entry.blocks.length > 0) {
      const remaining = entry.blocks.filter(
        block => !(block.type === "tool_result" && block.callId && matchedCallIds.has(block.callId)),
      );
      if (remaining.length === 0) continue;
      items.push({
        kind: "entry",
        id: entry.id,
        entry: remaining.length === entry.blocks.length ? entry : { ...entry, blocks: remaining },
        finalized: !isLive,
        compact: false,
      });
      continue;
    }

    items.push({
      kind: "entry",
      id: entry.id,
      entry,
      finalized: !isLive,
      compact: entry.role === "tool",
    });
  }

  return items;
}

// Create a TranscriptBlock for a merged tool_call + tool_result execution card.
export function createToolExecutionBlock(
  id: string,
  execution: ToolExecutionView,
  options: TranscriptBlockOptions = {},
): TranscriptBlock {
  let currentExpanded = options.expanded === true;
  let component = createToolExecutionComponent(execution, { expanded: currentExpanded });
  const syntheticEntry: ChatEntry = {
    id,
    kind: "tool_execution",
    role: "tool",
    text: execution.name,
  };
  return {
    id,
    entry: syntheticEntry,
    compact: false,
    get component() {
      return component;
    },
    set component(next: Component) {
      component = next;
    },
    refreshTheme(_nextFormatTool, nextExpanded) {
      if (nextExpanded !== undefined) currentExpanded = nextExpanded;
      component = createToolExecutionComponent(execution, { expanded: currentExpanded });
    },
  };
}

// Create a TranscriptBlock from a projected transcript item.
export function createProjectedTranscriptBlock(
  item: ProjectedTranscriptItem,
  formatTool: (text: string) => string,
  options: TranscriptBlockOptions = {},
): TranscriptBlock {
  if (item.kind === "tool_execution") {
    return createToolExecutionBlock(item.id, item.execution, options);
  }
  const block = createTranscriptBlock(item.entry, formatTool, options);
  if (block.compact === item.compact) return block;
  return {
    id: block.id,
    entry: block.entry,
    compact: item.compact,
    get component() {
      return block.component;
    },
    set component(next: Component) {
      block.component = next;
    },
    refreshTheme(nextFormatTool, nextExpanded) {
      block.refreshTheme(nextFormatTool, nextExpanded);
    },
  };
}

// Render an ordered sequence of blocks at width, inserting separatorRows blank lines between blocks.
export function renderBlocksWithSeparators(
  blocks: readonly { readonly component: Component; readonly compact: boolean }[],
  width: number,
  initialAbove: RowsAbove = undefined,
): { rows: string[]; above: RowsAbove } {
  const rows: string[] = [];
  let above: RowsAbove = initialAbove;
  for (const block of blocks) {
    const rendered = block.component.render(width);
    if (rendered.length === 0) continue;
    const gap = separatorRows(above, block.compact);
    for (let i = 0; i < gap; i++) rows.push("");
    rows.push(...rendered);
    const lastRow = rendered[rendered.length - 1] ?? "";
    above = lastRow === "" ? undefined : block.compact;
  }
  return { rows, above };
}
