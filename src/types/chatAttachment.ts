/** Reference sent to Edge Function after uploading to Storage */
export interface ChatAttachmentRef {
  storage_path: string;
  file_name: string;
  mime_type: string;
  kind: "image" | "file";
}

/** Pending pick before upload */
export interface PendingAttachment {
  uri: string;
  file_name: string;
  mime_type: string;
  kind: "image" | "file";
}

/** Emitted while uploading chat attachments (read → upload per file). */
export interface AttachmentUploadProgressEvent {
  fileIndex: number;
  fileTotal: number;
  fileName: string;
  phase: "read" | "upload" | "done";
  /** 已读/已上传字节；直传时随进度回调递增 */
  bytes: number;
  /** 直传时系统给出的总字节（未知时可用本地 stat 的 size） */
  bytesExpected?: number;
  /** 长时间无百分比时的提示（如「仍在传输」） */
  statusHint?: string;
}

/** Shown above the composer during upload + first part of AI wait. */
export interface ChatUploadProgressUi {
  /** 0–1 for determinate bar */
  fraction: number;
  label: string;
}

/** Stored on chat_messages.metadata.attachments; signed_url added client-side for display */
export interface ChatAttachmentMeta extends ChatAttachmentRef {
  signed_url?: string;
}
