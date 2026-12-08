// cloud-pi: new file. Registers server-configured @cloud-pi/models providers into pi-ai MutableModels via immutable snapshots.
import type { MutableModels } from "@earendil-works/pi-ai/models";
import type { ModelsRegistry } from "@cloud-pi/models";
import {
	PiAiSnapshotStore,
	SUPPORTED_EXECUTION_APIS,
	installSnapshotProviders,
	type PiAiModelsSnapshot,
	type SkippedModel,
} from "@cloud-pi/pi-ai-adapter";
import { CLIENT_PROVIDER_ID } from "../agent/client-provider.ts";
import type { ServerModelEntry } from "./service.ts";

export const SUPPORTED_SERVER_APIS = SUPPORTED_EXECUTION_APIS;

// Summary of server-side provider registration into MutableModels.
export interface InstalledServerProviders {
	readonly installedProviders: readonly string[];
	readonly skippedModels: readonly SkippedModel[];
	readonly store: PiAiSnapshotStore;
	readonly snapshot: PiAiModelsSnapshot;
}

const RESERVED_PROVIDERS = new Set([CLIENT_PROVIDER_ID]);

// Register server-configured providers into MutableModels using an immutable snapshot store.
export function installServerProviders(
	targetModels: MutableModels,
	registry: ModelsRegistry,
	entries: readonly ServerModelEntry[],
): InstalledServerProviders {
	const store = new PiAiSnapshotStore();
	const snapshot = store.rebuild(entries, registry, {
		authSource: "cloud-pi server models.yml",
		reservedProviderIds: RESERVED_PROVIDERS,
	});
	installSnapshotProviders(targetModels, store);
	return {
		installedProviders: snapshot.installedProviders,
		skippedModels: snapshot.skippedModels,
		store,
		snapshot,
	};
}
