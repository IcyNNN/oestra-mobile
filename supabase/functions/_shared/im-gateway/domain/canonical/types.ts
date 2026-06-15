/**
 * IM Channel Gateway — canonical wire protocol (ingress/egress domain).
 * Versioned for future event bus / multi-tenant evolution.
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

/** Channel-reported capabilities (hints for renderer / model). */
export interface ChannelCapabilities {
  supports_markdown: boolean;
  supports_threads: boolean;
  supports_rich_blocks: boolean;
  supports_attachments: boolean;
  max_attachment_bytes?: number;
}

export interface CanonicalTenant {
  id: string;
  display_name?: string;
}

export interface CanonicalConversation {
  /** Resolved internal id when known (e.g. chat_sessions.id). */
  id?: string | null;
  external_thread_id?: string | null;
  channel_conversation_key?: string | null;
}

export interface CanonicalSender {
  principal_id: string;
  display_name?: string | null;
  is_bot?: boolean;
}

export interface CanonicalInboundAttachment {
  storage_path: string;
  file_name: string;
  mime_type: string;
  kind: "image" | "file";
}

export interface CanonicalClientHints {
  pending_clarifications?: Array<{
    category: string;
    value: string;
    question: string | null;
  }>;
  checkin_dimensions?: string[];
  body_checkin_done_today?: boolean;
}

/** Normalized inbound user utterance (channel-agnostic). */
export interface CanonicalMessageBody {
  message_id?: string | null;
  text: string;
  attachments?: CanonicalInboundAttachment[];
  client_hints?: CanonicalClientHints;
}

export interface CanonicalEvent {
  schema_version: string;
  event_id: string;
  event_type: string;
  occurred_at: string;
  channel_type: ChannelType;
  tenant: CanonicalTenant;
  conversation: CanonicalConversation;
  sender: CanonicalSender;
  message: CanonicalMessageBody;
  capabilities: ChannelCapabilities;
  /** Opaque handles for adapter round-trip (session keys, Lark chat_id, etc.). */
  platform_refs: Record<string, unknown>;
  /** Pointer / hash to raw store — v1 unused. */
  raw_payload_ref?: string | null;
  extensions?: Record<string, unknown>;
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

export function newCanonicalEventId(): string {
  return `evt_${crypto.randomUUID()}`;
}

export function newCanonicalResponseId(): string {
  return `resp_${crypto.randomUUID()}`;
}
