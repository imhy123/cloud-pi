// cloud-pi client-tui: adapted from oh-my-pi packages/tui/src/chat/assistant-message.ts
// (commit e325ffc73ab8; v18.18.7). Renders assistant ContentBlock items by type so thinking
// blocks use muted italic styling, prose blocks use Markdown, and tool_call blocks bypass Markdown.
import type { ContentBlock, ConversationMessageStatus } from "@cloud-pi/protocol";
import { Container, getMarkdownTheme, Markdown, Spacer, Text, theme, type Component } from "@cloud-pi/tui";
import { formatOutputPaneLines, replaceTabs, splitTerminalOutputLines } from "@cloud-pi/tui/render";
import { createToolCallComponent, createToolResultComponent } from "./tool-renderer.ts";

const THINKING_PREVIEW_LINES = 3;
const THINKING_EXPANDED_MAX_LINES = 200;

export interface AssistantRenderOptions {
  readonly status?: ConversationMessageStatus;
  readonly expanded: boolean;
}

// Render a thinking block in muted italic styling, collapsed to a brief preview unless expanded.
function createThinkingComponent(thinking: string, options: AssistantRenderOptions): Component {
  const label = options.status === "streaming" ? "Thinking…" : "Thought";
  const header = theme.fg("muted", theme.italic(label));
  const rawLines = splitTerminalOutputLines(thinking.trim()).filter(
    (line, index, all) => !(index === all.length - 1 && line === ""),
  );
  if (rawLines.length === 0) {
    return new Text(header, 1, 0);
  }
  const formatted = formatOutputPaneLines(
    {
      lines: rawLines,
      expanded: options.expanded,
      collapsedMaxLines: THINKING_PREVIEW_LINES,
      expandedMaxLines: THINKING_EXPANDED_MAX_LINES,
      edge: "head",
      showHiddenMarker: true,
      showExpandHint: true,
      styleLine: line => theme.fg("thinkingText", theme.italic(replaceTabs(line))),
    },
    theme,
  );
  return new Text([header, ...formatted.lines].join("\n"), 1, 0);
}

// Build a composite Container rendering each assistant ContentBlock with its dedicated component.
export function createAssistantMessageComponent(
  blocks: readonly ContentBlock[],
  options: AssistantRenderOptions,
): Component {
  const container = new Container();
  let previousKind: ContentBlock["type"] | undefined;

  for (const block of blocks) {
    let child: Component | undefined;
    switch (block.type) {
      case "thinking":
        if (block.thinking.trim()) {
          child = createThinkingComponent(block.thinking, options);
        }
        break;
      case "markdown":
        if (block.markdown) {
          child = new Markdown(block.markdown, 1, 0, getMarkdownTheme());
        }
        break;
      case "text":
        if (block.text) {
          child = new Markdown(block.text, 1, 0, getMarkdownTheme());
        }
        break;
      case "tool_call":
        child = createToolCallComponent(block);
        break;
      case "tool_result":
      case "status":
        child = createToolResultComponent(block, options);
        break;
      case "image": {
        const label = block.alt ? `[image ${block.mimeType}: ${block.alt}]` : `[image ${block.mimeType}]`;
        const text = new Text(label, 1, 0);
        text.setStyleFn(value => theme.fg("muted", value));
        child = text;
        break;
      }
    }
    if (!child) continue;
    // Keep consecutive tool_call lines tight; insert one blank row between distinct block types.
    if (previousKind !== undefined && !(previousKind === "tool_call" && block.type === "tool_call")) {
      container.addChild(new Spacer(1));
    }
    container.addChild(child);
    previousKind = block.type;
  }

  return container;
}
