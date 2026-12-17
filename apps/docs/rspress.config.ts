import { defineConfig } from "@rspress/core";

export default defineConfig({
  root: "docs",
  outDir: "dist",
  title: "Cloud-Pi",
  description: "A team- and device-shared coding agent whose core runs in the cloud.",
  lang: "en",
  locales: [
    {
      lang: "en",
      label: "English",
      title: "Cloud-Pi",
      description: "A team- and device-shared coding agent whose core runs in the cloud.",
    },
    {
      lang: "zh-CN",
      label: "中文(简体)",
      title: "Cloud-Pi",
      description: "核心运行在云端、支持多端与团队协作的编码 Agent。",
    },
  ],
  i18nSource(source) {
    for (const translations of Object.values(source)) {
      if (!translations["zh-CN"] && translations.zh) {
        translations["zh-CN"] = translations.zh;
      }
    }
    return source;
  },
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
