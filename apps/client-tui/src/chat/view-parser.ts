// cloud-pi client-tui: new file. Maps strongly-typed protocol ConversationMessage records to displayable ChatEntry values.
import {
	CLIENT_CAPABILITY_PRESETS,
	type ContentBlock,
	type ConversationMessage,
	type DisplayCapabilities,
} from "@cloud-pi/protocol";

// One displayable chat record with a stable string identity, role, and rendered text.
export interface ChatEntry {
	readonly id: string;
	readonly kind: string;
	readonly text: string;
	readonly role?: "user" | "assistant" | "tool" | "status";
}

// Format a single typed protocol ContentBlock respecting client display capabilities.
export function formatContentBlock(
	block: ContentBlock,
	capabilities: DisplayCapabilities = CLIENT_CAPABILITY_PRESETS.tui,
): string | undefined {
	switch (block.type) {
		case "text":
			return block.text;
		case "markdown":
			return block.markdown;
		case "thinking":
			return capabilities.thinking ? `[thinking] ${block.thinking}` : undefined;
		case "tool_call":
			return `[tool ${block.name}] ${JSON.stringify(block.arguments ?? {})}`;
		case "tool_result":
			return `${block.toolName}: ${block.text}`;
		case "image":
			return capabilities.images
				? (block.alt ?? `[image ${block.mimeType}]`)
				: `[image ${block.mimeType}${block.alt ? `: ${block.alt}` : ""}]`;
		case "status":
			return block.text;
	}
}

// Convert one strongly-typed protocol ConversationMessage into a ChatEntry for TUI rendering.
export function renderConversationMessage(
	message: ConversationMessage,
	capabilities: DisplayCapabilities = CLIENT_CAPABILITY_PRESETS.tui,
): ChatEntry {
	const parts: string[] = [];
	for (const block of message.blocks) {
		const rendered = formatContentBlock(block, capabilities);
		if (rendered !== undefined && rendered !== "") parts.push(rendered);
	}
	return {
		id: message.id,
		kind: message.kind ?? (message.status === "streaming" ? "live" : message.role),
		role: message.role,
		text: parts.join("\n"),
	};
}

// Convert a list of typed protocol ConversationMessage records into ChatEntry values.
export function renderConversationMessages(
	messages: readonly ConversationMessage[],
	capabilities: DisplayCapabilities = CLIENT_CAPABILITY_PRESETS.tui,
): ChatEntry[] {
	return messages.map(message => renderConversationMessage(message, capabilities));
}
