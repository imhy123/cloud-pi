// cloud-pi client-tui: new file. Headless production runtime entry for end-to-end tests and unattended clients.
import { randomUUID } from "node:crypto";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationMessage } from "@cloud-pi/protocol";
import { connectChord } from "../connection/chord.ts";
import { ClientModelsService } from "../models/service.ts";
import { ClientExecutor } from "./executor.ts";

export interface HeadlessClientOptions {
  readonly host: string;
  readonly configPath: string;
  readonly cachePath: string;
  readonly workspacePath: string;
  readonly clientId: string;
  readonly prompt?: string;
  readonly requestId?: string;
  readonly submitOnly?: boolean;
  readonly abortAfterMs?: number;
  readonly timeoutMs?: number;
}

export interface HeadlessClientResult {
  readonly attachment: { attachmentId: string; epoch: number; conversationId: string };
  readonly entries: readonly ConversationMessage[];
  readonly answer?: string;
  readonly submissions: readonly string[];
}

function textOf(message: ConversationMessage): string {
  return message.blocks
    .map(block => {
      if (block.type === "markdown") return block.markdown;
      if (block.type === "text") return block.text;
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

/** Load models, attach, optionally submit one prompt, and wait for a committed final answer. */
export async function runHeadlessClient(options: HeadlessClientOptions): Promise<HeadlessClientResult> {
  const models = new ClientModelsService({ paths: { config: options.configPath, cache: options.cachePath } });
  let connection: Awaited<ReturnType<typeof connectChord>> | undefined;
  let executor: ClientExecutor | undefined;
  try {
    await models.load();
    if (!models.selected) throw new Error("no configured chat model");
    connection = await connectChord({ host: options.host, timeoutMs: 15_000 });
    const activeExecutor = new ClientExecutor({
      runtime: connection.runtime,
      conversation: connection.conversation,
      openEnvTunnel: connection.openEnvTunnel,
      registry: models.registry,
      selection: models.selected,
      workspacePath: options.workspacePath,
      clientId: options.clientId,
      clientType: "headless",
    });
    executor = activeExecutor;
    connection.onDisconnect(() => {
      void activeExecutor.dispose();
    });
    const timeoutMs = options.timeoutMs ?? 120_000;
    const attachment = await executor.start();
    const lease = attachment.payload;
    let revision = 0;
    let entries: readonly ConversationMessage[] = [];
    const first = await connection.conversation.next(
      {
        attachmentId: lease.attachmentId,
        epoch: lease.epoch,
        afterRevision: 0,
        maxWaitMs: 200,
      },
      BACKGROUND_CONTEXT,
    );
    revision = first.payload.revision;
    entries = first.payload.entries;
    const baseline = new Set(entries.map(entry => entry.id));
    const submissions: string[] = [];
    if (options.prompt) {
      const submitted = await connection.conversation.submit(
        {
          attachmentId: lease.attachmentId,
          epoch: lease.epoch,
          requestId: options.requestId ?? randomUUID(),
          text: options.prompt,
        },
        BACKGROUND_CONTEXT,
      );
      submissions.push(submitted.submissionId);
    }
    if (options.submitOnly) {
      return {
        attachment: {
          attachmentId: lease.attachmentId,
          epoch: lease.epoch,
          conversationId: lease.conversationId,
        },
        entries,
        submissions,
      };
    }
    const deadline = Date.now() + timeoutMs;
    const startedAt = Date.now();
    let pending = !!options.prompt;
    let answer: string | undefined;
    let aborted = false;
    while (Date.now() < deadline) {
      if (options.abortAfterMs !== undefined && Date.now() - startedAt >= options.abortAfterMs) {
        await connection.conversation.abort(
          {
            attachmentId: lease.attachmentId,
            epoch: lease.epoch,
          },
          BACKGROUND_CONTEXT,
        );
        aborted = true;
        break;
      }
      const next = await connection.conversation.next(
        {
          attachmentId: lease.attachmentId,
          epoch: lease.epoch,
          afterRevision: revision,
          maxWaitMs: 1_000,
        },
        BACKGROUND_CONTEXT,
      );
      revision = next.payload.revision;
      entries = next.payload.entries;
      pending = next.payload.pending;
      if (!options.prompt) break;
      if (!pending) {
        const fresh = entries.filter(entry => entry.role === "assistant" && !baseline.has(entry.id));
        const text = fresh.length > 0 ? textOf(fresh[fresh.length - 1]) : "";
        if (text) {
          answer = text;
          break;
        }
      }
    }
    if (options.prompt && !answer && !aborted) throw new Error("timed out waiting for the committed answer");
    return {
      attachment: {
        attachmentId: lease.attachmentId,
        epoch: lease.epoch,
        conversationId: lease.conversationId,
      },
      entries,
      ...(answer ? { answer } : {}),
      submissions,
    };
  } finally {
    await executor?.dispose().catch(() => {});
    await connection?.close().catch(() => {});
    models.dispose();
  }
}
