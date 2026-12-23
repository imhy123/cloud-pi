// cloud-pi client-tui: new file. Connection, attachment, committed transcript and live state for the TUI.
import { randomUUID } from "node:crypto";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { connectChord, type ChordConnection } from "../connection/chord.ts";
import { ClientExecutor } from "../runtime/executor.ts";
import {
  CLIENT_CAPABILITY_PRESETS,
  type AttachReply,
  type DisplayCapabilities,
  type ServerStatus,
  type SessionTarget,
} from "@cloud-pi/protocol";
import type { ModelsRegistry } from "@cloud-pi/models";
import type { ClientModelSelection } from "../models/service.ts";
import { renderConversationMessages, type ChatEntry } from "./view-parser.ts";

export { renderConversationMessages, type ChatEntry };

// Snapshot of client connection, transcript entries, pending state, and error status.
export interface ChatState {
  readonly connection: "idle" | "connecting" | "connected" | "attached" | "unavailable" | "disconnected";
  readonly attachment?: AttachReply;
  readonly serverStatus?: ServerStatus;
  readonly entries: readonly ChatEntry[];
  readonly pending: boolean;
  readonly error?: string;
  readonly errorCode?: "retrySamePrompt";
}

// Cohesive lifecycle state for one active server connection; cleared atomically on teardown.
interface ActiveSession {
  readonly connection: ChordConnection;
  executor?: ClientExecutor;
  attachment?: AttachReply;
  revision: number;
  stateLoop?: Promise<void>;
}

// Manages connection lifecycle, history pagination, live state loop, and idempotent chat submission.
export class ChatController {
  readonly #registry: ModelsRegistry;
  readonly #connectHost: typeof connectChord;
  readonly #selection: ClientModelSelection;
  readonly #clientId: string;
  readonly #instanceId: string | undefined;
  readonly #workspacePath: string;
  readonly #displayCapabilities: DisplayCapabilities;
  readonly #sessionTarget: SessionTarget | undefined;
  #session: ActiveSession | undefined;
  #state: ChatState = { connection: "idle", entries: [], pending: false };
  #entries = new Map<string, ChatEntry>();
  #liveEntries: readonly ChatEntry[] = [];
  // Retain pending prompt and requestId across disconnects so retries reuse the same admission key.
  #pendingSubmission: { text: string; requestId: string } | undefined;
  #listeners = new Set<(state: ChatState) => void>();
  #disposed = false;
  #host: string | undefined;
  #reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  #attempt = 0;
  #connecting = false;

  constructor(options: {
    registry: ModelsRegistry;
    selection: ClientModelSelection;
    clientId: string;
    instanceId?: string;
    workspacePath: string;
    displayCapabilities?: DisplayCapabilities;
    session?: SessionTarget;
    connect?: typeof connectChord;
  }) {
    this.#registry = options.registry;
    this.#connectHost = options.connect ?? connectChord;
    this.#selection = options.selection;
    this.#clientId = options.clientId;
    this.#instanceId = options.instanceId;
    this.#workspacePath = options.workspacePath;
    this.#displayCapabilities = options.displayCapabilities ?? CLIENT_CAPABILITY_PRESETS.tui;
    this.#sessionTarget = options.session;
  }

  get state(): ChatState {
    return this.#state;
  }

  subscribe(listener: (state: ChatState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  // Merge a state patch and notify all subscribers; updating error clears stale errorCode unless supplied.
  #emit(patch: Partial<ChatState>): void {
    const resetErrorCode = "error" in patch && !("errorCode" in patch) ? { errorCode: undefined } : undefined;
    this.#state = {
      ...this.#state,
      ...resetErrorCode,
      ...patch,
      entries: [...this.#entries.values(), ...this.#liveEntries],
    };
    for (const listener of this.#listeners) listener(this.#state);
  }

  // Return the currently attached session when both connection and attachment are ready.
  #attachedSession(): { readonly connection: ChordConnection; readonly attachment: AttachReply } | undefined {
    const session = this.#session;
    if (!session?.attachment) return undefined;
    return { connection: session.connection, attachment: session.attachment };
  }

  async start(host: string): Promise<void> {
    this.#host = host;
    await this.#connect();
  }

  // Connect, attach the execution lease, and load paginated history before opening chat input.
  async #connect(): Promise<void> {
    if (this.#disposed || this.#connecting || !this.#host) return;
    this.#connecting = true;
    await this.#teardown();
    this.#emit({ connection: "connecting", serverStatus: undefined, error: undefined });
    try {
      const connection = await this.#connectHost({ host: this.#host });
      if (this.#disposed) {
        await connection.close();
        return;
      }
      const session: ActiveSession = { connection, revision: 0 };
      this.#session = session;
      connection.onDisconnect(() => {
        if (this.#session !== session || this.#disposed) return;
        this.#liveEntries = [];
        this.#emit({ connection: "disconnected", serverStatus: undefined, pending: false });
        void this.#teardown().finally(() => this.#scheduleReconnect());
      });
      this.#emit({ connection: "connected" });
      const executor = new ClientExecutor({
        runtime: connection.runtime,
        conversation: connection.conversation,
        openEnvTunnel: connection.openEnvTunnel,
        registry: this.#registry,
        selection: this.#selection,
        workspacePath: this.#workspacePath,
        clientId: this.#clientId,
        ...(this.#instanceId ? { instanceId: this.#instanceId } : {}),
        displayCapabilities: this.#displayCapabilities,
        ...(this.#sessionTarget ? { session: this.#sessionTarget } : {}),
        onError: error => this.#emit({ error: error.message }),
      });
      const attachment = await executor.start();
      if (this.#disposed || this.#session !== session) {
        await executor.dispose().catch(() => {});
        return;
      }
      session.executor = executor;
      session.attachment = attachment;
      await this.#loadHistory(session, attachment);
      if (this.#disposed || this.#session !== session) return;
      this.#attempt = 0;
      this.#emit({
        connection: "attached",
        attachment,
        ...(attachment.payload.status ? { serverStatus: attachment.payload.status } : {}),
        error: undefined,
      });
      session.stateLoop = this.#runStateLoop(session, attachment);
    } catch (error) {
      if (this.#disposed) return;
      const message = error instanceof Error ? error.message : String(error);
      this.#emit({ connection: this.#session ? "connected" : "unavailable", error: message });
      if (!message.includes("is not set")) this.#scheduleReconnect();
    } finally {
      this.#connecting = false;
    }
  }

  #scheduleReconnect(): void {
    if (this.#disposed || !this.#host || this.#reconnectTimer) return;
    const delay = Math.min(1_000 * 2 ** this.#attempt++, 10_000);
    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = undefined;
      void this.#connect();
    }, delay);
    this.#reconnectTimer.unref?.();
  }

  // Atomically detach the active session, dispose the executor before closing the socket, and await the state loop.
  async #teardown(waitForStateLoop = true): Promise<void> {
    const session = this.#session;
    this.#session = undefined;
    this.#liveEntries = [];
    if (!session) return;
    await session.executor?.dispose().catch(() => {});
    await session.connection.close().catch(() => {});
    if (waitForStateLoop) await session.stateLoop?.catch(() => {});
  }

  // Long-poll committed conversation state; merge formal entries by ID and replace live output.
  async #runStateLoop(session: ActiveSession, attachment: AttachReply): Promise<void> {
    while (!this.#disposed && this.#session === session) {
      try {
        const reply = await session.connection.conversation.next(
          {
            attachmentId: attachment.payload.attachmentId,
            epoch: attachment.payload.epoch,
            afterRevision: session.revision,
            maxWaitMs: 25_000,
          },
          BACKGROUND_CONTEXT,
        );
        if (this.#disposed || this.#session !== session) return;
        session.revision = reply.payload.revision;
        if (reply.payload.entries.length > 0) {
          this.#mergeEntries(renderConversationMessages(reply.payload.entries, this.#displayCapabilities));
        }
        this.#liveEntries = renderConversationMessages(reply.payload.live, this.#displayCapabilities);
        this.#emit({
          pending: reply.payload.pending,
          ...(reply.payload.status ? { serverStatus: reply.payload.status } : {}),
        });
      } catch (error) {
        if (this.#disposed || this.#session !== session) return;
        this.#liveEntries = [];
        this.#emit({
          connection: "disconnected",
          serverStatus: undefined,
          pending: false,
          error: error instanceof Error ? error.message : String(error),
        });
        await this.#teardown(false);
        this.#scheduleReconnect();
        return;
      }
    }
  }

  // Merge parsed committed entries by ID in stable numeric order.
  #mergeEntries(entries: readonly ChatEntry[]): void {
    const next = new Map(this.#entries);
    for (const entry of entries) next.set(entry.id, entry);
    this.#entries = new Map([...next].sort(([left], [right]) => left.localeCompare(right, "en", { numeric: true })));
  }

  // Paginate full server history on attach so long sessions retain earlier entries beyond the live window.
  async #loadHistory(session: ActiveSession, attachment: AttachReply): Promise<void> {
    let cursor: string | null = null;
    do {
      const page = await session.connection.conversation.history(
        {
          attachmentId: attachment.payload.attachmentId,
          epoch: attachment.payload.epoch,
          cursor,
        },
        BACKGROUND_CONTEXT,
      );
      if (this.#disposed || this.#session !== session) return;
      this.#mergeEntries(renderConversationMessages(page.payload.entries, this.#displayCapabilities));
      cursor = page.payload.cursor;
    } while (cursor !== null);
  }

  // Submit a prompt using a stable requestId until acknowledged so retries never duplicate admissions.
  async submit(text: string): Promise<boolean> {
    const active = this.#attachedSession();
    if (!active) return false;
    if (this.#pendingSubmission && this.#pendingSubmission.text !== text) {
      this.#emit({
        error: "Previous submission has an unknown outcome; retry the same message first",
        errorCode: "retrySamePrompt",
      });
      return false;
    }
    const pending = this.#pendingSubmission ?? { text, requestId: randomUUID() };
    this.#pendingSubmission = pending;
    try {
      await active.connection.conversation.submit(
        {
          attachmentId: active.attachment.payload.attachmentId,
          epoch: active.attachment.payload.epoch,
          requestId: pending.requestId,
          text: pending.text,
        },
        BACKGROUND_CONTEXT,
      );
      if (this.#pendingSubmission === pending) this.#pendingSubmission = undefined;
      this.#emit({ pending: true, error: undefined, errorCode: undefined });
      return true;
    } catch (error) {
      // Keep the identity across reconnect/manual retry: admission may already be durable.
      this.#emit({ error: error instanceof Error ? error.message : String(error) });
      return false;
    }
  }

  // Request cancellation of the active durable run.
  async abort(): Promise<boolean> {
    const active = this.#attachedSession();
    if (!active) return false;
    try {
      const result = await active.connection.conversation.abort(
        {
          attachmentId: active.attachment.payload.attachmentId,
          epoch: active.attachment.payload.epoch,
        },
        BACKGROUND_CONTEXT,
      );
      return result.aborted;
    } catch (error) {
      this.#emit({ error: error instanceof Error ? error.message : String(error) });
      return false;
    }
  }

  // Cancel in-flight work and release all held resources.
  async dispose(): Promise<void> {
    if (this.#disposed) return;
    this.#disposed = true;
    if (this.#reconnectTimer) clearTimeout(this.#reconnectTimer);
    this.#reconnectTimer = undefined;
    await this.#teardown();
  }
}
