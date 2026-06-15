// @ts-nocheck
import type { CanonicalResponse, ChannelCapabilities } from "../../domain/canonical/types.ts";
import type { Renderer } from "../../domain/contracts/renderer.ts";

export function renderOutboundResponse(
  renderer: Renderer,
  response: CanonicalResponse,
  caps: ChannelCapabilities,
): Record<string, unknown> {
  try {
    return renderer.render(response, caps);
  } catch (e) {
    console.warn("renderOutboundResponse fallback:", e);
    return renderer.fallback(response);
  }
}
