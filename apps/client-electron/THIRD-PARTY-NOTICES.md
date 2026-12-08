# Third-party notices

This package adapts the Electron shell from [DeepSeek Harness (`dsh`)](https://github.com/deepseek-ai/deepseek-harness).

- Baseline: `dsh-v0.2.3-alpha.4`, commit `da0d9842537f4ce472691d53ad9467eaa5a0b0a8`
- Upstream: `apps/desktop`
- License: MIT; copyright (c) 2026 DeepSeek. The full notice is preserved in
  [LICENSE](./LICENSE).

Runtime dependencies keep their own licenses: Electron (MIT), electron-updater
(MIT), electron-builder (MIT), semver (ISC), and `@cloud-pi/common`/`@cloud-pi/utils`
(cloud-pi MIT). Cordis, DeepSeek host/account/telemetry subsystems, native
addons, LibreOfficeKit, CUA helpers, and DSH logos/assets are not ported.

Adaptations are recorded in [PATCHES.md](./PATCHES.md) and the source headers.
