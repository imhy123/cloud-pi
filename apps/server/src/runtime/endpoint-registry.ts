// cloud-pi: new file. Registry separating server-local and client-device pi-env/model leases from UI observers.
import { resolve } from "node:path";
import type { Context } from "@earendil-works/chord/context";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { MutableModels } from "@earendil-works/pi-ai/models";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import type { ConversationId } from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { RemoteExecutionEnv, type Connection } from "@earendil-works/pi-env";
import { clientMachineId, type ModelInfo, type SessionLocation } from "@cloud-pi/protocol";
import type { PiEnvTunnelSocket } from "@cloud-pi/utils/node";
import {
  clientProviderId,
  installClientProvider,
  uninstallClientProvider,
  type ModelExchange,
} from "../agent/client-provider.ts";
import type { Attachment } from "./attachment.ts";
import type { SessionModelRecord } from "./binding-doc.ts";
import { createPiEnvLeaseConnection, type PiEnvTunnelSlot } from "./pi-env-bridge.ts";

export interface ConversationRunBinding {
  readonly conversationId: ConversationId;
  readonly location: SessionLocation;
  readonly modelSource: "server" | "client";
  readonly model: SessionModelRecord;
}

export interface LeaseUnregisterResult {
  readonly wasActive: boolean;
  readonly remainingLeases: number;
}

interface MachineLeaseEntry {
  readonly attachment: Attachment;
  readonly slot: PiEnvTunnelSlot;
  connection: Connection;
  close(): Promise<void>;
}

interface ModelLeaseEntry {
  readonly attachment: Attachment;
  readonly descriptor: ModelInfo;
}

function disconnectedModelStream(provider: string, modelId: string, api: string) {
  const stream = createAssistantMessageEventStream();
  stream.push({
    type: "error",
    reason: "error",
    error: {
      role: "assistant",
      content: [],
      api,
      provider,
      model: modelId,
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "aborted",
      errorMessage: "client model endpoint is disconnected",
      timestamp: Date.now(),
    } as AssistantMessage,
  });
  return stream;
}

export class EndpointRegistry {
  #models: MutableModels;
  #context: Context;
  #localEnvs = new Map<string, NodeExecutionEnv>();
  #runBindings = new Map<ConversationId, ConversationRunBinding>();
  #machineLeases = new Map<ConversationId, MachineLeaseEntry[]>();
  #machineLeaseByAttachmentId = new Map<string, MachineLeaseEntry>();
  #modelLeases = new Map<ConversationId, ModelLeaseEntry[]>();
  #installedProviders = new Set<ConversationId>();

  constructor(models: MutableModels, context: Context) {
    this.#models = models;
    this.#context = context;
  }

  setRunBinding(binding: ConversationRunBinding): void {
    this.#runBindings.set(binding.conversationId, binding);
  }

  getRunBinding(conversationId: ConversationId): ConversationRunBinding | undefined {
    return this.#runBindings.get(conversationId);
  }

  hasMachineLease(attachmentId: string): boolean {
    const entry = this.#machineLeaseByAttachmentId.get(attachmentId);
    return Boolean(entry && !entry.attachment.closed);
  }

  canServeMachine(
    conversationId: ConversationId,
    candidate: { readonly clientId: string; readonly workspacePath: string; readonly acceptsEnvTunnel: boolean },
  ): boolean {
    const binding = this.#runBindings.get(conversationId);
    if (!binding || binding.location.machineKind !== "client-device") return false;
    if (!candidate.acceptsEnvTunnel) return false;
    if (clientMachineId(candidate.clientId) !== binding.location.machineId) return false;
    return resolve(candidate.workspacePath) === resolve(binding.location.cwd);
  }

  canServeModel(
    conversationId: ConversationId,
    candidate: {
      readonly clientId: string;
      readonly acceptsLocalModels: boolean;
      readonly clientModels: readonly ModelInfo[];
      readonly descriptor: ModelInfo;
    },
  ): ModelInfo | undefined {
    const binding = this.#runBindings.get(conversationId);
    if (!binding || binding.modelSource !== "client" || binding.model.endpointKind !== "client") return undefined;
    if (!candidate.acceptsLocalModels) return undefined;
    if (binding.model.clientId && binding.model.clientId !== candidate.clientId) return undefined;
    const match = candidate.clientModels.find(
      model => model.provider === binding.model.provider && model.id === binding.model.modelId,
    );
    if (match) return match;
    if (candidate.descriptor.provider === binding.model.provider && candidate.descriptor.id === binding.model.modelId) {
      return candidate.descriptor;
    }
    return undefined;
  }

  activeMachineLease(conversationId: ConversationId): MachineLeaseEntry | undefined {
    const leases = this.#machineLeases.get(conversationId);
    if (!leases) return undefined;
    for (const candidate of leases) {
      if (!candidate.attachment.closed && candidate.slot.attached) return candidate;
    }
    for (const candidate of leases) {
      if (!candidate.attachment.closed) return candidate;
    }
    return undefined;
  }

  activeModelLease(conversationId: ConversationId): Attachment | undefined {
    const leases = this.#modelLeases.get(conversationId);
    if (!leases) return undefined;
    for (const candidate of leases) {
      if (!candidate.attachment.closed) return candidate.attachment;
    }
    return undefined;
  }

  registerMachineLease(conversationId: ConversationId, attachment: Attachment): boolean {
    const eligible = this.canServeMachine(conversationId, {
      clientId: attachment.clientId,
      workspacePath: attachment.workspacePath,
      acceptsEnvTunnel: attachment.clientCommands.accepts.includes("env.tunnel"),
    });
    if (!eligible) return false;
    let leases = this.#machineLeases.get(conversationId);
    if (!leases) {
      leases = [];
      this.#machineLeases.set(conversationId, leases);
    }
    if (leases.some(item => item.attachment === attachment)) {
      return true;
    }
    const bridge = createPiEnvLeaseConnection();
    const entry: MachineLeaseEntry = {
      attachment,
      slot: bridge.slot,
      connection: bridge.connection,
      close: bridge.close,
    };
    leases.push(entry);
    this.#machineLeaseByAttachmentId.set(attachment.id, entry);
    return true;
  }

  acceptEnvTunnel(attachmentId: string, socket: PiEnvTunnelSocket): boolean {
    const entry = this.#machineLeaseByAttachmentId.get(attachmentId);
    if (!entry || entry.attachment.closed) return false;
    return entry.slot.attachSocket(socket);
  }

  attachEnvConnection(attachmentId: string, connection: Connection): boolean {
    const entry = this.#machineLeaseByAttachmentId.get(attachmentId);
    if (!entry || entry.attachment.closed) return false;
    entry.connection = connection;
    return true;
  }

  unregisterMachineLease(conversationId: ConversationId, attachment: Attachment): LeaseUnregisterResult {
    const leases = this.#machineLeases.get(conversationId);
    if (!leases) return { wasActive: false, remainingLeases: 0 };
    const idx = leases.findIndex(item => item.attachment === attachment);
    if (idx < 0) {
      const remaining = leases.filter(item => !item.attachment.closed).length;
      return { wasActive: false, remainingLeases: remaining };
    }
    const wasActive = this.activeMachineLease(conversationId)?.attachment === attachment;
    const [removed] = leases.splice(idx, 1);
    if (removed) {
      this.#machineLeaseByAttachmentId.delete(attachment.id);
      void removed.close().catch(() => {});
    }
    const live = leases.filter(item => !item.attachment.closed);
    if (live.length === 0) {
      this.#machineLeases.delete(conversationId);
    } else if (live.length !== leases.length) {
      this.#machineLeases.set(conversationId, live);
    }
    return { wasActive, remainingLeases: live.length };
  }

  registerModelLease(conversationId: ConversationId, attachment: Attachment, descriptor: ModelInfo): boolean {
    const binding = this.#runBindings.get(conversationId);
    if (!binding || binding.modelSource !== "client" || binding.model.endpointKind !== "client") return false;
    if (descriptor.provider !== binding.model.provider || descriptor.id !== binding.model.modelId) return false;
    if (binding.model.clientId && binding.model.clientId !== attachment.clientId) return false;
    let leases = this.#modelLeases.get(conversationId);
    if (!leases) {
      leases = [];
      this.#modelLeases.set(conversationId, leases);
    }
    if (leases.some(item => item.attachment === attachment)) {
      return true;
    }
    leases.push({ attachment, descriptor });
    if (!this.#installedProviders.has(conversationId)) {
      this.#installRoutedProvider(conversationId, attachment, descriptor);
    }
    return true;
  }

  unregisterModelLease(conversationId: ConversationId, attachment: Attachment): LeaseUnregisterResult {
    const leases = this.#modelLeases.get(conversationId);
    if (!leases) return { wasActive: false, remainingLeases: 0 };
    const idx = leases.findIndex(item => item.attachment === attachment);
    if (idx < 0) {
      const remaining = leases.filter(item => !item.attachment.closed).length;
      return { wasActive: false, remainingLeases: remaining };
    }
    const wasActive = this.activeModelLease(conversationId) === attachment;
    leases.splice(idx, 1);
    const live = leases.filter(item => !item.attachment.closed);
    if (live.length === 0) {
      this.#modelLeases.delete(conversationId);
      if (this.#installedProviders.delete(conversationId)) {
        uninstallClientProvider(this.#models, clientProviderId(conversationId));
      }
      return { wasActive, remainingLeases: 0 };
    }
    this.#modelLeases.set(conversationId, live);
    return { wasActive, remainingLeases: live.length };
  }

  #installRoutedProvider(conversationId: ConversationId, representative: Attachment, descriptor: ModelInfo): void {
    const exchange: ModelExchange = {
      requestModel: (model, context, options, simple, signal) => {
        const lease = this.activeModelLease(conversationId);
        if (!lease) {
          return disconnectedModelStream(descriptor.provider, descriptor.id, descriptor.api);
        }
        return lease.requestModel(model, context, options, simple, signal);
      },
    };
    installClientProvider(this.#models, conversationId, representative.clientId, descriptor, exchange);
    this.#installedProviders.add(conversationId);
  }

  envFor(conversationId: ConversationId | undefined, cwd: string | undefined): ExecutionEnv {
    let targetId = conversationId;
    if (targetId === undefined && this.#runBindings.size === 1) {
      targetId = this.#runBindings.keys().next().value;
    }
    if (targetId === undefined) {
      throw new Error("no client execution attachment is connected");
    }
    const binding = this.#runBindings.get(targetId);
    if (!binding) {
      throw new Error("no client execution attachment is connected");
    }
    if (binding.location.machineKind === "server-local") {
      const root = resolve(cwd ?? binding.location.cwd);
      let env = this.#localEnvs.get(root);
      if (!env) {
        env = new NodeExecutionEnv({ cwd: root });
        this.#localEnvs.set(root, env);
      }
      return env;
    }
    if (binding.location.machineKind === "client-device") {
      const lease = this.activeMachineLease(targetId);
      if (!lease) {
        throw new Error("client execution machine is disconnected");
      }
      return new RemoteExecutionEnv({
        connection: lease.connection,
        id: `pi-env:${binding.location.machineId}`,
        cwd: cwd ?? binding.location.cwd,
      });
    }
    throw new Error(`unsupported execution machine kind: ${binding.location.machineKind}`);
  }

  close(): void {
    for (const conversationId of this.#installedProviders) {
      uninstallClientProvider(this.#models, clientProviderId(conversationId));
    }
    this.#installedProviders.clear();
    this.#modelLeases.clear();
    for (const entry of this.#machineLeaseByAttachmentId.values()) {
      void entry.close().catch(() => {});
    }
    this.#machineLeaseByAttachmentId.clear();
    this.#machineLeases.clear();
    this.#runBindings.clear();
    for (const env of this.#localEnvs.values()) void env.cleanup(this.#context).catch(() => {});
    this.#localEnvs.clear();
  }
}
