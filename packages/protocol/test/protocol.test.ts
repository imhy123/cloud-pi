// cloud-pi-protocol: new file. Unified command/reply schema, command catalog, preset, and allowlist tests.
// See PATCHES.md.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AttachRequestSchema,
  CHORD_PATH,
  CLIENT_CAPABILITY_PRESETS,
  COMMAND_CATALOG,
  Conversation,
  DEFAULT_CLIENT_COMMANDS,
  DEFAULT_CLIENT_TOOLS,
  DEFAULT_SERVER_COMMANDS,
  ENV_PATH,
  HelloReplyPayloadSchema,
  HelloReplySchema,
  MAX_REPORTED_MODELS,
  NegotiatedExecutionSchema,
  PROTOCOL_VERSION,
  ROOT_WORKSPACE_ID,
  SERVER_LOCAL_MACHINE_ID,
  SessionLocationSchema,
  SessionSummarySchema,
  STATUS_SCHEMA_VERSION,
  SubmitRequestSchema,
  AbortReplySchema,
  WhenBusySchema,
  capabilitiesForRole,
  clientMachineId,
  mergeStatusSnapshot,
  resolveDisplayCapabilities,
  Runtime,
  RuntimeCommandSchema,
  RuntimeReplySchema,
  ServerStatusSchema,
  type HelloCommand,
  type LocalStatus,
  type ServerStatus,
} from "../src/index.ts";

const sampleHello: HelloCommand = {
  version: PROTOCOL_VERSION,
  kind: "command",
  command: "hello",
  requestId: "hello-1",
  sender: "client",
  payload: {
    clientId: "client-1",
    instanceId: "client-1.tui.100",
    clientType: "tui",
    clientVersion: "0.0.1",
    workspace: { path: "/work" },
    displayCapabilities: resolveDisplayCapabilities("tui"),
    commands: DEFAULT_CLIENT_COMMANDS.tui,
    modelApis: ["openai-completions"],
    tools: [...DEFAULT_CLIENT_TOOLS],
    models: [
      {
        id: "m",
        name: "M",
        provider: "fixture",
        api: "openai-completions",
        baseUrl: "http://127.0.0.1:1/v1",
        reasoning: false,
        input: ["text"],
        contextWindow: 1000,
        maxTokens: 100,
      },
    ],
    activeModel: {
      id: "m",
      name: "M",
      provider: "fixture",
      api: "openai-completions",
      baseUrl: "http://127.0.0.1:1/v1",
      reasoning: false,
      input: ["text"],
      contextWindow: 1000,
      maxTokens: 100,
    },
  },
};

test("protocol revision, command catalog, and contracts are stable", () => {
  assert.equal(PROTOCOL_VERSION, 1);
  assert.equal(CHORD_PATH, "/chord");
  assert.equal(ENV_PATH, "/env");
  assert.equal(Runtime.kind, "remote");
  assert.equal(Conversation.kind, "remote");
  assert.equal(sampleHello.kind, "command");
  assert.equal(sampleHello.command, "hello");
  assert.ok(COMMAND_CATALOG["settings.update"].senders.includes("client"));
  assert.ok(COMMAND_CATALOG["settings.update"].senders.includes("server"));
  assert.ok(DEFAULT_SERVER_COMMANDS.accepts.includes("hello"));
  assert.ok(DEFAULT_SERVER_COMMANDS.accepts.includes("settings.update"));
  assert.ok(DEFAULT_SERVER_COMMANDS.emits.includes("model.invoke"));
  assert.ok(DEFAULT_CLIENT_COMMANDS.tui.accepts.includes("env.tunnel"));
  assert.ok(!DEFAULT_CLIENT_COMMANDS.web.accepts.includes("env.tunnel"));
});

test("client presets differentiate tui, electron, web, and headless capabilities", () => {
  assert.equal(CLIENT_CAPABILITY_PRESETS.tui.markdown, true);
  assert.equal(CLIENT_CAPABILITY_PRESETS.tui.images, false);
  assert.equal(CLIENT_CAPABILITY_PRESETS.electron.images, true);
  assert.equal(CLIENT_CAPABILITY_PRESETS.headless.streaming, false);
  assert.deepEqual(resolveDisplayCapabilities("tui", { images: true }), {
    ...CLIENT_CAPABILITY_PRESETS.tui,
    images: true,
  });
});

test("hello command schema closes objects and bounds ids, apis, and model lists", () => {
  const schema = AttachRequestSchema as unknown as {
    additionalProperties?: boolean;
    properties: {
      kind: { const: string };
      command: { const: string };
      payload: {
        additionalProperties?: boolean;
        properties: Record<string, { pattern?: string; maxItems?: number }>;
      };
    };
  };
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.kind.const, "command");
  assert.equal(schema.properties.command.const, "hello");
  assert.equal(schema.properties.payload.additionalProperties, false);
  assert.doesNotMatch("bad id!", new RegExp(schema.properties.payload.properties.clientId.pattern!));
  assert.doesNotMatch("bad instance!", new RegExp(schema.properties.payload.properties.instanceId.pattern!));
  assert.equal(schema.properties.payload.properties.modelApis.maxItems, 32);
  assert.equal(schema.properties.payload.properties.models.maxItems, MAX_REPORTED_MODELS);
});

test("runtime commands and replies share symmetric command names", () => {
  const commandSchema = RuntimeCommandSchema as unknown as {
    anyOf: readonly {
      properties: {
        kind: { const: string };
        command: { const: string };
      };
    }[];
  };
  assert.equal(commandSchema.anyOf.length, 4);
  assert.ok(commandSchema.anyOf.every(entry => entry.properties.kind.const === "command"));
  assert.deepEqual(
    commandSchema.anyOf.map(entry => entry.properties.command.const),
    ["model.invoke", "tool.invoke", "task.cancel", "settings.update"],
  );

  const replySchema = RuntimeReplySchema as unknown as {
    anyOf: readonly { properties: { kind: { const: string }; command: { const: string } } }[];
  };
  assert.equal(replySchema.anyOf.length, 4);
  assert.ok(replySchema.anyOf.every(entry => entry.properties.kind.const === "reply"));
  assert.deepEqual(
    replySchema.anyOf.map(entry => entry.properties.command.const),
    ["model.invoke", "tool.invoke", "task.cancel", "settings.update"],
  );
});

test("status schema validates phases and mergeStatusSnapshot preserves references when unchanged", () => {
  assert.equal(STATUS_SCHEMA_VERSION, 1);
  const schema = ServerStatusSchema as unknown as {
    additionalProperties?: boolean;
    properties: {
      run: { properties: { phases: { maxItems?: number } } };
    };
  };
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.run.properties.phases.maxItems, 4);

  const local: LocalStatus = {
    client: { type: "tui", version: "0.0.1", connection: "idle" },
    model: { provider: "local", id: "m1", name: "Local M1", source: "client", contextWindow: 8000 },
    extensions: { badge: "dev" },
  };
  const beforeAttach = mergeStatusSnapshot(undefined, undefined, local);
  assert.equal(beforeAttach.model?.id, "m1");
  assert.deepEqual(beforeAttach.extensions, { server: {}, local: { badge: "dev" } });
  assert.equal(mergeStatusSnapshot(beforeAttach, undefined, local), beforeAttach);

  const server: ServerStatus = {
    schemaVersion: STATUS_SCHEMA_VERSION,
    session: { conversationId: "42", epoch: 1, role: "writer", turns: 2, entriesCount: 6 },
    run: { phases: ["compacting", "tools"], activeTools: [{ name: "bash", status: "running" }] },
    model: { provider: "remote", id: "m2", name: "Server M2", source: "server", contextWindow: 128000 },
    context: { usedTokens: 32000, limitTokens: 128000, usedPercent: 25, remainingPercent: 75 },
    usage: {
      inputTokens: 40000,
      outputTokens: 1200,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalTokens: 41200,
      costUsd: 0.05,
    },
    extensions: { badge: "srv" },
  };
  const attached = mergeStatusSnapshot(beforeAttach, server, {
    ...local,
    client: { ...local.client, connection: "attached" },
  });
  assert.notEqual(attached, beforeAttach);
  assert.equal(attached.model?.id, "m2");
  assert.deepEqual(attached.run?.phases, ["compacting", "tools"]);
  assert.deepEqual(attached.extensions, { server: { badge: "srv" }, local: { badge: "dev" } });
  assert.equal(
    mergeStatusSnapshot(attached, { ...server }, { ...local, client: { ...local.client, connection: "attached" } }),
    attached,
  );
});

test("Roam-aligned session, location, capability, and busy-send schemas are defined and closed", () => {
  assert.equal(ROOT_WORKSPACE_ID, "");
  assert.equal(SERVER_LOCAL_MACHINE_ID, "server:local");
  assert.equal(clientMachineId("dev-1"), "client:dev-1");

  assert.deepEqual(capabilitiesForRole("admin"), {
    read: true,
    send: true,
    stop: true,
    configure: true,
    share: true,
  });
  assert.deepEqual(capabilitiesForRole("editor"), {
    read: true,
    send: true,
    stop: true,
    configure: true,
    share: false,
  });
  assert.deepEqual(capabilitiesForRole("participant"), {
    read: true,
    send: true,
    stop: false,
    configure: false,
    share: false,
  });
  assert.deepEqual(capabilitiesForRole("viewer"), {
    read: true,
    send: false,
    stop: false,
    configure: false,
    share: false,
  });
  assert.deepEqual(capabilitiesForRole("none"), {
    read: false,
    send: false,
    stop: false,
    configure: false,
    share: false,
  });

  const locationSchema = SessionLocationSchema as unknown as {
    additionalProperties?: boolean;
    properties: { machineKind: { anyOf?: readonly { const: string }[] } };
  };
  assert.equal(locationSchema.additionalProperties, false);
  assert.deepEqual(
    locationSchema.properties.machineKind.anyOf?.map(v => v.const),
    ["server-local", "client-device", "ssh"],
  );

  const whenBusySchema = WhenBusySchema as unknown as { anyOf?: readonly { const: string }[] };
  assert.deepEqual(
    whenBusySchema.anyOf?.map(v => v.const),
    ["steer", "followUp", "reject"],
  );

  const helloReply = HelloReplyPayloadSchema as unknown as { properties: Record<string, unknown> };
  assert.ok("sessionId" in helloReply.properties);
  assert.ok("workspaceId" in helloReply.properties);
  assert.ok("capabilities" in helloReply.properties);
  assert.ok("location" in helloReply.properties);
  assert.ok("execution" in helloReply.properties);

  const execSchema = NegotiatedExecutionSchema as unknown as {
    additionalProperties?: boolean;
    properties: {
      machine: { properties: { source: { anyOf?: readonly { const: string }[] }; openTunnel: { type: string } } };
      model: { properties: { source: { anyOf?: readonly { const: string }[] }; serveRequests: { type: string } } };
    };
  };
  assert.equal(execSchema.additionalProperties, false);
  assert.deepEqual(
    execSchema.properties.machine.properties.source.anyOf?.map(v => v.const),
    ["server", "client"],
  );
  assert.deepEqual(
    execSchema.properties.model.properties.source.anyOf?.map(v => v.const),
    ["server", "client"],
  );
  assert.equal(execSchema.properties.machine.properties.openTunnel.type, "boolean");
  assert.equal(execSchema.properties.model.properties.serveRequests.type, "boolean");

  const replySchema = HelloReplySchema as unknown as {
    properties: { command: { const: string }; payload: { properties: Record<string, unknown> } };
  };
  assert.equal(replySchema.properties.command.const, "hello");
  assert.ok("execution" in replySchema.properties.payload.properties);

  const summary = SessionSummarySchema as unknown as { properties: Record<string, unknown> };
  assert.ok("workspaceId" in summary.properties);
  assert.ok("mainConversationId" in summary.properties);
  assert.ok("location" in summary.properties);
  assert.ok("capabilities" in summary.properties);
  assert.ok("titleSource" in summary.properties);

  const submit = SubmitRequestSchema as unknown as { properties: Record<string, unknown> };
  assert.ok("whenBusy" in submit.properties);

  const abort = AbortReplySchema as unknown as { properties: Record<string, unknown> };
  assert.ok("withdrawnCount" in abort.properties);
});
