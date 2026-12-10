// cloud-pi-web-ui: adapted copy of deepseek-harness packages/util/file-drag/src/index.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Keeps the renderer-side file naming contract without the host bridge.
// See PATCHES.md.
export interface DragFileName {
  readonly name?: string | undefined;
  readonly mediaType: string;
  readonly outputExtension?: string | undefined;
}
