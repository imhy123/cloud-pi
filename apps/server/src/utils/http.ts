// cloud-pi: new file. JSON responses shared by the business and local control listeners.
import type { ServerResponse } from "node:http";

export function respond(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}
