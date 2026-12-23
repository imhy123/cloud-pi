// cloud-pi client-tui: new file. Non-blocking cross-platform Git status collector for statusLine.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { LocalGitStatus } from "@cloud-pi/protocol";

const execFileAsync = promisify(execFile);

export function parseGitPorcelainV2(stdout: string): LocalGitStatus | undefined {
  let branch = "";
  let ahead = 0;
  let behind = 0;
  let staged = 0;
  let modified = 0;
  let untracked = 0;

  for (const rawLine of stdout.split(/\r?\n/)) {
    if (!rawLine) continue;
    if (rawLine.startsWith("# branch.head ")) {
      branch = rawLine.slice("# branch.head ".length).trim();
    } else if (rawLine.startsWith("# branch.ab ")) {
      const match = /\+(\d+)\s+-(\d+)/.exec(rawLine);
      if (match) {
        ahead = Number(match[1]);
        behind = Number(match[2]);
      }
    } else if (rawLine.startsWith("? ")) {
      untracked++;
    } else if (rawLine.startsWith("1 ") || rawLine.startsWith("2 ") || rawLine.startsWith("u ")) {
      const xy = rawLine.slice(2, 4);
      if (xy[0] && xy[0] !== ".") staged++;
      if (xy[1] && xy[1] !== ".") modified++;
    }
  }

  if (!branch) return undefined;
  return {
    branch,
    dirty: staged > 0 || modified > 0 || untracked > 0,
    staged,
    modified,
    untracked,
    ...(ahead > 0 ? { ahead } : {}),
    ...(behind > 0 ? { behind } : {}),
  };
}

export class GitStatusCollector {
  readonly #cwd: string;
  readonly #intervalMs: number;
  readonly #onUpdate: (git: LocalGitStatus | undefined) => void;
  #timer: ReturnType<typeof setInterval> | undefined;
  #inFlight = false;
  #notRepo = false;
  #disposed = false;

  constructor(options: {
    cwd: string;
    intervalMs: number;
    onUpdate: (git: LocalGitStatus | undefined) => void;
  }) {
    this.#cwd = options.cwd;
    this.#intervalMs = options.intervalMs;
    this.#onUpdate = options.onUpdate;
  }

  start(): void {
    if (this.#disposed || this.#intervalMs <= 0) return;
    void this.refresh();
    this.#timer = setInterval(() => {
      void this.refresh();
    }, this.#intervalMs);
    this.#timer.unref?.();
  }

  async refresh(): Promise<void> {
    if (this.#disposed || this.#inFlight || this.#notRepo || this.#intervalMs <= 0) return;
    this.#inFlight = true;
    try {
      const { stdout } = await execFileAsync("git", ["status", "--porcelain=v2", "--branch"], {
        cwd: this.#cwd,
        timeout: 1_000,
        maxBuffer: 512 * 1024,
      });
      if (this.#disposed) return;
      this.#onUpdate(parseGitPorcelainV2(stdout));
    } catch (error) {
      if (this.#disposed) return;
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes("not a git repository") || msg.includes("ENOENT")) {
        this.#notRepo = true;
      }
      this.#onUpdate(undefined);
    } finally {
      this.#inFlight = false;
    }
  }

  dispose(): void {
    this.#disposed = true;
    if (this.#timer) {
      clearInterval(this.#timer);
      this.#timer = undefined;
    }
  }
}
