// cloud-pi-protocol: new file. Chord Conversation RPC contract composed from command and reply messages.
// See PATCHES.md.
import {
  arr,
  bool,
  int,
  method,
  nul,
  obj,
  opt,
  remote,
  str,
  union,
  type Contract,
  type Static,
} from "@earendil-works/chord";
import {
  ConversationHistoryReplyMessageSchema,
  ConversationListReplyMessageSchema,
  ConversationNextReplyMessageSchema,
} from "../commands.ts";
import { BoundedString, ClientId, CloudPiServer, Id, PROTOCOL_VERSION, Text } from "../protocol.ts";
import { WhenBusySchema, WorkspaceId } from "../session.ts";

export const SubmitRequestSchema = obj({
  attachmentId: Id,
  epoch: int({ min: 1 }),
  requestId: Id,
  text: Text,
  whenBusy: opt(WhenBusySchema),
});

export const SubmitReplySchema = obj({
  submissionId: Id,
  accepted: bool(),
  revision: int({ min: 0 }),
});

export const SetModelRequestSchema = obj({
  attachmentId: Id,
  epoch: int({ min: 1 }),
  provider: BoundedString,
  modelId: BoundedString,
});
export type SetModelRequest = Static<typeof SetModelRequestSchema>;

export const AbortRequestSchema = obj({
  attachmentId: Id,
  epoch: int({ min: 1 }),
});

export const AbortReplySchema = obj({
  aborted: bool(),
  withdrawnCount: opt(int({ min: 0 })),
});

export const ConversationNextRequestSchema = obj({
  attachmentId: Id,
  epoch: int({ min: 1 }),
  afterRevision: int({ min: 0 }),
  maxWaitMs: int({ min: 0, max: 60_000 }),
});

export const ConversationNextReplySchema = ConversationNextReplyMessageSchema;

export const HistoryRequestSchema = obj({
  attachmentId: Id,
  epoch: int({ min: 1 }),
  cursor: union([str({ max: 4096 }), nul()]),
});

export const HistoryReplySchema = ConversationHistoryReplyMessageSchema;

export const ListSessionsRequestSchema = obj({
  limit: opt(int({ min: 1, max: 100 })),
  cursor: union([str({ max: 4096 }), nul()]),
  workspaceId: opt(WorkspaceId),
  clientId: opt(ClientId),
  clientIds: opt(arr(ClientId, { max: 64 })),
  userId: opt(Id),
});

export const ListSessionsReplySchema = ConversationListReplyMessageSchema;

export const Conversation: Contract<any> = remote("cloud-pi.conversation", {
  version: PROTOCOL_VERSION,
  params: {},
  hostAddress: () => CloudPiServer(),
  methods: {
    listSessions: method(ListSessionsRequestSchema, ListSessionsReplySchema),
    history: method(HistoryRequestSchema, HistoryReplySchema),
    submit: method(SubmitRequestSchema, SubmitReplySchema),
    setModel: method(SetModelRequestSchema, obj({ applied: bool() })),
    abort: method(AbortRequestSchema, AbortReplySchema),
    next: method(ConversationNextRequestSchema, ConversationNextReplySchema),
  },
});

export type SubmitRequest = Static<typeof SubmitRequestSchema>;
export type SubmitReply = Static<typeof SubmitReplySchema>;
export type AbortRequest = Static<typeof AbortRequestSchema>;
export type AbortReply = Static<typeof AbortReplySchema>;
export type ConversationNextRequest = Static<typeof ConversationNextRequestSchema>;
export type ConversationNextReply = Static<typeof ConversationNextReplySchema>;
export type HistoryRequest = Static<typeof HistoryRequestSchema>;
export type HistoryReply = Static<typeof HistoryReplySchema>;
export type ListSessionsRequest = Static<typeof ListSessionsRequestSchema>;
export type ListSessionsReply = Static<typeof ListSessionsReplySchema>;
