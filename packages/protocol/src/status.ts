// cloud-pi-protocol: new file. Authoritative server status schema and merged client status snapshot types.
// See PATCHES.md.
import { arr, int, lit, map, nul, num, obj, oneOf, opt, union, type Static } from "@earendil-works/chord";
import type { ClientType } from "./capabilities.ts";
import { AttachmentRoleSchema, BoundedString, Id, Json, Name, ShortText } from "./protocol.ts";
import { SessionCapabilitiesSchema, SessionLocationSchema, WorkspaceId } from "./session.ts";

export const STATUS_SCHEMA_VERSION = 1;

export const RunPhaseSchema = oneOf("streaming", "tools", "compacting", "retrying");

export const ActiveToolStatusSchema = obj({
  name: Name,
  status: oneOf("pending", "running", "sleeping", "waiting"),
});

export const ServerStatusSessionSchema = obj({
  sessionId: opt(Id),
  workspaceId: opt(WorkspaceId),
  conversationId: Id,
  epoch: int({ min: 1 }),
  role: AttachmentRoleSchema,
  capabilities: opt(SessionCapabilitiesSchema),
  location: opt(SessionLocationSchema),
  turns: int({ min: 0 }),
  entriesCount: int({ min: 0 }),
});

export const ServerStatusRunSchema = obj({
  /** Concurrent active phases ordered by priority; an empty array indicates idle (or error if `lastError` is set). */
  phases: arr(RunPhaseSchema, { max: 4 }),
  activeTools: arr(ActiveToolStatusSchema, { max: 32 }),
  retryAt: opt(union([int({ min: 0 }), nul()])),
  lastError: opt(union([ShortText, nul()])),
});

export const ServerStatusModelSchema = obj({
  provider: BoundedString,
  id: BoundedString,
  name: Name,
  source: oneOf("client", "server"),
  contextWindow: union([int({ min: 0 }), nul()]),
});

export const ServerStatusContextSchema = obj({
  usedTokens: int({ min: 0 }),
  limitTokens: union([int({ min: 0 }), nul()]),
  usedPercent: union([num({ min: 0, max: 100 }), nul()]),
  remainingPercent: union([num({ min: 0, max: 100 }), nul()]),
});

export const ServerStatusUsageSchema = obj({
  inputTokens: int({ min: 0 }),
  outputTokens: int({ min: 0 }),
  cacheReadTokens: int({ min: 0 }),
  cacheWriteTokens: int({ min: 0 }),
  totalTokens: int({ min: 0 }),
  costUsd: union([num({ min: 0 }), nul()]),
});

/** Authoritative server status subset validated over the Chord wire protocol. */
export const ServerStatusSchema = obj({
  schemaVersion: lit(STATUS_SCHEMA_VERSION),
  session: ServerStatusSessionSchema,
  run: ServerStatusRunSchema,
  model: opt(ServerStatusModelSchema),
  context: ServerStatusContextSchema,
  usage: ServerStatusUsageSchema,
  extensions: opt(map(Json)),
});

export type RunPhase = Static<typeof RunPhaseSchema>;
export type ActiveToolStatus = Static<typeof ActiveToolStatusSchema>;
export type ServerStatus = Static<typeof ServerStatusSchema>;

// ---------------------------------------------------------------------------
// Client-local status and merged snapshot types (in-memory client view; no Chord wire validation).
// ---------------------------------------------------------------------------

export type ClientStatusConnection =
  | "idle"
  | "connecting"
  | "connected"
  | "selecting"
  | "attached"
  | "unavailable"
  | "disconnected"
  | "error";

export interface LocalGitStatus {
  readonly branch: string;
  readonly dirty: boolean;
  readonly staged: number;
  readonly modified: number;
  readonly untracked: number;
  readonly ahead?: number;
  readonly behind?: number;
}

export interface LocalWorkspaceStatus {
  readonly cwd?: string;
  readonly basename?: string;
  readonly git?: LocalGitStatus;
}

export interface LocalClientStatus {
  readonly type: ClientType;
  readonly version?: string;
  readonly connection: ClientStatusConnection;
  readonly serverUrl?: string;
}

export interface LocalTerminalStatus {
  readonly width?: number;
  readonly theme?: string;
  readonly isLight?: boolean;
}

/** Client-only status fields merged with `ServerStatus` on each client. */
export interface LocalStatus {
  readonly client: LocalClientStatus;
  readonly workspace?: LocalWorkspaceStatus;
  /** Fallback model summary from local `models.yml` before a session attaches. */
  readonly model?: ServerStatus["model"];
  readonly terminal?: LocalTerminalStatus;
  readonly extensions?: Readonly<Record<string, unknown>>;
}

/** Merged read-only status snapshot consumed by TUI/Electron/Web views and user statusline JS scripts. */
export interface StatusSnapshot {
  readonly schemaVersion: typeof STATUS_SCHEMA_VERSION;
  // Server-authoritative domains (undefined before attach).
  readonly session?: ServerStatus["session"];
  readonly run?: ServerStatus["run"];
  readonly model?: ServerStatus["model"];
  readonly context?: ServerStatus["context"];
  readonly usage?: ServerStatus["usage"];
  // Client-local domains.
  readonly client: LocalClientStatus;
  readonly workspace?: LocalWorkspaceStatus;
  readonly terminal?: LocalTerminalStatus;
  // Separated extension buckets so server plugins and client `collect()` hooks never collide.
  readonly extensions: {
    readonly server: Readonly<Record<string, unknown>>;
    readonly local: Readonly<Record<string, unknown>>;
  };
}
