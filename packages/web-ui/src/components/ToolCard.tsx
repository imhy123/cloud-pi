// cloud-pi-web-ui: adapted copy of deepseek-harness packages/client/ui-tool/src/client/tool/components/*
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Replaces DSH tool view models with protocol tool blocks.
// See PATCHES.md.
import { useI18n } from "../adapter/i18n.tsx";
import type { ToolResultView } from "../adapter/chat-projector.ts";
import css from "./app.module.css";

function preview(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function ToolCard({
  name,
  argumentsValue,
  result,
  running,
}: {
  readonly name: string;
  readonly argumentsValue?: unknown;
  readonly result?: ToolResultView | undefined;
  readonly running?: boolean | undefined;
}) {
  const { t } = useI18n();
  const command =
    typeof argumentsValue === "object" && argumentsValue !== null && "command" in argumentsValue
      ? preview(argumentsValue.command)
      : preview(argumentsValue);
  const text = result?.text ?? "";
  return (
    <details className={css.toolCard} open={running || undefined}>
      <summary>
        <span className={css.toolName}>{name}</span>
        <span>{running ? t("conversation.running") : result?.isError ? t("conversation.error") : ""}</span>
      </summary>
      <div className={css.toolBody}>
        {command && command !== "undefined" ? <pre>{command}</pre> : null}
        {text ? <pre className={result?.isError ? css.toolError : undefined}>{text}</pre> : null}
      </div>
    </details>
  );
}
