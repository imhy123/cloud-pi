// cloud-pi-web-ui: new file. React i18n bridge over @cloud-pi/common (defineMessages + createLanguage).
// See PATCHES.md.
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { composeTranslations, createLanguage, defineMessages, resolveLocale, type MessagesOf } from "@cloud-pi/common";
import type { UiLanguage } from "./config-store.ts";

export const webUiMessages = defineMessages("web-ui", {
	"en": {
		"app.name": "cloud-pi",
		"connection.title": "Connect to a cloud-pi server",
		"connection.subtitle": "Enter the server address and access token to attach your session.",
		"connection.server": "Server URL",
		"connection.host": "Host",
		"connection.port": "Port",
		"connection.token": "Access token",
		"connection.workspace": "Workspace path",
		"connection.model": "Model",
		"connection.rememberToken": "Remember token in this browser",
		"connection.connect": "Connect",
		"connection.connecting": "Connecting…",
		"connection.disconnect": "Disconnect",
		"connection.noModels": "No chat model is configured on the server.",
		"sidebar.sessions": "Sessions",
		"sidebar.new": "New chat",
		"sidebar.settings": "Settings",
		"sidebar.empty": "No sessions yet",
		"conversation.empty.title": "Start a conversation",
		"conversation.empty.body": "Ask cloud-pi to inspect, edit, or run something in this workspace.",
		"conversation.placeholder": "Message cloud-pi…",
		"conversation.send": "Send",
		"conversation.stop": "Stop",
		"conversation.thinking": "Thinking",
		"conversation.tool": "Tool",
		"conversation.running": "Running…",
		"conversation.error": "Error",
		"conversation.reconnecting": "Connection lost. Reconnecting…",
		"conversation.loading": "Loading history…",
		"settings.title": "Settings",
		"settings.language": "Language",
		"settings.theme": "Theme",
		"theme.light": "Light",
		"theme.dark": "Dark",
		"theme.system": "System",
		"settings.model": "Model",
		"settings.close": "Close",
		"model.current": "Current model",
		"status.idle": "Idle",
		"status.running": "Running",
		"status.pending": "Waiting for the server…",
		"markdown.copy": "Copy",
		"markdown.copied": "Copied",
		"markdown.footnotes": "Footnotes",
		"command.new": "Start a new chat",
		"command.model": "Switch model",
		"command.settings": "Open settings",
		"command.help": "Show commands",
		"command.helpBody": "/new starts a new chat, /model opens the model picker, /settings opens settings.",
		"brand.partner": "for",
	},
	"zh-CN": {
		"app.name": "cloud-pi",
		"connection.title": "连接到 cloud-pi 服务端",
		"connection.subtitle": "输入服务端地址与访问令牌以连接会话。",
		"connection.server": "服务端 URL",
		"connection.host": "主机 / 域名",
		"connection.port": "端口",
		"connection.token": "访问令牌",
		"connection.workspace": "工作区路径",
		"connection.model": "模型",
		"connection.rememberToken": "在当前浏览器记住令牌",
		"connection.connect": "连接",
		"connection.connecting": "连接中…",
		"connection.disconnect": "断开",
		"connection.noModels": "服务端未配置可用的聊天模型。",
		"sidebar.sessions": "会话",
		"sidebar.new": "新建会话",
		"sidebar.settings": "设置",
		"sidebar.empty": "还没有会话",
		"conversation.empty.title": "开始对话",
		"conversation.empty.body": "让 cloud-pi 查看、修改或运行这个工作区里的内容。",
		"conversation.placeholder": "给 cloud-pi 发消息…",
		"conversation.send": "发送",
		"conversation.stop": "停止",
		"conversation.thinking": "思考",
		"conversation.tool": "工具",
		"conversation.running": "运行中…",
		"conversation.error": "错误",
		"conversation.reconnecting": "连接已断开，正在重连…",
		"conversation.loading": "正在加载历史…",
		"settings.title": "设置",
		"settings.language": "语言",
		"settings.theme": "主题",
		"theme.light": "浅色",
		"theme.dark": "深色",
		"theme.system": "跟随系统",
		"settings.model": "模型",
		"settings.close": "关闭",
		"model.current": "当前模型",
		"status.idle": "空闲",
		"status.running": "运行中",
		"status.pending": "等待服务端…",
		"markdown.copy": "复制",
		"markdown.copied": "已复制",
		"markdown.footnotes": "脚注",
		"command.new": "新建会话",
		"command.model": "切换模型",
		"command.settings": "打开设置",
		"command.help": "显示命令",
		"command.helpBody": "/new 新建会话，/model 打开模型选择，/settings 打开设置。",
		"brand.partner": "为",
	},
});

export type WebUiMessageKey = keyof MessagesOf<typeof webUiMessages>;
export type Translate = (key: WebUiMessageKey, params?: Readonly<Record<string, string | number>>) => string;

const offered = webUiMessages.translations.map(translation => translation.locale);
const translations = composeTranslations(webUiMessages.translations);

function formatTemplate(template: string, params?: Readonly<Record<string, string | number>>): string {
	if (!params) return template;
	return template.replace(/\{(\w+)\}/g, (match, name: string) => String(params[name] ?? match));
}

export function translate(language: UiLanguage, key: WebUiMessageKey, params?: Readonly<Record<string, string | number>>): string {
	const resolved = resolveLocale(language, [], offered);
	const lang = createLanguage(resolved, translations, () => {});
	const t = webUiMessages.in(lang);
	return formatTemplate(t(key), params);
}

const I18nContext = createContext<{ language: UiLanguage; t: Translate }>({
	language: "en",
	t: (key, params) => translate("en", key, params),
});

export function I18nProvider({ language, children }: { readonly language: UiLanguage; readonly children: ReactNode }) {
	const value = useMemo(() => {
		const resolved = resolveLocale(language, [], offered);
		const lang = createLanguage(resolved, translations, () => {});
		const lookup = webUiMessages.in(lang);
		const t: Translate = (key, params) => formatTemplate(lookup(key), params);
		return { language, t };
	}, [language]);
	return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
	return useContext(I18nContext);
}
