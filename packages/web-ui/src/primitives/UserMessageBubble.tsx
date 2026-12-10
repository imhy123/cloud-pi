// cloud-pi-web-ui: adapted copy of deepseek-harness packages/client/ui-primitives/src/client/UserMessageBubble.tsx
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Rewired internal imports and removed framework/DSH workspace dependencies.
// See PATCHES.md.
/** Shared user-message background, typography, and content inset. */
import type { ComponentPropsWithoutRef } from "react";
import clsx from "clsx";
import css from "./UserMessageBubble.module.css";

/** Native div attributes for user-authored message content. */
export type UserMessageBubbleProps = ComponentPropsWithoutRef<"div">;

/**
 * Render user-style message content without row placement or actions.
 * @param props - Native div attributes and the caller-owned content.
 * @returns A theme-aware message surface that wraps its content.
 */
export function UserMessageBubble({ className, ...props }: UserMessageBubbleProps) {
  return <div {...props} className={clsx(css.bubble, className)} />;
}
