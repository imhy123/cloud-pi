// cloud-pi-client-electron: verbatim copy of deepseek-harness apps/desktop/src/duration-env.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4).
export function resolveDurationMs(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
	const value = Number(env[name] ?? fallback);
	if (!Number.isSafeInteger(value) || value < 1_000 || value > 2_147_483_647) {
		throw new Error(`${name} must be an integer from 1000 through 2147483647`);
	}
	return value;
}
