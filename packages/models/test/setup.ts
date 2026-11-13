// cloud-pi-models: new file. Per-worker HOME/XDG isolation so tests never write the real client config.
// See PATCHES.md.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";

// Isolate HOME/XDG and the logger from the real user configuration.
const home = mkdtempSync(path.join(tmpdir(), "cloud-pi-models-home-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.PI_CODING_AGENT_DIR = path.join(home, "agent");
process.env.XDG_DATA_HOME = path.join(home, "data");
process.env.XDG_STATE_HOME = path.join(home, "state");
process.env.XDG_CACHE_HOME = path.join(home, "cache");
process.env.XDG_CONFIG_HOME = path.join(home, "config");
process.env.PI_TEST_RUNTIME = "1";

process.on("exit", () => rmSync(home, { recursive: true, force: true }));
