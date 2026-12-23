---
pageType: home

hero:
  name: Cloud-Pi
  text: 核心在云端、多端协同的编码 Agent
  tagline: pi-durable 内核与持久化记录运行在云端，TUI、Electron 与 Web 瘦客户端随处接入并无缝交接。
  actions:
    - theme: brand
      text: 快速开始
      link: /zh-CN/guide/getting-started
    - theme: alt
      text: 架构设计
      link: /zh-CN/guide/architecture

features:
  - title: 云端持久化内核
    details: 服务端托管 pi-durable Harness 与 SQLite 持久化状态，断线、重启后仍可恢复对话上下文、工具调度与租约状态。
  - title: 客户端本地模型与工具
    details: TUI 与 Electron 客户端将凭据保留在 ~/.cloud-pi/client/models.yml，并通过鉴权的 /env 隧道运行本地 @earendil-works/pi-env 守护进程。
  - title: 多客户端无缝接续
    details: 通过 clientId + instanceId 双层身份、SQLite SessionDoc 与 multi-writer / reader 连接，TUI 和 Electron 可协同并跨端恢复对话。
  - title: Web SPA 与 Electron 桌面壳
    details: 同一套 React Web UI 同时服务静态独立部署、服务端 /ui/ 托管以及 Electron 桌面壳，并支持 URL 参数跳过配置直连。
  - title: 纯 Node.js 运行时
    details: 基于纯 Node.js >= 24 与纯 TypeScript 实现，不引入强制 Bun 运行时、FFI 或原生扩展依赖。
  - title: 零分叉品牌定制
    details: 通过声明式 BrandConfig 叠加合作方名称、图标、主题、预置能力与自动更新源，无需分叉主仓库即可定制分发。
---
