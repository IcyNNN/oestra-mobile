import type { CanonicalResponse, ChannelCapabilities } from "../canonical/types.ts";

/**
 * Maps canonical outbound → channel-specific wire body (anti-corruption at the edge).
 */
export interface Renderer {
  render(response: CanonicalResponse, capability: ChannelCapabilities): Record<string, unknown>;
  fallback(response: CanonicalResponse): Record<string, unknown>;
}
