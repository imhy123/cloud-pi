# @cloud-pi/utils

Original cloud-pi utilities with separate platform-neutral and Node entries.
The platform-neutral root stays independent of the vendored `@oh-my-pi/pi-utils`;
the Node entry adapts its logger for host diagnostics and owns the model exchange
log.

## Entries

- `@cloud-pi/utils`: platform-neutral, browser-safe utilities exporting log
  redaction/sanitization (`src/redact.ts`), runtime type guards
  (`src/guards.ts`), and object merge/equality helpers (`src/object.ts`). Keep
  portable helpers independent of `src/node/`.
- `@cloud-pi/utils/node`: Node-only utilities including atomic file writes
  (`atomic-file.ts`), layered client config locking (`client-config.ts`),
  directory/env bootstrap (`dirs.ts`, `env.ts`), upstream HTTP/SOCKS5 proxy
  resolution (`proxy.ts`), diagnostics/LLM logging (`logger.ts`, `llm-log.ts`),
  and binary `@earendil-works/pi-env` WebSocket tunneling (`pi-env-tunnel.ts`:
  `bridgePiEnvSocket`, `createInMemoryPiEnvSocketPair`, `toBinaryBuffer`). Its
  `browser` export condition is `null`, so compatible browser bundlers reject
  accidental imports.

```ts
import { writeFileAtomicallySync } from "@cloud-pi/utils/node";

writeFileAtomicallySync("/path/to/config.yml", "providers: {}\n");
```

The synchronous writer was relocated unchanged from
`packages/models/src/atomic-file.ts`, an original cloud-pi implementation.
It stages a sibling file with mode `0600`, flushes it, and renames it over the
target. Existing targets are replaced; callers own overwrite policy and conflict
checking. It does not fsync the parent directory or guarantee crash durability.
Do not import Node utilities from the root barrel or portable helpers, and do
not rely on tree shaking to make a mixed dependency graph browser-safe.

## Application directories and environment

Applications import the directory helpers and `initializeEnvironment` from
`@cloud-pi/utils/node`; they do not depend directly on vendored pi-utils.

| Helper | Default / override |
| --- | --- |
| `getConfigRootDir()` | `~/.cloud-pi` |
| `getClientDir()` | `~/.cloud-pi/client` |
| `getAgentDir()` | `~/.cloud-pi/agent`; overridden by `PI_CODING_AGENT_DIR` |

The agent override moves the entire agent root: configuration, credentials,
models, sessions, database, and instance-control records. Client paths ignore
PI/OMP directory and profile variables. Applications do not interpret
`PI_CONFIG_DIR`, `OMP_PROFILE`, or `PI_PROFILE`.
Directory helpers accept `home`, `env`, and `cwd` for isolated hosts/tests.

`initializeEnvironment({ role: "client" | "agent" })` explicitly loads dotenv
once per environment object. Existing nonempty values win, followed by project
`.env`, role `.env`, shared config `.env`, and home `.env`. `roleDir` and
`configDir` allow explicit source overrides. The agent role follows `getAgentDir()`;
client uses the client directory. Importing utilities never loads dotenv.
The application bootstrap uses Node's parser; vendored telemetry and child-shell
policy stay inside migrated libraries. The browser-safe root remains isolated.

Application-specific environment variables currently read in production:

| Variable | Meaning |
| --- | --- |
| `CLOUD_PI_PORT` | Default server port, overridden by `--port` |
| `CLOUD_PI_LISTEN` | Default server bind address, overridden by `--listen` |
| `CLOUD_PI_LOG_LLM` | `off` / `logical` / `wire` (or truthy) controls the model exchange log |
| `CLOUD_PI_UPSTREAM_PROXY` | HTTP, HTTPS, or SOCKS5 proxy URL for client WebSocket connections |

## Logging

`configureLogging({ directory })` points the shared diagnostic log at an
application directory. `createLogger(scope)` returns scoped `error`/`warn`/
`info`/`debug` methods, `withLogContext` attaches fields to every record logged
inside a callback, and `flushLogging()` writes buffered records now. The Node
entry delegates level, context, and formatting to the vendored omp logger; a
later cloud-pi sink can replace that adapter without changing call sites.
Diagnostic files use `cloud-pi.<date>.<pid>.log` by default.
Use `filenamePrefix` to set the prefix for writing and cleaning up rotating
diagnostic files. A prefix starts
with an ASCII letter or digit and can also contain underscores and hyphens.

The model exchange log is separate and opt-in:

```ts
import { configureModelExchangeLog, flushModelExchangeLog } from "@cloud-pi/utils/node";

configureModelExchangeLog({ directory: "<agentDir>/logs", enabled: true });
```

Each model call writes a `request` record with the complete context and
allowlisted options, then a `response` record with the final assistant message
(or the error, abort, timeout, or close reason). Files are JSONL, named
`llm.<date>.<pid>.log[.N]`, rotate at 32 MiB, and keep five files. Records are
flushed immediately so a crash keeps the in-flight request. The server enables
this only when `CLOUD_PI_LOG_LLM` is truthy.

Full model traffic contains user code, file contents, and command output. Do
not enable it by default in shared environments; the log directory is created
with mode `0700`.

## Development

```sh
npm run test -w @cloud-pi/utils
npm run typecheck -w @cloud-pi/utils
npm run build -w @cloud-pi/utils
npm run test:dist -w @cloud-pi/utils
```

The distribution check exercises file replacement, a browser bundle of the
root entry, and rejection of the Node entry under browser conditions.

[SOURCES.json](./SOURCES.json) inventories this package's original cloud-pi files;
there is no external upstream baseline.
