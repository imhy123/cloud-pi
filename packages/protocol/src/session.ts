// cloud-pi-protocol: new file. Roam-aligned workspace, session location, role/capability, and busy-send schemas.
// See PATCHES.md.
import { bool, obj, oneOf, str, type Static } from "@earendil-works/chord";
import { BoundedString, Id, Text } from "./protocol.ts";

/** Default root workspace identifier (aligned with Pi Roam's empty-string Global workspace). */
export const ROOT_WORKSPACE_ID = "";

/** Built-in machine identifier for execution directly on the cloud-pi server host. */
export const SERVER_LOCAL_MACHINE_ID = "server:local";

export const WorkspaceId = str({ max: 256 });

export const MachineKindSchema = oneOf("server-local", "client-device", "ssh");
export type MachineKind = Static<typeof MachineKindSchema>;

export const SessionLocationSchema = obj({
  machineId: Id,
  machineKind: MachineKindSchema,
  cwd: Text,
});
export type SessionLocation = Static<typeof SessionLocationSchema>;

export const ResourceRoleSchema = oneOf("admin", "editor", "participant", "viewer", "none");
export type ResourceRole = Static<typeof ResourceRoleSchema>;

export const SessionCapabilitiesSchema = obj({
  read: bool(),
  send: bool(),
  stop: bool(),
  configure: bool(),
  share: bool(),
});
export type SessionCapabilities = Static<typeof SessionCapabilitiesSchema>;

export const WhenBusySchema = oneOf("steer", "followUp", "reject");
export type WhenBusy = Static<typeof WhenBusySchema>;

export const SessionTitleSourceSchema = oneOf("auto", "user");
export type SessionTitleSource = Static<typeof SessionTitleSourceSchema>;

export const ExecutionSourceSchema = oneOf("server", "client");
export type ExecutionSource = Static<typeof ExecutionSourceSchema>;

export const NegotiatedExecutionSchema = obj({
  machine: obj({
    source: ExecutionSourceSchema,
    machineId: Id,
    cwd: Text,
    openTunnel: bool(),
  }),
  model: obj({
    source: ExecutionSourceSchema,
    provider: BoundedString,
    modelId: BoundedString,
    serveRequests: bool(),
  }),
});
export type NegotiatedExecution = Static<typeof NegotiatedExecutionSchema>;

export function clientMachineId(clientId: string): string {
  return `client:${clientId}`;
}

export function capabilitiesForRole(role: ResourceRole): SessionCapabilities {
  switch (role) {
    case "admin":
      return { read: true, send: true, stop: true, configure: true, share: true };
    case "editor":
      return { read: true, send: true, stop: true, configure: true, share: false };
    case "participant":
      return { read: true, send: true, stop: false, configure: false, share: false };
    case "viewer":
      return { read: true, send: false, stop: false, configure: false, share: false };
    case "none":
      return { read: false, send: false, stop: false, configure: false, share: false };
  }
}
