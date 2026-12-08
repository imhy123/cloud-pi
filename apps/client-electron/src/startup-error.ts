// cloud-pi-client-electron: verbatim copy of deepseek-harness apps/desktop/src/startup-error.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4).
export function desktopErrorState(error: unknown): { phase: "error"; message: string } {
	const message = error instanceof AggregateError
		? [error.message, ...error.errors.map(item => desktopErrorState(item).message)].join("\n")
		: error instanceof Error ? error.message : String(error);
	return { phase: "error", message };
}
