import { defineConfig } from "tsup";

export default defineConfig({
	entry: ["src/index.ts"],
	format: ["esm"],
	target: "node24",
	platform: "node",
	clean: true,
	dts: true,
	sourcemap: true,
	external: ["@cloud-pi/catalog", "@cloud-pi/models", /^@earendil-works\/pi-ai(\/.*)?$/],
});
