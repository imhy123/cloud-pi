// cloud-pi-models: new file. cloud-pi workspace file; see PATCHES.md.
// See PATCHES.md.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";

export interface TempModels {
  dir: string;
  config: string;
  cache: string;
  write(name: string, content: string): string;
}

export function tempModels(): TempModels {
  const dir = mkdtempSync(path.join(tmpdir(), "cloud-pi-models-test-"));
  const config = path.join(dir, "models.yml");
  return {
    dir,
    config,
    cache: path.join(dir, "models.db"),
    write(name, content) {
      const target = path.join(dir, name);
      writeFileSync(target, content);
      return target;
    },
  };
}

export function read(file: string): string {
  return readFileSync(file, "utf8");
}
