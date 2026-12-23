// cloud-pi: new file. Server-side pi-env Connection transport backed by an authenticated /env binary WebSocket tunnel.
import { Connection, type Transport, type TransportEvents } from "@earendil-works/pi-env";
import { toBinaryBuffer, type PiEnvTunnelControl, type PiEnvTunnelSocket } from "@cloud-pi/utils/node";

const TUNNEL_ATTACH_TIMEOUT_MS = 15_000;

function parseControl(data: unknown): PiEnvTunnelControl | undefined {
  try {
    const parsed = JSON.parse(toBinaryBuffer(data).toString("utf8")) as Partial<PiEnvTunnelControl> | null;
    if (!parsed || typeof parsed !== "object") return undefined;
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

export class PiEnvTunnelSlot {
  #socket: PiEnvTunnelSocket | undefined;
  #waiters = new Set<{ resolve(socket: PiEnvTunnelSocket): void; reject(error: Error): void }>();
  #closed = false;
  #onSocketClose: (() => void) | undefined;

  constructor(onSocketClose?: () => void) {
    this.#onSocketClose = onSocketClose;
  }

  get attached(): boolean {
    return this.#socket !== undefined && !this.#closed;
  }

  attachSocket(socket: PiEnvTunnelSocket): boolean {
    if (this.#closed) {
      try {
        socket.close();
      } catch {
        // Ignore already-closed socket.
      }
      return false;
    }
    const previous = this.#socket;
    this.#socket = socket;
    if (previous && previous !== socket) {
      try {
        previous.close();
      } catch {
        // Ignore already-closed previous socket.
      }
    }
    for (const waiter of this.#waiters) waiter.resolve(socket);
    this.#waiters.clear();
    return true;
  }

  #waitForSocket(signal: AbortSignal): Promise<PiEnvTunnelSocket> {
    if (this.#closed) return Promise.reject(new Error("client env tunnel closed"));
    if (this.#socket) return Promise.resolve(this.#socket);
    if (signal.aborted) return Promise.reject(new Error("client env tunnel aborted"));
    return new Promise((resolve, reject) => {
      const waiter = {
        resolve: (socket: PiEnvTunnelSocket) => {
          cleanup();
          resolve(socket);
        },
        reject: (error: Error) => {
          cleanup();
          reject(error);
        },
      };
      const onAbort = () => waiter.reject(new Error("client env tunnel aborted"));
      const timer = setTimeout(
        () => waiter.reject(new Error("client env tunnel timed out waiting for client connection")),
        TUNNEL_ATTACH_TIMEOUT_MS,
      );
      timer.unref?.();
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        this.#waiters.delete(waiter);
      };
      this.#waiters.add(waiter);
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  async transport(token: string, events: TransportEvents, signal: AbortSignal): Promise<Transport> {
    const socket = await this.#waitForSocket(signal);
    if (this.#closed || socket !== this.#socket) {
      throw new Error("client env tunnel closed");
    }
    let ended = false;
    const finish = (reason: string) => {
      if (ended) return;
      ended = true;
      detach();
      events.end(reason);
    };
    const onMessage = (data: unknown, isBinary: boolean) => {
      if (ended) return;
      if (isBinary) {
        events.data(toBinaryBuffer(data));
        return;
      }
      const control = parseControl(data);
      if (!control) return;
      if (control.type === "log") events.log(control.text);
      else if (control.type === "exit") finish(control.reason);
    };
    const onClose = () => {
      if (this.#socket === socket) this.#socket = undefined;
      finish("client env tunnel closed");
      this.#onSocketClose?.();
    };
    const onError = (error: Error) => {
      finish(error.message || "client env tunnel error");
    };
    const detach = () => {
      socket.off?.("message", onMessage);
      socket.off?.("close", onClose);
      socket.off?.("error", onError);
    };
    socket.on("message", onMessage);
    socket.on("close", onClose);
    socket.on("error", onError);

    if (socket.readyState === undefined || socket.readyState === 1) {
      socket.send(JSON.stringify({ type: "start", token } satisfies PiEnvTunnelControl), { binary: false });
    } else {
      finish("client env tunnel not open");
      throw new Error("client env tunnel not open");
    }

    return {
      write(data: Uint8Array): void {
        if (ended) return;
        if (socket.readyState !== undefined && socket.readyState !== 1) return;
        socket.send(data, { binary: true });
      },
      close(): void {
        if (ended) return;
        ended = true;
        detach();
        if (socket.readyState === undefined || socket.readyState === 1) {
          try {
            socket.send(JSON.stringify({ type: "stop" } satisfies PiEnvTunnelControl), { binary: false });
          } catch {
            // Socket may already be closing.
          }
        }
      },
    };
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    const error = new Error("client env tunnel closed");
    for (const waiter of this.#waiters) waiter.reject(error);
    this.#waiters.clear();
    const socket = this.#socket;
    this.#socket = undefined;
    if (socket) {
      if (socket.readyState === undefined || socket.readyState === 1) {
        try {
          socket.send(JSON.stringify({ type: "stop" } satisfies PiEnvTunnelControl), { binary: false });
        } catch {
          // Ignore closing errors.
        }
      }
      try {
        socket.close();
      } catch {
        // Ignore already-closed socket.
      }
    }
  }
}

export function createPiEnvLeaseConnection(onSocketClose?: () => void): {
  slot: PiEnvTunnelSlot;
  connection: Connection;
  close(): Promise<void>;
} {
  const slot = new PiEnvTunnelSlot(onSocketClose);
  const connection = new Connection({
    transport: (token, events, signal) => slot.transport(token, events, signal),
  });
  return {
    slot,
    connection,
    async close(): Promise<void> {
      slot.close();
      await connection.close().catch(() => {});
    },
  };
}
