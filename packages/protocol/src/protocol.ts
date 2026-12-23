// cloud-pi-protocol: new file. Protocol constants, bounded wire primitives, and command/reply envelope types.
// See PATCHES.md.
import { hostKind, lit, oneOf, str, unknown, type Static } from "@earendil-works/chord";

export const PROTOCOL_VERSION = 1;
export const CHORD_PATH = "/chord";
export const ENV_PATH = "/env";
export const SERVER_TOKEN_ENV = "CLOUD_PI_SERVER_TOKEN";
export const DEFAULT_CONVERSATION_ID = "root";

export const CloudPiServer = hostKind("cloud-pi-server");

export const Json = unknown();
export const BoundedString = str({ min: 1, max: 1024 });
export const Id = str({ min: 1, max: 256 });
export const Name = str({ min: 1, max: 256 });
export const Text = str({ max: 4 * 1024 * 1024 });
export const ShortText = str({ max: 16 * 1024 });
export const ClientId = str({ min: 1, max: 128, pattern: "^[A-Za-z0-9._:-]+$" });
export const ProtocolVersionSchema = lit(PROTOCOL_VERSION);

export const PeerRoleSchema = oneOf("client", "server");
export const MessageKindSchema = oneOf("command", "reply");

export type ProtocolVersion = Static<typeof ProtocolVersionSchema>;
export type PeerRole = Static<typeof PeerRoleSchema>;
export type MessageKind = Static<typeof MessageKindSchema>;

// Generic command envelope interface.
export interface CommandEnvelope<TCommand extends string, TPayload> {
  readonly version: typeof PROTOCOL_VERSION;
  readonly kind: "command";
  readonly command: TCommand;
  readonly requestId: string;
  readonly sender?: PeerRole;
  readonly payload: TPayload;
}

// Generic reply envelope interface supporting both single and streaming responses.
export interface ReplyEnvelope<TCommand extends string, TPayload> {
  readonly version: typeof PROTOCOL_VERSION;
  readonly kind: "reply";
  readonly command: TCommand;
  readonly requestId: string;
  readonly sender?: PeerRole;
  readonly seq?: number;
  readonly final?: boolean;
  readonly payload: TPayload;
}

export const AttachmentRoleSchema = oneOf("writer", "reader");
export type AttachmentRole = Static<typeof AttachmentRoleSchema>;
