# AGENTS.md

## Project

cloud-pi is an experimental project built on [pi](https://github.com/earendil-works/pi)
and [oh-my-pi](https://github.com/can1357/oh-my-pi): a team- and device-shared
coding agent whose core runs in the cloud. The design lives in
[README.md](./README.md).

`@cloud-pi/tui` (in `packages/tui`) is a Node.js port of the terminal UI shipped
in oh-my-pi (`packages/tui` plus the subset of `packages/utils` that the TUI
imports). oh-my-pi itself descends from pi. The package is an early,
research-phase part of cloud-pi.

## Repository layout

- `packages/*` — workspace packages; `packages/tui` is `@cloud-pi/tui`,
  `packages/catalog` is `@cloud-pi/catalog`, `packages/models` is
  `@cloud-pi/models`, `packages/protocol` is `@cloud-pi/protocol`, and
  `packages/pi-ai-adapter` is `@cloud-pi/pi-ai-adapter`.
- `packages/web-ui` — `@cloud-pi/web-ui`, the shared React web UI, design
  primitives, and browser protocol adapter.
- `packages/vendor/omp/*` — private Node.js workspaces vendoring the shared
  `@oh-my-pi/pi-utils` and `@oh-my-pi/omptype` dependency closure.
- `packages/utils` — original cloud-pi utilities; the root entry is platform-neutral,
  and `@cloud-pi/utils/node` is Node-only. Keep Node imports out of the root graph.
  Applications use common/utils for shared host behavior; vendor pi-utils is
  reserved for migrated TUI/catalog/models code, not direct application imports.
- `apps/client-web` — `@cloud-pi/client-web`, the Vite React SPA.
- `apps/client-electron` — `@cloud-pi/client-electron`, the Electron client shell (with shared `~/.cloud-pi/client` config and local tool/LLM runtime).
- `apps/docs` — `@cloud-pi/docs`, the Rspress static bilingual documentation site (deployed to Cloudflare Pages).
- `apps/*` — workspace applications.
- `demo/` — research demos, outside the npm workspaces.

## Migration policy

1. Preserve upstream homology wherever practical: keep directory structure,
   filenames, file contents, and behavior as close to upstream as possible so
   future audits and updates remain straightforward. Prefer adapting an
   upstream file over rewriting it or recreating its orchestration.
2. Pin each source to an upstream repository, path, release tag, and resolved
   commit. Do not silently copy the current branch. Document intentional
   compatibility differences and unsupported host capabilities.
3. Apply provenance rules to every migrated package and migrated application
   module, not just TUI. TypeScript source headers identify a verbatim copy,
   adapted copy, or new file. Adapted headers include upstream path, baseline,
   and concrete changes. Extracting or relocating upstream code is an
   adaptation, not authorship of a new file. Mixed-source files must record
   all contributing sources in the inventory or modification notes.
4. Maintain package-local `SOURCES.json` and `PATCHES.md` / `PATCHES_cn.md`.
   Inventory retained code, tests, generated data, documentation and licenses;
   document excluded upstream units and why they are excluded. Purely new
   application modules may use their application's provenance notes rather
   than creating a separate package manifest for each directory.
5. `verbatim` means equal to the pinned upstream bytes, excluding only the
   project's provenance header when applicable. Audits must compare contents
   for Markdown, JSON, LICENSE and generated/headerless files too. A known
   upstream hash alone does not prove the local file is unchanged. Never
   change a declaration or regenerate a manifest merely to hide a mismatch.
6. JSON files stay comment-free. Generated files may omit headers when that
   exception is explicitly inventoried. Preserve upstream copyright/license
   notices; distinguish vendored source from ordinary npm dependencies.
7. Run on plain Node.js. Do not introduce required Bun runtime dependencies,
   FFI, native addons, TSP or SIXEL. Node built-ins such as `node:sqlite` are
   allowed. `@earendil-works/pi-env` (a standalone precompiled subprocess daemon
   speaking stdin/stdout framing, not a Node native addon or FFI) is permitted
   for remote execution environments. TUI text measurement and key parsing
   remain pure TypeScript.
8. Put port-specific explanations in modification notes and demo-only changes
   in examples or tests. Keep secret resolution lazy and avoid logging raw
   config, credentials, headers or command output in diagnostics.
9. Update source headers, inventory, modification notes and relevant regression
   coverage whenever a migration's contents or baseline changes. Audits are
   read-only by default; use their explicit write mode to regenerate metadata.

## Upstream source map

The omp baseline is **v18.18.7**
(`e325ffc73ab86e03bdd20a91b77d8e2b3964c906`). The pi baseline for the retained
TUI engines and Chord localization surfaces is **v1.5.2**
(`b4afdddf44e059c67ccf5097e5317d913521b470`). Package inventories and file
headers remain authoritative for individual files and exceptions.

| Local code | Upstream source | Baseline / ownership |
| --- | --- | --- |
| `packages/tui/src/` main port | omp `packages/tui/src/` plus the retained Mermaid utility | omp v18.18.7; see TUI inventory |
| TUI `compat/keys-engine.ts`, `compat/text.ts` | pi `packages/tui/src/keys.ts`, `utils.ts` | pi v1.5.2; pure TS replacements for omp native APIs |
| `packages/catalog` | omp `packages/catalog` | omp v18.18.7 |
| `packages/models` migrated configuration units | omp `packages/coding-agent/src/config`; extracted model-selector parser from `packages/tui/src/overlays/model-selector.ts` | omp v18.18.7; new cloud-pi lifecycle code is marked separately |
| `packages/vendor/omp/pi-utils` | omp `packages/utils` | omp v18.18.7; shared retained dependency closure |
| `packages/vendor/omp/omptype` | omp `packages/omptype` | omp v18.18.7 |
| `packages/common/src/i18n/{messages,language,translations,format}.ts` | pi `packages/chord/src/surfaces/` | pi v1.5.2; other common modules are cloud-pi code unless stated otherwise |
| client-tui migrated slash-command/settings units | omp coding-agent and retained TUI examples/components | omp v18.18.7; see application PATCHES and file headers |
| `apps/server` pi-ai / pi-durable / pi-env / Chord dependencies | published pi packages | npm 1.11.0 dependencies, not vendored source |
| Web/Electron clients | DeepSeek Harness (`dsh`) `apps/web`, `apps/desktop`, selected `packages/client/*` | dsh `v0.2.3-alpha.4`; no Cordis runtime; consumes `@cloud-pi/protocol` directly |

Partner distributions (server, CLI, Electron, future mobile) must remain
zero-fork via declarative brand/bundle manifests (`cloud-pi.brand.yaml` and
`BrandConfig` injection, including configurable auto-update feeds per install
method). `cloud-pi` stays the primary product identity; partner branding
(partner name, logo, icon, theme, bundled capabilities) is additive/co-branded
on top of it (following the `Welcome` component pattern in `client-tui`).

New cloud-pi code must not acquire an upstream attribution merely because it
imports a migrated package. Conversely, copied fragments must not lose their
upstream attribution when placed in a new directory.

## License

Preserve upstream copyright notices and each package's `LICENSE` and
`THIRD-PARTY-NOTICES.md`. Keep adapted licenses accurately classified in the
inventory even when only a contributor copyright line changed. Record each
upstream deviation in the owning package's or application's `PATCHES.md`,
with the reason; synchronize the Chinese counterpart.

## Documentation

English `README.md` and `PATCHES.md` are the sources of truth. Edit them first,
then update `README_cn.md` and `PATCHES_cn.md` so both languages stay in sync.
Keep examples, export tables, and file lists identical across languages.

Write all source code comments and JSDoc in cloud-pi-owned and adapted modules
in English. Leave upstream `verbatim` files untouched, and place user-facing
localized strings in `@cloud-pi/common` message catalogs.

## Commits

The project is in its initial stage. Do not commit after completing a task
unless the user explicitly asks for a commit. Do not ask whether to commit
either.

## Commands

Run from the repository root:

```sh
npm install
npm run format        # format non-verbatim source/config/style files with Biome (excludes SOURCES.json verbatim)
npm run format:check  # check formatting without modifying files
npm run test:format   # verify SOURCES.json verbatim exclusion rules
npm run typecheck   # typecheck every workspace package
npm run test        # test every workspace package
npm run verify      # typecheck + build + tests + distribution smoke tests
npm run docs:dev    # start local Rspress docs server
npm run docs:build  # build static docs site into apps/docs/dist
npm run docs:preview # preview built static docs site
```

The root `build` builds migrated libraries in dependency order; `test:dist`
checks utils, TUI, catalog and models distributions. `example` targets the TUI examples.
Use `-w <package>` to address one workspace directly:

```sh
npm run build -w @cloud-pi/tui   # tsup (ESM + d.ts)
npm run test -w @cloud-pi/tui    # Vitest over src/
npm run test:dist -w @cloud-pi/tui
npm run build -w @cloud-pi/catalog
npm run test -w @cloud-pi/catalog
npm run test:dist -w @cloud-pi/catalog
npm run gen:compat -w @cloud-pi/catalog   # offline KDL regeneration
npm run build -w @cloud-pi/models
npm run test -w @cloud-pi/models
npm run test:dist -w @cloud-pi/models
npm run build -w @cloud-pi/protocol
npm run test -w @cloud-pi/protocol
npm run test:dist -w @cloud-pi/protocol
```

### Examples

The demos under `packages/tui/examples` resolve `@cloud-pi/tui` from `src/`, so
no build or package install is required:

```sh
npm run example -- 08-image   # from the repository root
npm run 08-image              # from packages/tui/examples
```

## Web and Electron migration

The web UI and Electron shell use the DeepSeek Harness (`dsh`) baseline
`dsh-v0.2.3-alpha.4` (`da0d9842537f4ce472691d53ad9467eaa5a0b0a8`). Keep the
`cloud-pi` provenance headers, `SOURCES.json`, `PATCHES.md`, and
`PATCHES_cn.md` in each package synchronized with retained files. Do not import
`@deepseek-ai/*` or Cordis; the web/Electron clients consume
`@cloud-pi/protocol` directly. Browser (`web`) attachments use server
`models.yml` and a server-local execution environment, while TUI, headless, and
Electron clients share `~/.cloud-pi/client` (`models.yml`, `client.yml`, and
optional per-type `client.<type>.yml` overrides initialized under an exclusive
file lock) and negotiate client-side model execution (`model.invoke`) and remote
workspace execution via `@earendil-works/pi-env` over `/env` (`env.tunnel`) via
`hello.commands.accepts`.

## Multi-client identity, concurrency, and long-term auth/control plane

- **Layered client configuration**: `~/.cloud-pi/client/client.yml` holds shared
  `common` settings (including the persistent `common.clientId` UUID) alongside
  `tui` and `electron` sections; optional `client.<type>.yml` files override
  matching YAML paths. All writes run under `.client.yml.lock` + atomic rename.
- **Two-tier identity**:
  - `clientId` (`common.clientId`): persistent owner identity shared across
    client types on the same machine so TUI and Electron can list and hand off
    their sessions.
  - `instanceId` (`${clientId}.${clientType}.${pid}`): per-process participant
    identifier passed in `hello`. TCP `remoteAddress:remotePort` is attached to
    the Chord connection principal purely for logging/debugging and never used as
    a durable identity key.
- **Per-conversation server isolation**: Server `AttachmentManager` tracks
  concurrent connections via per-conversation `ConversationSlot`s supporting
  `multi-writer` concurrency by default alongside `role: "reader"` observers
  and `whenBusy` (`steer` / `followUp` / `reject`). It persists Roam-aligned
  session metadata (`SessionDoc`: `workspaceId`, `location`, `capabilities`)
  alongside `ConversationBindingDoc` (`ownerClientId`, `ownerUserId`, `acl`,
  `epoch`, `lastInstanceId`) in SQLite (no JSON binding file), installs
  per-conversation virtual model providers (`cloud-pi-client:conv:<id>`) that
  stay invisible to other attachments, and routes `envFor(conversationId, cwd)`
  through `EndpointRegistry` to the client's authenticated `/env`
  `@earendil-works/pi-env` tunnel (or `server:local` `NodeExecutionEnv` for
  server-hosted sessions). Disconnecting a `reader` or UI client on a pure
  server-side run does not abort the Harness; disconnecting a client hosting
  the session's model or `pi-env` workspace fails in-flight client-bound work
  without silently falling back to `server:local`.
- **Long-term User Auth / ACL & distributed directory**: Future releases will
  introduce an authentication and ACL layer above `clientId`. Authenticated users
  will access all conversations associated with their `ownerUserId` or ACL
  grants (plus transition-era multi-`clientId` lookup) across multiple distributed
  `cloud-pi` server/SQLite nodes indexed by a centralized control-plane/directory
  database.
