// cloud-pi-client-electron: adapted copy of deepseek-harness apps/desktop/src/single-instance.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Renames the Desktop profile lock to cloud-pi.
// See PATCHES.md.
export interface SingleInstanceApplication {
  requestSingleInstanceLock(): boolean;
  quit(): void;
  on(event: "second-instance", listener: () => void): unknown;
}

export function claimSingleInstance(application: SingleInstanceApplication, focusOwner: () => void): boolean {
  if (!application.requestSingleInstanceLock()) {
    application.quit();
    return false;
  }
  application.on("second-instance", focusOwner);
  return true;
}
