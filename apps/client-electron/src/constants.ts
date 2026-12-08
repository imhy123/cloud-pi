// cloud-pi-client-electron: new file. Protocol and origin constants shared by main, preload, and document loading.
// See PATCHES.md.
export const SCHEME = "cloud-pi";
export const APP_HOST = "app";
export const APP_ORIGIN = `${SCHEME}://${APP_HOST}`;

/**
 * Check whether `rawUrl` belongs to `cloud-pi://app`.
 * Node's WHATWG URL returns `"null"` for `.origin` on non-special custom schemes,
 * so compare `protocol` + `host` explicitly instead of `.origin`.
 */
export function isAppUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    return `${url.protocol}//${url.host}` === APP_ORIGIN;
  } catch {
    return false;
  }
}
