// cloud-pi-protocol: new file. Unified command/reply message schemas, command catalog, and peer capability lists.
// See PATCHES.md.
import {
  arr,
  bool,
  int,
  lit,
  map,
  nul,
  obj,
  oneOf,
  opt,
  str,
  union,
  type Schema,
  type Static,
} from "@earendil-works/chord";
import {
  ClientToolDescriptorSchema,
  ClientTypeSchema,
  DisplayCapabilitiesSchema,
  MAX_REPORTED_MODELS,
  type ClientType,
} from "./capabilities.ts";
import { ConversationMessageSchema, ContentBlockSchema } from "./content.ts";
import { ModelErrorMetaSchema, ModelInfoSchema } from "./models.ts";
import {
  BoundedString,
  ClientId,
  Id,
  Json,
  Name,
  PeerRoleSchema,
  ProtocolVersionSchema,
  ShortText,
  Text,
  type CommandEnvelope,
  type PeerRole,
  type ReplyEnvelope,
} from "./protocol.ts";

// Declarative command catalog: single source of truth for command names, allowed senders, and streaming behavior.
export const COMMAND_CATALOG = {
  hello: { senders: ["client"] as readonly PeerRole[], streaming: false },
  "model.invoke": { senders: ["server"] as readonly PeerRole[], streaming: true },
  "env.invoke": { senders: ["server"] as readonly PeerRole[], streaming: true },
  "tool.invoke": { senders: ["server", "client"] as readonly PeerRole[], streaming: true },
  "task.cancel": { senders: ["server", "client"] as readonly PeerRole[], streaming: false },
  "settings.update": { senders: ["client", "server"] as readonly PeerRole[], streaming: false },
  "conversation.submit": { senders: ["client"] as readonly PeerRole[], streaming: false },
  "conversation.abort": { senders: ["client"] as readonly PeerRole[], streaming: false },
  "conversation.next": { senders: ["client"] as readonly PeerRole[], streaming: true },
  "conversation.history": { senders: ["client"] as readonly PeerRole[], streaming: false },
  "conversation.list": { senders: ["client"] as readonly PeerRole[], streaming: false },
} as const;

export type CommandName = keyof typeof COMMAND_CATALOG;

export const CommandNameSchema = oneOf(
  "hello",
  "model.invoke",
  "env.invoke",
  "tool.invoke",
  "task.cancel",
  "settings.update",
  "conversation.submit",
  "conversation.abort",
  "conversation.next",
  "conversation.history",
  "conversation.list",
);

// Symmetric capability declaration listing which commands a peer accepts and emits.
export const PeerCommandCapabilitiesSchema = obj({
  accepts: arr(CommandNameSchema, { max: 64 }),
  emits: arr(CommandNameSchema, { max: 64 }),
});

export type PeerCommandCapabilities = Static<typeof PeerCommandCapabilitiesSchema>;

const ALL_COMMAND_NAMES = Object.keys(COMMAND_CATALOG) as CommandName[];

// Derive default server command capabilities directly from COMMAND_CATALOG.
export const DEFAULT_SERVER_COMMANDS: PeerCommandCapabilities = {
  accepts: ALL_COMMAND_NAMES.filter(name => COMMAND_CATALOG[name].senders.includes("client")),
  emits: ALL_COMMAND_NAMES.filter(name => COMMAND_CATALOG[name].senders.includes("server")),
};

// Default client command capabilities per client type.
export const DEFAULT_CLIENT_COMMANDS: Readonly<Record<ClientType, PeerCommandCapabilities>> = {
  tui: {
    accepts: ["model.invoke", "env.invoke", "tool.invoke", "task.cancel", "settings.update"],
    emits: [
      "hello",
      "conversation.submit",
      "conversation.abort",
      "conversation.next",
      "conversation.history",
      "settings.update",
      "task.cancel",
    ],
  },
  electron: {
    accepts: ["model.invoke", "env.invoke", "tool.invoke", "task.cancel", "settings.update"],
    emits: [
      "hello",
      "conversation.submit",
      "conversation.abort",
      "conversation.next",
      "conversation.history",
      "settings.update",
      "task.cancel",
    ],
  },
  headless: {
    accepts: ["model.invoke", "env.invoke", "tool.invoke", "task.cancel", "settings.update"],
    emits: [
      "hello",
      "conversation.submit",
      "conversation.abort",
      "conversation.next",
      "conversation.history",
      "task.cancel",
    ],
  },
  web: {
    accepts: ["task.cancel", "settings.update"],
    emits: [
      "hello",
      "conversation.submit",
      "conversation.abort",
      "conversation.next",
      "conversation.history",
      "settings.update",
      "task.cancel",
    ],
  },
};

function commandEnvelope<TCommand extends CommandName, TPayloadSchema extends Schema<unknown>>(
  command: TCommand,
  payload: TPayloadSchema,
): Schema<CommandEnvelope<TCommand, Static<TPayloadSchema>>> {
  return obj({
    version: ProtocolVersionSchema,
    kind: lit("command"),
    command: lit(command),
    requestId: Id,
    sender: opt(PeerRoleSchema),
    payload,
  }) as Schema<CommandEnvelope<TCommand, Static<TPayloadSchema>>>;
}

function replyEnvelope<TCommand extends CommandName, TPayloadSchema extends Schema<unknown>>(
  command: TCommand,
  payload: TPayloadSchema,
): Schema<ReplyEnvelope<TCommand, Static<TPayloadSchema>>> {
  return obj({
    version: ProtocolVersionSchema,
    kind: lit("reply"),
    command: lit(command),
    requestId: Id,
    sender: opt(PeerRoleSchema),
    seq: opt(int({ min: 0 })),
    final: opt(bool()),
    payload,
  }) as Schema<ReplyEnvelope<TCommand, Static<TPayloadSchema>>>;
}

// ---------------------------------------------------------------------------
// Shared payload schemas
// ---------------------------------------------------------------------------

export const ServerSettingsSchema = obj({
  extra: opt(map(Json)),
});
export type ServerSettings = Static<typeof ServerSettingsSchema>;

export const EnvMethodSchema = oneOf(
  "joinPath",
  "absolutePath",
  "readTextFile",
  "readTextLines",
  "readBinaryFile",
  "openBinaryReader",
  "openTextLineReader",
  "writeFile",
  "appendFile",
  "truncateFile",
  "flushFile",
  "flushDir",
  "renameFile",
  "fileInfo",
  "listDir",
  "listFiles",
  "canonicalPath",
  "exists",
  "createDir",
  "remove",
  "createTempDir",
  "createTempFile",
  "openDirReader",
  "watch",
  "exec",
  "cleanup",
  "reader.info",
  "reader.read",
  "reader.scanLines",
  "reader.close",
  "lineReader.readLine",
  "lineReader.close",
  "dirReader.next",
  "dirReader.close",
  "watcher.stop",
);
export type EnvMethod = Static<typeof EnvMethodSchema>;

// ---------------------------------------------------------------------------
// 1. hello (handshake command & reply)
// ---------------------------------------------------------------------------

export const SessionTargetSchema = obj({
  mode: oneOf("new", "continue", "resume"),
  conversationId: opt(Id),
});
export type SessionTarget = Static<typeof SessionTargetSchema>;

export const AttachmentRoleSchema = oneOf("writer", "reader");
export type AttachmentRole = Static<typeof AttachmentRoleSchema>;

export const SessionSummarySchema = obj({
  id: Id,
  cwd: opt(Text),
  title: opt(ShortText),
  updatedAt: opt(int({ min: 0 })),
  active: bool(),
});
export type SessionSummary = Static<typeof SessionSummarySchema>;

export const HelloCommandPayloadSchema = obj({
  clientId: ClientId,
  instanceId: ClientId,
  clientType: ClientTypeSchema,
  clientVersion: Name,
  role: opt(AttachmentRoleSchema),
  workspace: obj({ path: Text }),
  displayCapabilities: DisplayCapabilitiesSchema,
  commands: PeerCommandCapabilitiesSchema,
  modelApis: arr(BoundedString, { max: 32 }),
  tools: arr(ClientToolDescriptorSchema, { max: 64 }),
  models: arr(ModelInfoSchema, { max: MAX_REPORTED_MODELS }),
  activeModel: ModelInfoSchema,
  session: opt(SessionTargetSchema),
});

export const HelloReplyPayloadSchema = obj({
  attachmentId: Id,
  epoch: int({ min: 1 }),
  conversationId: Id,
  serverVersion: Name,
  provider: BoundedString,
  modelId: BoundedString,
  commands: PeerCommandCapabilitiesSchema,
  models: arr(ModelInfoSchema, { max: MAX_REPORTED_MODELS }),
  settings: ServerSettingsSchema,
});

export const HelloCommandSchema = commandEnvelope("hello", HelloCommandPayloadSchema);
export const HelloReplySchema = replyEnvelope("hello", HelloReplyPayloadSchema);

// ---------------------------------------------------------------------------
// 2. model.invoke (streaming model invocation)
// ---------------------------------------------------------------------------

export const ModelWireRequestTraceSchema = obj({
  method: BoundedString,
  url: Text,
  headers: map(ShortText),
  body: opt(Json),
});

export const ModelWireResponseTraceSchema = obj({
  status: int({ min: 0, max: 999 }),
  headers: map(ShortText),
  durationMs: int({ min: 0 }),
});

// Sanitized wire-level HTTP trace optionally returned by a client tunnel when traceWire=true.
export const ModelWireTraceSchema = obj({
  request: opt(ModelWireRequestTraceSchema),
  response: opt(ModelWireResponseTraceSchema),
});

export type ModelWireRequestTrace = Static<typeof ModelWireRequestTraceSchema>;
export type ModelWireResponseTrace = Static<typeof ModelWireResponseTraceSchema>;
export type ModelWireTrace = Static<typeof ModelWireTraceSchema>;

export const ModelInvokeCommandPayloadSchema = obj({
  opId: Id,
  provider: BoundedString,
  modelId: BoundedString,
  context: Json,
  options: Json,
  simple: bool(),
  traceWire: opt(bool()),
});

export const ModelInvokeReplyPayloadSchema = obj({
  events: arr(Json, { max: 256 }),
  errorMeta: opt(ModelErrorMetaSchema),
  wireTrace: opt(ModelWireTraceSchema),
});

export const ModelInvokeCommandSchema = commandEnvelope("model.invoke", ModelInvokeCommandPayloadSchema);
export const ModelInvokeReplySchema = replyEnvelope("model.invoke", ModelInvokeReplyPayloadSchema);

// ---------------------------------------------------------------------------
// 3. env.invoke (low-level filesystem/process execution with progress + final result)
// ---------------------------------------------------------------------------

export const EnvInvokeCommandPayloadSchema = obj({
  opId: Id,
  method: EnvMethodSchema,
  args: Json,
});

export const EnvProgressPayloadSchema = obj({
  phase: lit("progress"),
  stream: oneOf("stdout", "stderr"),
  chunk: Text,
  skipped: Json,
});

export const EnvResultPayloadSchema = obj({
  phase: lit("result"),
  result: Json,
});

export const EnvInvokeReplyPayloadSchema = union([EnvProgressPayloadSchema, EnvResultPayloadSchema]);

export const EnvInvokeCommandSchema = commandEnvelope("env.invoke", EnvInvokeCommandPayloadSchema);
export const EnvInvokeReplySchema = replyEnvelope("env.invoke", EnvInvokeReplyPayloadSchema);

// ---------------------------------------------------------------------------
// 4. tool.invoke (high-level peer tool invocation)
// ---------------------------------------------------------------------------

export const ToolInvokeCommandPayloadSchema = obj({
  opId: Id,
  toolName: Name,
  arguments: Json,
});

export const ToolInvokeReplyPayloadSchema = obj({
  ok: bool(),
  content: arr(ContentBlockSchema, { max: 64 }),
  error: opt(ShortText),
});

export const ToolInvokeCommandSchema = commandEnvelope("tool.invoke", ToolInvokeCommandPayloadSchema);
export const ToolInvokeReplySchema = replyEnvelope("tool.invoke", ToolInvokeReplyPayloadSchema);

// ---------------------------------------------------------------------------
// 5. task.cancel (symmetric cancellation command)
// ---------------------------------------------------------------------------

export const TaskCancelCommandPayloadSchema = obj({
  targetRequestId: Id,
  reason: ShortText,
});

export const TaskCancelReplyPayloadSchema = obj({
  cancelled: bool(),
});

export const TaskCancelCommandSchema = commandEnvelope("task.cancel", TaskCancelCommandPayloadSchema);
export const TaskCancelReplySchema = replyEnvelope("task.cancel", TaskCancelReplyPayloadSchema);

// ---------------------------------------------------------------------------
// 6. settings.update (symmetric settings mutation command)
// ---------------------------------------------------------------------------

export const SettingsUpdateCommandPayloadSchema = obj({
  patch: map(Json),
});

export const SettingsUpdateReplyPayloadSchema = obj({
  applied: bool(),
  settings: ServerSettingsSchema,
});

export const SettingsUpdateCommandSchema = commandEnvelope("settings.update", SettingsUpdateCommandPayloadSchema);
export const SettingsUpdateReplySchema = replyEnvelope("settings.update", SettingsUpdateReplyPayloadSchema);

// ---------------------------------------------------------------------------
// 7. conversation.next & conversation.history replies
// ---------------------------------------------------------------------------

export const ConversationNextReplyPayloadSchema = obj({
  attachmentId: Id,
  epoch: int({ min: 1 }),
  revision: int({ min: 0 }),
  entries: arr(ConversationMessageSchema, { max: 256 }),
  live: arr(ConversationMessageSchema, { max: 64 }),
  pending: bool(),
});

export const ConversationHistoryReplyPayloadSchema = obj({
  entries: arr(ConversationMessageSchema, { max: 100 }),
  cursor: union([str({ max: 4096 }), nul()]),
});

export const ConversationListReplyPayloadSchema = obj({
  sessions: arr(SessionSummarySchema, { max: 100 }),
  cursor: union([str({ max: 4096 }), nul()]),
});

export const ConversationNextReplyMessageSchema = replyEnvelope(
  "conversation.next",
  ConversationNextReplyPayloadSchema,
);
export const ConversationHistoryReplyMessageSchema = replyEnvelope(
  "conversation.history",
  ConversationHistoryReplyPayloadSchema,
);
export const ConversationListReplyMessageSchema = replyEnvelope(
  "conversation.list",
  ConversationListReplyPayloadSchema,
);

// ---------------------------------------------------------------------------
// Unified two-family message unions: CommandMessage and ReplyMessage
// ---------------------------------------------------------------------------

// Commands dispatched over the runtime long-poll channel.
export const RuntimeCommandSchema = union([
  ModelInvokeCommandSchema,
  EnvInvokeCommandSchema,
  ToolInvokeCommandSchema,
  TaskCancelCommandSchema,
  SettingsUpdateCommandSchema,
]);

// Replies pushed back over the runtime push channel.
export const RuntimeReplySchema = union([
  ModelInvokeReplySchema,
  EnvInvokeReplySchema,
  ToolInvokeReplySchema,
  TaskCancelReplySchema,
  SettingsUpdateReplySchema,
]);

// All protocol command messages.
export const CommandMessageSchema = union([
  HelloCommandSchema,
  ModelInvokeCommandSchema,
  EnvInvokeCommandSchema,
  ToolInvokeCommandSchema,
  TaskCancelCommandSchema,
  SettingsUpdateCommandSchema,
]);

// All protocol reply messages.
export const ReplyMessageSchema = union([
  HelloReplySchema,
  ModelInvokeReplySchema,
  EnvInvokeReplySchema,
  ToolInvokeReplySchema,
  TaskCancelReplySchema,
  SettingsUpdateReplySchema,
  ConversationNextReplyMessageSchema,
  ConversationHistoryReplyMessageSchema,
  ConversationListReplyMessageSchema,
]);

// Complete protocol message union (strictly two kinds: "command" | "reply").
export const ProtocolMessageSchema = union([CommandMessageSchema, ReplyMessageSchema]);

export type HelloCommand = Static<typeof HelloCommandSchema>;
export type HelloReply = Static<typeof HelloReplySchema>;
export type ModelInvokeCommand = Static<typeof ModelInvokeCommandSchema>;
export type ModelInvokeReply = Static<typeof ModelInvokeReplySchema>;
export type EnvInvokeCommand = Static<typeof EnvInvokeCommandSchema>;
export type EnvInvokeReply = Static<typeof EnvInvokeReplySchema>;
export type ToolInvokeCommand = Static<typeof ToolInvokeCommandSchema>;
export type ToolInvokeReply = Static<typeof ToolInvokeReplySchema>;
export type TaskCancelCommand = Static<typeof TaskCancelCommandSchema>;
export type TaskCancelReply = Static<typeof TaskCancelReplySchema>;
export type SettingsUpdateCommand = Static<typeof SettingsUpdateCommandSchema>;
export type SettingsUpdateReply = Static<typeof SettingsUpdateReplySchema>;
export type ConversationNextReplyMessage = Static<typeof ConversationNextReplyMessageSchema>;
export type ConversationHistoryReplyMessage = Static<typeof ConversationHistoryReplyMessageSchema>;
export type ConversationListReplyMessage = Static<typeof ConversationListReplyMessageSchema>;
export type RuntimeCommand = Static<typeof RuntimeCommandSchema>;
export type RuntimeReply = Static<typeof RuntimeReplySchema>;
export type CommandMessage = Static<typeof CommandMessageSchema>;
export type ReplyMessage = Static<typeof ReplyMessageSchema>;
export type ProtocolMessage = Static<typeof ProtocolMessageSchema>;
