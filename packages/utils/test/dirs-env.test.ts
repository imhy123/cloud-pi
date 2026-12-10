// cloud-pi: new file. Application directory and role-specific dotenv behavior.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { getAgentDir, getClientDir, getConfigRootDir } from "../src/node/dirs.ts";
import { initializeEnvironment } from "../src/node/env.ts";

test("application directories share a root but isolate client and agent overrides", () => {
  const home = join(tmpdir(), "cloud-pi-example-home");
  assert.equal(getConfigRootDir({ home, env: {} }), join(home, ".cloud-pi"));
  assert.equal(getClientDir({ home, env: {} }), join(home, ".cloud-pi", "client"));
  assert.equal(getAgentDir({ home, env: {} }), join(home, ".cloud-pi", "agent"));
  const env = {
    PI_CONFIG_DIR: ".custom-pi",
    PI_CODING_AGENT_DIR: "custom-agent",
    OMP_PROFILE: "work",
    PI_PROFILE: "../ignored",
    CLOUD_PI_DATA_DIR: "/ignored-data",
  };
  assert.equal(getConfigRootDir({ home, env }), join(home, ".cloud-pi"));
  assert.equal(getClientDir({ home, env }), join(home, ".cloud-pi", "client"));
  assert.equal(getAgentDir({ home, env, cwd: home }), join(home, "custom-agent"));
  assert.equal(getAgentDir({ home, env: { ...env, PI_CODING_AGENT_DIR: "" } }), join(home, ".cloud-pi", "agent"));
});

for (const role of ["client", "agent"] as const) {
  test(`${role} dotenv preserves file precedence, process values, and role isolation`, t => {
    const home = mkdtempSync(join(tmpdir(), "cloud-pi-dotenv-"));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const root = join(home, ".cloud-pi");
    const client = join(root, "client");
    const agent = join(home, "custom-agent");
    const project = join(home, "project");
    for (const dir of [root, client, agent, project]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(home, ".env"), "HOME_ONLY=home\nROOT_VALUE=home\n");
    writeFileSync(join(root, ".env"), "ROOT_VALUE=root\nROLE_VALUE=root\n");
    for (const [kind, dir] of [
      ["client", client],
      ["agent", agent],
    ]) {
      writeFileSync(join(dir, ".env"), `ROLE_VALUE=${kind}\nPROJECT_VALUE=${kind}\nONLY_${kind}=yes\n`);
    }
    writeFileSync(join(project, ".env"), "PROJECT_VALUE=project\nEXISTING=file\n");
    const env: NodeJS.ProcessEnv = { PI_CODING_AGENT_DIR: agent, EXISTING: "process" };
    initializeEnvironment({ role, home, cwd: project, env });
    assert.equal(env.HOME_ONLY, "home");
    assert.equal(env.ROOT_VALUE, "root");
    assert.equal(env.ROLE_VALUE, role);
    assert.equal(env.PROJECT_VALUE, "project");
    assert.equal(env.EXISTING, "process");
    assert.equal(env.ONLY_client, role === "client" ? "yes" : undefined);
    assert.equal(env.ONLY_agent, role === "agent" ? "yes" : undefined);
    writeFileSync(join(project, ".env"), "PROJECT_VALUE=changed\n");
    initializeEnvironment({ role, home, cwd: project, env });
    assert.equal(env.PROJECT_VALUE, "project");
  });
}

test("explicit roleDir wins while configDir overrides only the shared config source", t => {
  const home = mkdtempSync(join(tmpdir(), "cloud-pi-dotenv-paths-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const configDir = join(home, "shared");
  const roleDir = join(home, "role");
  for (const dir of [configDir, roleDir]) mkdirSync(dir);
  writeFileSync(join(configDir, ".env"), "FROM_CONFIG=yes\n");
  writeFileSync(join(roleDir, ".env"), "FROM_ROLE=yes\n");
  const env: NodeJS.ProcessEnv = {};
  initializeEnvironment({ role: "agent", home, cwd: home, configDir, roleDir, env });
  assert.equal(env.FROM_CONFIG, "yes");
  assert.equal(env.FROM_ROLE, "yes");
});

test("agent role respects custom configDir when PI_CODING_AGENT_DIR is unset and expands ~ overrides", t => {
  const home = mkdtempSync(join(tmpdir(), "cloud-pi-dotenv-agent-cfg-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const ambientAgent = join(home, ".cloud-pi", "agent");
  const configDir = join(home, "custom-config");
  const customAgent = join(configDir, "agent");
  for (const dir of [ambientAgent, customAgent]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(ambientAgent, ".env"), "AMBIENT_LEAK=yes\n");
  writeFileSync(join(customAgent, ".env"), "CUSTOM_AGENT=yes\n");
  const env: NodeJS.ProcessEnv = {};
  initializeEnvironment({ role: "agent", home, cwd: home, configDir, env });
  assert.equal(env.CUSTOM_AGENT, "yes");
  assert.equal(env.AMBIENT_LEAK, undefined);
  assert.equal(getAgentDir({ home, env: { PI_CODING_AGENT_DIR: "   " } }), join(home, ".cloud-pi", "agent"));
  assert.equal(getAgentDir({ home, env: { PI_CODING_AGENT_DIR: "~/my-agent" } }), join(home, "my-agent"));
});
