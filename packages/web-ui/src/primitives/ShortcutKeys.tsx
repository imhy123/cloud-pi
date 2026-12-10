// cloud-pi-web-ui: adapted copy of deepseek-harness packages/client/ui-primitives/src/client/ShortcutKeys.tsx
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Rewired internal imports and removed framework/DSH workspace dependencies.
// See PATCHES.md.
/** Shared shortcut keycaps; callers supply the effective platform presentation. */
import css from "./ShortcutKeys.module.css";
import clsx from "clsx";

/**
 * Render one command's keycaps without owning binding defaults or localized copy.
 * @param props - effective key labels, presentation variant and optional interaction styling.
 * @returns unboxed keys by default, or tooltip keycaps with plus-separated combinations grouped together.
 */
export function ShortcutKeys({
  keys,
  variant = "plain",
  className,
}: {
  keys: readonly string[];
  variant?: "plain" | "tooltip";
  className?: string | undefined;
}) {
  return (
    <span
      className={clsx(
        css.keys,
        variant === "tooltip" && css.tooltip,
        variant === "tooltip" && keys.includes("+") && css.joined,
        className,
      )}
    >
      {keys.map((key, index) => (
        <kbd key={index} className={key === "+" ? css.separator : css.key}>
          {key}
        </kbd>
      ))}
    </span>
  );
}
