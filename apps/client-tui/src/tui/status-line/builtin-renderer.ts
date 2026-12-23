// cloud-pi client-tui: new file. Built-in status line renderer using semantic TUI theme tokens.
import type { StatusSnapshot } from "@cloud-pi/protocol";
import type { StatusLineContext, StatusLineFormatHelpers, StatusLineThemeHelpers } from "./types";

export function renderBuiltinStatusLine(status: Readonly<StatusSnapshot>, ctx: StatusLineContext): string {
  const { theme, text, format, width } = ctx;
  const sep = theme.fg("statusLineSep", " │ ");

  const provider = status.model ? text.sanitize(status.model.provider) : "";
  const modelName = status.model ? text.sanitize(status.model.name) : "";
  const modelLabel = provider && modelName ? `${provider}/${modelName}` : modelName || provider || "no-model";
  const modelSeg = theme.fg("statusLineModel", modelLabel);
  const dirName = status.workspace?.basename ? text.sanitize(status.workspace.basename) : "";
  const dirSeg = dirName ? theme.fg("statusLinePath", dirName) : "";
  const git = status.workspace?.git;
  const branch = git ? text.sanitize(git.branch) : "";
  const gitSeg =
    git && branch
      ? theme.fg(git.dirty ? "statusLineGitDirty" : "statusLineGitClean", `⎇ ${branch}${git.dirty ? "*" : ""}`)
      : "";

  const stateSeg = renderStateSegment(status, theme, text.sanitize);
  const ctxSeg = renderContextSegment(status, theme, format);
  const costText = format.cost(status.usage?.costUsd);
  const costSeg = costText ? theme.fg("statusLineCost", costText) : "";

  const { left, right } = fitStatusSegments(
    [
      { id: "model", side: "left", priority: 100, pinned: true, text: modelSeg },
      { id: "dir", side: "left", priority: 20, text: dirSeg },
      { id: "git", side: "left", priority: 50, text: gitSeg },
      { id: "state", side: "right", priority: 70, text: stateSeg },
      { id: "context", side: "right", priority: 90, pinned: true, text: ctxSeg },
      { id: "cost", side: "right", priority: 30, text: costSeg },
    ],
    width,
    sep,
    text.visibleWidth,
  );
  return text.align(left, right, width);
}

export interface StatusSegment {
  id: string;
  side: "left" | "right";
  priority: number;
  pinned?: boolean;
  text: string;
}

/**
 * Fits left/right status segments into `width` by dropping the lowest-priority
 * unpinned segments based on measured visible width.
 */
export function fitStatusSegments(
  segments: readonly StatusSegment[],
  width: number,
  sep: string,
  measure: (value: string) => number,
  minGap = 2,
): { left: string; right: string } {
  const sepWidth = measure(sep);
  const active = segments
    .filter(segment => segment.text.length > 0)
    .map(segment => ({ ...segment, width: measure(segment.text) }));

  const measureSide = (side: "left" | "right"): { count: number; width: number } => {
    let count = 0;
    let total = 0;
    for (const item of active) {
      if (item.side !== side) continue;
      if (count > 0) total += sepWidth;
      total += item.width;
      count++;
    }
    return { count, width: total };
  };

  const totalWidth = (): number => {
    const leftSide = measureSide("left");
    const rightSide = measureSide("right");
    const gap = leftSide.count > 0 && rightSide.count > 0 ? minGap : 0;
    return leftSide.width + gap + rightSide.width;
  };

  while (totalWidth() > width) {
    let dropIndex = -1;
    for (let i = 0; i < active.length; i++) {
      const candidate = active[i];
      if (!candidate || candidate.pinned) continue;
      const currentDrop = dropIndex >= 0 ? active[dropIndex] : undefined;
      if (!currentDrop || candidate.priority < currentDrop.priority) {
        dropIndex = i;
      }
    }
    if (dropIndex < 0) break;
    active.splice(dropIndex, 1);
  }

  const left = active
    .filter(segment => segment.side === "left")
    .map(segment => segment.text)
    .join(sep);
  const right = active
    .filter(segment => segment.side === "right")
    .map(segment => segment.text)
    .join(sep);
  return { left, right };
}

function renderStateSegment(
  status: Readonly<StatusSnapshot>,
  theme: StatusLineThemeHelpers,
  sanitize: (value: string) => string,
): string {
  if (status.client.connection !== "attached") {
    return theme.fg("warning", sanitize(status.client.connection));
  }

  const phases = status.run?.phases ?? [];
  const primary = phases.at(0);
  if (!primary) {
    return status.run?.lastError ? theme.fg("error", "error") : theme.fg("dim", "ready");
  }

  const suffix = primary !== "compacting" && phases.includes("compacting") ? " +compacting" : "";

  switch (primary) {
    case "compacting":
      return theme.fg("warning", "compacting…");
    case "retrying":
      return theme.fg("warning", `retrying${suffix}`);
    case "tools": {
      const names =
        status.run?.activeTools
          .map(tool => sanitize(tool.name))
          .filter(Boolean)
          .join(",") || "tools";
      return theme.fg("accent", `${names}${suffix}`);
    }
    case "streaming":
      return theme.fg("accent", `streaming${suffix}`);
  }
}

function renderContextSegment(
  status: Readonly<StatusSnapshot>,
  theme: StatusLineThemeHelpers,
  format: StatusLineFormatHelpers,
): string {
  const ctxInfo = status.context;
  if (!ctxInfo) return "";

  if (ctxInfo.usedPercent !== null) {
    const color = ctxInfo.usedPercent >= 85 ? "error" : ctxInfo.usedPercent >= 70 ? "warning" : "statusLineContext";
    const detail =
      ctxInfo.limitTokens !== null
        ? ` (${format.tokens(ctxInfo.usedTokens)}/${format.tokens(ctxInfo.limitTokens)})`
        : "";
    return theme.fg(color, `ctx ${format.percent(ctxInfo.usedPercent)}${detail}`);
  }

  if (ctxInfo.usedTokens > 0) {
    return theme.fg("statusLineContext", `ctx ${format.tokens(ctxInfo.usedTokens)}`);
  }

  return "";
}
