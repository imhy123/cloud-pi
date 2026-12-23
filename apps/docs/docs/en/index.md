---
pageType: home

hero:
  name: Cloud-Pi
  text: Cloud-core coding agent across every device
  tagline: Durable agent loop and transcript in the cloud; thin TUI, Electron, and Web clients locally.
  actions:
    - theme: brand
      text: Getting Started
      link: /guide/getting-started
    - theme: alt
      text: Architecture
      link: /guide/architecture

features:
  - title: Cloud-Durable Core
    details: The server runs the pi-durable Harness and SQLite persistence, keeping agent scheduling, tool wrappers, and conversation history durable across disconnects.
  - title: Local Models & Tools
    details: TUI and Electron clients keep provider credentials in ~/.cloud-pi/client/models.yml and run a local @earendil-works/pi-env daemon over the authenticated /env tunnel.
  - title: Multi-Client Continuity
    details: Shared clientId identity, SQLite SessionDoc metadata, and multi-writer / reader attachments let TUI and Electron collaborate and resume conversations across sessions.
  - title: Browser SPA & Electron Shell
    details: Share one React web UI across standalone static deployments, server-hosted /ui/, and the Electron app with URL direct-connect support.
  - title: Plain Node.js Runtime
    details: Built on pure Node.js >= 24 and TypeScript without required Bun dependencies, FFI, or native addons.
  - title: Zero-Fork Branding
    details: Co-brand partner names, logos, bundled skills, and auto-update feeds declaratively via BrandConfig while keeping cloud-pi core intact.
---
