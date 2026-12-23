// cloud-pi: new file. Multi-client conversation attachment manager with SQLite bindings and per-conversation routing.
import { randomUUID } from "node:crypto";
import type { Context } from "@earendil-works/chord/context";
import type { MutableModels } from "@earendil-works/pi-ai/models";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import {
  configure,
  LiveDoc,
  ROOT_CONVERSATION_ID,
  type Conversation,
  type ConversationId,
  type ConversationView,
  type Harness,
  type Cursor,
  type ModelRef,
} from "@earendil-works/pi-durable";
import {
  capabilitiesForRole,
  clientMachineId,
  DEFAULT_CONVERSATION_ID,
  PROTOCOL_VERSION,
  ROOT_WORKSPACE_ID,
  SERVER_LOCAL_MACHINE_ID,
  type SetModelRequest,
  type AbortReply,
  type AttachReply,
  type AttachRequest,
  type AttachmentRole,
  type ConversationNextReply,
  type DetachReply,
  type HistoryReply,
  type ListSessionsReply,
  type ModelInfo,
  type NegotiatedExecution,
  type NextRuntimeReply,
  type PushReply,
  type RuntimeReply,
  type ServerSettings,
  type SessionLocation,
  type SessionSummary,
  type SubmitReply,
  type WhenBusy,
} from "@cloud-pi/protocol";
import { createLogger, withLogContext, type PiEnvTunnelSocket } from "@cloud-pi/utils/node";
import { clientModelId, clientProviderId, isClientProviderId } from "../agent/client-provider.ts";
import { Attachment } from "./attachment.ts";
import {
  ConversationBindingDoc,
  SessionDoc,
  canAccessConversation,
  matchesSessionFilter,
  resolveCapabilities,
  resolveRole,
  snapshotBinding,
  snapshotSessionDoc,
  type ConversationBindingState,
  type ConversationFilter,
  type SessionDocState,
  type SessionModelRecord,
} from "./binding-doc.ts";
import { EndpointRegistry, type LeaseUnregisterResult } from "./endpoint-registry.ts";
import { projectConversationEntries, projectConversationView } from "./view-projector.ts";

const log = createLogger("server.attachment");

export interface ConnectionPeer {
  readonly connectionId: string;
  readonly remoteAddress?: string;
  readonly remotePort?: number;
}

export type ConversationConcurrencyPolicy = "exclusive" | "single-writer-multi-reader" | "multi-writer";

interface ConversationSlot {
  readonly conversationId: ConversationId;
  readonly policy: ConversationConcurrencyPolicy;
  readonly writers: Set<Attachment>;
  readonly readers: Set<Attachment>;
}

function parseConversationId(raw: string): ConversationId | undefined {
  if (raw === DEFAULT_CONVERSATION_ID) return ROOT_CONVERSATION_ID;
  if (!/^\d+$/.test(raw)) return undefined;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return undefined;
  return parsed as ConversationId;
}

function normalizePeer(peer: string | ConnectionPeer): ConnectionPeer {
  return typeof peer === "string" ? { connectionId: peer } : peer;
}

function extractSessionTitle(items: readonly unknown[] | undefined): string | undefined {
  if (!items) return undefined;
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as { kind?: unknown; model?: unknown };
    if (entry.kind !== "pi.user" || !Array.isArray(entry.model)) continue;
    const message = entry.model[0] as { content?: unknown } | undefined;
    let text = "";
    if (typeof message?.content === "string") {
      text = message.content;
    } else if (Array.isArray(message?.content)) {
      text = message.content
        .filter(
          (part): part is { type: "text"; text: string } =>
            !!part &&
            typeof part === "object" &&
            (part as { type?: unknown }).type === "text" &&
            typeof (part as { text?: unknown }).text === "string",
        )
        .map(part => part.text)
        .join(" ");
    }
    const singleLine = text.replace(/\s+/g, " ").trim();
    if (singleLine) {
      return singleLine.length <= 120 ? singleLine : `${singleLine.slice(0, 119)}…`;
    }
  }
  return undefined;
}

function extractEntryTimestamp(raw: unknown): number | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const entry = raw as { model?: unknown };
  if (!Array.isArray(entry.model) || !entry.model[0] || typeof entry.model[0] !== "object") return undefined;
  const timestamp = (entry.model[0] as { timestamp?: unknown }).timestamp;
  return typeof timestamp === "number" && Number.isSafeInteger(timestamp) && timestamp >= 0 ? timestamp : undefined;
}

export class AttachmentManager {
  #attachments = new Map<string, Attachment>();
  #byConnection = new Map<string, Set<Attachment>>();
  #slots = new Map<ConversationId, ConversationSlot>();
  #attachingConnections = new Set<string>();
  #attachingConversations = new Set<ConversationId>();
  #conversationDrains = new Map<ConversationId, Promise<void>>();

  #harness: Harness;
  #models: MutableModels;
  #context: Context;
  #serverVersion: string;
  #serverModels: readonly ModelInfo[];
  #serverSettings: ServerSettings;
  #endpoints: EndpointRegistry;

  constructor(
    harness: Harness,
    models: MutableModels,
    _agentDir: string,
    context: Context,
    serverInfo?: {
      serverVersion?: string;
      serverModels?: readonly ModelInfo[];
      serverSettings?: ServerSettings;
    },
  ) {
    this.#harness = harness;
    this.#models = models;
    this.#context = context;
    this.#serverVersion = serverInfo?.serverVersion ?? "0.0.1";
    this.#serverModels = serverInfo?.serverModels ?? [];
    this.#serverSettings = serverInfo?.serverSettings ?? {};
    this.#endpoints = new EndpointRegistry(models, context);
  }

  get active(): Attachment | undefined {
    for (const attachment of this.#attachments.values()) {
      if (!attachment.closed) return attachment;
    }
    return undefined;
  }

  get activeAttachments(): readonly Attachment[] {
    return [...this.#attachments.values()].filter(attachment => !attachment.closed);
  }

  attachmentFor(conversationId: ConversationId): Attachment | undefined {
    const slot = this.#slots.get(conversationId);
    if (!slot) return undefined;
    for (const writer of slot.writers) {
      if (!writer.closed) return writer;
    }
    return undefined;
  }

  envFor(conversationId: ConversationId | undefined, cwd: string | undefined): ExecutionEnv {
    return this.#endpoints.envFor(conversationId, cwd);
  }

  canAcceptEnvTunnel(attachmentId: string, epoch: number): boolean {
    const attachment = this.#attachments.get(attachmentId);
    if (!attachment || attachment.closed) return false;
    if (attachment.epoch !== epoch) return false;
    return this.#endpoints.hasMachineLease(attachmentId);
  }

  acceptEnvTunnel(attachmentId: string, epoch: number, socket: PiEnvTunnelSocket): boolean {
    if (!this.canAcceptEnvTunnel(attachmentId, epoch)) return false;
    return this.#endpoints.acceptEnvTunnel(attachmentId, socket);
  }

  async attach(request: AttachRequest, peer: string | ConnectionPeer = "local"): Promise<AttachReply> {
    const normalized = normalizePeer(peer);
    if (this.#attachingConnections.has(normalized.connectionId)) {
      throw new Error("client attachment is starting");
    }
    this.#attachingConnections.add(normalized.connectionId);
    try {
      return await this.#attach(request, normalized);
    } finally {
      this.#attachingConnections.delete(normalized.connectionId);
    }
  }

  async #resolveTargetConversation(request: AttachRequest): Promise<Conversation> {
    const hello = request.payload;
    const target = hello.session;
    if (!target) {
      return await this.#harness.root(this.#context);
    }
    if (target.mode === "new") {
      if (hello.role === "reader") throw new Error("readers cannot create sessions");
      return await this.#harness.createConversation({ ownership: { kind: "ownerless" } }, this.#context);
    }
    if (target.mode === "resume") {
      const rawId = target.conversationId?.trim();
      if (!rawId) throw new Error("resume requires a session ID");
      const id = parseConversationId(rawId);
      if (id === undefined) throw new Error(`invalid session ID: ${rawId}`);
      const found = await this.#harness.conversation(id, this.#context);
      if (!found) throw new Error(`session not found: ${rawId}`);
      return found;
    }

    // mode === "continue": prefer the most recent top-level session accessible to this client matching workspace.path.
    const role: AttachmentRole = hello.role ?? "writer";
    const snapshot = await this.#harness.commit(async tx => {
      const page = await tx.scanConversations({ order: "descending" }, 50, undefined);
      const bindings = new Map<ConversationId, ConversationBindingState>();
      const sessions = new Map<ConversationId, SessionDocState>();
      for (const record of page.items) {
        if (record.owner) continue;
        bindings.set(record.id, snapshotBinding(await tx.doc(ConversationBindingDoc, record.id)));
        sessions.set(record.id, snapshotSessionDoc(await tx.doc(SessionDoc, record.id)));
      }
      return { page, bindings, sessions };
    }, this.#context);

    let fallback: Conversation | undefined;
    for (const record of snapshot.page.items) {
      if (record.owner) continue;
      const binding = snapshot.bindings.get(record.id);
      const session = snapshot.sessions.get(record.id);
      if (!binding || !canAccessConversation(binding, { clientId: hello.clientId, role })) continue;
      if (role === "reader" && (!session?.createdAt || !session.location)) continue;
      if (target.workspaceId !== undefined && (session?.workspaceId ?? ROOT_WORKSPACE_ID) !== target.workspaceId) {
        continue;
      }
      const conv = await this.#harness.conversation(record.id, this.#context);
      if (!conv) continue;
      fallback ??= conv;
      const convAgent = await conv.agent(this.#context).catch(() => undefined);
      if (convAgent?.cwd === hello.workspace.path) return conv;
    }
    if (fallback) return fallback;
    if (role === "reader") throw new Error("no existing session for reader");
    return await this.#harness.createConversation({ ownership: { kind: "ownerless" } }, this.#context);
  }

  async #attach(request: AttachRequest, peer: ConnectionPeer): Promise<AttachReply> {
    const hello = request.payload;
    const requestedRole: AttachmentRole = hello.role ?? "writer";
    const acceptsLocalModels = requestedRole !== "reader" && hello.commands.accepts.includes("model.invoke");
    if (requestedRole !== "reader" && isClientProviderId(hello.activeModel.provider)) {
      throw new Error(`client model provider is reserved: ${hello.activeModel.provider}`);
    }

    const target = await this.#resolveTargetConversation(request);
    const conversationId = target.id;
    if (this.#switching.has(conversationId) || this.#attachingConversations.has(conversationId)) {
      throw new Error("conversation attachment is starting");
    }
    this.#attachingConversations.add(conversationId);
    try {
      const drain = this.#conversationDrains.get(conversationId);
      if (drain) await drain;
      // Replace previous attachment held by this exact connection+client identity if reattaching/switching.
      const connectionAttachments = this.#byConnection.get(peer.connectionId);
      if (connectionAttachments) {
        for (const existing of [...connectionAttachments]) {
          if (existing.closed) {
            this.#unregister(existing, "cleaned up closed attachment");
            continue;
          }
          if (existing.clientId !== hello.clientId) {
            if (existing.conversation.id === conversationId) {
              throw new Error(`another client owns this conversation (${existing.instanceId})`);
            }
            continue;
          }
          this.#unregister(existing, "attachment replaced by connection");
        }
      }

      const existingSlot = this.#slots.get(conversationId);
      const liveWriters = existingSlot ? [...existingSlot.writers].filter(writer => !writer.closed) : [];
      if (existingSlot && existingSlot.policy === "exclusive" && requestedRole !== "reader") {
        for (const writer of liveWriters) {
          if (writer.clientId !== hello.clientId) {
            throw new Error(`another client owns this conversation (${writer.instanceId})`);
          }
          throw new Error(`another connection owns this conversation (${writer.instanceId})`);
        }
      }
      const computedLocation: SessionLocation = hello.commands.accepts.includes("env.tunnel")
        ? {
            machineId: clientMachineId(hello.clientId),
            machineKind: "client-device",
            cwd: hello.workspace.path,
          }
        : {
            machineId: SERVER_LOCAL_MACHINE_ID,
            machineKind: "server-local",
            cwd: hello.workspace.path,
          };

      const persisted = await this.#harness.commit(async tx => {
        const doc = await tx.doc(ConversationBindingDoc, conversationId);
        const resourceRole = resolveRole(doc, { clientId: hello.clientId, requestedRole });
        const capabilities = capabilitiesForRole(resourceRole);
        if (!capabilities.read) {
          throw new Error("this conversation is bound to another client identity");
        }
        if (requestedRole !== "reader" && !capabilities.send) {
          throw new Error("read-only access: caller cannot attach as writer");
        }
        const effectiveRole: AttachmentRole = capabilities.send && requestedRole !== "reader" ? "writer" : "reader";
        const nextEpoch =
          (typeof doc.epoch === "number" && Number.isSafeInteger(doc.epoch) && doc.epoch >= 0 ? doc.epoch : 0) + 1;
        doc.epoch = nextEpoch;
        if (effectiveRole === "writer") {
          if (!doc.ownerClientId) doc.ownerClientId = hello.clientId;
          doc.lastInstanceId = hello.instanceId;
        }

        const sessionDoc = await tx.doc(SessionDoc, conversationId);
        const existingSession = sessionDoc.createdAt > 0 && Boolean(sessionDoc.location);
        const isNewSession = !existingSession && effectiveRole === "writer";
        const sessionId = sessionDoc.sessionId || String(conversationId);

        if (isNewSession) {
          const clientHasActiveModel = hello.models.some(
            model => model.provider === hello.activeModel.provider && model.id === hello.activeModel.id,
          );
          const rawServerModel = this.#models.getModel(hello.activeModel.provider, hello.activeModel.id);
          const hasServerModel = Boolean(
            rawServerModel &&
              (this.#serverModels.length === 0 ||
                this.#serverModels.some(m => m.provider === rawServerModel.provider && m.id === rawServerModel.id)),
          );
          if (!acceptsLocalModels) {
            if (!hasServerModel) {
              throw new Error(`server model not found: ${hello.activeModel.provider}/${hello.activeModel.id}`);
            }
          } else if (!clientHasActiveModel && hasServerModel) {
            // Electron/TUI client selected a server-hosted model explicitly.
          } else if (!hello.modelApis.includes(hello.activeModel.api)) {
            throw new Error(`unsupported model API: ${hello.activeModel.api}`);
          }
          const usesClientModel = acceptsLocalModels && (clientHasActiveModel || !hasServerModel);
          const sessionModel: SessionModelRecord = usesClientModel
            ? {
                endpointKind: "client",
                provider: hello.activeModel.provider,
                modelId: hello.activeModel.id,
                clientId: hello.clientId,
              }
            : {
                endpointKind: "server",
                provider: hello.activeModel.provider,
                modelId: hello.activeModel.id,
              };
          const now = Date.now();
          const workspaceId = hello.session?.workspaceId ?? (sessionDoc.workspaceId || ROOT_WORKSPACE_ID);
          sessionDoc.sessionId = sessionId;
          sessionDoc.workspaceId = workspaceId;
          sessionDoc.mainConversationId = Number(conversationId);
          sessionDoc.location = computedLocation;
          sessionDoc.model = sessionModel;
          sessionDoc.createdAt = now;
          sessionDoc.updatedAt = now;
          return {
            epoch: nextEpoch,
            effectiveRole,
            capabilities,
            isNewSession: true,
            sessionId,
            workspaceId,
            location: computedLocation,
            sessionModel,
          };
        }

        if (existingSession) {
          const workspaceId = sessionDoc.workspaceId || ROOT_WORKSPACE_ID;
          const location = sessionDoc.location ? { ...sessionDoc.location } : computedLocation;
          const sessionModel: SessionModelRecord = sessionDoc.model
            ? { ...sessionDoc.model }
            : {
                endpointKind: "server",
                provider: hello.activeModel.provider,
                modelId: hello.activeModel.id,
              };
          return {
            epoch: nextEpoch,
            effectiveRole,
            capabilities,
            isNewSession: false,
            sessionId,
            workspaceId,
            location,
            sessionModel,
          };
        }

        throw new Error("readers cannot initialize sessions");
      }, this.#context);

      const effectiveModelRef: ModelRef =
        persisted.sessionModel.endpointKind === "client"
          ? {
              provider: clientProviderId(conversationId),
              modelId: clientModelId(persisted.sessionModel.clientId ?? hello.clientId, {
                provider: persisted.sessionModel.provider,
                id: persisted.sessionModel.modelId,
              }),
            }
          : {
              provider: persisted.sessionModel.provider,
              modelId: persisted.sessionModel.modelId,
            };

      if (!this.#endpoints.getRunBinding(conversationId)) {
        this.#endpoints.setRunBinding({
          conversationId,
          location: persisted.location,
          modelSource: persisted.sessionModel.endpointKind,
          model: persisted.sessionModel,
        });
      }
      const activeBinding = this.#endpoints.getRunBinding(conversationId)!;

      const openTunnel =
        persisted.effectiveRole === "writer" &&
        this.#endpoints.canServeMachine(conversationId, {
          clientId: hello.clientId,
          workspacePath: hello.workspace.path,
          acceptsEnvTunnel: hello.commands.accepts.includes("env.tunnel"),
        });
      const matchedModelDescriptor =
        persisted.effectiveRole === "writer"
          ? this.#endpoints.canServeModel(conversationId, {
              clientId: hello.clientId,
              acceptsLocalModels,
              clientModels: hello.models,
              descriptor: hello.activeModel,
            })
          : undefined;
      const serveModelRequests = Boolean(matchedModelDescriptor);

      const execution: NegotiatedExecution = {
        machine: {
          source: activeBinding.location.machineKind === "server-local" ? "server" : "client",
          machineId: activeBinding.location.machineId,
          cwd: activeBinding.location.cwd,
          openTunnel,
        },
        model: {
          source: activeBinding.modelSource,
          provider: effectiveModelRef.provider,
          modelId: effectiveModelRef.modelId,
          serveRequests: serveModelRequests,
        },
      };

      const attachment = new Attachment(
        this.#harness,
        this.#context,
        {
          conversation: target,
          sessionId: persisted.sessionId,
          workspaceId: persisted.workspaceId,
          capabilities: persisted.capabilities,
          location: activeBinding.location,
          modelRef: effectiveModelRef,
          execution,
          clientId: hello.clientId,
          instanceId: hello.instanceId,
          role: persisted.effectiveRole,
          connectionId: peer.connectionId,
          ...(peer.remoteAddress ? { remoteAddress: peer.remoteAddress } : {}),
          ...(peer.remotePort !== undefined ? { remotePort: peer.remotePort } : {}),
          clientType: hello.clientType,
          displayCapabilities: hello.displayCapabilities,
          clientCommands: hello.commands,
          clientTools: hello.tools,
          clientModels: hello.models,
          workspacePath: hello.workspace.path,
          descriptor:
            matchedModelDescriptor ??
            this.#endpoints.activeModelLease(conversationId)?.descriptor ??
            this.#serverModels.find(
              m => m.provider === persisted.sessionModel.provider && m.id === persisted.sessionModel.modelId,
            ) ??
            (hello.activeModel.provider === persisted.sessionModel.provider &&
            hello.activeModel.id === persisted.sessionModel.modelId
              ? hello.activeModel
              : {
                  ...hello.activeModel,
                  provider: persisted.sessionModel.provider,
                  id: persisted.sessionModel.modelId,
                  name: persisted.sessionModel.modelId,
                  contextWindow: null,
                }),
          epoch: persisted.epoch,
          helloRequestId: request.requestId,
          serverVersion: this.#serverVersion,
          serverModels: this.#serverModels,
          serverSettings: this.#serverSettings,
        },
        this.#models,
      );
      this.#register(attachment);
      if (openTunnel) {
        this.#endpoints.registerMachineLease(conversationId, attachment);
      }
      if (matchedModelDescriptor) {
        this.#endpoints.registerModelLease(conversationId, attachment, matchedModelDescriptor);
      }
      try {
        const reply = await attachment.open({
          configureConversation: persisted.isNewSession,
          resumeHarness: persisted.effectiveRole === "writer",
        });
        log.info("client attached", {
          attachmentId: reply.payload.attachmentId,
          sessionId: reply.payload.sessionId,
          workspaceId: reply.payload.workspaceId,
          conversationId: reply.payload.conversationId,
          clientId: hello.clientId,
          instanceId: hello.instanceId,
          clientType: hello.clientType,
          role: persisted.effectiveRole,
          epoch: persisted.epoch,
          connectionId: peer.connectionId,
          ...(peer.remoteAddress ? { remoteAddress: peer.remoteAddress } : {}),
          ...(peer.remotePort !== undefined ? { remotePort: peer.remotePort } : {}),
        });
        return reply;
      } catch (error) {
        log.warn("client attach failed", {
          clientId: hello.clientId,
          instanceId: hello.instanceId,
          epoch: persisted.epoch,
          error,
        });
        this.#unregister(attachment, "attachment setup failed");
        throw error;
      }
    } finally {
      this.#attachingConversations.delete(conversationId);
    }
  }

  next(
    attachmentId: string,
    epoch: number,
    maxWaitMs: number,
    maxOperations: number,
    owner = "local",
  ): Promise<NextRuntimeReply> {
    const attachment = this.#require(attachmentId, epoch, owner);
    return attachment.next(maxWaitMs, maxOperations).then(result => ({
      version: PROTOCOL_VERSION,
      attachmentId,
      epoch,
      commands: result.commands,
    }));
  }

  push(attachmentId: string, epoch: number, replies: readonly RuntimeReply[], owner = "local"): PushReply {
    const attachment = this.#require(attachmentId, epoch, owner);
    return { accepted: attachment.push(replies) };
  }

  detach(attachmentId: string, epoch: number, reason: string, owner = "local"): DetachReply {
    const attachment = this.#require(attachmentId, epoch, owner);
    log.info("client detached", {
      attachmentId,
      conversationId: String(attachment.conversation.id),
      clientId: attachment.clientId,
      instanceId: attachment.instanceId,
      epoch,
      reason,
    });
    this.#unregister(attachment, reason);
    return { detached: true };
  }

  #switching = new Set<ConversationId>();

  async setModel(request: SetModelRequest, owner = "local"): Promise<{ applied: boolean }> {
    const { attachmentId, epoch, provider, modelId } = request;
    const caller = this.#require(attachmentId, epoch, owner);
    if (caller.role !== "writer" || !caller.capabilities.configure)
      throw new Error("permission denied: missing configure capability");
    const id = caller.conversation.id;
    if (this.#attachingConversations.has(id)) throw new Error("conversation attachment is starting");
    const binding = this.#endpoints.getRunBinding(id);
    const slot = this.#slots.get(id);
    if (!binding || !slot) throw new Error("session not initialized");
    if (this.#switching.has(id) || [...slot.writers].some(a => a.view().pending || a.hasPendingClientOperations())) {
      throw new Error("conversation busy");
    }
    const matches = (m: ModelInfo) => m.provider === provider && m.id === modelId;
    const local = caller.clientCommands.accepts.includes("model.invoke") && caller.clientModels.find(matches);
    const descriptor = local || this.#serverModels.find(matches);
    if (!descriptor || isClientProviderId(provider) || (!local && !this.#models.getModel(provider, modelId))) {
      throw new Error("model unavailable");
    }
    const model: SessionModelRecord = local
      ? { endpointKind: "client", provider, modelId, clientId: caller.clientId }
      : { endpointKind: "server", provider, modelId };
    const ref = local
      ? { provider: clientProviderId(id), modelId: clientModelId(caller.clientId, descriptor) }
      : { provider, modelId };
    this.#switching.add(id);
    try {
      await this.#harness.commit(async tx => {
        if ((await tx.doc(LiveDoc, id)).run) throw new Error("conversation busy");
        const doc = await tx.doc(SessionDoc, id);
        this.#require(attachmentId, epoch, owner);
        await configure(tx, id, { model: ref });
        doc.model = model;
        doc.updatedAt = Date.now();
      }, this.#context);
      for (const writer of slot.writers) this.#endpoints.unregisterModelLease(id, writer);
      this.#endpoints.setRunBinding({ ...binding, modelSource: model.endpointKind, model });
      for (const peer of [...slot.writers, ...slot.readers]) {
        const match =
          peer.role === "writer" &&
          this.#endpoints.canServeModel(id, {
            clientId: peer.clientId,
            acceptsLocalModels: peer.clientCommands.accepts.includes("model.invoke"),
            clientModels: peer.clientModels,
            descriptor: peer.descriptor,
          });
        peer.applyModel(ref, match || descriptor, model.endpointKind, Boolean(match));
        if (match) this.#endpoints.registerModelLease(id, peer, match);
      }
      return { applied: true };
    } finally {
      this.#switching.delete(id);
    }
  }

  async submit(
    attachmentId: string,
    epoch: number,
    requestId: string,
    text: string,
    owner = "local",
    whenBusy?: WhenBusy,
  ): Promise<SubmitReply> {
    const attachment = this.#require(attachmentId, epoch, owner);
    if (this.#switching.has(attachment.conversation.id)) throw new Error("conversation busy");
    const ctx = {
      attachmentId,
      conversationId: String(attachment.conversation.id),
    };
    return withLogContext(ctx, async () => {
      log.info("prompt submitted", { requestId, textLength: text.length, ...(whenBusy ? { whenBusy } : {}) });
      const result = await attachment.submit(text, requestId, whenBusy);
      return { submissionId: result.id, accepted: true, revision: result.revision };
    });
  }

  async abort(attachmentId: string, epoch: number, owner = "local"): Promise<AbortReply> {
    const attachment = this.#require(attachmentId, epoch, owner);
    const ctx = {
      attachmentId,
      conversationId: String(attachment.conversation.id),
    };
    return withLogContext(ctx, async () => {
      log.info("generation abort requested", { epoch });
      return await attachment.abort();
    });
  }

  async conversationNext(
    attachmentId: string,
    epoch: number,
    afterRevision: number,
    maxWaitMs: number,
    owner = "local",
  ): Promise<ConversationNextReply> {
    const attachment = this.#require(attachmentId, epoch, owner);
    const result = await attachment.waitForState(afterRevision, maxWaitMs);
    let view: ConversationView | undefined = result.view;
    if (!view) {
      const page = await attachment.conversation.entries({ order: "ascending" }, 200, undefined, this.#context);
      view = {
        conversation: { id: attachment.conversation.id } as ConversationView["conversation"],
        entries: page.items,
        docs: {},
      };
    }
    const projected = view ? projectConversationView(JSON.parse(JSON.stringify(view))) : { entries: [], live: [] };
    const statusUpdate = attachment.projectStatus(view);
    return {
      version: PROTOCOL_VERSION,
      kind: "reply",
      command: "conversation.next",
      requestId: randomUUID(),
      sender: "server",
      final: !result.pending,
      payload: {
        attachmentId,
        epoch,
        revision: result.revision,
        entries: projected.entries,
        live: projected.live,
        pending: result.pending,
        ...(statusUpdate.changed ? { status: statusUpdate.status } : {}),
        statusRevision: statusUpdate.statusRevision,
      },
    };
  }

  async listSessions(
    limit = 50,
    cursor: string | null = null,
    filterArg?: string | ConversationFilter,
  ): Promise<ListSessionsReply> {
    const filter: ConversationFilter | undefined = typeof filterArg === "string" ? { clientId: filterArg } : filterArg;
    const bounded = Math.min(Math.max(1, Math.floor(limit)), 100);
    const parsed = cursor ? (JSON.parse(cursor) as Cursor) : undefined;
    const snapshot = await this.#harness.commit(async tx => {
      const page = await tx.scanConversations({ order: "descending" }, bounded, parsed);
      const bindings = new Map<ConversationId, ConversationBindingState>();
      const sessions = new Map<ConversationId, SessionDocState>();
      for (const record of page.items) {
        if (record.owner) continue;
        bindings.set(record.id, snapshotBinding(await tx.doc(ConversationBindingDoc, record.id)));
        sessions.set(record.id, snapshotSessionDoc(await tx.doc(SessionDoc, record.id)));
      }
      return { page, bindings, sessions };
    }, this.#context);

    const sessions: SessionSummary[] = [];
    for (const record of snapshot.page.items) {
      if (record.owner) continue;
      const binding = snapshot.bindings.get(record.id);
      const sessionDoc = snapshot.sessions.get(record.id);
      if (filter && (!binding || !matchesSessionFilter(binding, filter, sessionDoc))) continue;
      const conv = await this.#harness.conversation(record.id, this.#context);
      if (!conv) continue;
      const agent = await conv.agent(this.#context).catch(() => undefined);
      const firstPage = await conv.entries({ order: "ascending" }, 20, undefined, this.#context).catch(() => undefined);
      const lastPage = await conv.entries({ order: "descending" }, 1, undefined, this.#context).catch(() => undefined);
      const title = sessionDoc?.title ?? extractSessionTitle(firstPage?.items);
      const updatedAt = extractEntryTimestamp(lastPage?.items?.[0]) ?? sessionDoc?.updatedAt;
      const slot = this.#slots.get(record.id);
      const isActive = Boolean(
        slot && ([...slot.writers].some(a => !a.closed) || [...slot.readers].some(a => !a.closed)),
      );
      const capabilities =
        binding && (filter?.clientId || filter?.userId)
          ? resolveCapabilities(binding, {
              clientId: filter.clientId ?? "",
              ...(filter.userId ? { userId: filter.userId } : {}),
            })
          : undefined;
      sessions.push({
        id: sessionDoc?.sessionId || String(record.id),
        workspaceId: sessionDoc?.workspaceId ?? ROOT_WORKSPACE_ID,
        mainConversationId: String(record.id),
        ...(agent?.cwd ? { cwd: agent.cwd } : sessionDoc?.location?.cwd ? { cwd: sessionDoc.location.cwd } : {}),
        ...(title ? { title } : {}),
        ...(sessionDoc?.titleSource ? { titleSource: sessionDoc.titleSource } : {}),
        ...(sessionDoc?.location ? { location: sessionDoc.location } : {}),
        ...(capabilities ? { capabilities } : {}),
        ...(updatedAt !== undefined ? { updatedAt } : {}),
        active: isActive,
      });
    }
    return {
      version: PROTOCOL_VERSION,
      kind: "reply",
      command: "conversation.list",
      requestId: randomUUID(),
      sender: "server",
      final: snapshot.page.next === null || snapshot.page.next === undefined,
      payload: {
        sessions,
        cursor: snapshot.page.next ? JSON.stringify(snapshot.page.next) : null,
      },
    };
  }

  async history(attachmentId: string, epoch: number, cursor: string | null, owner = "local"): Promise<HistoryReply> {
    const attachment = this.#require(attachmentId, epoch, owner);
    const parsed = cursor ? (JSON.parse(cursor) as Cursor) : undefined;
    const page = await attachment.conversation.entries({ order: "ascending" }, 100, parsed, this.#context);
    return {
      version: PROTOCOL_VERSION,
      kind: "reply",
      command: "conversation.history",
      requestId: randomUUID(),
      sender: "server",
      final: page.next === null || page.next === undefined,
      payload: {
        entries: projectConversationEntries(JSON.parse(JSON.stringify(page.items))),
        cursor: page.next ? JSON.stringify(page.next) : null,
      },
    };
  }

  disconnect(connectionId: string): void {
    const attachments = this.#byConnection.get(connectionId);
    if (!attachments || attachments.size === 0) return;
    this.#byConnection.delete(connectionId);
    for (const attachment of [...attachments]) {
      const convId = attachment.conversation.id;
      const hadPendingClientOps = attachment.hasPendingClientOperations();
      log.info("client disconnected", {
        attachmentId: attachment.id,
        conversationId: String(convId),
        clientId: attachment.clientId,
        instanceId: attachment.instanceId,
        role: attachment.role,
        connectionId,
        ...(attachment.remoteAddress ? { remoteAddress: attachment.remoteAddress } : {}),
        ...(attachment.remotePort !== undefined ? { remotePort: attachment.remotePort } : {}),
      });
      const { modelUnreg, machineUnreg } = this.#unregister(attachment, "client disconnected");
      const lostClientExec =
        attachment.role !== "reader" &&
        ((modelUnreg.wasActive && modelUnreg.remainingLeases === 0) ||
          (machineUnreg.wasActive && machineUnreg.remainingLeases === 0) ||
          hadPendingClientOps);
      if (lostClientExec) {
        // Abort only when the active client execution host (model/machine) or in-flight client op was lost.
        // Pure server-side runs and read-only observers survive disconnects uninterrupted.
        const drain = attachment.abortForDisconnect().then(
          () => {},
          () => {},
        );
        this.#conversationDrains.set(convId, drain);
      }
    }
  }

  close(): void {
    for (const attachment of [...this.#attachments.values()]) {
      attachment.close("server closed");
    }
    this.#attachments.clear();
    this.#byConnection.clear();
    this.#slots.clear();
    this.#endpoints.close();
  }

  #register(attachment: Attachment): void {
    this.#attachments.set(attachment.id, attachment);
    let byConn = this.#byConnection.get(attachment.connectionId);
    if (!byConn) {
      byConn = new Set();
      this.#byConnection.set(attachment.connectionId, byConn);
    }
    byConn.add(attachment);

    const convId = attachment.conversation.id;
    let slot = this.#slots.get(convId);
    if (!slot) {
      slot = {
        conversationId: convId,
        policy: "multi-writer",
        writers: new Set(),
        readers: new Set(),
      };
      this.#slots.set(convId, slot);
    }
    if (attachment.role === "reader") slot.readers.add(attachment);
    else slot.writers.add(attachment);
  }

  #unregister(
    attachment: Attachment,
    reason: string,
  ): { modelUnreg: LeaseUnregisterResult; machineUnreg: LeaseUnregisterResult } {
    attachment.close(reason);
    this.#attachments.delete(attachment.id);
    const byConn = this.#byConnection.get(attachment.connectionId);
    if (byConn) {
      byConn.delete(attachment);
      if (byConn.size === 0) this.#byConnection.delete(attachment.connectionId);
    }
    const convId = attachment.conversation.id;
    const slot = this.#slots.get(convId);
    if (slot) {
      slot.writers.delete(attachment);
      slot.readers.delete(attachment);
      if (slot.writers.size === 0 && slot.readers.size === 0) {
        this.#slots.delete(convId);
      }
    }
    const modelUnreg = this.#endpoints.unregisterModelLease(convId, attachment);
    const machineUnreg = this.#endpoints.unregisterMachineLease(convId, attachment);
    return { modelUnreg, machineUnreg };
  }

  #require(attachmentId: string, epoch: number, owner = "local"): Attachment {
    const attachment = this.#attachments.get(attachmentId);
    if (!attachment || attachment.closed) {
      if (this.#attachments.size > 0) throw new Error("stale or foreign attachment epoch");
      throw new Error("client execution attachment is not connected");
    }
    if (attachment.connectionId !== owner) throw new Error("foreign connection");
    if (attachment.epoch !== epoch) throw new Error("stale or foreign attachment epoch");
    return attachment;
  }
}
