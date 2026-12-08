// cloud-pi: new file. SQLite-backed conversation ownership, epoch fencing, and reserved user/ACL metadata via pi-durable.
import type { Context } from "@earendil-works/chord/context";
import { defineDoc, type ConversationId, type Harness } from "@earendil-works/pi-durable";
import type { AttachmentRole } from "@cloud-pi/protocol";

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

export interface ConversationFilter {
  readonly clientId?: string;
  readonly clientIds?: readonly string[];
  readonly userId?: string;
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

export function canAccessConversation(
  binding: ConversationBindingState,
  identity: { readonly clientId: string; readonly userId?: string; readonly role: AttachmentRole },
): boolean {
  if (!binding.ownerClientId && !binding.ownerUserId) return true;
  if (binding.ownerClientId && binding.ownerClientId === identity.clientId) return true;
  if (identity.userId && binding.ownerUserId && binding.ownerUserId === identity.userId) return true;
  const acl = binding.acl;
  if (!acl) return false;
  const principals = identity.userId ? [identity.clientId, identity.userId] : [identity.clientId];
  if (acl.writers?.some(entry => principals.includes(entry))) return true;
  if (identity.role === "reader" && acl.readers?.some(entry => principals.includes(entry))) return true;
  return false;
}

export function matchesSessionFilter(
  binding: ConversationBindingState,
  filter: ConversationFilter | undefined,
): boolean {
  if (!filter) return true;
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
