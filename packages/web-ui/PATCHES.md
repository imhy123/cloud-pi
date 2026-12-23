# Port notes

Baseline: DeepSeek Harness `dsh-v0.2.3-alpha.4`,
commit `da0d9842537f4ce472691d53ad9467eaa5a0b0a8`.

## Retained

- `src/store/`: snapshot/selector contract adapted; the engine replaces
  zustand/immer with a dependency-free observable store that clones a plain
  state draft per update and preserves persistence semantics.
- `src/primitives/`: the DSH React primitives (controls, icons, markdown,
  settings form, code/terminal/read/diff/search blocks, overlays, JSON inspector)
  with import rewiring, provenance headers, and DSH brand art removed.
- `src/theme/styles/`: the `--dsw-*` design tokens and stylesheets verbatim,
  including Montserrat WOFF2 assets and their OFL notice.
- `src/adapter/`: new cloud-pi protocol layer: browser Chord transport with
  `/auth/ws-ticket`, observable session store, chat projector, brand/theme/i18n
  context, and persisted connection preferences.
- `src/components/`: adapted React views for the app shell, sidebar,
  conversation, composer, tool cards, connection screen, settings, and brand
  wordmark. These replace DSH Cordis slots/services with props and React context.

## Intentional deviations

- No `@deepseek-ai/*` or Cordis imports remain. Self imports of the primitives
  barrel use `@cloud-pi/web-ui/primitives`.
- `BrandWordmark` and the DSH fish logo are not ported. `CloudPiWordmark` keeps
  `cloud-pi` primary and renders an optional partner badge.
- `use-clipboard-copy` and browser timer types use DOM `number` timers.
- The DSH slot-driven `AppFrame`/`SidebarRoot` geometry and store engines are
  replaced by smaller React composition; the browser-safe column solver is
  retained in `src/components/columns.ts`.
- The heavily coupled DSH `ui-chat`, `ui-conversation`, `ui-tool`,
  `ui-input-trigger`, `ui-commands`, `ui-model-selection`, `ui-settings*` service
  graphs are not ported as services. Their user-facing surfaces are implemented
  as cloud-pi-native components over the retained primitives.
- DSH account, brand, telemetry, feedback, plugin market, Cordis internals,
  native addons, right-sidebar workbenches, approval, and user-question packages
  are excluded.

## Verification

`npm run typecheck -w @cloud-pi/web-ui`, `npm run test -w @cloud-pi/web-ui`, and
the `@cloud-pi/client-web` Vite build cover the retained UI and adapter.

## Session model selection

The browser switches an attached session’s model through `conversation.setModel` and updates the selection after confirmation.
