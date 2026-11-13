// cloud-pi-vendor: new file. Import purity and explicit environment bootstrap regressions.
// See PATCHES.md.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";

let directory: string;

beforeEach(() => {
	directory = mkdtempSync(path.join(tmpdir(), "cloud-pi-env-test-"));
	vi.resetModules();
	vi.stubEnv("PI_CODING_AGENT_DIR", directory);
	vi.stubEnv("OMP_PROFILE", undefined);
	vi.stubEnv("PI_PROFILE", undefined);
	vi.stubEnv("CLOUD_PI_ENV_TEST_VALUE", undefined);
	vi.stubEnv("CLOUD_PI_ENV_TEST_EXISTING", "launcher");
	vi.stubEnv("MallocStackLogging", "1");
	writeFileSync(path.join(directory, ".env"), "CLOUD_PI_ENV_TEST_VALUE=from-file\n");
});

afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(directory, { recursive: true, force: true });
});

describe("environment bootstrap", () => {
	it("does not load dotenv or scrub the environment when the utility barrel is imported", async () => {
		const utils = await import("../src/index");
		expect(utils.$env.CLOUD_PI_ENV_TEST_VALUE).toBeUndefined();
		expect(process.env.MallocStackLogging).toBe("1");
	});

	it("loads only after explicit initialization, retaining host values and file precedence", async () => {
		const env = await import("../src/env");
		const roots = Object.fromEntries(["cwd", "home", "configDir", "roleDir"].map(key => {
			const dir = path.join(directory, key);
			mkdirSync(dir);
			writeFileSync(path.join(dir, ".env"), `CLOUD_PI_ENV_TEST_VALUE=${key}\nCLOUD_PI_ENV_TEST_EXISTING=file\n`);
			return [key, dir];
		}));
		env.initializeEnvironment(roots);
		expect(env.$env.CLOUD_PI_ENV_TEST_VALUE).toBe("cwd");
		expect(env.$env.CLOUD_PI_ENV_TEST_EXISTING).toBe("launcher");
		expect(process.env.MallocStackLogging).toBeUndefined();

		writeFileSync(path.join(roots.cwd!, ".env"), "CLOUD_PI_ENV_TEST_VALUE=changed\n");
		env.initializeEnvironment(roots);
		expect(env.$env.CLOUD_PI_ENV_TEST_VALUE).toBe("cwd");
	});

	it.each(["client", "agent"] as const)("isolates %s dotenv and preserves the precedence chain", async role => {
		vi.stubEnv("PI_CODING_AGENT_DIR", path.join(directory, "home", ".cloud-pi", "agent"));
		const env = await import("../src/env");
		const home = path.join(directory, "home");
		const configDir = path.join(home, ".cloud-pi");
		const cwd = path.join(directory, "project");
		for (const dir of [home, configDir, cwd, path.join(configDir, "client"), path.join(configDir, "agent")]) {
			mkdirSync(dir, { recursive: true });
		}
		const keys = ["HOME", "ROOT", "ROLE", "PROJECT", "CLIENT_ONLY", "AGENT_ONLY"];
		for (const key of keys) {
			vi.stubEnv(`CLOUD_PI_ENV_${key}`, undefined);
		}
		writeFileSync(path.join(home, ".env"), "CLOUD_PI_ENV_HOME=home\nCLOUD_PI_ENV_ROOT=home\n");
		writeFileSync(path.join(configDir, ".env"), "CLOUD_PI_ENV_ROOT=root\nCLOUD_PI_ENV_ROLE=root\n");
		for (const kind of ["client", "agent"]) {
			writeFileSync(path.join(configDir, kind, ".env"),
				`CLOUD_PI_ENV_ROLE=${kind}\nCLOUD_PI_ENV_PROJECT=${kind}\nCLOUD_PI_ENV_${kind.toUpperCase()}_ONLY=yes\n`);
		}
		writeFileSync(path.join(cwd, ".env"), "CLOUD_PI_ENV_PROJECT=project\n");
		env.initializeEnvironment({ role, home, configDir, cwd });
		expect(process.env.CLOUD_PI_ENV_HOME).toBe("home");
		expect(process.env.CLOUD_PI_ENV_ROOT).toBe("root");
		expect(process.env.CLOUD_PI_ENV_ROLE).toBe(role);
		expect(process.env.CLOUD_PI_ENV_PROJECT).toBe("project");
		expect(process.env.CLOUD_PI_ENV_CLIENT_ONLY).toBe(role === "client" ? "yes" : undefined);
		expect(process.env.CLOUD_PI_ENV_AGENT_ONLY).toBe(role === "agent" ? "yes" : undefined);
	});

	it.each(["client", "agent"] as const)("resolves %s dotenv independently of the shared config override", async role => {
		const configDir = path.join(directory, "config");
		const clientDir = path.join(configDir, "client");
		const configuredAgentDir = path.join(configDir, "agent");
		const agentDir = path.join(directory, "custom-agent");
		const cwd = path.join(directory, "project");
		for (const dir of [clientDir, configuredAgentDir, agentDir, cwd]) {
			mkdirSync(dir, { recursive: true });
		}
		writeFileSync(path.join(clientDir, ".env"), "CLOUD_PI_ENV_TEST_VALUE=client\n");
		writeFileSync(path.join(configuredAgentDir, ".env"), "CLOUD_PI_ENV_TEST_VALUE=wrong-agent\n");
		writeFileSync(path.join(agentDir, ".env"), "CLOUD_PI_ENV_TEST_VALUE=custom-agent\n");
		vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
		const env = await import("../src/env");
		env.initializeEnvironment({ role, configDir, cwd, home: cwd });
		expect(env.$env.CLOUD_PI_ENV_TEST_VALUE).toBe(role === "agent" ? "custom-agent" : "client");
	});

	it.each(["client", "agent"] as const)("prefers roleDir over the %s default", async role => {
		const roleDir = path.join(directory, "explicit-role");
		const configDir = path.join(directory, "config");
		const cwd = path.join(directory, "project");
		for (const dir of [roleDir, cwd, path.join(configDir, "client")]) {
			mkdirSync(dir, { recursive: true });
		}
		writeFileSync(path.join(roleDir, ".env"), "CLOUD_PI_ENV_TEST_VALUE=explicit\n");
		writeFileSync(path.join(configDir, "client", ".env"), "CLOUD_PI_ENV_TEST_VALUE=client\n");
		const env = await import("../src/env");
		env.initializeEnvironment({ role, roleDir, configDir, cwd, home: cwd });
		expect(env.$env.CLOUD_PI_ENV_TEST_VALUE).toBe("explicit");
	});

});
