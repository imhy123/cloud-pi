// cloud-pi-protocol: new file. Typed conversation message and content block schemas for server replies.
// See PATCHES.md.
import { arr, bool, int, lit, obj, oneOf, opt, union, type Static } from "@earendil-works/chord";
import { BoundedString, Id, Json, Name, ShortText, Text } from "./protocol.ts";

export const TextContentBlockSchema = obj({
  type: lit("text"),
  text: Text,
});

export const MarkdownContentBlockSchema = obj({
  type: lit("markdown"),
  markdown: Text,
});

export const ThinkingContentBlockSchema = obj({
  type: lit("thinking"),
  thinking: Text,
});

export const ToolCallContentBlockSchema = obj({
  type: lit("tool_call"),
  callId: opt(Id),
  name: Name,
  arguments: Json,
});

export const ToolResultContentBlockSchema = obj({
  type: lit("tool_result"),
  callId: opt(Id),
  toolName: Name,
  text: Text,
  isError: opt(bool()),
});

export const ImageContentBlockSchema = obj({
  type: lit("image"),
  mimeType: BoundedString,
  data: opt(Text),
  url: opt(Text),
  alt: opt(ShortText),
});

export const StatusContentBlockSchema = obj({
  type: lit("status"),
  text: ShortText,
});

export const ContentBlockSchema = union([
  TextContentBlockSchema,
  MarkdownContentBlockSchema,
  ThinkingContentBlockSchema,
  ToolCallContentBlockSchema,
  ToolResultContentBlockSchema,
  ImageContentBlockSchema,
  StatusContentBlockSchema,
]);

export const ConversationRoleSchema = oneOf("user", "assistant", "tool", "status");
export const ConversationMessageStatusSchema = oneOf("streaming", "committed", "error");

export const MessageUsageSchema = obj({
  input: int({ min: 0 }),
  output: int({ min: 0 }),
  totalTokens: int({ min: 0 }),
});

export const ConversationMessageSchema = obj({
  id: Id,
  role: ConversationRoleSchema,
  status: ConversationMessageStatusSchema,
  blocks: arr(ContentBlockSchema, { max: 256 }),
  kind: opt(BoundedString),
  stopReason: opt(BoundedString),
  usage: opt(MessageUsageSchema),
});

export type TextContentBlock = Static<typeof TextContentBlockSchema>;
export type MarkdownContentBlock = Static<typeof MarkdownContentBlockSchema>;
export type ThinkingContentBlock = Static<typeof ThinkingContentBlockSchema>;
export type ToolCallContentBlock = Static<typeof ToolCallContentBlockSchema>;
export type ToolResultContentBlock = Static<typeof ToolResultContentBlockSchema>;
export type ImageContentBlock = Static<typeof ImageContentBlockSchema>;
export type StatusContentBlock = Static<typeof StatusContentBlockSchema>;
export type ContentBlock = Static<typeof ContentBlockSchema>;
export type ConversationRole = Static<typeof ConversationRoleSchema>;
export type ConversationMessageStatus = Static<typeof ConversationMessageStatusSchema>;
export type MessageUsage = Static<typeof MessageUsageSchema>;
export type ConversationMessage = Static<typeof ConversationMessageSchema>;
