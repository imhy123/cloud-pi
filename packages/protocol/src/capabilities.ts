// cloud-pi-protocol: new file. Client types, display capability presets, and client tool descriptors.
// See PATCHES.md.
import { bool, obj, oneOf, opt, type Static } from "@earendil-works/chord";
import { Name, ShortText } from "./protocol.ts";

export const MAX_REPORTED_MODELS = 512;

export const ClientTypeSchema = oneOf("tui", "electron", "headless", "web");

export const DisplayCapabilitiesSchema = obj({
  markdown: bool(),
  images: bool(),
  thinking: bool(),
  streaming: bool(),
  interactive: bool(),
});

export const ClientToolDescriptorSchema = obj({
  name: Name,
  description: opt(ShortText),
});

export type ClientType = Static<typeof ClientTypeSchema>;
export type DisplayCapabilities = Static<typeof DisplayCapabilitiesSchema>;
export type ClientToolDescriptor = Static<typeof ClientToolDescriptorSchema>;

// Default display/interaction capabilities per client type.
export const CLIENT_CAPABILITY_PRESETS: Readonly<Record<ClientType, DisplayCapabilities>> = {
  tui: {
    markdown: true,
    images: false,
    thinking: true,
    streaming: true,
    interactive: true,
  },
  electron: {
    markdown: true,
    images: true,
    thinking: true,
    streaming: true,
    interactive: true,
  },
  web: {
    markdown: true,
    images: true,
    thinking: true,
    streaming: true,
    interactive: true,
  },
  headless: {
    markdown: false,
    images: false,
    thinking: false,
    streaming: false,
    interactive: false,
  },
};

// Built-in workspace tools provided by standard cloud-pi clients.
export const DEFAULT_CLIENT_TOOLS: readonly ClientToolDescriptor[] = [
  { name: "read" },
  { name: "write" },
  { name: "edit" },
  { name: "bash" },
];

// Merge a client type preset with optional runtime overrides.
export function resolveDisplayCapabilities(
  clientType: ClientType,
  overrides?: Partial<DisplayCapabilities>,
): DisplayCapabilities {
  return {
    ...CLIENT_CAPABILITY_PRESETS[clientType],
    ...overrides,
  };
}
