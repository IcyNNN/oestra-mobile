// @ts-nocheck
import type { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";

import { PipelineHttpError } from "../pipeline-http-error.ts";
import type {
  ConversationMessageRow,
  ConversationProvider,
  ResolveSessionInput,
  ResolveSessionResult,
} from "../../domain/contracts/conversation-provider.ts";

type AdminClient = ReturnType<typeof createClient>;

export class SupabaseChatConversationProvider implements ConversationProvider {
  constructor(private readonly admin: AdminClient) {}

  async resolveSession(input: ResolveSessionInput): Promise<ResolveSessionResult> {
    let current = (input.conversation_id || "").trim();
    if (current) {
      const { data: owned } = await this.admin
        .from("chat_sessions")
        .select("id")
        .eq("id", current)
        .eq("user_id", input.principal_id)
        .maybeSingle();
      if (!owned) {
        throw new PipelineHttpError(403, { error: "Invalid session_id for this user" });
      }
      return { conversation_id: current, created: false };
    }

    const nowIso = new Date().toISOString();
    const { data: newSession, error: sessErr } = await this.admin
      .from("chat_sessions")
      .insert({
        user_id: input.principal_id,
        title: input.title_hint,
        session_type: "chat",
        created_at: nowIso,
        updated_at: nowIso,
      })
      .select("id")
      .single();
    if (sessErr || !newSession?.id) {
      console.error("chat_sessions insert:", sessErr);
      throw new PipelineHttpError(500, { error: "Could not create chat session" });
    }
    return { conversation_id: newSession.id as string, created: true };
  }

  async loadRecentContext(input: { conversation_id: string; limit: number }): Promise<ConversationMessageRow[]> {
    const { data } = await this.admin
      .from("chat_messages")
      .select("role, content")
      .eq("session_id", input.conversation_id)
      .order("created_at", { ascending: false })
      .limit(input.limit);
    const rows = (data ?? []) as ConversationMessageRow[];
    return rows.slice().reverse();
  }

  async saveTurn(input: {
    conversation_id: string;
    principal_id: string;
    user_text: string;
    user_metadata: Record<string, unknown> | null;
  }): Promise<void> {
    const { error } = await this.admin.from("chat_messages").insert({
      session_id: input.conversation_id,
      user_id: input.principal_id,
      role: "user",
      content: input.user_text,
      metadata: input.user_metadata,
    });
    if (error) {
      console.error("chat_messages user insert:", error);
      throw new PipelineHttpError(500, { error: "Could not save user message" });
    }
  }

  async updateSessionState(input: {
    conversation_id: string;
    principal_id: string;
    assistant_text: string;
    assistant_metadata: Record<string, unknown> | null;
  }): Promise<void> {
    const { error } = await this.admin.from("chat_messages").insert({
      session_id: input.conversation_id,
      user_id: input.principal_id,
      role: "assistant",
      content: input.assistant_text,
      metadata: input.assistant_metadata && Object.keys(input.assistant_metadata).length > 0
        ? input.assistant_metadata
        : null,
    });
    if (error) {
      console.error("chat_messages assistant insert:", error);
      throw new PipelineHttpError(500, { error: "AI replied but could not save message" });
    }
  }
}
