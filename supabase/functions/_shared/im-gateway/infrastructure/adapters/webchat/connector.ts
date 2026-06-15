// @ts-nocheck
import {
  CANONICAL_SCHEMA_VERSION,
  type CanonicalClientHints,
  type CanonicalEvent,
  type CanonicalInboundAttachment,
  type ChannelCapabilities,
  newCanonicalEventId,
} from "../../../domain/canonical/types.ts";
import type {
  ChannelConnector,
  InboundVerifyOk,
  InboundVerifyResult,
  ParseInboundResult,
} from "../../../domain/contracts/channel-connector.ts";
import type { IdentityPrincipal } from "../../../domain/contracts/identity-provider.ts";

interface WireChatBody {
  session_id?: string | null;
  message: string;
  attachments?: CanonicalInboundAttachment[];
  client_hints?: Record<string, unknown>;
}

export class WebchatChannelConnector implements ChannelConnector {
  async verifyInbound(req: Request): Promise<InboundVerifyResult> {
    const auth = req.headers.get("Authorization");
    if (!auth?.startsWith("Bearer ")) {
      return { ok: false, status: 401, error: "Unauthorized" };
    }
    return { ok: true, auth_header: auth };
  }

  async parseInbound(req: Request, ctx: { verify: InboundVerifyOk; principal: IdentityPrincipal }): Promise<ParseInboundResult> {
    let body: WireChatBody;
    try {
      body = (await req.json()) as WireChatBody;
    } catch {
      return { ok: false, status: 400, error: "Invalid JSON body" };
    }

    const message = typeof body.message === "string" ? body.message.trim() : "";
    const attachments = Array.isArray(body.attachments) ? body.attachments : [];
    const client_hints =
      body.client_hints && typeof body.client_hints === "object"
        ? (body.client_hints as CanonicalClientHints)
        : undefined;

    if (!message && attachments.length === 0) {
      return { ok: false, status: 400, error: "message or attachments is required" };
    }

    const sessionId = typeof body.session_id === "string" ? body.session_id.trim() : "";
    const occurred_at = new Date().toISOString();

    const event: CanonicalEvent = {
      schema_version: CANONICAL_SCHEMA_VERSION,
      event_id: newCanonicalEventId(),
      event_type: "message.received",
      occurred_at,
      channel_type: "webchat",
      tenant: { id: "default", display_name: "Oestra" },
      conversation: {
        id: sessionId || null,
        channel_conversation_key: sessionId || null,
      },
      sender: {
        principal_id: ctx.principal.id,
        display_name: ctx.principal.email ?? null,
        is_bot: false,
      },
      message: {
        text: message,
        attachments: attachments.length ? attachments : undefined,
        client_hints,
      },
      capabilities: this.getCapabilities(),
      platform_refs: {
        oestra_transport: "supabase_functions_invoke",
        wire_body_session_id: sessionId || null,
      },
      raw_payload_ref: null,
      extensions: {},
    };

    return { ok: true, event };
  }

  getCapabilities(): ChannelCapabilities {
    return {
      supports_markdown: true,
      supports_threads: false,
      supports_rich_blocks: false,
      supports_attachments: true,
      max_attachment_bytes: 25 * 1024 * 1024,
    };
  }
}
