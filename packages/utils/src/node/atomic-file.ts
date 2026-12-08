// cloud-pi: new file. Original cloud-pi atomic writer relocated from packages/models/src/atomic-file.ts.
/** Atomic, owner-only publication for migrated configuration files. */
import * as fs from "node:fs";
import * as path from "node:path";
import { randomUUID } from "node:crypto";

/** Write `content` to a staged sibling, then rename it over `target` with mode 0600. */
export function writeFileAtomicallySync(target: string, content: string): void {
  const directory = path.dirname(target);
  fs.mkdirSync(directory, { recursive: true });
  const temp = path.join(directory, `.${path.basename(target)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    const fd = fs.openSync(temp, "wx", 0o600);
    try {
      fs.writeFileSync(fd, content, "utf8");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, target);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}
