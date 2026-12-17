# @cloud-pi/docs

基于 Rspress v2（`@rspress/core`）构建的 cloud-pi 静态双语文档站。

- **纯静态产物**：构建结果输出到 `apps/docs/dist`，包含静态 HTML、无服务端的本地全文搜索索引（按语言/版本隔离），以及面向 Agent 的 `llms.txt`、`llms-full.txt` 和每页 `.md` 镜像文件。
- **多语言**：英文（`docs/en/`，挂载在 `/`）为源文档，简体中文（`docs/zh-CN/`，挂载在 `/zh-CN/`）保持与英文一致的目录、`_nav.json` 与 `_meta.json` 结构。
- **面向 `cloud-pi://` 协议**：所有文档正文以标准 Markdown 编写，并启用 `llms: true`，便于后续为 Agent 内置文档搜索协议直接复用同一份语料。

## 本地开发命令

在仓库根目录执行：

```sh
npm run docs:dev       # 启动本地文档开发服务器
npm run docs:build     # 构建纯静态产物到 apps/docs/dist
npm run docs:preview   # 本地预览构建后的静态站点
npm run typecheck -w @cloud-pi/docs
```

## 后续启用多版本（`multiVersion`）

当前处于早期开发阶段，暂只维护单一主线目录（`docs/en/` 与 `docs/zh-CN/`）。发布首个里程碑版本（例如 `v0.1`）时：

1. 将 `docs/en` 与 `docs/zh-CN` 移入 `docs/v0.1/`。
2. 在 `rspress.config.ts` 开启 `multiVersion`：
   ```ts
   multiVersion: {
     default: "v0.1",
     versions: ["v0.1"],
   }
   ```
3. 后续发新版本时复制版本目录并在 `versions` 列表中补充对应版本号即可。

## Cloudflare Pages 部署配置

在 Cloudflare Pages 绑定本仓库，使用以下构建配置（无需 Workers 服务端运行时）：

- **Build command**：`npm run docs:build`
- **Build output directory**：`apps/docs/dist`
- **Environment variable**：`NODE_VERSION=24`
