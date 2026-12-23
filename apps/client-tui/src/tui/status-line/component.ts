// cloud-pi client-tui: new file. Cached TUI Component wrapping StatusLineManager output.
import { type Component, truncateToWidth } from "@cloud-pi/tui";
import { sanitizeStatusLineAnsi } from "./formatter";

export interface StatusLineRendererSource {
  readonly statusVersion: number;
  readonly maxLines: number;
  render(width: number): readonly string[];
}

export class StatusLineComponent implements Component {
  readonly #source: StatusLineRendererSource;
  #themeVersion = 0;
  #cachedStatusVersion = -1;
  #cachedThemeVersion = -1;
  #cachedWidth = -1;
  #cachedLines: string[] = [];

  constructor(source: StatusLineRendererSource) {
    this.#source = source;
  }

  invalidate(): void {
    this.#themeVersion++;
    this.#cachedLines = [];
    this.#cachedWidth = -1;
  }

  render(width: number): string[] {
    if (width <= 0) return [];
    const statusVersion = this.#source.statusVersion;
    if (
      statusVersion === this.#cachedStatusVersion &&
      this.#themeVersion === this.#cachedThemeVersion &&
      width === this.#cachedWidth
    ) {
      return this.#cachedLines;
    }

    const maxLines = Math.max(1, this.#source.maxLines);
    const innerWidth = Math.max(1, width - 2);
    const rawLines = this.#source.render(innerWidth);
    const normalized = rawLines
      .slice(0, maxLines)
      .map(line => ` ${truncateToWidth(sanitizeStatusLineAnsi(line), innerWidth)}`);

    this.#cachedStatusVersion = statusVersion;
    this.#cachedThemeVersion = this.#themeVersion;
    this.#cachedWidth = width;
    this.#cachedLines = normalized;
    return normalized;
  }
}
