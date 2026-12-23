// cloud-pi-protocol: new file. Merges authoritative server status with client-local fields.
// See PATCHES.md.
import { deepMergeRecord, isJsonEqual } from "@cloud-pi/utils";
import { STATUS_SCHEMA_VERSION, type LocalStatus, type ServerStatus, type StatusSnapshot } from "../status.ts";

/**
 * Merge authoritative server status with client-local status into a unified snapshot.
 * Returns `prev` strictly (`===`) when the merged structure is deeply unchanged.
 */
export function mergeStatusSnapshot(
  prev: StatusSnapshot | undefined,
  server: ServerStatus | undefined,
  local: LocalStatus,
): StatusSnapshot {
  const model = server?.model ?? local.model;
  const next: StatusSnapshot = {
    schemaVersion: server?.schemaVersion ?? STATUS_SCHEMA_VERSION,
    ...(server?.session !== undefined ? { session: server.session } : {}),
    ...(server?.run !== undefined ? { run: server.run } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(server?.context !== undefined ? { context: server.context } : {}),
    ...(server?.usage !== undefined ? { usage: server.usage } : {}),
    client: local.client,
    ...(local.workspace !== undefined ? { workspace: local.workspace } : {}),
    ...(local.terminal !== undefined ? { terminal: local.terminal } : {}),
    extensions: {
      server: server?.extensions ? deepMergeRecord({}, server.extensions) : {},
      local: local.extensions ? deepMergeRecord({}, local.extensions) : {},
    },
  };

  if (prev !== undefined && isJsonEqual(prev, next)) {
    return prev;
  }
  return next;
}
