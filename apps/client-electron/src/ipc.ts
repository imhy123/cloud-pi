// cloud-pi-client-electron: adapted copy of deepseek-harness apps/desktop/src/ipc.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Keeps strict sender validation behind the cloud-pi IPC channels.
// See PATCHES.md.
import { APP_ORIGIN } from "./constants.ts";

export interface IpcSender {
	readonly url: string;
	readonly isMainFrame: boolean;
}

/** The only renderer trusted with privileged desktop IPC: the main frame at cloud-pi://app/. */
export function isTrustedSender(sender: IpcSender | undefined | null): boolean {
	if (!sender || !sender.isMainFrame) return false;
	try {
		const url = new URL(sender.url);
		return `${url.protocol}//${url.host}` === APP_ORIGIN;
	} catch {
		return false;
	}
}

export function assertTrustedSender(sender: IpcSender | undefined | null): void {
	if (!isTrustedSender(sender)) throw new Error("Rejected desktop IPC from an untrusted renderer");
}

export const IPC = {
	serverConfigGet: "cloud-pi:server-config:get",
	serverConfigSet: "cloud-pi:server-config:set",
	themeGet: "cloud-pi:theme:get",
	themeSet: "cloud-pi:theme:set",
	themeSystem: "cloud-pi:theme:system",
	fullscreenGet: "cloud-pi:fullscreen:get",
	fullscreenChange: "cloud-pi:fullscreen:change",
	directoryPick: "cloud-pi:directory-pick",
	fileOpen: "cloud-pi:file-open",
	updateCheck: "cloud-pi:update-check",
	updateInstall: "cloud-pi:update-install",
	runtimeStatus: "cloud-pi:runtime:status",
	runtimeConnect: "cloud-pi:runtime:connect",
	runtimeDisconnect: "cloud-pi:runtime:disconnect",
	runtimeSubmit: "cloud-pi:runtime:submit",
	runtimeAbort: "cloud-pi:runtime:abort",
	runtimeListSessions: "cloud-pi:runtime:list-sessions",
	runtimeNewSession: "cloud-pi:runtime:new-session",
	runtimeResumeSession: "cloud-pi:runtime:resume-session",
	runtimeSelectModel: "cloud-pi:runtime:select-model",
	runtimeStateChange: "cloud-pi:runtime:state-change",
} as const;
