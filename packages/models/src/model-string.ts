// cloud-pi-models: adapted copy of oh-my-pi packages/tui/src/overlays/model-selector.ts
// (commit e325ffc73ab8; v18.18.7). Extracted pure provider/model selector parser without TUI dependencies.
// See PATCHES.md.
/**
 * Small pure parser for `provider/model[:level]` selectors, extracted from
 * omp's TUI model selector so config helpers do not depend on the TUI.
 */
export type ConfiguredThinkingLevel =
  | "inherit"
  | "off"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max"
  | "auto";

export interface ThinkingSuffixOptions {
  allowMaxSuffix?: boolean;
  allowAutoAlias?: boolean;
}

export interface ModelStringParseOptions extends ThinkingSuffixOptions {
  isLiteralModelId?: (provider: string, id: string) => boolean;
}

const LEVELS: readonly ConfiguredThinkingLevel[] = [
  "inherit",
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

function parseLevel(value: string): ConfiguredThinkingLevel | undefined {
  if (!value) return undefined;
  if (value === "auto") return "auto";
  if (LEVELS.includes(value as ConfiguredThinkingLevel)) return value as ConfiguredThinkingLevel;
  if (value.length < 2) return undefined;
  const matches = LEVELS.filter(level => level.startsWith(value));
  return matches.length === 1 ? matches[0] : undefined;
}

function parseThinkingSuffix(value: string, options?: ThinkingSuffixOptions): ConfiguredThinkingLevel | undefined {
  const level = parseLevel(value);
  if (level === "max") return options?.allowMaxSuffix === true ? level : undefined;
  if (level === "auto") return options?.allowAutoAlias === true ? level : undefined;
  return level;
}

function splitThinkingSuffix(
  pattern: string,
  options?: ThinkingSuffixOptions,
): { base: string; level?: ConfiguredThinkingLevel } {
  const colon = pattern.lastIndexOf(":");
  if (colon < 0) return { base: pattern };
  const level = parseThinkingSuffix(pattern.slice(colon + 1), options);
  return level ? { base: pattern.slice(0, colon), level } : { base: pattern };
}

/** Parse `provider/modelId`, stripping an optional thinking suffix. */
export function parseModelString(
  model: string,
  options?: ModelStringParseOptions,
): { provider: string; id: string; thinkingLevel?: ConfiguredThinkingLevel } | undefined {
  const slash = model.indexOf("/");
  if (slash <= 0) return undefined;
  const provider = model.slice(0, slash);
  const id = model.slice(slash + 1);
  const strict = splitThinkingSuffix(id);
  if (strict.level) return { provider, id: strict.base, thinkingLevel: strict.level };
  const alias = splitThinkingSuffix(id, options);
  if (alias.level) {
    return options?.isLiteralModelId?.(provider, id) === true
      ? { provider, id }
      : { provider, id: alias.base, thinkingLevel: alias.level };
  }
  return { provider, id };
}
