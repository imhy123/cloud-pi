// cloud-pi: new file. Native Chord host, authenticated runtime/conversation facets, and the server execution queue.
import { randomUUID } from "node:crypto";
import type { Context } from "@earendil-works/chord/context";
import { createHost, defineFacet, webSocketLink } from "@earendil-works/chord";
import type { MutableModels } from "@earendil-works/pi-ai/models";
import type { Harness } from "@earendil-works/pi-durable";
import {
  CloudPiServer,
  Conversation,
  Runtime,
  type SetModelRequest,
  type ModelInfo,
  type ServerSettings,
} from "@cloud-pi/protocol";
import { createLogger } from "@cloud-pi/utils/node";
import { AttachmentManager } from "../runtime/manager.ts";

export interface ChordPrincipal {
  readonly kind: "server" | "client";
  readonly [field: string]: string;
}

export interface AcceptedPeerInfo {
  readonly remoteAddress?: string;
  readonly remotePort?: number;
}

export async function createChordService(options: {
  harness: Harness;
  models: MutableModels;
  agentDir: string;
  context: Context;
  serverVersion?: string;
  serverModels?: readonly ModelInfo[];
  serverSettings?: ServerSettings;
}) {
  const { context } = options;
  const manager = new AttachmentManager(options.harness, options.models, options.agentDir, context, {
    serverVersion: options.serverVersion,
    serverModels: options.serverModels,
    serverSettings: options.serverSettings,
  });
  const log = createLogger("server.chord");
  const host = createHost<ChordPrincipal>({
    address: CloudPiServer(),
    principal: { kind: "server" },
    onError: error => {
      log.error("chord server error", { error });
    },
  });
  const facet = defineFacet<ChordPrincipal>(host => {
    host.serve(
      Runtime as never,
      ((_params: unknown, principal: ChordPrincipal) => {
        const peer = {
          connectionId: principal.connectionId,
          ...(principal.remoteAddress ? { remoteAddress: principal.remoteAddress } : {}),
          ...(principal.remotePort ? { remotePort: Number(principal.remotePort) } : {}),
        };
        return {
          attach: (args: Parameters<AttachmentManager["attach"]>[0]) => manager.attach(args, peer),
          next: (args: { attachmentId: string; epoch: number; maxWaitMs: number; maxOperations: number }) =>
            manager.next(args.attachmentId, args.epoch, args.maxWaitMs, args.maxOperations, principal.connectionId),
          push: (args: { attachmentId: string; epoch: number; replies: Parameters<AttachmentManager["push"]>[2] }) =>
            manager.push(args.attachmentId, args.epoch, args.replies, principal.connectionId),
          detach: (args: { attachmentId: string; epoch: number; reason: string }) =>
            manager.detach(args.attachmentId, args.epoch, args.reason, principal.connectionId),
        };
      }) as never,
    );
    host.serve(
      Conversation as never,
      ((_params: unknown, principal: ChordPrincipal) => ({
        listSessions: (args: {
          limit?: number;
          cursor: string | null;
          workspaceId?: string;
          clientId?: string;
          clientIds?: readonly string[];
          userId?: string;
        }) =>
          manager.listSessions(args.limit, args.cursor, {
            ...(args.workspaceId !== undefined ? { workspaceId: args.workspaceId } : {}),
            ...(args.clientId ? { clientId: args.clientId } : {}),
            ...(args.clientIds ? { clientIds: args.clientIds } : {}),
            ...(args.userId ? { userId: args.userId } : {}),
          }),
        history: (args: { attachmentId: string; epoch: number; cursor: string | null }) =>
          manager.history(args.attachmentId, args.epoch, args.cursor, principal.connectionId),
        submit: (args: {
          attachmentId: string;
          epoch: number;
          requestId: string;
          text: string;
          whenBusy?: "steer" | "followUp" | "reject";
        }) =>
          manager.submit(
            args.attachmentId,
            args.epoch,
            args.requestId,
            args.text,
            principal.connectionId,
            args.whenBusy,
          ),
        setModel: (args: SetModelRequest) => manager.setModel(args, principal.connectionId),
        abort: (args: { attachmentId: string; epoch: number }) =>
          manager.abort(args.attachmentId, args.epoch, principal.connectionId),
        next: (args: { attachmentId: string; epoch: number; afterRevision: number; maxWaitMs: number }) =>
          manager.conversationNext(
            args.attachmentId,
            args.epoch,
            args.afterRevision,
            args.maxWaitMs,
            principal.connectionId,
          ),
      })) as never,
    );
  });
  const report = await host.load([{ name: "cloud-pi", facet }], context);
  if (report.failed.length > 0) throw new Error(`Chord facet load failed: ${JSON.stringify(report.failed)}`);
  return {
    host,
    manager,
    accept(socket: Parameters<typeof webSocketLink>[0], peer?: AcceptedPeerInfo): void {
      const connectionId = randomUUID();
      const link = webSocketLink(socket);
      log.debug("client connection accepted", {
        connectionId,
        ...(peer?.remoteAddress ? { remoteAddress: peer.remoteAddress } : {}),
        ...(peer?.remotePort !== undefined ? { remotePort: peer.remotePort } : {}),
      });
      host.accept(
        link,
        {
          principal: {
            kind: "client",
            connectionId,
            ...(peer?.remoteAddress ? { remoteAddress: peer.remoteAddress } : {}),
            ...(peer?.remotePort !== undefined ? { remotePort: String(peer.remotePort) } : {}),
          },
        },
        context,
      );
      socket.addEventListener("close", () => {
        log.debug("client connection closed", {
          connectionId,
          ...(peer?.remoteAddress ? { remoteAddress: peer.remoteAddress } : {}),
          ...(peer?.remotePort !== undefined ? { remotePort: peer.remotePort } : {}),
        });
        manager.disconnect(connectionId);
      });
    },
    async close(): Promise<void> {
      manager.close();
      await host.close(context);
    },
  };
}

export type ChordService = Awaited<ReturnType<typeof createChordService>>;
