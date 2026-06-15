// @ts-nocheck
import type { CanonicalEvent } from "../../domain/canonical/types.ts";

/**
 * Ingress audit / future event bus hook. v1: structured log only.
 */
export function ingestCanonicalEvent(event: CanonicalEvent): void {
  try {
    console.log(
      JSON.stringify({
        im_gateway_ingest: true,
        event_id: event.event_id,
        channel: event.channel_type,
        tenant: event.tenant.id,
        conversation: event.conversation.id ?? event.conversation.channel_conversation_key,
        principal: event.sender.principal_id,
        event_type: event.event_type,
      }),
    );
  } catch {
    /* ignore */
  }
}
