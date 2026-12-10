// cloud-pi client-tui: new file. TerminalFrameProvider separating committed scrollback history from the live viewport.
import {
  Container,
  Text,
  theme,
  type Component,
  type HistoryBatch,
  type TerminalFramePlan,
  type TerminalFrameProvider,
  type ViewportSize,
} from "@cloud-pi/tui";
import type { ChatState } from "../chat/controller.ts";
import {
  createProjectedTranscriptBlock,
  projectTranscriptItems,
  renderBlocksWithSeparators,
  separatorRows,
  type ProjectedTranscriptItem,
  type RowsAbove,
  type TranscriptBlock,
} from "./transcript-blocks.ts";

// Options for constructing ChatFrameProvider.
export interface ChatFrameProviderOptions {
  readonly welcome: Component & { stopIntro?: () => void };
  readonly footer: Container;
  readonly formatTool: (text: string) => string;
  readonly formatPending: () => string;
  readonly formatError: (error: string, errorCode?: "retrySamePrompt") => string;
}

// Pending unacknowledged history batch tracked until TUI calls acknowledgeHistory(id).
interface PendingBatch {
  readonly batch: HistoryBatch;
  readonly nextCommittedCount: number;
  readonly nextWelcomeCommitted: boolean;
  readonly nextHistoryAbove: RowsAbove;
}

// Implements @cloud-pi/tui's TerminalFrameProvider:
// - Committed chat entries retire once into native terminal scrollback and are never rebuilt per live token.
// - Live streaming output, pending indicator, errors, and local notices live in a dedicated mutable viewport container.
export class ChatFrameProvider implements TerminalFrameProvider {
  readonly #welcome: Component & { stopIntro?: () => void };
  readonly #footer: Container;
  readonly #formatTool: (text: string) => string;
  readonly #formatPending: () => string;
  readonly #formatError: (error: string, errorCode?: "retrySamePrompt") => string;

  // Committed transcript blocks indexed by stable entry id.
  #committedBlocks: TranscriptBlock[] = [];
  #committedById = new Map<string, TranscriptBlock>();
  #clearedIds = new Set<string>();

  // History retirement handshake state.
  #welcomeCommitted = false;
  #committedCount = 0;
  #historyAbove: RowsAbove = undefined;
  #nextBatchId = 1;
  #pendingBatch: PendingBatch | undefined;
  #replayPending = false;

  // Independent mutable live region rendered above the footer.
  #liveBlocks: TranscriptBlock[] = [];
  #liveStatusLines: { readonly component: Component; readonly compact: boolean }[] = [];
  #localNotices: { readonly component: Component; readonly compact: boolean }[] = [];
  #expanded = false;

  constructor(options: ChatFrameProviderOptions) {
    this.#welcome = options.welcome;
    this.#footer = options.footer;
    this.#formatTool = options.formatTool;
    this.#formatPending = options.formatPending;
    this.#formatError = options.formatError;
  }

  // Update committed history blocks and the independent live region from a ChatController snapshot.
  applyChatState(state: Pick<ChatState, "entries" | "pending" | "error" | "errorCode">): void {
    const projected = projectTranscriptItems(state.entries, state.pending);
    const liveItems: ProjectedTranscriptItem[] = [];
    let retiring = true;

    for (const item of projected) {
      if (retiring && item.finalized) {
        if (!this.#clearedIds.has(item.id) && !this.#committedById.has(item.id)) {
          const block = createProjectedTranscriptBlock(item, this.#formatTool, { expanded: this.#expanded });
          this.#committedBlocks.push(block);
          this.#committedById.set(item.id, block);
        }
        continue;
      }
      retiring = false;
      if (!this.#clearedIds.has(item.id) && !this.#committedById.has(item.id)) {
        liveItems.push(item);
      }
    }

    // Rebuild only the small live region; committed history blocks stay untouched.
    this.#liveBlocks = liveItems.map(item =>
      createProjectedTranscriptBlock(item, this.#formatTool, { expanded: this.#expanded }),
    );
    this.#liveStatusLines = [];
    if (state.pending) {
      const pending = new Text(this.#formatPending(), 1, 0);
      pending.setStyleFn(value => theme.fg("muted", value));
      this.#liveStatusLines.push({ component: pending, compact: false });
    }
    if (state.error) {
      const err = new Text(this.#formatError(state.error, state.errorCode), 1, 0);
      err.setStyleFn(value => theme.fg("error", value));
      this.#liveStatusLines.push({ component: err, compact: false });
    }
    // Any server-driven chat update supersedes transient pre-submit local notices.
    if (liveItems.length > 0 || state.pending || state.error) {
      this.#localNotices = [];
    }
  }

  // Append a transient local-only notice (e.g. "no model", "not connected", optimistic pending) to the live region.
  setLocalNotice(text: string, tone: "muted" | "error" = "muted"): void {
    const notice = new Text(text, 1, 0);
    notice.setStyleFn(value => theme.fg(tone, value));
    this.#localNotices = [{ component: notice, compact: false }];
  }

  // Record all currently visible committed entry IDs as cleared locally and prepare a clean replay.
  // Live entries are never added to clearedIds so streaming remains visible.
  clearCommitted(): void {
    for (const block of this.#committedBlocks) {
      this.#clearedIds.add(block.id);
    }
    this.#committedBlocks = [];
    this.#committedById.clear();
    this.#localNotices = [];
    this.#committedCount = 0;
    this.#historyAbove = undefined;
    this.#pendingBatch = undefined;
    this.#replayPending = true;
  }

  // Read whether collapsible thinking and tool output blocks are currently expanded.
  get expanded(): boolean {
    return this.#expanded;
  }

  // Toggle expanded/collapsed state for thinking and tool output blocks and replay history.
  toggleExpanded(): boolean {
    this.#expanded = !this.#expanded;
    for (const block of this.#committedBlocks) block.refreshTheme(this.#formatTool, this.#expanded);
    for (const block of this.#liveBlocks) block.refreshTheme(this.#formatTool, this.#expanded);
    this.beginHistoryReplay();
    return this.#expanded;
  }

  // Refresh theme styling on all retained blocks and schedule a history replay.
  invalidateTheme(): void {
    this.#welcome.invalidate?.();
    for (const block of this.#committedBlocks) block.refreshTheme(this.#formatTool, this.#expanded);
    for (const block of this.#liveBlocks) block.refreshTheme(this.#formatTool, this.#expanded);
    for (const line of this.#liveStatusLines) line.component.invalidate?.();
    for (const notice of this.#localNotices) notice.component.invalidate?.();
    this.beginHistoryReplay();
  }

  // Called by TUI after a destructive display reset or settled resize to re-offer finalized history.
  beginHistoryReplay(): void {
    this.#pendingBatch = undefined;
    this.#replayPending = true;
  }

  // Force any eligible finalized prefix to retire before stopping the TUI.
  beginHistoryFlush(): void {
    if (!this.#welcomeCommitted && (this.#committedBlocks.length > 0 || this.#liveBlocks.length > 0)) {
      this.#welcome.stopIntro?.();
    }
  }

  // Acknowledge that TUI synchronously wrote the offered history batch.
  acknowledgeHistory(id: number): void {
    if (!this.#pendingBatch || this.#pendingBatch.batch.id !== id) return;
    this.#committedCount = this.#pendingBatch.nextCommittedCount;
    this.#welcomeCommitted = this.#pendingBatch.nextWelcomeCommitted;
    this.#historyAbove = this.#pendingBatch.nextHistoryAbove;
    this.#pendingBatch = undefined;
  }

  // Produce the bounded terminal frame plan: optional unacknowledged history batch + mutable viewport.
  renderFrame(viewport: ViewportSize): TerminalFramePlan {
    const width = Math.max(1, viewport.columns);
    const hasActivity =
      this.#committedBlocks.length > 0 || this.#liveBlocks.length > 0 || this.#liveStatusLines.length > 0;

    let history: HistoryBatch | undefined;
    let viewportAbove: RowsAbove = this.#historyAbove;
    let welcomeInViewport = !this.#welcomeCommitted && !hasActivity;

    if (this.#pendingBatch) {
      history = this.#pendingBatch.batch;
      viewportAbove = this.#pendingBatch.nextHistoryAbove;
      welcomeInViewport = !this.#pendingBatch.nextWelcomeCommitted && !hasActivity;
    } else if (this.#replayPending) {
      this.#replayPending = false;
      const shouldCommitWelcome = this.#welcomeCommitted || hasActivity;
      if (shouldCommitWelcome) this.#welcome.stopIntro?.();
      const replayBlocks: { readonly component: Component; readonly compact: boolean }[] = [];
      if (shouldCommitWelcome) replayBlocks.push({ component: this.#welcome, compact: false });
      replayBlocks.push(...this.#committedBlocks);
      const rendered = renderBlocksWithSeparators(replayBlocks, width, undefined);
      if (rendered.rows.length > 0) {
        const batch: HistoryBatch = { id: this.#nextBatchId++, rows: rendered.rows, kind: "replay" };
        this.#pendingBatch = {
          batch,
          nextCommittedCount: this.#committedBlocks.length,
          nextWelcomeCommitted: shouldCommitWelcome,
          nextHistoryAbove: rendered.above,
        };
        history = batch;
        viewportAbove = rendered.above;
        welcomeInViewport = !shouldCommitWelcome;
      } else {
        this.#committedCount = this.#committedBlocks.length;
        this.#welcomeCommitted = shouldCommitWelcome;
        this.#historyAbove = undefined;
        viewportAbove = undefined;
        welcomeInViewport = !shouldCommitWelcome;
      }
    } else {
      const shouldCommitWelcome = !this.#welcomeCommitted && hasActivity;
      const newBlocks = this.#committedBlocks.slice(this.#committedCount);
      if (shouldCommitWelcome || newBlocks.length > 0) {
        if (shouldCommitWelcome) this.#welcome.stopIntro?.();
        const toAppend: { readonly component: Component; readonly compact: boolean }[] = [];
        if (shouldCommitWelcome) toAppend.push({ component: this.#welcome, compact: false });
        toAppend.push(...newBlocks);
        const rendered = renderBlocksWithSeparators(toAppend, width, this.#historyAbove);
        if (rendered.rows.length > 0) {
          const batch: HistoryBatch = { id: this.#nextBatchId++, rows: rendered.rows, kind: "append" };
          this.#pendingBatch = {
            batch,
            nextCommittedCount: this.#committedBlocks.length,
            nextWelcomeCommitted: this.#welcomeCommitted || shouldCommitWelcome,
            nextHistoryAbove: rendered.above,
          };
          history = batch;
          viewportAbove = rendered.above;
          welcomeInViewport = false;
        } else {
          this.#committedCount = this.#committedBlocks.length;
          this.#welcomeCommitted = this.#welcomeCommitted || shouldCommitWelcome;
          welcomeInViewport = false;
        }
      }
    }

    const viewportBlocks: { readonly component: Component; readonly compact: boolean }[] = [];
    if (welcomeInViewport) {
      viewportBlocks.push({ component: this.#welcome, compact: false });
    }
    viewportBlocks.push(...this.#liveBlocks, ...this.#liveStatusLines, ...this.#localNotices);

    const liveRendered = renderBlocksWithSeparators(viewportBlocks, width, viewportAbove);
    const footerRows = this.#footer.render(width);
    const viewportRows: string[] = [...liveRendered.rows];
    if (footerRows.length > 0) {
      const gap = separatorRows(liveRendered.above, false);
      for (let i = 0; i < gap; i++) viewportRows.push("");
      viewportRows.push(...footerRows);
    }

    return history ? { history, viewport: viewportRows } : { viewport: viewportRows };
  }

  // Render the full semantic viewport for transient resize frames without emitting history.
  renderResizeFrame(viewport: ViewportSize): readonly string[] {
    const width = Math.max(1, viewport.columns);
    const blocks: { readonly component: Component; readonly compact: boolean }[] = [];
    if (!this.#welcomeCommitted) blocks.push({ component: this.#welcome, compact: false });
    blocks.push(...this.#liveBlocks, ...this.#liveStatusLines, ...this.#localNotices);
    const liveRendered = renderBlocksWithSeparators(blocks, width, undefined);
    const footerRows = this.#footer.render(width);
    const rows = [...liveRendered.rows];
    if (footerRows.length > 0) {
      const gap = separatorRows(liveRendered.above, false);
      for (let i = 0; i < gap; i++) rows.push("");
      rows.push(...footerRows);
    }
    return rows;
  }
}
