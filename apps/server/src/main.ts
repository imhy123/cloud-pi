import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import {
  getAgentDir,
  closeModelExchangeLog,
  configureLogging,
  configureModelExchangeLog,
  createLogger,
  flushLogging,
  parseLogBoolean,
  parseModelLogLevel,
} from "@cloud-pi/utils/node";
import { createChordService, type ChordService } from "./chord/service.ts";
import { createDemoServer, type HttpTransport } from "./http-server.ts";
import { SERVER_TOKEN_ENV } from "@cloud-pi/protocol";
import { claimInstance, stopInstance } from "./instance.ts";
import { installServerProviders } from "./models/providers.ts";
import { ServerModelsService } from "./models/service.ts";
import type { ServerOptions } from "./options.ts";

export async function runServer(options: ServerOptions): Promise<void> {
  const agentDirectory = options.dir ?? getAgentDir();
  if (options.command === "stop") {
    console.log((await stopInstance(agentDirectory)) ? "cloud-pi server stopped" : "cloud-pi server is not running");
    return;
  }
  let harness: Harness | undefined;
  let serverModels: ServerModelsService | undefined;
  let chord: ChordService | undefined;
  let transport: HttpTransport | undefined;
  let instance: Awaited<ReturnType<typeof claimInstance>> | undefined;
  let closing: Promise<void> | undefined;
  const log = createLogger("server");
  const onSignal = () => {
    log.info("received shutdown signal");
    void close().catch(error => {
      log.error("shutdown failed", { error });
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
  };
  function close(): Promise<void> {
    closing ??= (async () => {
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
      try {
        try {
          instance?.markStopping();
        } finally {
          try {
            await transport?.close();
          } finally {
            await chord?.close();
          }
        }
      } finally {
        try {
          await harness?.close(BACKGROUND_CONTEXT);
        } finally {
          try {
            // Close all model streams before closing the standalone LLM log so the final response is not lost.
            closeModelExchangeLog();
            flushLogging();
          } finally {
            try {
              // Dispose the server model registry cache before releasing the instance lock.
              serverModels?.dispose();
            } finally {
              await instance?.close();
            }
          }
        }
      }
    })();
    return closing;
  }
  try {
    instance = await claimInstance(agentDirectory, close);
    await mkdir(agentDirectory, { recursive: true });
    const logsDirectory = join(agentDirectory, "logs");
    const consoleEnabled = options.quiet ? false : (parseLogBoolean(process.env.CLOUD_PI_LOG_CONSOLE) ?? true);
    configureLogging({ directory: logsDirectory, console: consoleEnabled });
    const maxMb = Number(process.env.CLOUD_PI_LOG_LLM_MAX_MB);
    const maxFiles = Number(process.env.CLOUD_PI_LOG_LLM_MAX_FILES);
    const llmLogLevel = parseModelLogLevel(process.env.CLOUD_PI_LOG_LLM);
    configureModelExchangeLog({
      directory: logsDirectory,
      level: llmLogLevel,
      ...(Number.isFinite(maxMb) && maxMb > 0 ? { maxBytes: Math.floor(maxMb * 1024 * 1024) } : {}),
      ...(Number.isFinite(maxFiles) && maxFiles > 0 ? { maxFiles: Math.floor(maxFiles) } : {}),
      ...(process.env.CLOUD_PI_LOG_LLM_CONVERSATION
        ? { conversationIdFilter: process.env.CLOUD_PI_LOG_LLM_CONVERSATION }
        : {}),
    });
    log.info("starting server", { agentDirectory, logsDirectory, llmLogLevel });
    // Load server-owned agentDir/models.yml offline before opening Harness; missing or invalid configs never block startup.
    serverModels = new ServerModelsService({ agentDir: agentDirectory });
    await serverModels.load();
    const currentServerModels = serverModels;
    const modelsSummary = currentServerModels.summary();
    if (modelsSummary.error || modelsSummary.diagnostics.length > 0) {
      const codes = modelsSummary.diagnostics.map(item => item.code).join(", ") || modelsSummary.error;
      log.warn("server models.yml diagnostics", { codes });
    }
    const models = createModels();
    installServerProviders(models, currentServerModels.registry, currentServerModels.configured);
    const registry = createRegistry();
    registry.install(CodingTools);
    harness = await Harness.open(
      await openNodeSqliteStorage(join(agentDirectory, "server.sqlite")),
      {
        models,
        registry,
        env: ({ conversationId, cwd }) => {
          if (!chord) throw new Error("client execution attachment is not available");
          return chord.manager.envFor(conversationId, cwd);
        },
      },
      BACKGROUND_CONTEXT,
    );
    const currentHarness = harness;
    const conversation = await harness.root(BACKGROUND_CONTEXT);
    const protocolModels = currentServerModels.protocolModels();
    chord = await createChordService({
      harness,
      models,
      agentDir: agentDirectory,
      context: BACKGROUND_CONTEXT,
      serverModels: protocolModels,
    });
    const token = process.env[SERVER_TOKEN_ENV];
    if (!token) log.warn(`${SERVER_TOKEN_ENV} is not set; Chord clients cannot attach`);
    const selected = currentServerModels.selected;
    const defaultModel =
      selected === undefined
        ? undefined
        : protocolModels.find(model => model.provider === selected.provider && model.id === selected.id);
    const serveWeb = options.serveWeb ?? false;
    const webDist = resolve(
      process.env.CLOUD_PI_WEB_DIST ?? fileURLToPath(new URL("../../client-web/dist/", import.meta.url)),
    );
    transport = createDemoServer(
      async () => {
        const inspection = await currentHarness.inspect(BACKGROUND_CONTEXT);
        return {
          ok: true,
          conversation: conversation.id,
          scheduling: inspection.scheduling,
          tasks: inspection.tasks.length,
          submissions: inspection.submissions.length,
          models: modelsSummary,
        };
      },
      chord,
      token,
      {
        serveUi: serveWeb,
        ...(serveWeb ? { dist: webDist } : {}),
        ...(options.corsOrigins && options.corsOrigins.length > 0 ? { corsOrigins: options.corsOrigins } : {}),
        models: protocolModels,
        ...(defaultModel ? { defaultModel } : {}),
        workspace: process.cwd(),
        settings: {},
      },
    );
    const server = transport.server;
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(options.port, options.listen, () => {
        server.off("error", reject);
        resolve();
      });
    });
    const host = options.listen.includes(":") ? `[${options.listen}]` : options.listen;
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing server address");
    const url = `http://${host}:${address.port}`;
    instance.markReady(url);
    process.once("SIGINT", onSignal);
    process.once("SIGTERM", onSignal);
    log.info("server listening", { url, chordPath: "/chord" });
    console.log(`cloud-pi server listening on ${url} (Chord at /chord)`);
  } catch (error) {
    log.error("server startup failed", { error });
    await close();
    throw error;
  }
}
