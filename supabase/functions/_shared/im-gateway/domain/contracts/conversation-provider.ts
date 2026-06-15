/** Minimal row shape for model history. */
export interface ConversationMessageRow {
  role: "user" | "assistant" | string;
  content: string;
}

export interface ResolveSessionInput {
  tenant_id: string;
  principal_id: string;
  /** Existing internal session id if continuing a thread. */
  conversation_id?: string | null;
  title_hint: string;
}

export interface ResolveSessionResult {
  conversation_id: string;
  created: boolean;
}

/**
 * Session + transcript persistence (Supabase today; pluggable for external thread stores).
 */
export interface ConversationProvider {
  resolveSession(input: ResolveSessionInput): Promise<ResolveSessionResult>;
  loadRecentContext(input: { conversation_id: string; limit: number }): Promise<ConversationMessageRow[]>;
  /** Persist user line after validation (before model). */
  saveTurn(input: {
    conversation_id: string;
    principal_id: string;
    user_text: string;
    user_metadata: Record<string, unknown> | null;
  }): Promise<void>;
  /** Persist assistant line after model (metadata = extraction / hints). */
  updateSessionState(input: {
    conversation_id: string;
    principal_id: string;
    assistant_text: string;
    assistant_metadata: Record<string, unknown> | null;
  }): Promise<void>;
}
