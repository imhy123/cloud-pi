// cloud-pi-web-ui: adapted copy of deepseek-harness packages/client/ui-primitives/src/client/Input.tsx
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Rewired internal imports and removed framework/DSH workspace dependencies.
// See PATCHES.md.
// Input: single-line text input atom (search boxes, inline forms). Multi-line
// inline edits use InlineEditor; the composer is owned by the conversation package.

import { forwardRef, type InputHTMLAttributes, type ReactNode } from "react";
import clsx from "clsx";
import css from "./Input.module.css";

/**
 * Render a text input with an optional leading icon.
 * @param props.icon - optional 16px leading icon node.
 * @param ref - the native input, cleared when it unmounts.
 * @returns wrapper span containing the native input; input attributes pass through.
 */
export const Input = forwardRef<
  HTMLInputElement,
  {
    icon?: ReactNode;
    className?: string;
  } & InputHTMLAttributes<HTMLInputElement>
>(function Input({ icon, className, ...rest }, ref) {
  return (
    <span className={clsx(css.wrap, className)}>
      {icon != null && <span className={css.icon}>{icon}</span>}
      <input ref={ref} className={css.input} {...rest} />
    </span>
  );
});
