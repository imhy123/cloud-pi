// cloud-pi: new file. Server-owned attachment lease, binding persistence, and runtime/conversation methods.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "@earendil-works/chord/context";
import type { MutableModels } from "@earendil-works/pi-ai/models";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import type { ConversationView, Harness, Cursor } from "@earendil-works/pi-durable";
import {
	PROTOCOL_VERSION,
	type AbortReply,
	type AttachReply,
	type AttachRequest,
	type ConversationNextReply,
	type DetachReply,
	type HistoryReply,
	type ModelInfo,
	type NextRuntimeReply,
	type PushReply,
	type RuntimeReply,
	type ServerSettings,
	type SubmitReply,
} from "@cloud-pi/protocol";
import { writeFileAtomicallySync } from "@cloud-pi/utils/node";
import { Attachment } from "./attachment.ts";
import { RemoteExecutionEnv } from "./remote-env.ts";
import { projectConversationEntries, projectConversationView } from "./view-projector.ts";

interface BindingFile {
	clientId?: string;
	epoch?: number;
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
		if (stored.clientId && stored.clientId !== hello.clientId) {
			throw new Error("this conversation is bound to another client identity");
		}
		const epoch = Math.max(stored.epoch ?? 0, 0) + 1;
		if (!hello.modelApis.includes(hello.activeModel.api)) {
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
			writeFileAtomicallySync(this.bindingPath, JSON.stringify({ clientId: hello.clientId, epoch }));
			return reply;
		} catch (error) {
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
		attachment.close(reason);
		if (this.#active === attachment) this.#active = undefined;
		return { detached: true };
	}

	async submit(attachmentId: string, epoch: number, requestId: string, text: string, owner = "local"): Promise<SubmitReply> {
		const attachment = this.#require(attachmentId, epoch, owner);
		const result = await attachment.submit(text, requestId);
		return { submissionId: result.id, accepted: true, revision: result.revision };
	}

	async abort(attachmentId: string, epoch: number, owner = "local"): Promise<AbortReply> {
		const attachment = this.#require(attachmentId, epoch, owner);
		return { aborted: await attachment.abort() };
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
		active?.close("client disconnected");
		this.#active = undefined;
		this.#owner = undefined;
		// Stop the durable run as well; never retry a lost execution lease.
		this.#drain = active?.abort().then(() => {}, () => {}) ?? Promise.resolve();
	}

	close(): void {
		this.#active?.close("server closed");
		this.#active = undefined;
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
