// cloud-pi-web-ui: adapted copy of deepseek-harness packages/util/workspace-path/src/index.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Keeps the display path split used by primitives.
// See PATCHES.md.
export function pathPartsOf(path: string): { readonly directory: string; readonly name: string } {
  const trimmed = path.replace(/[/\\]+$/, "");
  if (trimmed === "") return { directory: "", name: path };
  const cut = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\")) + 1;
  return { directory: trimmed.slice(0, cut), name: trimmed.slice(cut) };
}
