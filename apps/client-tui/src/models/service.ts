// cloud-pi client-tui: new file. Owns the client's explicit model-configuration
// registry and localizes its sanitized diagnostics.
import { homedir } from "node:os";
import { join } from "node:path";
import { LocalizedError, messages, type MessageData } from "@cloud-pi/common";
import { ModelsRegistry, type ModelsDiagnostic } from "@cloud-pi/models";

export interface ClientModelsPaths {
	readonly config: string;
	readonly cache: string;
}

/** Client-owned paths; never the agent's models.yml or models.db. */
export function clientModelsPaths(home: string = homedir()): ClientModelsPaths {
	const base = join(home, ".cloud-pi", "client");
	return { config: join(base, "models.yml"), cache: join(base, "models.db") };
}

export interface ClientModelsServiceOptions {
	readonly paths?: ClientModelsPaths;
	readonly registry?: ModelsRegistry;
}

/** Startup-time owner of the client model registry. */
export class ClientModelsService {
	readonly registry: ModelsRegistry;
	diagnostics: readonly ModelsDiagnostic[] = [];
	error: LocalizedError | undefined;
	#disposed = false;

	constructor(options: ClientModelsServiceOptions = {}) {
		const paths = options.paths ?? clientModelsPaths();
		this.registry = options.registry ?? new ModelsRegistry({ configPath: paths.config, cachePath: paths.cache });
	}

	async load(): Promise<void> {
		try {
			const snapshot = await this.registry.load();
			this.diagnostics = snapshot.diagnostics;
			this.error = undefined;
		} catch (cause) {
			this.diagnostics = [];
			this.error = new LocalizedError(
				"Could not initialize model configuration",
				messages.message("models.error.load"),
				{ cause },
			);
		}
	}

	/** Localizable, secret-free summary for a status line. */
	summary(): MessageData | undefined {
		if (this.error) return this.error.messageData;
		if (this.diagnostics.length === 0) return undefined;
		const first = this.diagnostics[0].code;
		return this.diagnostics.length === 1
			? messages.message("models.diagnostic", first)
			: messages.message("models.diagnosticCount", this.diagnostics.length, first);
	}

	dispose(): void {
		if (this.#disposed) return;
		this.#disposed = true;
		this.registry.dispose();
	}
}
