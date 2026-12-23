// cloud-pi: new file. SQLite-backed conversation ownership, role/capability resolution, and session metadata via pi-durable.
import type { Context } from "@earendil-works/chord/context";
import { defineDoc, type ConversationId, type Harness } from "@earendil-works/pi-durable";
import {
  capabilitiesForRole,
  ROOT_WORKSPACE_ID,
  type AttachmentRole,
  type ResourceRole,
  type SessionCapabilities,
  type SessionLocation,
  type SessionTitleSource,
} from "@cloud-pi/protocol";

export type ConversationAcl = {
  writers?: string[];
  readers?: string[];
};

export type ConversationBindingState = {
  ownerClientId?: string;
  ownerUserId?: string;
  acl?: ConversationAcl;
  epoch: number;
  lastInstanceId?: string;
};

export type SessionModelRecord = {
  endpointKind: "server" | "client";
  provider: string;
  modelId: string;
  clientId?: string;
};

export type SessionDocState = {
  sessionId: string;
  workspaceId: string;
  mainConversationId: number;
  title?: string;
  titleSource?: SessionTitleSource;
  location?: SessionLocation;
  model?: SessionModelRecord;
  archived?: boolean;
  createdAt: number;
  updatedAt: number;
};

export interface ConversationFilter {
  readonly workspaceId?: string;
  readonly clientId?: string;
  readonly clientIds?: readonly string[];
  readonly userId?: string;
}

export interface AccessIdentity {
  readonly clientId: string;
  readonly userId?: string;
  readonly role?: AttachmentRole;
  readonly requestedRole?: AttachmentRole;
}

export const ConversationBindingDoc = defineDoc<ConversationBindingState>({
  kind: "cloud-pi.binding",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => ({ epoch: 0 }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 8,
});

export const SessionDoc = defineDoc<SessionDocState>({
  kind: "cloud-pi.session",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => ({
    sessionId: "",
    workspaceId: ROOT_WORKSPACE_ID,
    mainConversationId: 0,
    createdAt: 0,
    updatedAt: 0,
  }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 8,
});

export function snapshotBinding(doc: ConversationBindingState): ConversationBindingState {
  return {
    ...(doc.ownerClientId ? { ownerClientId: doc.ownerClientId } : {}),
    ...(doc.ownerUserId ? { ownerUserId: doc.ownerUserId } : {}),
    ...(doc.acl
      ? {
          acl: {
            ...(doc.acl.writers ? { writers: [...doc.acl.writers] } : {}),
            ...(doc.acl.readers ? { readers: [...doc.acl.readers] } : {}),
          },
        }
      : {}),
    epoch: typeof doc.epoch === "number" && Number.isSafeInteger(doc.epoch) && doc.epoch >= 0 ? doc.epoch : 0,
    ...(doc.lastInstanceId ? { lastInstanceId: doc.lastInstanceId } : {}),
  };
}

export function snapshotSessionDoc(doc: SessionDocState): SessionDocState {
  return {
    sessionId: typeof doc.sessionId === "string" ? doc.sessionId : "",
    workspaceId: typeof doc.workspaceId === "string" ? doc.workspaceId : ROOT_WORKSPACE_ID,
    mainConversationId:
      typeof doc.mainConversationId === "number" && Number.isSafeInteger(doc.mainConversationId)
        ? doc.mainConversationId
        : 0,
    ...(doc.title ? { title: doc.title } : {}),
    ...(doc.titleSource ? { titleSource: doc.titleSource } : {}),
    ...(doc.location ? { location: { ...doc.location } } : {}),
    ...(doc.model ? { model: { ...doc.model } } : {}),
    ...(doc.archived !== undefined ? { archived: doc.archived } : {}),
    createdAt: typeof doc.createdAt === "number" && Number.isSafeInteger(doc.createdAt) ? doc.createdAt : 0,
    updatedAt: typeof doc.updatedAt === "number" && Number.isSafeInteger(doc.updatedAt) ? doc.updatedAt : 0,
  };
}

export async function readConversationBinding(
  harness: Harness,
  conversationId: ConversationId,
  context: Context,
): Promise<ConversationBindingState> {
  return await harness.commit(async tx => {
    const doc = await tx.doc(ConversationBindingDoc, conversationId);
    return snapshotBinding(doc);
  }, context);
}

export function resolveRole(binding: ConversationBindingState, identity: AccessIdentity): ResourceRole {
  const requested = identity.requestedRole ?? identity.role;
  if (!binding.ownerClientId && !binding.ownerUserId) {
    return requested === "reader" ? "viewer" : "admin";
  }
  if (binding.ownerClientId && binding.ownerClientId === identity.clientId) {
    return requested === "reader" ? "viewer" : "admin";
  }
  if (identity.userId && binding.ownerUserId && binding.ownerUserId === identity.userId) {
    return requested === "reader" ? "viewer" : "admin";
  }
  const acl = binding.acl;
  if (!acl) return "none";
  const principals = identity.userId ? [identity.clientId, identity.userId] : [identity.clientId];
  if (acl.writers?.some(entry => principals.includes(entry))) {
    return requested === "reader" ? "viewer" : "editor";
  }
  if (acl.readers?.some(entry => principals.includes(entry))) {
    return "viewer";
  }
  return "none";
}

export function resolveCapabilities(binding: ConversationBindingState, identity: AccessIdentity): SessionCapabilities {
  return capabilitiesForRole(resolveRole(binding, identity));
}

export function canAccessConversation(
  binding: ConversationBindingState,
  identity: { readonly clientId: string; readonly userId?: string; readonly role: AttachmentRole },
): boolean {
  const caps = resolveCapabilities(binding, identity);
  return identity.role === "reader" ? caps.read : caps.send;
}

export function matchesSessionFilter(
  binding: ConversationBindingState,
  filter: ConversationFilter | undefined,
  session?: SessionDocState,
): boolean {
  if (!filter) return true;
  if (filter.workspaceId !== undefined) {
    const sessionWorkspace = session?.workspaceId ?? ROOT_WORKSPACE_ID;
    if (sessionWorkspace !== filter.workspaceId) return false;
  }
  const allowedClients = new Set<string>();
  if (filter.clientId) allowedClients.add(filter.clientId);
  if (filter.clientIds) {
    for (const id of filter.clientIds) allowedClients.add(id);
  }
  if (allowedClients.size === 0 && !filter.userId) return true;
  if (filter.userId && binding.ownerUserId === filter.userId) return true;
  if (binding.ownerClientId && allowedClients.has(binding.ownerClientId)) return true;
  if (binding.acl) {
    const aclMatches = (list?: readonly string[]) =>
      list?.some(entry => allowedClients.has(entry) || (filter.userId !== undefined && entry === filter.userId)) ??
      false;
    if (aclMatches(binding.acl.writers) || aclMatches(binding.acl.readers)) return true;
  }
  return false;
}
