import { File as ExpoFsFile } from "expo-file-system";
import { Platform } from "react-native";
import {
  createUploadTask,
  EncodingType,
  FileSystemUploadType,
  getInfoAsync,
  readAsStringAsync,
} from "expo-file-system/legacy";
import type { FileSystemUploadResult } from "expo-file-system/legacy";

import { displayFileNameFromUri } from "./fileNames";
import { supabase, supabaseApiKey, supabaseHttpUrl } from "./supabase";

import type {
  AttachmentUploadProgressEvent,
  ChatAttachmentRef,
  PendingAttachment,
} from "../types/chatAttachment";

const STORAGE_BUCKET = "chat-attachments";

/**
 * 单附件大小上限。超大 XML/PDF 等：
 * - 手机上行传几百 MB 往往要数十分钟～数小时；
 * - Edge 仍会整文件下载进内存，易超时/OOM；
 * - 对话里模型实际只会用到附件文本的前约数万字符。
 * 需要大导出时请截取日期区间、拆文件或压缩后再传。
 */
export const MAX_CHAT_ATTACHMENT_BYTES = 80 * 1024 * 1024;

/** Legacy Base64 整段进 JS 字符串，大文件会触发 Hermes 限制；仅作小文件回退。 */
const MAX_LEGACY_BASE64_READ_BYTES = 4 * 1024 * 1024;

function sanitizeSegment(name: string | undefined | null): string {
  return String(name ?? "file")
    .replace(/[/\\?%*:|"<>]/g, "_")
    .slice(0, 120) || "file";
}

function randomObjectId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") {
    return c.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

function base64ToUint8Array(b64: string): Uint8Array {
  const atobFn = globalThis.atob as ((d: string) => string) | undefined;
  if (typeof atobFn !== "function") {
    throw new Error("当前环境不支持 base64 解码。");
  }
  const bin = atobFn(b64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i) & 0xff;
  return bytes;
}

export function formatAttachmentBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "?";
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function storageObjectUploadUrl(storagePath: string): string {
  const base = supabaseHttpUrl.replace(/\/$/, "");
  const segments = [STORAGE_BUCKET, ...storagePath.split("/").filter(Boolean)];
  return `${base}/storage/v1/object/${segments.map(encodeURIComponent).join("/")}`;
}

/**
 * 直传超时：原先固定 4 分钟，对几十 MB + 普通上行（或到 Supabase 区域绕路）会误杀；
 * 按「假设最低约 384KB/s」估传输时间并设上下限（8～95 分钟）；未知大小时给 35 分钟。
 */
function nativeUploadTimeoutMs(declaredSizeBytes: number | undefined): number {
  const minMs = 8 * 60 * 1000;
  const maxMs = 95 * 60 * 1000;
  if (typeof declaredSizeBytes !== "number" || declaredSizeBytes <= 0) {
    return 35 * 60 * 1000;
  }
  const assumedFloorBps = 384 * 1024;
  const transferMs = (declaredSizeBytes / assumedFloorBps) * 1000;
  return Math.min(maxMs, Math.max(minMs, transferMs * 1.4 + 4 * 60 * 1000));
}

/**
 * 从本机 URI 直传 Storage（原生 HTTP + 可上报进度），避免 RN `storage.upload(Uint8Array)` 的字符串上限；
 * 带超时与心跳，避免「看起来像死机」。
 */
async function uploadStorageFromDeviceFileUri(
  fileUri: string,
  storagePath: string,
  mime: string,
  accessToken: string,
  progressCtx: {
    fileIndex: number;
    fileTotal: number;
    fileName: string;
    declaredSize?: number;
    onProgress?: (e: AttachmentUploadProgressEvent) => void;
  },
): Promise<void> {
  const url = storageObjectUploadUrl(storagePath);
  const options = {
    httpMethod: "POST" as const,
    uploadType: FileSystemUploadType.BINARY_CONTENT,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      apikey: supabaseApiKey,
      "Content-Type": mime,
      "x-upsert": "false",
      "cache-control": "max-age=3600",
    },
  };

  let lastSent = 0;
  const task = createUploadTask(url, fileUri, options, (data) => {
    lastSent = data.totalBytesSent;
    const expected =
      typeof data.totalBytesExpectedToSend === "number" && data.totalBytesExpectedToSend > 0
        ? data.totalBytesExpectedToSend
        : progressCtx.declaredSize;
    emitProgress(progressCtx.onProgress, {
      fileIndex: progressCtx.fileIndex,
      fileTotal: progressCtx.fileTotal,
      fileName: progressCtx.fileName,
      phase: "upload",
      bytes: data.totalBytesSent,
      bytesExpected: expected,
    });
  });

  // 多文件并行时每个任务各自心跳会刷屏；仅单附件时保活提示
  const heartbeat =
    progressCtx.fileTotal <= 1
      ? setInterval(() => {
          emitProgress(progressCtx.onProgress, {
            fileIndex: progressCtx.fileIndex,
            fileTotal: progressCtx.fileTotal,
            fileName: progressCtx.fileName,
            phase: "upload",
            bytes: lastSent,
            bytesExpected: progressCtx.declaredSize,
            statusHint: "· 仍在传输，请稍候",
          });
        }, 2000)
      : null;

  const timeoutMs = nativeUploadTimeoutMs(progressCtx.declaredSize);
  const timeoutMins = Math.max(1, Math.round(timeoutMs / 60_000));

  let res: FileSystemUploadResult | null | undefined;
  try {
    res = await Promise.race([
      task.uploadAsync(),
      new Promise<never>((_, reject) =>
        setTimeout(
          () =>
            reject(
              new Error(
                `上传超过 ${timeoutMins} 分钟仍无响应（本请求上限已按文件大小放宽）。` +
                  `若在微信/网盘等同网络很快，而这里总卡住，多半是到 Supabase 存储区域的路径较慢，可换 Wi‑Fi/5G 或在控制台将项目建在更近区域；仍失败请缩小附件（对话解析也只会用其中一段文本）。`,
              ),
            ),
          timeoutMs,
        ),
      ),
    ]);
  } catch (err) {
    await task.cancelAsync().catch(() => {
      /* ignore cancel errors */
    });
    throw err;
  } finally {
    if (heartbeat) clearInterval(heartbeat);
  }

  if (res == null || res === undefined) {
    throw new Error("上传未完成（无响应）。");
  }
  if (res.status < 200 || res.status >= 300) {
    let detail = (res.body ?? "").slice(0, 500);
    try {
      const j = JSON.parse(res.body) as { error?: string; message?: string };
      if (typeof j.message === "string") detail = j.message;
      else if (typeof j.error === "string") detail = j.error;
    } catch {
      /* keep slice */
    }
    throw new Error(`附件上传失败（HTTP ${res.status}）${detail ? `: ${detail}` : ""}`);
  }
}

async function tryGetLocalFileSize(uri: string): Promise<number | undefined> {
  try {
    const inf = await getInfoAsync(uri);
    if (inf.exists && "size" in inf && typeof inf.size === "number") return inf.size;
  } catch {
    /* ignore */
  }
  return undefined;
}

function shouldTryNativeStoragePipe(uri: string): boolean {
  if (Platform.OS === "web") return false;
  return (
    uri.startsWith("file://") ||
    uri.startsWith("content://") ||
    uri.startsWith("ph://") ||
    uri.startsWith("assets-library://")
  );
}

/**
 * Read into memory for web / 回退路径。`fetch(file://)` on RN 常空；本机优先已走 uploadAsync。
 */
async function readUriToUint8Array(uri: string): Promise<Uint8Array> {
  const useNative =
    Platform.OS !== "web" &&
    (uri.startsWith("file://") ||
      uri.startsWith("content://") ||
      uri.startsWith("ph://") ||
      uri.startsWith("assets-library://"));

  if (useNative) {
    try {
      const f = new ExpoFsFile(uri);
      if (!f.exists) {
        throw new Error("文件不存在或已被系统清理，请重新选择。");
      }
      if (f.size === 0) {
        throw new Error("所选文件大小为 0，无法上传。");
      }
      const bytes = await f.bytes();
      if (bytes.byteLength === 0) {
        throw new Error(
          "读取到空内容。文档请勾选「复制到应用缓存」；图片建议用「相册图片」添加。",
        );
      }
      return bytes;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!msg.includes("文件") && !msg.includes("空")) {
        console.warn("[chatAttachmentUpload] ExpoFsFile.bytes failed, trying legacy:", e);
      } else {
        throw e instanceof Error ? e : new Error(msg);
      }
    }

    const info = await getInfoAsync(uri);
    if (!info.exists) {
      throw new Error("文件不存在或已被系统清理，请重新选择。");
    }
    if ("isDirectory" in info && info.isDirectory) {
      throw new Error("不支持上传文件夹，请选择单个文件。");
    }
    const declared =
      "size" in info && typeof info.size === "number" ? info.size : undefined;
    if (declared === 0) {
      throw new Error("所选文件大小为 0，无法上传。");
    }
    if (typeof declared === "number" && declared > MAX_LEGACY_BASE64_READ_BYTES) {
      throw new Error(
        `文件约 ${formatAttachmentBytes(declared)}，无法装入内存上传。请先压缩/拆分，或确认已安装含「直传」修复的版本。`,
      );
    }
    const b64 = await readAsStringAsync(uri, { encoding: EncodingType.Base64 });
    return base64ToUint8Array(b64);
  }

  const res = await fetch(uri);
  if (!res.ok) {
    throw new Error(`无法读取文件（HTTP ${res.status}）。`);
  }
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength === 0) {
    throw new Error("读取到空文件，请重新选择。");
  }
  return buf;
}

function emitProgress(
  onProgress: ((e: AttachmentUploadProgressEvent) => void) | undefined,
  e: AttachmentUploadProgressEvent,
) {
  try {
    onProgress?.(e);
  } catch (err) {
    console.warn("[chatAttachmentUpload] onProgress error:", err);
  }
}

async function assertAttachmentSizeWithinLimit(uri: string, label: string): Promise<number | undefined> {
  let bytes: number | undefined = await tryGetLocalFileSize(uri);
  if (bytes === undefined && Platform.OS !== "web" && uri.startsWith("file://")) {
    try {
      const f = new ExpoFsFile(uri);
      if (f.exists && typeof f.size === "number") bytes = f.size;
    } catch {
      /* ignore */
    }
  }
  if (typeof bytes === "number" && bytes > MAX_CHAT_ATTACHMENT_BYTES) {
    throw new Error(
      `「${label}」约 ${formatAttachmentBytes(bytes)}，超过单附件上限 ${formatAttachmentBytes(MAX_CHAT_ATTACHMENT_BYTES)}。` +
        `几百 MB 的 XML 在手机上会传很久，且对话里只会解析其中一小段文本。请改用：导出较短时间范围、拆成多个小文件、或压缩后再试。`,
    );
  }
  return bytes;
}

async function uploadSinglePendingAttachment(
  userId: string,
  p: PendingAttachment,
  idx: number,
  total: number,
  accessToken: string,
  onProgress?: (e: AttachmentUploadProgressEvent) => void,
): Promise<ChatAttachmentRef> {
  const label = displayFileNameFromUri(p.file_name, p.uri, p.kind === "image" ? "图片" : "附件");
  const safe = sanitizeSegment(label);
  const storage_path = `${userId}/${randomObjectId()}_${safe}`;
  const mime = p.mime_type || "application/octet-stream";

  const declaredSize = await assertAttachmentSizeWithinLimit(p.uri, label);

  emitProgress(onProgress, {
    fileIndex: idx,
    fileTotal: total,
    fileName: label,
    phase: "read",
    bytes: declaredSize ?? 0,
  });

  let byteLengthForUi = declaredSize ?? 0;
  let usedNativePipe = false;

  if (shouldTryNativeStoragePipe(p.uri)) {
    emitProgress(onProgress, {
      fileIndex: idx,
      fileTotal: total,
      fileName: label,
      phase: "upload",
      bytes: byteLengthForUi,
    });
    try {
      await uploadStorageFromDeviceFileUri(p.uri, storage_path, mime, accessToken, {
        fileIndex: idx,
        fileTotal: total,
        fileName: label,
        declaredSize: declaredSize,
        onProgress,
      });
      usedNativePipe = true;
    } catch (e) {
      const sz = declaredSize;
      if (typeof sz === "number" && sz > MAX_LEGACY_BASE64_READ_BYTES) {
        throw e instanceof Error ? e : new Error(String(e));
      }
      console.warn("[chatAttachmentUpload] native pipe failed, falling back:", e);
    }
  }

  if (!usedNativePipe) {
    const bytes = await readUriToUint8Array(p.uri);
    byteLengthForUi = bytes.byteLength;

    emitProgress(onProgress, {
      fileIndex: idx,
      fileTotal: total,
      fileName: label,
      phase: "upload",
      bytes: byteLengthForUi,
    });

    const { error } = await supabase.storage.from(STORAGE_BUCKET).upload(storage_path, bytes, {
      contentType: mime,
      upsert: false,
    });

    if (error) {
      throw new Error(error.message || "附件上传失败");
    }
  }

  emitProgress(onProgress, {
    fileIndex: idx,
    fileTotal: total,
    fileName: label,
    phase: "done",
    bytes: byteLengthForUi || 1,
  });

  return {
    storage_path,
    file_name: label,
    mime_type: mime,
    kind: p.kind,
  };
}

/**
 * Upload picked files to private bucket `chat-attachments/{userId}/{uuid}_{name}`.
 * On iOS/Android，优先 **直传**；多附件 **并行** 以缩短总等待时间。
 */
export async function uploadPendingAttachments(
  userId: string,
  pending: PendingAttachment[],
  onProgress?: (e: AttachmentUploadProgressEvent) => void,
): Promise<ChatAttachmentRef[]> {
  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    throw new Error("请先登录后再上传附件。");
  }

  const total = pending.length;
  if (total === 0) return [];

  return Promise.all(
    pending.map((p, idx) =>
      uploadSinglePendingAttachment(userId, p, idx, total, accessToken, onProgress),
    ),
  );
}

export async function createAttachmentSignedUrl(
  storagePath: string,
  expiresSec = 3600,
): Promise<string | null> {
  const { data, error } = await supabase.storage
    .from(STORAGE_BUCKET)
    .createSignedUrl(storagePath, expiresSec);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}
