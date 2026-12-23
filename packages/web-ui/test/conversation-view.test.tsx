// cloud-pi-web-ui: new test. Verifies ConversationView renders context usage and compacting phase from status snapshot.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ModelInfo } from "@cloud-pi/protocol";
import { AppProviders } from "../src/components/AppProviders.tsx";
import { ConversationView } from "../src/components/ConversationView.tsx";
import type { WebSessionState } from "../src/adapter/session-store.ts";

const model: ModelInfo = {
  id: "one",
  name: "Model One",
  provider: "fixture",
  api: "openai-completions",
  baseUrl: "http://127.0.0.1:1/v1",
  reasoning: false,
  input: ["text"],
  contextWindow: 1000,
  maxTokens: 100,
};

describe("ConversationView status display", () => {
  it("renders authoritative context percent, tooltip details, and compacting state", () => {
    const state: WebSessionState = {
      connection: "attached",
      models: [model],
      activeModel: model,
      sessions: [{ id: "root", workspaceId: "", mainConversationId: "root", title: "Root", active: true }],
      conversationId: "root",
      messages: [],
      live: [],
      pending: false,
      status: {
        schemaVersion: 1,
        session: { conversationId: "root", epoch: 1, role: "writer", turns: 1, entriesCount: 2 },
        run: { phases: ["compacting"], activeTools: [] },
        model: { provider: "fixture", id: "one", name: "Model One", source: "server", contextWindow: 1000 },
        context: { usedTokens: 450, limitTokens: 1000, usedPercent: 45, remainingPercent: 55 },
        usage: {
          inputTokens: 450,
          outputTokens: 50,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          totalTokens: 500,
          costUsd: 0.0123,
        },
        client: { type: "web", connection: "attached" },
        extensions: { server: {}, local: {} },
      },
    };

    const markup = renderToStaticMarkup(
      <AppProviders language="en" theme="light">
        <ConversationView
          state={state}
          nodes={[]}
          models={[model]}
          submit={async () => true}
          stop={() => {}}
          selectModel={() => {}}
          openSettings={() => {}}
        />
      </AppProviders>,
    );
    expect(markup).toContain("45%");
    expect(markup).toContain("(compacting)");
    expect(markup).toContain("$0.0123");
  });
});
