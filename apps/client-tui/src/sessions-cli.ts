// cloud-pi client-tui: new file. Non-TUI --list-sessions command querying the durable server over Chord.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { SessionSummary } from "@cloud-pi/protocol";
import { connectChord } from "./connection/chord.ts";

// Format server session summaries into a readable CLI table.
export function formatSessionList(sessions: readonly SessionSummary[]): string {
  if (sessions.length === 0) return "No sessions found on server.";
  const lines: string[] = [];
  for (const session of sessions) {
    const marker = session.active ? "*" : " ";
    const updated = session.updatedAt ? new Date(session.updatedAt).toISOString().replace("T", " ").slice(0, 19) : "-";
    const cwd = session.cwd ?? "-";
    const title = session.title ?? "(empty)";
    lines.push(`${marker} ${session.id.padEnd(6)}  ${updated}  ${cwd}  ${title}`);
  }
  return lines.join("\n");
}

// Connect to the server, list durable sessions without claiming an execution lease, and print them.
export async function runListSessions(host: string): Promise<void> {
  const connection = await connectChord({ host, timeoutMs: 10_000 });
  try {
    const reply = await connection.conversation.listSessions({ limit: 50, cursor: null }, BACKGROUND_CONTEXT);
    console.log(formatSessionList(reply.payload.sessions));
  } finally {
    await connection.close().catch(() => {});
  }
}
