// cloud-pi: new file. Server-owned attachment lease, binding persistence, and runtime/conversation methods.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Context } from "@earendil-works/chord/context";
import type { MutableModels } from "@earendil-works/pi-ai/models";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import type { ConversationView, Harness, Cursor } from "@earendil-works/pi-durable";
import {
	PROTOCOL_VERSION,
	type AbortReply,
	type AttachReply,
	type AttachRequest,
	type ConversationNextReply,
	type DetachReply,
	type HistoryReply,
	type ListSessionsReply,
	type ModelInfo,
	type NextRuntimeReply,
	type PushReply,
	type RuntimeReply,
	type ServerSettings,
	type SessionSummary,
	type SubmitReply,
} from "@cloud-pi/protocol";
import { createLogger, withLogContext, writeFileAtomicallySync } from "@cloud-pi/utils/node";
import { Attachment } from "./attachment.ts";
import { RemoteExecutionEnv } from "./remote-env.ts";
import { projectConversationEntries, projectConversationView } from "./view-projector.ts";

const log = createLogger("server.attachment");

interface ConversationBinding {
	clientId: string;
	epoch: number;
}

interface BindingFile {
	clientId?: string;
	epoch?: number;
	conversations?: Record<string, ConversationBinding>;
}

function extractSessionTitle(items: readonly unknown[] | undefined): string | undefined {
	if (!items) return undefined;
	for (const raw of items) {
		if (!raw || typeof raw !== "object") continue;
		const entry = raw as { kind?: unknown; model?: unknown };
		if (entry.kind !== "pi.user" || !Array.isArray(entry.model)) continue;
		const message = entry.model[0] as { content?: unknown } | undefined;
		let text = "";
		if (typeof message?.content === "string") {
			text = message.content;
		} else if (Array.isArray(message?.content)) {
			text = message.content
				.filter((part): part is { type: "text"; text: string } => !!part && typeof part === "object" && (part as { type?: unknown }).type === "text" && typeof (part as { text?: unknown }).text === "string")
				.map(part => part.text)
				.join(" ");
		}
		const singleLine = text.replace(/\s+/g, " ").trim();
		if (singleLine) {
			return singleLine.length <= 120 ? singleLine : `${singleLine.slice(0, 119)}…`;
		}
	}
	return undefined;
}

function extractEntryTimestamp(raw: unknown): number | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const entry = raw as { model?: unknown };
	if (!Array.isArray(entry.model) || !entry.model[0] || typeof entry.model[0] !== "object") return undefined;
	const timestamp = (entry.model[0] as { timestamp?: unknown }).timestamp;
	return typeof timestamp === "number" && Number.isSafeInteger(timestamp) && timestamp >= 0 ? timestamp : undefined;
}

export class AttachmentManager {
	#active: Attachment | undefined;
	#owner: string | undefined;
	#attaching = false;
	#drain: Promise<void> = Promise.resolve();
	readonly bindingPath: string;

	#harness: Harness;
	#models: MutableModels;
	#context: Context;
	#serverVersion: string;
	#serverModels: readonly ModelInfo[];
	#serverSettings: ServerSettings;
	#localEnvs = new Map<string, NodeExecutionEnv>();

	constructor(
		harness: Harness,
		models: MutableModels,
		agentDir: string,
		context: Context,
		serverInfo?: {
			serverVersion?: string;
			serverModels?: readonly ModelInfo[];
			serverSettings?: ServerSettings;
		},
	) {
		this.#harness = harness;
		this.#models = models;
		this.#context = context;
		this.#serverVersion = serverInfo?.serverVersion ?? "0.0.1";
		this.#serverModels = serverInfo?.serverModels ?? [];
		this.#serverSettings = serverInfo?.serverSettings ?? {};
		this.bindingPath = join(agentDir, "chord-binding.json");
	}

	get active(): Attachment | undefined {
		return this.#active;
	}

	envFor(cwd: string | undefined): ExecutionEnv {
		const attachment = this.#active;
		if (!attachment || attachment.closed) throw new Error("no client execution attachment is connected");
		if (!attachment.clientCommands.accepts.includes("env.invoke")) {
			const root = resolve(cwd ?? attachment.workspacePath);
			let env = this.#localEnvs.get(root);
			if (!env) {
				env = new NodeExecutionEnv({ cwd: root });
				this.#localEnvs.set(root, env);
			}
			return env;
		}
		return new RemoteExecutionEnv(attachment, cwd ?? attachment.workspacePath);
	}

	async attach(request: AttachRequest, owner = "local"): Promise<AttachReply> {
		if (this.#attaching) throw new Error("client attachment is starting");
		this.#attaching = true;
		try {
			return await this.#attach(request, owner);
		} finally {
			this.#attaching = false;
		}
	}

	async #attach(request: AttachRequest, owner: string): Promise<AttachReply> {
		await this.#drain;
		const hello = request.payload;
		if (this.#active && !this.#active.closed && this.#owner !== owner) {
			throw new Error("another connection owns this conversation");
		}
		if (this.#active && !this.#active.closed && this.#active.clientId !== hello.clientId) {
			throw new Error("another client owns this conversation");
		}
		if (this.#active && !this.#active.closed) {
			this.#active.close("attachment replaced by a new epoch");
			this.#active = undefined;
		}
		const stored = this.#readBinding();
		const targetSession = hello.session;
		if (!targetSession) {
			if (stored.clientId && stored.clientId !== hello.clientId) {
				throw new Error("this conversation is bound to another client identity");
			}
		} else if (targetSession.mode === "resume") {
			const targetId = targetSession.conversationId?.trim();
			const ownerBinding = targetId ? stored.conversations?.[targetId] : undefined;
			if (ownerBinding && ownerBinding.clientId !== hello.clientId) {
				throw new Error("this conversation is bound to another client identity");
			}
		}
		const epoch = Math.max(stored.epoch ?? 0, 0) + 1;
		const acceptsLocalModels = hello.commands.accepts.includes("model.invoke");
		const clientHasActiveModel = hello.models.some(
			model => model.provider === hello.activeModel.provider && model.id === hello.activeModel.id,
		);
		const hasServerModel = Boolean(this.#models.getModel(hello.activeModel.provider, hello.activeModel.id));
		if (!acceptsLocalModels) {
			if (!hasServerModel) {
				throw new Error(`server model not found: ${hello.activeModel.provider}/${hello.activeModel.id}`);
			}
		} else if (!clientHasActiveModel && hasServerModel) {
			// Electron/TUI client selected a server-hosted model explicitly.
		} else if (!hello.modelApis.includes(hello.activeModel.api)) {
			throw new Error(`unsupported model API: ${hello.activeModel.api}`);
		}
		const attachment = new Attachment(
			this.#harness,
			this.#context,
			{
				clientId: hello.clientId,
				clientType: hello.clientType,
				displayCapabilities: hello.displayCapabilities,
				clientCommands: hello.commands,
				clientTools: hello.tools,
				clientModels: hello.models,
				workspacePath: hello.workspace.path,
				descriptor: hello.activeModel,
				epoch,
				helloRequestId: request.requestId,
				...(hello.session ? { session: hello.session } : {}),
				serverVersion: this.#serverVersion,
				serverModels: this.#serverModels,
				serverSettings: this.#serverSettings,
			},
			this.#models,
		);
		this.#active = attachment;
		this.#owner = owner;
		try {
			const reply = await attachment.open();
			const conversationId = reply.payload.conversationId;
			const conversations: Record<string, ConversationBinding> = {
				...(stored.conversations ?? {}),
				[conversationId]: { clientId: hello.clientId, epoch },
			};
			const nextBinding: BindingFile = {
				clientId: targetSession ? (stored.clientId ?? hello.clientId) : hello.clientId,
				epoch,
				conversations,
			};
			writeFileAtomicallySync(this.bindingPath, JSON.stringify(nextBinding));
			log.info("client attached", {
				attachmentId: reply.payload.attachmentId,
				conversationId,
				clientId: hello.clientId,
				clientType: hello.clientType,
				epoch,
			});
			return reply;
		} catch (error) {
			log.warn("client attach failed", { clientId: hello.clientId, epoch, error });
			attachment.close("attachment setup failed");
			this.#active = undefined;
			throw error;
		}
	}

	next(attachmentId: string, epoch: number, maxWaitMs: number, maxOperations: number, owner = "local"): Promise<NextRuntimeReply> {
		const attachment = this.#require(attachmentId, epoch, owner);
		return attachment.next(maxWaitMs, maxOperations).then(result => ({
			version: PROTOCOL_VERSION,
			attachmentId,
			epoch,
			commands: result.commands,
		}));
	}

	push(attachmentId: string, epoch: number, replies: readonly RuntimeReply[], owner = "local"): PushReply {
		const attachment = this.#require(attachmentId, epoch, owner);
		return { accepted: attachment.push(replies) };
	}

	detach(attachmentId: string, epoch: number, reason: string, owner = "local"): DetachReply {
		const attachment = this.#require(attachmentId, epoch, owner);
		log.info("client detached", {
			attachmentId,
			...(attachment.conversation ? { conversationId: String(attachment.conversation.id) } : {}),
			epoch,
			reason,
		});
		attachment.close(reason);
		if (this.#active === attachment) this.#active = undefined;
		return { detached: true };
	}

	async submit(attachmentId: string, epoch: number, requestId: string, text: string, owner = "local"): Promise<SubmitReply> {
		const attachment = this.#require(attachmentId, epoch, owner);
		const ctx = {
			attachmentId,
			...(attachment.conversation ? { conversationId: String(attachment.conversation.id) } : {}),
		};
		return withLogContext(ctx, async () => {
			log.info("prompt submitted", { requestId, textLength: text.length });
			const result = await attachment.submit(text, requestId);
			return { submissionId: result.id, accepted: true, revision: result.revision };
		});
	}

	async abort(attachmentId: string, epoch: number, owner = "local"): Promise<AbortReply> {
		const attachment = this.#require(attachmentId, epoch, owner);
		const ctx = {
			attachmentId,
			...(attachment.conversation ? { conversationId: String(attachment.conversation.id) } : {}),
		};
		return withLogContext(ctx, async () => {
			log.info("generation abort requested", { epoch });
			return { aborted: await attachment.abort() };
		});
	}

	async conversationNext(
		attachmentId: string,
		epoch: number,
		afterRevision: number,
		maxWaitMs: number,
		owner = "local",
	): Promise<ConversationNextReply> {
		const attachment = this.#require(attachmentId, epoch, owner);
		const result = await attachment.waitForState(afterRevision, maxWaitMs);
		let view: ConversationView | undefined = result.view;
		if (!view && attachment.conversation) {
			const page = await attachment.conversation.entries({ order: "ascending" }, 200, undefined, this.#context);
			view = {
				conversation: { id: attachment.conversation.id } as ConversationView["conversation"],
				entries: page.items,
				docs: {},
			};
		}
		const projected = view ? projectConversationView(JSON.parse(JSON.stringify(view))) : { entries: [], live: [] };
		return {
			version: PROTOCOL_VERSION,
			kind: "reply",
			command: "conversation.next",
			requestId: randomUUID(),
			sender: "server",
			final: !result.pending,
			payload: {
				attachmentId,
				epoch,
				revision: result.revision,
				entries: projected.entries,
				live: projected.live,
				pending: result.pending,
			},
		};
	}

	async listSessions(limit = 50, cursor: string | null = null, clientId?: string): Promise<ListSessionsReply> {
		const bounded = Math.min(Math.max(1, Math.floor(limit)), 100);
		const parsed = cursor ? JSON.parse(cursor) as Cursor : undefined;
		const binding = clientId ? this.#readBinding() : undefined;
		const page = await this.#harness.commit(
			tx => tx.scanConversations({ order: "descending" }, bounded, parsed),
			this.#context,
		);
		const sessions: SessionSummary[] = [];
		for (const record of page.items) {
			if (record.owner) continue;
			const id = String(record.id);
			if (clientId && binding) {
				const ownerId = binding.conversations?.[id]?.clientId;
				if (ownerId !== clientId) continue;
			}
			const conv = await this.#harness.conversation(record.id, this.#context);
			if (!conv) continue;
			const agent = await conv.agent(this.#context).catch(() => undefined);
			const firstPage = await conv.entries({ order: "ascending" }, 20, undefined, this.#context).catch(() => undefined);
			const lastPage = await conv.entries({ order: "descending" }, 1, undefined, this.#context).catch(() => undefined);
			const title = extractSessionTitle(firstPage?.items);
			const updatedAt = extractEntryTimestamp(lastPage?.items?.[0]);
			sessions.push({
				id,
				...(agent?.cwd ? { cwd: agent.cwd } : {}),
				...(title ? { title } : {}),
				...(updatedAt !== undefined ? { updatedAt } : {}),
				active: Boolean(this.#active && !this.#active.closed && this.#active.conversation?.id === record.id),
			});
		}
		return {
			version: PROTOCOL_VERSION,
			kind: "reply",
			command: "conversation.list",
			requestId: randomUUID(),
			sender: "server",
			final: page.next === null || page.next === undefined,
			payload: {
				sessions,
				cursor: page.next ? JSON.stringify(page.next) : null,
			},
		};
	}

	async history(attachmentId: string, epoch: number, cursor: string | null, owner = "local"): Promise<HistoryReply> {
		const attachment = this.#require(attachmentId, epoch, owner);
		if (!attachment.conversation) throw new Error("conversation is not ready");
		const parsed = cursor ? JSON.parse(cursor) as Cursor : undefined;
		const page = await attachment.conversation.entries({ order: "ascending" }, 100, parsed, this.#context);
		return {
			version: PROTOCOL_VERSION,
			kind: "reply",
			command: "conversation.history",
			requestId: randomUUID(),
			sender: "server",
			final: page.next === null || page.next === undefined,
			payload: {
				entries: projectConversationEntries(JSON.parse(JSON.stringify(page.items))),
				cursor: page.next ? JSON.stringify(page.next) : null,
			},
		};
	}

	disconnect(owner: string): void {
		if (this.#owner !== owner) return;
		const active = this.#active;
		if (active) {
			log.info("client disconnected", {
				attachmentId: active.id,
				...(active.conversation ? { conversationId: String(active.conversation.id) } : {}),
				owner,
			});
		}
		active?.close("client disconnected");
		this.#active = undefined;
		this.#owner = undefined;
		// Stop the durable run as well; never retry a lost execution lease.
		this.#drain = active?.abort().then(() => {}, () => {}) ?? Promise.resolve();
	}

	close(): void {
		this.#active?.close("server closed");
		this.#active = undefined;
		for (const env of this.#localEnvs.values()) void env.cleanup(this.#context).catch(() => {});
		this.#localEnvs.clear();
	}

	#require(attachmentId: string, epoch: number, owner = "local"): Attachment {
		const attachment = this.#active;
		if (!attachment || attachment.closed) throw new Error("client execution attachment is not connected");
		if (this.#owner !== owner) throw new Error("foreign connection");
		if (attachment.id !== attachmentId || attachment.epoch !== epoch) {
			throw new Error("stale or foreign attachment epoch");
		}
		return attachment;
	}

	#readBinding(): BindingFile {
		let text: string;
		try {
			text = readFileSync(this.bindingPath, "utf8");
		} catch (error) {
			if (error instanceof Error && "code" in error && error.code === "ENOENT") return {};
			throw error;
		}
		const parsed = JSON.parse(text) as BindingFile;
		if (!parsed || typeof parsed.clientId !== "string" || !parsed.clientId
			|| !Number.isSafeInteger(parsed.epoch) || parsed.epoch! < 1) {
			throw new Error("Invalid persisted client binding; inspect it before changing ownership");
		}
		return parsed;
	}
}
