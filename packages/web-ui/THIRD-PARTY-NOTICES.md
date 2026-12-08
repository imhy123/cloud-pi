# Third-party notices

This package ports or adapts the React web UI and Electron shell from
[DeepSeek Harness (`dsh`)](https://github.com/deepseek-ai/deepseek-harness).

- Baseline: `dsh-v0.2.3-alpha.4`, commit `da0d9842537f4ce472691d53ad9467eaa5a0b0a8`
- Upstream paths: `packages/client/*`, `apps/web`, `apps/desktop`
- License: MIT; copyright (c) 2026 DeepSeek. The full notice is preserved in
  [LICENSE](./LICENSE).

Runtime dependencies retain their own licenses: React/React DOM (MIT),
KaTeX (MIT), Shiki and `@shikijs/langs` (MIT), micromark/mdast packages (MIT),
`diff` (BSD-3-Clause), `anser` (MIT), `clsx` (MIT), `simple-icons` (CC0-1.0),
Electron (MIT), `electron-updater`/`electron-builder` (MIT), and
`@earendil-works/chord` (MIT).

Cordis, DeepSeek account/brand/telemetry packages, Cordis plugin markets,
native addons, LibreOfficeKit, CUA helpers, and DSH proprietary logos/assets
are not ported. Cloud-pi branding replaces the DSH wordmark and welcome art.

Adaptations are recorded in [PATCHES.md](./PATCHES.md) and the source headers.
