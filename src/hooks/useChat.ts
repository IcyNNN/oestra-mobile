import { useCallback, useEffect, useState } from "react";

import { sendChatMessage, type ChatClientHints } from "../lib/anthropic";
import {
  createAttachmentSignedUrl,
  formatAttachmentBytes,
  uploadPendingAttachments,
} from "../lib/chatAttachmentUpload";
import { supabase } from "../lib/supabase";
import { refreshTideStar, localTodayIso } from "../lib/tideStarSync";

import type {
  AttachmentUploadProgressEvent,
  ChatAttachmentMeta,
  ChatUploadProgressUi,
  PendingAttachment,
} from "../types/chatAttachment";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  attachments?: ChatAttachmentMeta[];
}

interface UseChatReturn {
  messages: ChatMessage[];
  isLoading: boolean;
  error: string | null;
  /** 附件读取/上传进度；纯文字发送时为 null */
  uploadProgress: ChatUploadProgressUi | null;
  sendMessage: (content: string, pendingAttachments?: PendingAttachment[]) => Promise<void>;
  loadSession: (sessionId: string) => Promise<void>;
  createNewSession: () => Promise<void>;
  currentSessionId: string | null;
}

function fractionFromUploadEvent(e: AttachmentUploadProgressEvent): number {
  const n = Math.max(1, e.fileTotal);
  const slot = 1 / n;
  const base = e.fileIndex * slot;
  if (e.phase === "read") {
    return Math.min(0.92, base + 0.18 * slot);
  }
  if (e.phase === "upload") {
    const total =
      typeof e.bytesExpected === "number" && e.bytesExpected > 0
        ? e.bytesExpected
        : undefined;
    if (total && e.bytes >= 0) {
      const ratio = Math.min(1, e.bytes / total);
      return Math.min(0.92, base + (0.12 + 0.78 * ratio) * slot);
    }
    return Math.min(0.92, base + 0.55 * slot);
  }
  return Math.min(0.92, base + slot);
}

async function enrichAttachmentsWithUrls(msg: ChatMessage): Promise<ChatMessage> {
  if (msg.role !== "user" || !msg.attachments?.length) return msg;
  const enriched = await Promise.all(
    msg.attachments.map(async (a) => {
      if (a.kind !== "image") return a;
      const signed_url = await createAttachmentSignedUrl(a.storage_path);
      return { ...a, signed_url: signed_url ?? undefined };
    }),
  );
  return { ...msg, attachments: enriched };
}

function rowToChatMessage(row: {
  id: string;
  role: string;
  content: string;
  created_at: string;
  metadata?: unknown;
}): ChatMessage {
  const meta = row.metadata as { attachments?: ChatAttachmentMeta[] } | null | undefined;
  return {
    id: row.id,
    role: row.role as "user" | "assistant",
    content: row.content,
    createdAt: row.created_at,
    attachments: meta?.attachments,
  };
}

export function useChat(): UseChatReturn {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<ChatUploadProgressUi | null>(null);
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
  /** 上一轮 Edge 返回的追问 / check-in 提示，随下一次发送回传。 */
  const [clientHints, setClientHints] = useState<ChatClientHints>({});

  const createNewSession = useCallback(async () => {
    setCurrentSessionId(null);
    setMessages([]);
    setClientHints({});
  }, []);

  const loadSession = useCallback(async (sessionId: string) => {
    setError(null);
    const { data: authData } = await supabase.auth.getUser();
    const userId = authData.user?.id;
    if (!userId) {
      throw new Error("请先登录。");
    }

    const { data: list } = await supabase
      .from("chat_messages")
      .select("id, role, content, created_at, metadata, is_proactive")
      .eq("session_id", sessionId)
      .order("created_at", { ascending: true });

    if (!list) {
      setMessages([]);
      setCurrentSessionId(sessionId);
      return;
    }

    const mapped = await Promise.all(list.map((item) => enrichAttachmentsWithUrls(rowToChatMessage(item as never))));
    setMessages(mapped);
    setCurrentSessionId(sessionId);
  }, []);

  useEffect(() => {
    const bootstrap = async () => {
      const { data: authData } = await supabase.auth.getUser();
      const userId = authData.user?.id;
      if (!userId) return;

      const { data: latestSession } = await supabase
        .from("chat_sessions")
        .select("id")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!latestSession?.id) return;
      await loadSession(latestSession.id);
    };

    bootstrap();
  }, [loadSession]);

  const send = useCallback(
    async (content: string, pendingAttachments?: PendingAttachment[]) => {
      const trimmed = content.trim();
      const hasFiles = Boolean(pendingAttachments?.length);
      if ((!trimmed && !hasFiles) || isLoading) return;

      setIsLoading(true);
      setError(null);

      const displayText = trimmed || "（见附件）";
      const tempUserId = `${Date.now()}-user`;
      const optimisticUser: ChatMessage = {
        id: tempUserId,
        role: "user",
        content: displayText,
        createdAt: new Date().toISOString(),
      };

      setMessages((prev) => [...prev, optimisticUser]);

      try {
        const { data: authData } = await supabase.auth.getUser();
        const uid = authData.user?.id;
        if (!uid) {
          setMessages((prev) => prev.filter((m) => m.id !== tempUserId));
          throw new Error("请先登录后再发送消息。");
        }

        let refs = undefined;
        if (hasFiles && pendingAttachments) {
          setUploadProgress({ fraction: 0.04, label: "准备附件…" });
          refs = await uploadPendingAttachments(uid, pendingAttachments, (e) => {
            let size = "";
            if (
              typeof e.bytesExpected === "number" &&
              e.bytesExpected > 0 &&
              e.bytes >= 0
            ) {
              size = ` · ${formatAttachmentBytes(e.bytes)}/${formatAttachmentBytes(e.bytesExpected)}`;
            } else if (e.bytes > 0) {
              size = ` · ${formatAttachmentBytes(e.bytes)}`;
            }
            const phase =
              e.phase === "read" ? "读取" : e.phase === "upload" ? "上传" : "已上传";
            const hint = e.statusHint ? ` ${e.statusHint}` : "";
            setUploadProgress({
              fraction: fractionFromUploadEvent(e),
              label: `${phase} ${e.fileIndex + 1}/${e.fileTotal} · ${e.fileName}${size}${hint}`,
            });
          });
        }

        const textForApi = trimmed || "（见附件）";
        setUploadProgress((prev) =>
          hasFiles ? { fraction: 0.94, label: "正在生成回复…" } : prev,
        );
        const response = await sendChatMessage(
          textForApi,
          currentSessionId,
          refs,
          {
            ...clientHints,
            client_local_date: localTodayIso(),
          },
        );

        setUploadProgress(null);
        setCurrentSessionId(response.session_id);
        setClientHints({
          pending_clarifications:
            response.pending_clarifications && response.pending_clarifications.length > 0
              ? response.pending_clarifications
              : undefined,
          checkin_dimensions:
            response.should_checkin && response.checkin_dimensions?.length
              ? response.checkin_dimensions
              : undefined,
          body_checkin_done_today: clientHints.body_checkin_done_today,
        });
        await loadSession(response.session_id);
        await refreshTideStar(localTodayIso(), { recompute: false });
      } catch (e) {
        setMessages((prev) => prev.filter((m) => m.id !== tempUserId));
        const message = e instanceof Error ? e.message : "发送失败，请稍后重试。";
        setError(message);
      } finally {
        setUploadProgress(null);
        setIsLoading(false);
      }
    },
    [currentSessionId, isLoading, loadSession, clientHints],
  );

  return {
    messages,
    isLoading,
    error,
    uploadProgress,
    sendMessage: send,
    loadSession,
    createNewSession,
    currentSessionId,
  };
}
