// cloud-pi: new file. Shared binary WebSocket tunnel bridge spawning a local pi-env daemon over stdin/stdout framing.
import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";

export interface PiEnvTunnelSocket {
  readonly readyState?: number;
  send(data: string | Uint8Array, options?: { binary?: boolean }): void;
  close(code?: number, reason?: string): void;
  on(event: "message", listener: (data: unknown, isBinary: boolean) => void): unknown;
  on(event: "close", listener: () => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  off?(event: string, listener: (...args: any[]) => void): unknown;
}

export type PiEnvTunnelControl =
  | { readonly type: "start"; readonly token: string }
  | { readonly type: "stop" }
  | { readonly type: "log"; readonly text: string }
  | { readonly type: "exit"; readonly reason: string };

export interface PiEnvTunnelHandle {
  close(): Promise<void>;
}

const STOP_GRACE_MS = 1_500;

export function toBinaryBuffer(data: unknown): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (Array.isArray(data)) {
    return Buffer.concat(data.map(chunk => toBinaryBuffer(chunk)));
  }
  return Buffer.from(String(data), "utf8");
}

function sendControl(socket: PiEnvTunnelSocket, message: PiEnvTunnelControl): void {
  if (socket.readyState !== undefined && socket.readyState !== 1) return;
  try {
    socket.send(JSON.stringify(message), { binary: false });
  } catch {
    // Socket may have closed concurrently.
  }
}

function sendBinary(socket: PiEnvTunnelSocket, chunk: Uint8Array): void {
  if (socket.readyState !== undefined && socket.readyState !== 1) return;
  try {
    socket.send(chunk, { binary: true });
  } catch {
    // Socket may have closed concurrently.
  }
}

function parseControl(data: unknown): PiEnvTunnelControl | undefined {
  try {
    const parsed = JSON.parse(toBinaryBuffer(data).toString("utf8")) as Partial<PiEnvTunnelControl> | null;
    if (!parsed || typeof parsed !== "object") return undefined;
    if (parsed.type === "start" && typeof (parsed as { token?: unknown }).token === "string") {
      return { type: "start", token: (parsed as { token: string }).token };
    }
    if (parsed.type === "stop") return { type: "stop" };
    if (parsed.type === "log" && typeof (parsed as { text?: unknown }).text === "string") {
      return { type: "log", text: (parsed as { text: string }).text };
    }
    if (parsed.type === "exit" && typeof (parsed as { reason?: unknown }).reason === "string") {
      return { type: "exit", reason: (parsed as { reason: string }).reason };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

type DaemonChild = ChildProcessByStdio<Writable, Readable, Readable>;

export function bridgePiEnvSocket(options: {
  socket: PiEnvTunnelSocket;
  daemonPath: string;
  cwd: string;
  onLog?: (text: string) => void;
}): PiEnvTunnelHandle {
  const { socket, daemonPath, cwd, onLog } = options;
  let active: DaemonChild | undefined;
  let closed = false;

  const stopChild = async (child: DaemonChild | undefined): Promise<void> => {
    if (!child) return;
    if (child.exitCode !== null || child.signalCode !== null) return;
    await new Promise<void>(resolve => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(killTimer);
        clearTimeout(forceTimer);
        resolve();
      };
      child.once("exit", done);
      child.once("error", done);
      try {
        if (!child.stdin.destroyed && child.stdin.writable) child.stdin.end();
      } catch {
        // Ignore broken pipe during teardown.
      }
      const killTimer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) {
          try {
            child.kill("SIGTERM");
          } catch {
            // Already exited.
          }
        }
      }, 250);
      killTimer.unref?.();
      const forceTimer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) {
          try {
            child.kill("SIGKILL");
          } catch {
            // Already exited.
          }
        }
        done();
      }, STOP_GRACE_MS);
      forceTimer.unref?.();
    });
  };

  const startChild = (token: string): void => {
    const previous = active;
    active = undefined;
    if (previous) void stopChild(previous);

    const child = spawn(daemonPath, ["serve", "--token", token], {
      cwd,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    active = child;

    child.stdout.on("data", (chunk: Buffer) => {
      if (active !== child || closed) return;
      sendBinary(socket, chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      onLog?.(text);
      if (active !== child || closed) return;
      sendControl(socket, { type: "log", text });
    });
    child.once("error", error => {
      if (active === child) active = undefined;
      if (closed) return;
      sendControl(socket, { type: "exit", reason: error.message });
    });
    child.once("exit", (code, signal) => {
      if (active === child) active = undefined;
      if (closed) return;
      const reason = signal ? `pi-env exited with signal ${signal}` : `pi-env exited with code ${code ?? 1}`;
      sendControl(socket, { type: "exit", reason });
    });
  };

  const onMessage = (data: unknown, isBinary: boolean) => {
    if (closed) return;
    if (isBinary) {
      if (active && !active.stdin.destroyed && active.stdin.writable) {
        active.stdin.write(toBinaryBuffer(data));
      }
      return;
    }
    const control = parseControl(data);
    if (!control) return;
    if (control.type === "start") {
      startChild(control.token);
    } else if (control.type === "stop") {
      const child = active;
      active = undefined;
      void stopChild(child);
    }
  };

  const onClose = () => {
    if (closed) return;
    closed = true;
    const child = active;
    active = undefined;
    void stopChild(child);
  };

  const onError = () => {
    onClose();
  };

  socket.on("message", onMessage);
  socket.on("close", onClose);
  socket.on("error", onError);

  return {
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      socket.off?.("message", onMessage);
      socket.off?.("close", onClose);
      socket.off?.("error", onError);
      const child = active;
      active = undefined;
      await stopChild(child);
      try {
        socket.close();
      } catch {
        // Socket may already be closed.
      }
    },
  };
}

class InMemoryTunnelEndpoint implements PiEnvTunnelSocket {
  readyState = 1;
  peer: InMemoryTunnelEndpoint | undefined;
  #listeners = new Map<string, Set<(...args: any[]) => void>>();

  send(data: string | Uint8Array, options?: { binary?: boolean }): void {
    if (this.readyState !== 1) return;
    const peer = this.peer;
    if (!peer || peer.readyState !== 1) return;
    const isBinary = options?.binary ?? typeof data !== "string";
    const payload = isBinary ? toBinaryBuffer(data) : String(data);
    queueMicrotask(() => {
      if (peer.readyState !== 1) return;
      peer.#emit("message", payload, isBinary);
    });
  }

  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.#emit("close");
    const peer = this.peer;
    if (peer && peer.readyState !== 3) {
      peer.readyState = 3;
      queueMicrotask(() => peer.#emit("close"));
    }
  }

  on(event: string, listener: (...args: any[]) => void): this {
    let set = this.#listeners.get(event);
    if (!set) {
      set = new Set();
      this.#listeners.set(event, set);
    }
    set.add(listener);
    return this;
  }

  off(event: string, listener: (...args: any[]) => void): this {
    this.#listeners.get(event)?.delete(listener);
    return this;
  }

  #emit(event: string, ...args: any[]): void {
    const set = this.#listeners.get(event);
    if (!set) return;
    for (const listener of [...set]) listener(...args);
  }
}

export function createInMemoryPiEnvSocketPair(): [PiEnvTunnelSocket, PiEnvTunnelSocket] {
  const a = new InMemoryTunnelEndpoint();
  const b = new InMemoryTunnelEndpoint();
  a.peer = b;
  b.peer = a;
  return [a, b];
}
