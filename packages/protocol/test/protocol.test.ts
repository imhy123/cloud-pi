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
  MAX_REPORTED_MODELS,
  PROTOCOL_VERSION,
  resolveDisplayCapabilities,
  Runtime,
  RuntimeCommandSchema,
  RuntimeReplySchema,
  type HelloCommand,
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
  assert.equal(Runtime.kind, "remote");
  assert.equal(Conversation.kind, "remote");
  assert.equal(sampleHello.kind, "command");
  assert.equal(sampleHello.command, "hello");
  assert.ok(COMMAND_CATALOG["settings.update"].senders.includes("client"));
  assert.ok(COMMAND_CATALOG["settings.update"].senders.includes("server"));
  assert.ok(DEFAULT_SERVER_COMMANDS.accepts.includes("hello"));
  assert.ok(DEFAULT_SERVER_COMMANDS.accepts.includes("settings.update"));
  assert.ok(DEFAULT_SERVER_COMMANDS.emits.includes("model.invoke"));
  assert.ok(!DEFAULT_CLIENT_COMMANDS.web.accepts.includes("env.invoke"));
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

test("runtime commands and replies share symmetric command names and env allowlist", () => {
  const commandSchema = RuntimeCommandSchema as unknown as {
    anyOf: readonly {
      properties: {
        kind: { const: string };
        command: { const: string };
        payload: { properties: Record<string, { anyOf?: readonly { const: string }[] }> };
      };
    }[];
  };
  assert.equal(commandSchema.anyOf.length, 5);
  assert.ok(commandSchema.anyOf.every(entry => entry.properties.kind.const === "command"));
  assert.deepEqual(
    commandSchema.anyOf.map(entry => entry.properties.command.const),
    ["model.invoke", "env.invoke", "tool.invoke", "task.cancel", "settings.update"],
  );
  const envMethod = commandSchema.anyOf[1].properties.payload.properties.method;
  assert.ok(envMethod.anyOf?.some(entry => entry.const === "readTextFile"));
  assert.ok(envMethod.anyOf?.some(entry => entry.const === "flushDir"));
  assert.ok(!envMethod.anyOf?.some(entry => entry.const === "eval"));

  const replySchema = RuntimeReplySchema as unknown as {
    anyOf: readonly { properties: { kind: { const: string }; command: { const: string } } }[];
  };
  assert.ok(replySchema.anyOf.every(entry => entry.properties.kind.const === "reply"));
  assert.deepEqual(
    replySchema.anyOf.map(entry => entry.properties.command.const),
    ["model.invoke", "env.invoke", "tool.invoke", "task.cancel", "settings.update"],
  );
});
