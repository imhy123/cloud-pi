# @cloud-pi/docs

Static bilingual documentation site for cloud-pi built with Rspress v2 (`@rspress/core`).

- **Static output**: Builds pure static HTML, client-side FlexSearch indexes (per language and version), and AI-friendly `llms.txt` / `llms-full.txt` / `.md` twins to `apps/docs/dist`.
- **Languages**: English (`docs/en/`, served at `/`) is the source of truth; Simplified Chinese (`docs/zh-CN/`, served at `/zh-CN/`) mirrors the same layout, `_nav.json`, and `_meta.json` structure.
- **Agent integration (`cloud-pi://` ready)**: Documents are authored as standard Markdown files under `docs/{en,zh-CN}/` and built with `llms: true` so both static websites and future internal agent document protocols can index them directly.

## Local commands

From the repository root:

```sh
npm run docs:dev       # Start local Rspress dev server
npm run docs:build     # Build static site into apps/docs/dist
npm run docs:preview   # Preview built static output
npm run typecheck -w @cloud-pi/docs
```

## Enabling versioning (`multiVersion`) later

Currently the site publishes a single live branch (`docs/en/` and `docs/zh-CN/`). When cutting the first versioned milestone (e.g. `v0.1`):

1. Move `docs/en` and `docs/zh-CN` under `docs/v0.1/`.
2. Enable `multiVersion` in `rspress.config.ts`:
   ```ts
   multiVersion: {
     default: "v0.1",
     versions: ["v0.1"],
   }
   ```
3. Copy `docs/v0.1` when adding subsequent versions (`v0.2`, etc.) and prepend the new version to `versions`.

## Cloudflare Pages deployment

Configure the Cloudflare Pages project against this repository with:

- **Build command**: `npm run docs:build`
- **Build output directory**: `apps/docs/dist`
- **Environment variable**: `NODE_VERSION=24`
