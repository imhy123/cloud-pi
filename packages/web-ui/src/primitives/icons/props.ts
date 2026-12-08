// cloud-pi-web-ui: adapted copy of deepseek-harness packages/client/ui-primitives/src/client/icons/props.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Rewired internal imports and removed framework/DSH workspace dependencies.
// See PATCHES.md.
/** Shared props for every product icon component. */
export interface IconProps {
  /** Rendered height in CSS px; stroked geometry retains its Regular or Medium width. */
  size?: number | undefined;
  /** Extra class for layout placement; color rides currentColor.
   * (`| undefined` for exactOptionalPropertyTypes: callers forward their own optional prop.) */
  className?: string | undefined;
}
