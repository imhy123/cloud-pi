import { defineConfig } from "@rspress/core";

export default defineConfig({
  root: "docs",
  outDir: "dist",
  title: "cloud-pi",
  description: "A team- and device-shared coding agent whose core runs in the cloud.",
  lang: "en",
  locales: [
    {
      lang: "en",
      label: "English",
      title: "cloud-pi",
      description: "A team- and device-shared coding agent whose core runs in the cloud.",
    },
    {
      lang: "zh",
      label: "简体中文",
      title: "cloud-pi",
      description: "核心运行在云端、支持多端与团队协作的编码 Agent。",
    },
  ],
  search: {
    mode: "local",
    versioned: true,
    codeBlocks: true,
  },
  llms: true,
  themeConfig: {
    socialLinks: [
      {
        icon: "github",
        mode: "link",
        content: "https://github.com/imhy123/cloud-pi",
      },
    ],
    footer: {
      message: "Released under the MIT License.",
    },
    llmsUI: true,
  },
});
