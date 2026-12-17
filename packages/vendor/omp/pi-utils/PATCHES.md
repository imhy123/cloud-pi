# Modification log

Baseline: `oh-my-pi` `v18.18.7` (`e325ffc73ab86e03bdd20a91b77d8e2b3964c906`),
`packages/utils`. Files not listed here are verbatim copies; `SOURCES.json`
records the exact per-file hash and kind.

- `index.ts`: curated facade over the TUI + catalog closure instead of the full
  upstream barrel.
- `dirs.ts`: package manifest read through the default JSON binding; `APP_NAME`
  and the default config root are `cloud-pi` / `.cloud-pi`, and `APP_URL` is
  set to `https://cloud-pi.com/`; the Windows path helper is local
  (`natives-path.ts`) instead of `@oh-my-pi/pi-natives`.
- `logger.ts`: rotating logs default to `APP_NAME` (`cloud-pi`), matching
  `dirs.ts:getLogPath()`. Host transports can set a filename prefix for both
  writing and retention. Scheduled scans merge pending prefixes by directory
  and group files by prefix, PID, and local day.
- `env.ts`: `process.env` replaces `Bun.env`. Dotenv loading, environment
  sanitization, and directory refresh run only through the explicit, idempotent
  `initializeEnvironment(options?)` host bootstrap. Imports leave the environment
  untouched. `index.ts` exports the bootstrap and its path options.
- `sqlite.ts`: rewritten around `node:sqlite`; only the catalog model-cache
  surface is retained (open/initialize, corruption recovery, error classification).
  Connections restore the host busy timeout (1s headless / 5s interactive);
  open/initialization retries BUSY/LOCKED up to four attempts with bounded
  exponential pauses. `busyTimeoutMs`, `maxAttempts`, and `retryDelayMs` allow
  host overrides. Native lock shims, WAL checkpoint and salvage helpers remain
  omitted. Persistent contention is rethrown, never treated as corruption.
  `DatabaseOptions.create === false` rejects missing files before opening, and
  `transaction()` guards `ROLLBACK` so auto-rollback errors do not mask the
  original exception.
- `tls-fetch.ts`: pass-through `wrapFetchForExtraCa`; Node's TLS layer applies
  `NODE_EXTRA_CA_CERTS` at process start.
- `fetch-retry.ts`: upstream retry/hint logic; the Bun-only `timeout` request
  extension is accepted and ignored.
- `temp.ts`: `Bun.gc`/`Bun.sleep`/`Bun.sleepSync` use Node fallbacks.
- `postmortem.ts`, `sanitize-text.ts`, `tab-spacing.ts`, `test-runtime.ts`,
  `which.ts`, `worker-host.ts`: Bun globals come from `bun-compat.ts`.
  `test-runtime.ts` also recognizes `process.env.VITEST === "true"`.
- `stderr-guard.ts` and `yaml-config.ts`: unchanged Node adaptations carried
  over from the TUI vendor tree.
- `bun-compat.ts`, `natives-path.ts`: new Node shims (`bun-compat.ts` supports
  `[...]` classes and nested `{...}` wildcards in `Glob`, and includes `""` in
  Windows `PATHEXT` lookup for `which()`).
- `mermaid-ascii.ts` is not part of this package: it depends on TUI's native
  rendering facade and lives in `@cloud-pi/tui` `src/compat/mermaid-ascii.ts`.

Hash-sensitive cache formats: `catalog` fingerprints were versioned after
replacing `Bun.hash` with deterministic SHA-256 prefixes.

## Regression coverage

- `test/env.test.ts`: import purity, opt-in loading, precedence, sanitization,
  and idempotent bootstrap. Application CLI entries initialize explicitly.
- `test/sqlite.test.ts`: native lock waiting, worker contention/retry success,
  bounded persistent BUSY failure, and corruption recovery. Empty test suites
  no longer pass silently.

- `env.ts` keeps opt-in initialization and the upstream agent dotenv source
  (`getAgentDir()`), with `cwd`, `home`, `configDir`, and `agentDir` overrides.
  Client/agent role splitting belongs to application utilities, not this vendor.
  Tests cover import purity, precedence, explicit agent paths, and idempotence.
- `dirs.ts` retains cloud-pi default paths, comments, labels, URL, and log names to
  isolate migrated libraries from omp installations. Upstream environment/profile
  resolution remains intact. Version and User-Agent TODOs remain.
