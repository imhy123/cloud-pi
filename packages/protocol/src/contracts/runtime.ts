// cloud-pi-protocol: new file. Chord Runtime RPC contract composed from command and reply messages.
// See PATCHES.md.
import { arr, bool, int, method, obj, remote, type Contract, type Static } from "@earendil-works/chord";
import { HelloCommandSchema, HelloReplySchema, RuntimeCommandSchema, RuntimeReplySchema } from "../commands.ts";
import { CloudPiServer, Id, PROTOCOL_VERSION, ProtocolVersionSchema, ShortText } from "../protocol.ts";

export const AttachRequestSchema = HelloCommandSchema;
export const AttachReplySchema = HelloReplySchema;

export const NextRuntimeRequestSchema = obj({
  attachmentId: Id,
  epoch: int({ min: 1 }),
  maxWaitMs: int({ min: 0, max: 60_000 }),
  maxOperations: int({ min: 1, max: 64 }),
});

export const NextRuntimeReplySchema = obj({
  version: ProtocolVersionSchema,
  attachmentId: Id,
  epoch: int({ min: 1 }),
  commands: arr(RuntimeCommandSchema, { max: 64 }),
});

export const PushRequestSchema = obj({
  version: ProtocolVersionSchema,
  attachmentId: Id,
  epoch: int({ min: 1 }),
  replies: arr(RuntimeReplySchema, { max: 128 }),
});

export const PushReplySchema = obj({
  accepted: int({ min: 0 }),
});

export const DetachRequestSchema = obj({
  attachmentId: Id,
  epoch: int({ min: 1 }),
  reason: ShortText,
});

export const DetachReplySchema = obj({
  detached: bool(),
});

export const Runtime: Contract<any> = remote("cloud-pi.runtime", {
  version: PROTOCOL_VERSION,
  params: {},
  hostAddress: () => CloudPiServer(),
  methods: {
    attach: method(AttachRequestSchema, AttachReplySchema),
    next: method(NextRuntimeRequestSchema, NextRuntimeReplySchema),
    push: method(PushRequestSchema, PushReplySchema),
    detach: method(DetachRequestSchema, DetachReplySchema),
  },
});

export type AttachRequest = Static<typeof AttachRequestSchema>;
export type AttachReply = Static<typeof AttachReplySchema>;
export type NextRuntimeRequest = Static<typeof NextRuntimeRequestSchema>;
export type NextRuntimeReply = Static<typeof NextRuntimeReplySchema>;
export type PushRequest = Static<typeof PushRequestSchema>;
export type PushReply = Static<typeof PushReplySchema>;
export type DetachRequest = Static<typeof DetachRequestSchema>;
export type DetachReply = Static<typeof DetachReplySchema>;
