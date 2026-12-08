// cloud-pi client-tui: new file. Role-aware transcript blocks and omp-compatible separatorRows spacing.
import {
	Container,
	getMarkdownTheme,
	Markdown,
	Text,
	theme,
	type Component,
} from "@cloud-pi/tui";
import type { ChatEntry } from "../chat/controller.ts";
import { createAssistantMessageComponent } from "./assistant-message.ts";
import { createToolResultComponent } from "./tool-renderer.ts";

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
function buildEntryComponent(
	entry: ChatEntry,
	formatTool: (text: string) => string,
	expanded: boolean,
): Component {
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
				const toolBlocks = entry.blocks.filter(
					block => block.type === "tool_result" || block.type === "status",
				);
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
	const compact = entry.role === "tool";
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
