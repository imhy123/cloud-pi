// cloud-pi-web-ui: adapted copy of deepseek-harness packages/client/ui-chat/src/client/chat/*
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Renders the protocol chat projection instead of DSH ChatSnapshot.
// See PATCHES.md.
import { useEffect, useMemo, useRef } from "react";
import { MarkdownText, UserMessageBubble } from "@cloud-pi/web-ui/primitives";
import type { ChatBlock, ChatNode } from "../adapter/chat-projector.ts";
import { useI18n } from "../adapter/i18n.tsx";
import { ToolCard } from "./ToolCard.tsx";
import css from "./app.module.css";

function textOf(blocks: readonly ChatBlock[]): string {
  return blocks
    .map(block => (block.type === "text" ? block.text : block.type === "markdown" ? block.markdown : ""))
    .filter(Boolean)
    .join("\n");
}

function ToolBlock({
  block,
  running,
}: {
  readonly block: Extract<ChatBlock, { type: "tool_call" }>;
  readonly running: boolean;
}) {
  const isRunning = block.resultStatus === "streaming" || (running && !block.result);
  return <ToolCard name={block.name} argumentsValue={block.arguments} result={block.result} running={isRunning} />;
}

function AssistantBlock({
  block,
  running,
  labels,
}: {
  readonly block: ChatBlock;
  readonly running: boolean;
  readonly labels: { code: { copyLabel: string; copiedLabel: string }; footnotes: string };
}) {
  const { t } = useI18n();
  if (block.type === "markdown" || block.type === "text") {
    const text = block.type === "markdown" ? block.markdown : block.text;
    return <MarkdownText text={text} labels={labels} />;
  }
  if (block.type === "thinking") {
    return (
      <details className={css.thinking}>
        <summary>{t("conversation.thinking")}</summary>
        <div>{block.thinking}</div>
      </details>
    );
  }
  if (block.type === "tool_call") return <ToolBlock block={block} running={running} />;
  if (block.type === "status") return <div className={css.statusRow}>{block.text}</div>;
  if (block.type === "image") {
    const source = block.url ?? (block.data ? `data:${block.mimeType};base64,${block.data}` : undefined);
    return source ? <img src={source} alt={block.alt ?? ""} style={{ maxWidth: "100%", borderRadius: 8 }} /> : null;
  }
  if (block.type === "tool_result") return <ToolCard name={block.toolName} result={block} />;
  return null;
}

export function MessageList({ nodes, pending }: { readonly nodes: readonly ChatNode[]; readonly pending: boolean }) {
  const { t } = useI18n();
  const labels = useMemo(
    () => ({
      code: { copyLabel: t("markdown.copy"), copiedLabel: t("markdown.copied") },
      footnotes: t("markdown.footnotes"),
    }),
    [t],
  );
  const end = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [nodes.length, pending]);
  const rows = useMemo(
    () =>
      nodes.map(node => {
        if (node.role === "user") {
          return (
            <div key={node.id} className={css.userRow}>
              <UserMessageBubble className={css.messageText}>{textOf(node.blocks)}</UserMessageBubble>
            </div>
          );
        }
        if (node.role === "tool") {
          const result = node.blocks.find(block => block.type === "tool_result");
          return (
            <div key={node.id} className={css.assistantRow}>
              {result?.type === "tool_result" ? <ToolCard name={result.toolName} result={result} /> : null}
            </div>
          );
        }
        return (
          <div key={node.id} className={css.assistantRow}>
            {node.blocks.map((block, index) => (
              <AssistantBlock
                key={`${node.id}:${index}`}
                block={block}
                running={node.status === "streaming"}
                labels={labels}
              />
            ))}
          </div>
        );
      }),
    [labels, nodes, t],
  );
  if (nodes.length === 0) {
    return (
      <div className={css.empty}>
        <div className={css.emptyTitle}>{t("conversation.empty.title")}</div>
        <div className={css.emptyBody}>{t("conversation.empty.body")}</div>
      </div>
    );
  }
  return (
    <div className={css.chat}>
      {rows}
      <div ref={end} />
    </div>
  );
}
