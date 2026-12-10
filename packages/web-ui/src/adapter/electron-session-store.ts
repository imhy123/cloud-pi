// cloud-pi-web-ui: new file. SessionStore implementation backed by Electron main-process runtime IPC, plus runtime-aware store factory.
// See PATCHES.md.
import type { ModelInfo } from "@cloud-pi/protocol";
import type { ElectronBridge } from "./config-store.ts";
import { WebSessionStore, type SessionStore, type WebSessionOptions, type WebSessionState } from "./session-store.ts";

type ElectronRuntimeBridge = NonNullable<ElectronBridge["runtime"]>;

const INITIAL_STATE: WebSessionState = {
  connection: "idle",
  models: [],
  sessions: [],
  messages: [],
  live: [],
  pending: false,
};

/**
 * Adapts Electron's main-process runtime IPC into the shared {@link SessionStore} contract
 * so UI components stay completely free of Electron/browser branching.
 */
export class ElectronSessionStore implements SessionStore {
  readonly #runtime: ElectronRuntimeBridge;
  readonly #listeners = new Set<() => void>();
  #state: WebSessionState = INITIAL_STATE;
  #unsubscribe: (() => void) | undefined;

  constructor(runtime: ElectronRuntimeBridge) {
    this.#runtime = runtime;
    this.#unsubscribe = runtime.onStateChange(next => {
      this.#state = next;
      this.#notify();
    });
    void runtime
      .getState()
      .then(initial => {
        if (!initial) return;
        this.#state = initial;
        this.#notify();
      })
      .catch(() => {});
  }

  getSnapshot(): WebSessionState {
    return this.#state;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async connect(options: WebSessionOptions): Promise<void> {
    await this.#runtime.connect({
      serverUrl: options.serverUrl,
      token: options.token,
      ...(options.workspace ? { workspace: options.workspace } : {}),
      ...(options.modelKey
        ? { modelKey: options.modelKey }
        : options.model
          ? { modelKey: `${options.model.provider}/${options.model.id}` }
          : {}),
    });
  }

  async disconnect(): Promise<void> {
    await this.#runtime.disconnect();
  }

  async submit(text: string): Promise<boolean> {
    return this.#runtime.submit(text);
  }

  async abort(): Promise<void> {
    await this.#runtime.abort();
  }

  async newSession(): Promise<void> {
    await this.#runtime.newSession();
  }

  async resumeSession(conversationId: string): Promise<void> {
    await this.#runtime.resumeSession(conversationId);
  }

  async selectModel(model: ModelInfo): Promise<void> {
    await this.#runtime.selectModel(`${model.provider}/${model.id}`);
  }

  dispose(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    this.#listeners.clear();
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }
}

/**
 * Select the appropriate {@link SessionStore} for the current host:
 * Electron delegates connection, local models, and local tools to the main process;
 * browser environments use {@link WebSessionStore}.
 */
export function createSessionStore(): SessionStore {
  const runtime = typeof window === "undefined" ? undefined : window.cloudPiElectron?.runtime;
  return runtime ? new ElectronSessionStore(runtime) : new WebSessionStore();
}
