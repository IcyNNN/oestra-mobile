// @ts-nocheck
import type { CanonicalResponse, ChannelCapabilities, ResponseBlock } from "../../../domain/canonical/types.ts";
import type { Renderer } from "../../../domain/contracts/renderer.ts";

function firstTextFromBlocks(blocks: ResponseBlock[]): string {
  for (const b of blocks) {
    if (b.type === "markdown" && b.text) return b.text;
    if (b.type === "text" && b.text) return b.text;
  }
  return "";
}

/**
 * Oestra App `invoke("chat")` legacy JSON — kept stable for Expo client.
 * Future: versioned envelope `{ schema_version, channel: "webchat", payload }`.
 */
export class WebchatRenderer implements Renderer {
  render(response: CanonicalResponse, _cap: ChannelCapabilities): Record<string, unknown> {
    const reply = firstTextFromBlocks(response.blocks) || response.fallback_text;
    const meta = response.metadata && typeof response.metadata === "object" ? { ...response.metadata } : {};

    const pending_clarifications = meta.pending_clarifications;
    const should_checkin = Boolean(meta.should_checkin);
    const checkin_dimensions = Array.isArray(meta.checkin_dimensions) ? meta.checkin_dimensions : [];

    delete meta.pending_clarifications;
    delete meta.should_checkin;
    delete meta.checkin_dimensions;

    return {
      session_id: response.conversation_id,
      reply,
      metadata: Object.keys(meta).length > 0 ? meta : null,
      pending_clarifications: pending_clarifications ?? [],
      should_checkin,
      checkin_dimensions,
    };
  }

  fallback(response: CanonicalResponse): Record<string, unknown> {
    return {
      session_id: response.conversation_id,
      reply: response.fallback_text,
      metadata: response.metadata ?? null,
      pending_clarifications: [],
      should_checkin: false,
      checkin_dimensions: [],
    };
  }
}
