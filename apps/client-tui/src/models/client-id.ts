// cloud-pi client-tui: new file. Stable identity backed by file-locked ~/.cloud-pi/client/client.yml.
import { formatClientInstanceId, getClientDir, loadOrCreateClientId } from "@cloud-pi/utils/node";

export { formatClientInstanceId };

export async function loadClientId(home?: string): Promise<string> {
  return await loadOrCreateClientId(getClientDir({ home }));
}
