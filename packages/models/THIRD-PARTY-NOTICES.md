# Third-party notices

`@cloud-pi/models` ports configuration logic from
[oh-my-pi](https://github.com/can1357/oh-my-pi)
`packages/coding-agent/src/config` (MIT), baseline `v18.18.7`.
Copyright (c) 2025 Mario Zechner, 2025-2026 Can Bölük, 2026 Stencil Labs, Inc.
See `LICENSE`.

Runtime dependencies:

- `@cloud-pi/utils` — original cloud-pi utilities (MIT), using the Node-only entry.

- `@cloud-pi/catalog` — cloud-pi catalog port (MIT), itself derived from oh-my-pi.
- `yaml` — YAML parser (ISC).
- `jsonc-parser` — JSONC parser (MIT).

Development workspace dependencies:

- `@oh-my-pi/pi-utils` and `@oh-my-pi/omptype` — vendored oh-my-pi utilities
  (MIT), bundled into the models distribution.
