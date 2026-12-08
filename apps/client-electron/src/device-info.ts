// cloud-pi-client-electron: adapted copy of deepseek-harness apps/desktop/src/device-info.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Keeps the local machine summary for diagnostics.
// See PATCHES.md.
import { cpus, totalmem } from "node:os";

export function readDeviceInfo(): string {
  const fields = [`platform=${process.platform}`, `app_arch=${process.arch}`];
  const cpu = cpus()[0]?.model;
  if (cpu) fields.push(`cpu=${cpu}`);
  fields.push(`memory_gib=${(totalmem() / 1024 ** 3).toFixed(1)}`);
  return fields.join("; ");
}
