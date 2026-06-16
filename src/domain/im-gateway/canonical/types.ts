/**
 * Mirror of Edge `supabase/functions/_shared/im-gateway/domain/canonical/types.ts`
 * for Expo client typing / future multi-channel outbound parsing.
 * Keep fields aligned when bumping CANONICAL_SCHEMA_VERSION.
 */

export const CANONICAL_SCHEMA_VERSION = "1.0";

export type ChannelType =
  | "webchat"
  | "lark"
  | "slack"
  | "telegram"
  | "discord"
  | "teams"
  | "unknown";

export type DeliveryMode = "reply" | "thread_reply" | "silent" | "ephemeral";

export interface ChannelCapabilities {
  supports_markdown: boolean;
  supports_threads: boolean;
  supports_rich_blocks: boolean;
  supports_attachments: boolean;
  max_attachment_bytes?: number;
}

export type ResponseBlock =
  | { type: "text"; text: string }
  | { type: "markdown"; text: string }
  | { type: "image"; url?: string; alt?: string }
  | { type: "file"; name: string; url?: string; mime_type?: string }
  | { type: "actions"; items: Array<{ id: string; label: string; style?: string }> }
  | { type: "notice"; text: string }
  | { type: "status"; text: string; level?: "info" | "warning" | "error" };

export interface CanonicalResponse {
  schema_version: string;
  response_id: string;
  response_type: "message" | "noop" | "error";
  channel_type: ChannelType;
  tenant_id: string;
  conversation_id: string;
  thread_id?: string | null;
  reply_to_message_id?: string | null;
  delivery_mode: DeliveryMode;
  blocks: ResponseBlock[];
  fallback_text: string;
  metadata: Record<string, unknown>;
}
