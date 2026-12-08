export const DEFAULT_SERVER_HOST = "ws://127.0.0.1:10240";
export type ConnectionState = "connecting" | "connected" | "unavailable" | "disconnected";

export function validateServerHost(value: string): string {
  const url = new URL(value);
  if ((url.protocol !== "ws:" && url.protocol !== "wss:") || url.username || url.password || url.hash) {
    throw new Error("--host must be a ws:// or wss:// URL without credentials or a fragment");
  }
  return value;
}

/** A best-effort demo connection; it never gates terminal startup or sends editor input. */
export function connectToServer(
  host: string,
  version: string,
  onState: (state: ConnectionState) => void,
  timeoutMs = 5000,
): { close(): void } {
  let disposed = false;
  let connected = false;
  let failed = false;
  let socket: WebSocket | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function fail(): void {
    if (disposed || failed) return;
    failed = true;
    clearTimeout(timer);
    onState(connected ? "disconnected" : "unavailable");
    socket?.close();
  }
  onState("connecting");
  try {
    socket = new WebSocket(validateServerHost(host));
    socket.addEventListener("open", () => {
      if (disposed || failed) return;
      socket!.send(JSON.stringify({ type: "hello", client: { type: "tui", version } }));
    });
    socket.addEventListener("message", event => {
      if (disposed || failed || connected) return;
      try {
        const message = JSON.parse(String(event.data));
        if (message?.type !== "hello_ack" || message.protocol !== "cloud-pi-demo" || message.version !== 1) {
          fail();
          return;
        }
        connected = true;
        clearTimeout(timer);
        onState("connected");
      } catch {
        fail();
      }
    });
    socket.addEventListener("error", fail);
    socket.addEventListener("close", fail);
    timer = setTimeout(fail, timeoutMs);
    timer.unref();
  } catch {
    fail();
  }
  return {
    close() {
      disposed = true;
      clearTimeout(timer);
      socket?.close();
    },
  };
}
