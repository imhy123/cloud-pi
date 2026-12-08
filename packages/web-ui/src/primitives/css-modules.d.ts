// cloud-pi-web-ui: adapted copy of deepseek-harness packages/client/ui-primitives/src/client/css-modules.d.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Rewired internal imports and removed framework/DSH workspace dependencies.
// See PATCHES.md.
declare module "*.module.css" {
  const classes: Record<string, string>;
  export default classes;
}

declare module "*.css";
