// @ts-nocheck
/**
 * Oestra AI chat — domain pipeline (canonical in / out).
 * Invoked from `chat/index.ts` IM gateway ingress after CanonicalEvent is built.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";

import {
  CANONICAL_SCHEMA_VERSION,
  type CanonicalEvent,
  type CanonicalResponse,
  newCanonicalResponseId,
} from "../../domain/canonical/types.ts";
import type { ConversationProvider } from "../../domain/contracts/conversation-provider.ts";
import { PipelineHttpError } from "../pipeline-http-error.ts";
import { computeAndUpsertDailyDimensions } from "../../../tide-star/compute-daily-dimensions.ts";

/** 与 App `healthSync`（约 120d）对齐：云端 health_records 作为建档 + 全会话的长期底座。 */
const CONTEXT_HEALTH_RECORDS_DAYS = 120;
/** 主观 symptom_logs 与客观数据同屏对照。 */
const CONTEXT_SYMPTOM_LOGS_DAYS = 90;
const HEALTH_RECORDS_QUERY_LIMIT = 1200;
const SYMPTOM_LOGS_QUERY_LIMIT = 450;
/** 写入 system prompt 的行数上限（防 token 爆炸；其余仍在库）。 */
const HEALTH_RECORDS_PROMPT_MAX_ROWS = 280;
const SYMPTOM_LOG_PROMPT_MAX_ROWS = 160;

function isoDateDaysAgo(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
}

interface ChatAttachmentRef {
  storage_path: string;
  file_name: string;
  mime_type: string;
  kind: "image" | "file";
}

interface PendingClarification {
  category: string;
  value: string;
  question: string | null;
}

interface ChatClientHints {
  pending_clarifications?: PendingClarification[];
  checkin_dimensions?: string[];
  body_checkin_done_today?: boolean;
}

interface ExtractionItem {
  category: string;
  value: string;
  severity: number | null;
  confidence: number;
  needs_clarification: boolean;
  clarification_question: string | null;
}

interface ExtractionResult {
  extractions: ExtractionItem[];
  is_aha_moment: boolean;
  topics: string[];
  overall_state: "positive" | "neutral" | "negative" | "unclear";
  should_checkin: boolean;
  checkin_dimensions: string[];
}

function base64FromBytes(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary);
}

/** Raster types Claude accepts as image blocks (https://docs.anthropic.com). */
function anthropicImageMediaType(mimeLower: string): "image/jpeg" | "image/png" | "image/gif" | "image/webp" | null {
  if (mimeLower === "image/png") return "image/png";
  if (mimeLower === "image/webp") return "image/webp";
  if (mimeLower === "image/gif") return "image/gif";
  if (mimeLower === "image/jpeg" || mimeLower === "image/jpg") return "image/jpeg";
  return null;
}

/**
 * Heuristic: PDF / ZIP(docx) / random binary → UTF-8 解码多为乱码或高控制字符比例。
 * 仍把摘录交给模型，并打标说明，避免「一切附件」只有一行「读不了」。
 */
function attachmentLooksBinaryAfterUtf8(bytes: Uint8Array, decoded: string): boolean {
  if (bytes.length >= 4) {
    if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return true; // %PDF
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) return true; // ZIP (xlsx/docx/apk 等)
  }
  const sample = Math.min(bytes.length, 32768);
  let zeros = 0;
  for (let i = 0; i < sample; i++) {
    if (bytes[i] === 0) zeros++;
  }
  if (sample > 400 && zeros / sample > 0.002) return true;

  const dLen = Math.min(decoded.length, 12000);
  if (dLen > 80) {
    let fffd = 0;
    let ctrl = 0;
    for (let i = 0; i < dLen; i++) {
      const c = decoded.charCodeAt(i);
      if (c === 0xfffd) fffd++;
      if (c < 32 && c !== 9 && c !== 10 && c !== 13) ctrl++;
    }
    if (fffd / dLen > 0.02) return true;
    if (ctrl / dLen > 0.06) return true;
  }
  return false;
}

async function resolveAttachmentPayload(
  admin: ReturnType<typeof createClient>,
  userId: string,
  raw: ChatAttachmentRef[],
): Promise<{
  meta: ChatAttachmentRef[];
  imageBlocks: Record<string, unknown>[];
  extractedText: string;
}> {
  if (!raw?.length) {
    return { meta: [], imageBlocks: [], extractedText: "" };
  }

  const meta: ChatAttachmentRef[] = [];
  const imageBlocks: Record<string, unknown>[] = [];
  let extractedText = "";

  const prefix = `${userId}/`;
  for (const a of raw.slice(0, 8)) {
    const path = typeof a.storage_path === "string" ? a.storage_path.trim() : "";
    if (!path.startsWith(prefix)) {
      continue;
    }
    const mimeRaw = (a.mime_type || "application/octet-stream").toLowerCase();
    const name = String(a.file_name || "file").slice(0, 240);
    const kind = a.kind === "image" ? "image" : "file";
    meta.push({
      storage_path: path,
      file_name: name,
      mime_type: mimeRaw,
      kind,
    });

    const { data: blob, error } = await admin.storage.from("chat-attachments").download(path);
    if (error || !blob) {
      console.warn("attachment download:", path, error?.message);
      continue;
    }

    const buf = await blob.arrayBuffer();
    const bytes = new Uint8Array(buf);

    const asImage = anthropicImageMediaType(mimeRaw);
    if (asImage && (kind === "image" || kind === "file")) {
      imageBlocks.push({
        type: "image",
        source: {
          type: "base64",
          media_type: asImage,
          data: base64FromBytes(bytes),
        },
      });
      continue;
    }

    // 其余附件：统一按 UTF-8 展开进上下文（不再按扩展名/MIME 白名单过滤）。
    let decoded = "";
    try {
      decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    } catch (_) {
      extractedText += `\n\n--- 文件: ${name} (${mimeRaw}) — UTF-8 解码异常，字节约 ${bytes.byteLength} ---\n`;
      continue;
    }

    const binaryish = attachmentLooksBinaryAfterUtf8(bytes, decoded);
    const maxChars = binaryish ? 12000 : 80000;
    const note = binaryish
      ? `（服务端按 UTF-8 有损解码；疑似 PDF/Office/压缩包或其它二进制，正文可能含乱码。可改传 CSV/纯文本/解压后的 XML，或用相册上传 PNG/JPEG/WebP/GIF 截图。原始约 ${bytes.byteLength} 字节）`
      : `（约 ${bytes.byteLength} 字节）`;
    const body = decoded.slice(0, maxChars);
    extractedText += `\n\n--- 文件: ${name} | ${mimeRaw} ${note} ---\n${body}`;
  }

  return { meta, imageBlocks, extractedText };
}

async function ingestSymptomRowsFromAttachmentText(
  admin: ReturnType<typeof createClient>,
  userId: string,
  extractedText: string,
): Promise<{ inserted: number }> {
  const t = extractedText.trim();
  if (t.length < 12) return { inserted: 0 };

  const lines = t.split(/\r?\n/).slice(0, 300);
  let inserted = 0;
  const isoRe = /(\d{4}-\d{2}-\d{2})/;

  for (const line of lines) {
    const m = line.match(isoRe);
    if (!m) continue;
    const day = m[1]!;
    const rest = line.replace(m[0]!, "").trim().slice(0, 800);
    if (rest.length < 2) continue;

    const { error } = await admin.from("symptom_logs").insert({
      user_id: userId,
      logged_on: day,
      log_type: "attachment_note",
      symptom: rest,
      severity: null,
      notes: "chat_attachment_import",
      source: "chat_import",
    });
    if (!error) inserted += 1;
    if (inserted >= 100) break;
  }

  return { inserted };
}

function buildAnthropicMessages(
  rows: { role: string; content: string }[],
  extraTextForLastUser: string,
  imageBlocks: Record<string, unknown>[],
): { role: string; content: unknown }[] {
  const out: { role: string; content: unknown }[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const isLastUser = i === rows.length - 1 && row.role === "user";
    if (isLastUser && (extraTextForLastUser.length > 0 || imageBlocks.length > 0)) {
      let text = row.content;
      if (extraTextForLastUser.trim()) {
        text += `\n\n--- 附件文本摘录 ---\n${extraTextForLastUser.slice(0, 90000)}`;
      }
      const content: unknown[] = [{ type: "text", text }, ...imageBlocks];
      out.push({ role: "user", content });
    } else {
      out.push({ role: row.role, content: row.content });
    }
  }
  return out;
}

function categoryLabel(cat: string): string {
  const labels: Record<string, string> = {
    reproductive: "生殖与周期",
    sleep: "睡眠",
    heart: "心率与自主神经",
    activity: "运动与活动",
    body: "身体指标",
    nutrition: "营养",
    mental: "心理",
    symptom: "月经症状",
  };
  return labels[cat] || cat;
}

function edgeResolveCurrentCycleState(params: {
  loggedPeriodStartIso: string;
  typicalCycleLengthDays?: number;
  typicalPeriodLengthDays?: number;
  todayIso?: string;
}): {
  cycleDay: number;
  effectivePeriodStartIso: string;
  phase: "menstrual" | "follicular" | "ovulation" | "luteal";
} | null {
  const logged = params.loggedPeriodStartIso.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(logged);
  if (!m) return null;

  const todayIso = params.todayIso ?? edgeUtcTodayIso();
  const periodStart = new Date(logged + "T12:00:00Z");
  const todayDate = new Date(todayIso + "T12:00:00Z");
  if (Number.isNaN(periodStart.getTime()) || Number.isNaN(todayDate.getTime())) return null;

  const cycleLen = Math.min(45, Math.max(21, Math.round(params.typicalCycleLengthDays ?? 28)));
  const bleed = Math.min(10, Math.max(2, Math.round(params.typicalPeriodLengthDays ?? 5)));

  const rawDay = Math.floor((todayDate.getTime() - periodStart.getTime()) / 86400000) + 1;
  const safeRaw = Math.max(1, rawDay);
  const cyclesRolled = Math.floor((safeRaw - 1) / cycleLen);
  const cycleDay = ((safeRaw - 1) % cycleLen) + 1;
  const effectivePeriodStartIso =
    edgeShiftIsoDate(logged, cyclesRolled * cycleLen) ?? logged;

  let phase: "menstrual" | "follicular" | "ovulation" | "luteal" = "luteal";
  if (cycleDay <= bleed) phase = "menstrual";
  else {
    const ovulationDay = Math.min(Math.max(bleed + 3, cycleLen - 14), cycleLen - 10);
    if (cycleDay < ovulationDay - 1) phase = "follicular";
    else if (cycleDay <= ovulationDay + 1) phase = "ovulation";
  }

  return { cycleDay, effectivePeriodStartIso, phase };
}

function deriveCycleContextForUser(
  recentCycles: Record<string, unknown>[],
  hormoneProfile: Record<string, unknown> | null,
): { cycleDay: number | null; cyclePhaseEn: string | null; cycleInfo: string } {
  let cycleInfo = "周期信息暂未记录。";
  let cycleDay: number | null = null;
  let cyclePhaseEn: string | null = null;

  if (recentCycles.length > 0) {
    const lastStart = recentCycles[0]!.period_start as string;
    const typicalLength = (hormoneProfile?.typical_cycle_length_days as number) || 28;
    const typicalBleed = (hormoneProfile?.typical_period_length_days as number) || 5;
    const resolved = edgeResolveCurrentCycleState({
      loggedPeriodStartIso: lastStart,
      typicalCycleLengthDays: typicalLength,
      typicalPeriodLengthDays: typicalBleed,
    });

    if (resolved) {
      cycleDay = resolved.cycleDay;
      cyclePhaseEn = resolved.phase;

      const phaseZh: Record<string, string> = {
        menstrual: "月经期",
        follicular: "卵泡期",
        ovulation: "排卵期附近",
        luteal: "黄体期",
      };

      cycleInfo =
        `当前约为周期第${cycleDay}天，处于${phaseZh[resolved.phase] ?? "黄体期"}。` +
        `上次月经开始于 ${lastStart}。典型周期长度 ${typicalLength} 天。`;
    }
  }

  return { cycleDay, cyclePhaseEn, cycleInfo };
}

function mapExtractionCategoryToLogType(category: string): string {
  switch (category) {
    case "mood":
      return "mood";
    case "symptom":
      return "symptom";
    case "energy":
      return "energy";
    case "sleep":
      return "sleep";
    case "activity":
      return "exercise";
    case "diet":
      return "diet";
    case "medication":
    case "medical_visit":
    case "relationship":
      return "other";
    default:
      return "symptom";
  }
}

function parseJsonFromHaiku(text: string): unknown {
  const t = text.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)```$/m.exec(t);
  const inner = fence ? fence[1]!.trim() : t;
  return JSON.parse(inner);
}

function emptyExtraction(): ExtractionResult {
  return {
    extractions: [],
    is_aha_moment: false,
    topics: [],
    overall_state: "unclear",
    should_checkin: false,
    checkin_dimensions: [],
  };
}

async function extractStructuredMetadata(
  anthropicKey: string,
  userMessage: string,
  aiReply: string,
  cycleDay: number | null,
  cyclePhase: string | null,
  recentExtractions: unknown[],
): Promise<ExtractionResult> {
  const extractModel = Deno.env.get("ANTHROPIC_EXTRACT_MODEL") ?? "claude-3-5-haiku-20241022";

  const extractionPrompt = `你是一个健康数据提取器。从用户的对话消息中提取结构化的健康信息。

用户消息：${JSON.stringify(userMessage)}
AI回复：${JSON.stringify(aiReply)}
当前周期阶段：${cyclePhase || "未知"}，周期第${cycleDay ?? "?"}天
最近3天已提取的数据：${JSON.stringify(recentExtractions)}

请返回纯JSON（不要markdown代码块），格式如下：
{
  "extractions": [
    {
      "category": "mood|symptom|energy|sleep|activity|diet|medication|medical_visit|relationship",
      "value": "具体值，如'烦躁'、'头痛'、'失眠'",
      "severity": null,
      "confidence": 0.85,
      "needs_clarification": false,
      "clarification_question": null
    }
  ],
  "is_aha_moment": false,
  "topics": ["相关话题标签"],
  "overall_state": "positive|neutral|negative|unclear",
  "should_checkin": false,
  "checkin_dimensions": []
}

提取规则：
1. 只提取用户明确表达或强烈暗示的信息，不要过度推断
2. "好累"可能是身体疲劳也可能是情绪倦怠——confidence设为0.5，needs_clarification设为true
3. "今天头痛得厉害"明确且具体——confidence设为0.95，不需要追问
4. "有点不舒服"太模糊——confidence设为0.3，需要追问"哪里不舒服？"
5. severity从用户的语气强度推断："有点"=2, "挺"=3, "很"=4, "特别/非常"=5
6. 用户说"心情还可以/还行/不错"等，category设为mood，value保留原话（如"还可以"），confidence>=0.85
7. 如果用户消息里没有任何健康相关信息，返回空的extractions数组
8. is_aha_moment只有在AI回复中包含跨症状关联洞察时才为true
9. should_checkin：如果今天还没有做过身体check-in，且对话进行到自然可以问一句的时候，设为true
10. checkin_dimensions：基于当前周期阶段选择最相关的2个维度：
   - 月经期：['痛经程度', '出血量']
   - 卵泡期：['能量', '心情']
   - 排卵期：['能量', '身体感觉']
   - 黄体期前期：['食欲', '情绪']
   - 黄体期后期：['情绪波动', '睡眠']

只返回JSON，不要任何其他文字。`;

  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": anthropicKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: extractModel,
        max_tokens: 600,
        messages: [{ role: "user", content: extractionPrompt }],
      }),
    });

    const data = await response.json();
    if (!response.ok) {
      console.warn("extractStructuredMetadata Anthropic:", data);
      return emptyExtraction();
    }

    const textBlock = data?.content?.find((b: { type?: string }) => b?.type === "text");
    const text = typeof textBlock?.text === "string" ? textBlock.text : "";
    if (!text) return emptyExtraction();

    const parsed = parseJsonFromHaiku(text) as ExtractionResult;
    if (!parsed || typeof parsed !== "object") return emptyExtraction();
    if (!Array.isArray(parsed.extractions)) parsed.extractions = [];
    if (!Array.isArray(parsed.topics)) parsed.topics = [];
    if (typeof parsed.is_aha_moment !== "boolean") parsed.is_aha_moment = false;
    if (!parsed.overall_state) parsed.overall_state = "unclear";
    if (typeof parsed.should_checkin !== "boolean") parsed.should_checkin = false;
    if (!Array.isArray(parsed.checkin_dimensions)) parsed.checkin_dimensions = [];
    return parsed;
  } catch (e) {
    console.warn("extractStructuredMetadata parse:", e);
    return emptyExtraction();
  }
}

export interface RunChatPipelineContext {
  event: CanonicalEvent;
  admin: ReturnType<typeof createClient>;
  user: { id: string };
  anthropicKey: string;
  conversation: ConversationProvider;
}

/**
 * Core LLM + persistence path. Input is always CanonicalEvent (not raw HTTP / Slack payload).
 */
export async function runChatPipelineFromCanonical(ctx: RunChatPipelineContext): Promise<CanonicalResponse> {
  const { event, admin, user, anthropicKey, conversation } = ctx;

  try {
    const message = typeof event.message.text === "string" ? event.message.text.trim() : "";
    const attachmentsIn = Array.isArray(event.message.attachments) ? event.message.attachments : [];
    const clientHints =
      event.message.client_hints && typeof event.message.client_hints === "object"
        ? event.message.client_hints
        : {};
    if (!message && attachmentsIn.length === 0) {
      throw new PipelineHttpError(400, { error: "message or attachments is required" });
    }

    let attachmentPayload = null;
    try {
      attachmentPayload = await resolveAttachmentPayload(admin, user.id, attachmentsIn);
    } catch (e) {
      console.error("resolveAttachmentPayload:", e);
      throw new PipelineHttpError(400, { error: "Could not load attachments" });
    }

    const sessionTitle =
      message.slice(0, 50) ||
      (attachmentsIn[0]?.file_name ? String(attachmentsIn[0].file_name).slice(0, 50) : "附件");

    const { conversation_id: currentSessionId } = await conversation.resolveSession({
      tenant_id: event.tenant.id,
      principal_id: user.id,
      conversation_id: event.conversation.id || null,
      title_hint: sessionTitle,
    });

    const userDisplayContent = message || "（见附件）";
    const userMetadata =
      attachmentPayload?.meta?.length > 0 ? { attachments: attachmentPayload.meta } : null;

    await conversation.saveTurn({
      conversation_id: currentSessionId,
      principal_id: user.id,
      user_text: userDisplayContent,
      user_metadata: userMetadata,
    });

    const hintSource =
      message +
      (attachmentPayload?.extractedText
        ? `\n\n${attachmentPayload.extractedText.slice(0, 12000)}`
        : "");

    let cycleHintsApplied = null;
    try {
      cycleHintsApplied = await applyCycleHintsFromUserMessage(admin, user.id, hintSource);
    } catch (e) {
      console.error("applyCycleHintsFromUserMessage:", e);
    }

    let healthImportResult = { inserted: 0 };
    try {
      healthImportResult = await ingestSymptomRowsFromAttachmentText(
        admin,
        user.id,
        attachmentPayload?.extractedText ?? "",
      );
    } catch (e) {
      console.error("ingestSymptomRowsFromAttachmentText:", e);
    }

    const healthWindowStart = isoDateDaysAgo(CONTEXT_HEALTH_RECORDS_DAYS);
    const symptomWindowStart = isoDateDaysAgo(CONTEXT_SYMPTOM_LOGS_DAYS);
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000)
      .toISOString()
      .split("T")[0];

    const todayIso = new Date().toISOString().split("T")[0]!;

    const [
      profileResult,
      hormoneResult,
      insightResult,
      cycleResult,
      symptomResult,
      healthRecordsResult,
      recentAiExtractResult,
      dailyDimensionsResult,
    ] = await Promise.all([
      admin.from("profiles").select("*").eq("id", user.id).maybeSingle(),
      admin.from("hormone_profiles").select("*").eq("user_id", user.id).maybeSingle(),
      admin
        .from("user_insights")
        .select("*")
        .eq("user_id", user.id)
        .eq("is_current", true)
        .maybeSingle(),
      admin
        .from("cycle_logs")
        .select("*")
        .eq("user_id", user.id)
        .order("period_start", { ascending: false })
        .limit(3),
      admin
        .from("symptom_logs")
        .select("*")
        .eq("user_id", user.id)
        .gte("logged_on", symptomWindowStart)
        .order("logged_on", { ascending: false })
        .limit(SYMPTOM_LOGS_QUERY_LIMIT),
      admin
        .from("health_records")
        .select(
          "category, data_type, value_numeric, value_text, unit, recorded_date, cycle_day, cycle_phase",
        )
        .eq("user_id", user.id)
        .gte("recorded_date", healthWindowStart)
        .order("recorded_date", { ascending: false })
        .limit(HEALTH_RECORDS_QUERY_LIMIT),
      admin
        .from("symptom_logs")
        .select("logged_on, log_type, symptom, severity, notes")
        .eq("user_id", user.id)
        .eq("source", "ai_extracted")
        .gte("logged_on", threeDaysAgo)
        .order("logged_on", { ascending: false })
        .limit(40),
      admin
        .from("daily_dimensions")
        .select("*")
        .eq("user_id", user.id)
        .eq("date", todayIso)
        .maybeSingle(),
    ]);

    const historyChrono = await conversation.loadRecentContext({
      conversation_id: currentSessionId,
      limit: 20,
    });

    const allSymptomRows = (symptomResult.data ?? []) as Record<string, unknown>[];
    /** 主观层：排除设备同步行（设备数据以 health_records 为准）。 */
    const subjectiveSymptoms = allSymptomRows.filter(
      (s) => s.source !== "healthkit" && s.source !== "health_connect",
    );
    const symptomQueriedCount = subjectiveSymptoms.length;
    const recentSubjectiveSymptoms = subjectiveSymptoms.slice(0, SYMPTOM_LOG_PROMPT_MAX_ROWS);

    const healthRecordsRaw = (healthRecordsResult.data ?? []) as Record<string, unknown>[];
    const healthQueriedCount = healthRecordsRaw.length;
    const healthRecordsRows = healthRecordsRaw.slice(0, HEALTH_RECORDS_PROMPT_MAX_ROWS);
    const recentExtractions = recentAiExtractResult.data ?? [];

    const { cycleDay, cyclePhaseEn, cycleInfo } = deriveCycleContextForUser(
      cycleResult.data ?? [],
      hormoneResult.data as Record<string, unknown> | null,
    );

    const pendingFromClient = Array.isArray(clientHints.pending_clarifications)
      ? clientHints.pending_clarifications
      : [];
    const checkinDimsFromClient = Array.isArray(clientHints.checkin_dimensions)
      ? clientHints.checkin_dimensions
      : [];
    const bodyCheckinDone = Boolean(clientHints.body_checkin_done_today);
    const logDate =
      typeof clientHints.client_local_date === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(clientHints.client_local_date)
        ? clientHints.client_local_date
        : todayIso;

    const systemPrompt = buildSystemPrompt({
      profile: profileResult.data,
      hormoneProfile: hormoneResult.data,
      insight: insightResult.data,
      recentSymptoms: recentSubjectiveSymptoms,
      healthRecordsRows,
      healthContextMeta: {
        healthWindowDays: CONTEXT_HEALTH_RECORDS_DAYS,
        symptomWindowDays: CONTEXT_SYMPTOM_LOGS_DAYS,
        healthQueriedCount,
        healthPromptRows: healthRecordsRows.length,
        symptomQueriedCount,
        symptomPromptRows: recentSubjectiveSymptoms.length,
      },
      cycleInfoBlock: cycleInfo,
      pendingClarifications: pendingFromClient as PendingClarification[],
      checkinDimensions: checkinDimsFromClient as string[],
      bodyCheckinDoneToday: bodyCheckinDone,
      todayDimensions: dailyDimensionsResult.data as Record<string, unknown> | null,
    });

    const historyRows = historyChrono.filter(
      (m: { role: string }) => m.role === "user" || m.role === "assistant",
    ) as { role: string; content: string }[];

    const anthropicMessages = buildAnthropicMessages(
      historyRows,
      attachmentPayload?.extractedText ?? "",
      attachmentPayload?.imageBlocks ?? [],
    );

    const anthropicResp = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": anthropicKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: Deno.env.get("ANTHROPIC_MODEL") ?? "claude-sonnet-4-5-20250929",
        max_tokens: 1024,
        system: systemPrompt,
        messages: anthropicMessages,
      }),
    });

    const aiData = await anthropicResp.json();
    if (!anthropicResp.ok) {
      console.error("Anthropic error:", aiData);
      throw new PipelineHttpError(
        anthropicResp.status >= 400 && anthropicResp.status < 600 ? anthropicResp.status : 502,
        {
          error:
            aiData?.error?.message ||
            aiData?.message ||
            "Anthropic request failed",
        },
      );
    }

    const textBlock = aiData?.content?.find((b: { type?: string }) => b?.type === "text");
    const aiReply =
      typeof textBlock?.text === "string" ? textBlock.text : aiData?.content?.[0]?.text;
    if (!aiReply || typeof aiReply !== "string") {
      throw new PipelineHttpError(502, { error: "No AI reply text in response" });
    }

    const structured = await extractStructuredMetadata(
      anthropicKey,
      message,
      aiReply,
      cycleDay,
      cyclePhaseEn,
      recentExtractions,
    );

    const firstMood = structured.extractions.find((e) => e.category === "mood");
    const metadata = mergeChatMetadata(
      {
        structured_extraction: structured,
        extracted_mood: firstMood?.value ?? undefined,
        is_aha_moment: structured.is_aha_moment,
        topics: structured.topics,
        overall_state: structured.overall_state,
      },
      cycleHintsApplied,
      healthImportResult.inserted > 0 ? { health_import_rows: healthImportResult.inserted } : null,
    );

    try {
      await persistChatDerivedMemory(admin, user.id, message);
    } catch (e) {
      console.error("persistChatDerivedMemory:", e);
    }

    for (const extraction of structured.extractions) {
      const subjective = ["mood", "energy", "sleep", "diet", "activity"].includes(extraction.category);
      const minConfidence = subjective ? 0.6 : 0.8;
      if (extraction.confidence >= minConfidence && !extraction.needs_clarification) {
        const logType = mapExtractionCategoryToLogType(extraction.category);
        const { error: symErr } = await admin.from("symptom_logs").insert({
          user_id: user.id,
          logged_on: logDate,
          log_type: logType,
          symptom: extraction.value,
          severity: extraction.severity,
          source: "ai_extracted",
          notes: `Auto-extracted from chat. Confidence: ${extraction.confidence}`,
        });
        if (symErr) {
          console.warn("symptom_logs ai_extracted insert:", symErr.message);
        }
      }
    }

    try {
      await computeAndUpsertDailyDimensions(admin, user.id, logDate, {
        force: true,
        anthropicKey,
      });
    } catch (e) {
      console.warn("Tide Star recalc after chat:", e);
    }

    const pending_clarifications = structured.extractions
      .filter((e) => e.needs_clarification)
      .map((e) => ({
        category: e.category,
        value: e.value,
        question: e.clarification_question,
      }));

    const should_checkin = Boolean(structured.should_checkin && !bodyCheckinDone);
    const checkin_dimensions_out = should_checkin ? structured.checkin_dimensions : [];

    await conversation.updateSessionState({
      conversation_id: currentSessionId,
      principal_id: user.id,
      assistant_text: aiReply,
      assistant_metadata: metadata && Object.keys(metadata).length > 0 ? metadata : null,
    });

    const metaOut: Record<string, unknown> = {
      ...(metadata && typeof metadata === "object" ? metadata : {}),
      pending_clarifications,
      should_checkin,
      checkin_dimensions: checkin_dimensions_out,
    };

    return {
      schema_version: CANONICAL_SCHEMA_VERSION,
      response_id: newCanonicalResponseId(),
      response_type: "message",
      channel_type: event.channel_type,
      tenant_id: event.tenant.id,
      conversation_id: currentSessionId,
      thread_id: null,
      reply_to_message_id: event.message.message_id ?? null,
      delivery_mode: "reply",
      blocks: [{ type: "markdown", text: aiReply }],
      fallback_text: aiReply,
      metadata: metaOut,
    };
  } catch (e) {
    if (e instanceof PipelineHttpError) throw e;
    console.error("chat pipeline error:", e);
    throw new PipelineHttpError(500, { error: "Something went wrong. Please try again." });
  }
}

function buildSystemPrompt(context: {
  profile: Record<string, unknown> | null;
  hormoneProfile: Record<string, unknown> | null;
  insight: Record<string, unknown> | null;
  recentSymptoms: Record<string, unknown>[];
  healthRecordsRows: Record<string, unknown>[];
  healthContextMeta: {
    healthWindowDays: number;
    symptomWindowDays: number;
    healthQueriedCount: number;
    healthPromptRows: number;
    symptomQueriedCount: number;
    symptomPromptRows: number;
  };
  cycleInfoBlock: string;
  pendingClarifications: PendingClarification[];
  checkinDimensions: string[];
  bodyCheckinDoneToday: boolean;
  todayDimensions: Record<string, unknown> | null;
}): string {
  const {
    profile,
    hormoneProfile,
    insight,
    recentSymptoms,
    healthRecordsRows,
    healthContextMeta,
    cycleInfoBlock,
    pendingClarifications,
    checkinDimensions,
    bodyCheckinDoneToday,
    todayDimensions,
  } = context;

  const cycleInfo = cycleInfoBlock;

  const sw = healthContextMeta.symptomWindowDays;
  let symptomSummary = `最近${sw}天内没有主观症状/情绪记录（手动、对话抽取或附件导入）。`;
  if (recentSymptoms.length > 0) {
    const summaryItems = recentSymptoms.map((s) => {
      const lt = (s.log_type as string) || "symptom";
      const sym = (s.symptom as string) || "";
      const sev = s.severity != null ? String(s.severity) : "未评分";
      const day = s.logged_on as string;
      const src = (s.source as string) || "manual";
      return `${day}: ${lt} — ${sym} (${sev}) [${src}]`;
    });
    const symCap =
      healthContextMeta.symptomQueriedCount > healthContextMeta.symptomPromptRows
        ? `（云端该窗口共 ${healthContextMeta.symptomQueriedCount} 条，下文展示最近 ${healthContextMeta.symptomPromptRows} 条）`
        : "";
    symptomSummary = `最近${sw}天主观记录${symCap}：\n${summaryItems.join("\n")}`;
  }

  const hw = healthContextMeta.healthWindowDays;
  let healthDataSummary = `用户未连接健康数据设备，或最近${hw}天内无 health_records 行（需先在 App 完成同步）。`;
  if (healthRecordsRows.length > 0) {
    const byCategory: Record<string, Record<string, unknown>[]> = {};
    for (const record of healthRecordsRows) {
      const cat = (record.category as string) || "other";
      if (!byCategory[cat]) byCategory[cat] = [];
      byCategory[cat]!.push(record);
    }
    const capNote =
      healthContextMeta.healthQueriedCount > healthContextMeta.healthPromptRows
        ? `\n说明：云端该窗口内共拉取 ${healthContextMeta.healthQueriedCount} 条设备样本，下文按时间倒序展示其中 ${healthContextMeta.healthPromptRows} 条以控制长度；**更早日期的数据仍在库表 health_records 中**，解释长期节律、经前后对比时可合理推断整体趋势，不要假装「只有下文这几天」。若用户追问具体某日而你未在下文看到，可诚实说单日明细可能在未展开的同步记录里。\n`
        : `\n说明：以下为该用户在最近约 ${hw} 天内已同步的设备客观数据，是其身体节律的长期背景之一。\n`;
    healthDataSummary = `用户的健康设备数据（最近约 ${hw} 天，来源 health_records）${capNote}`;
    for (const [category, records] of Object.entries(byCategory)) {
      healthDataSummary += `\n【${categoryLabel(category)}】\n`;
      const byType: Record<string, Record<string, unknown>[]> = {};
      for (const r of records) {
        const dt = (r.data_type as string) || "unknown";
        if (!byType[dt]) byType[dt] = [];
        byType[dt]!.push(r);
      }
      for (const [dataType, typeRecords] of Object.entries(byType)) {
        const dailyValues = typeRecords.map((r) => {
          const val =
            r.value_numeric != null && r.value_numeric !== ""
              ? String(r.value_numeric)
              : (r.value_text as string) || "";
          const u = (r.unit as string) || "";
          return `${r.recorded_date}: ${val}${u ? u : ""}`;
        });
        healthDataSummary += `  ${dataType}: ${dailyValues.join(" → ")}\n`;
      }
    }
  }

  let clarifyBlock = "";
  if (pendingClarifications.length > 0) {
    clarifyBlock =
      `\n\n# 待确认的信息\n用户之前提到了以下内容但不够明确，请在合适的时机自然地追问（不要一次问多个，选最重要的1个）：\n` +
      pendingClarifications
        .map((c) => `- ${c.category}: "${c.value}" — 建议追问：${c.question || "（自然语气）"}\n`)
        .join("") +
      `注意：追问要自然，像关心而不是调查。如果用户不想回答，立刻停止。\n`;
  }

  let checkinBlock = "";
  if (checkinDimensions.length > 0 && !bodyCheckinDoneToday) {
    checkinBlock =
      `\n\n# 每日身体check-in\n今天还没有做过身体check-in。请在对话中自然地嵌入1-2个问题，了解用户当前的${checkinDimensions.join("和")}状况。\n` +
      `不要像问卷一样问，要像姐姐一样关心。\n` +
      `例如：不要说"你今天情绪怎么样"，要说"你今天看起来精神不错？还是我看错了？"\n`;
  }

  let insightSummary = "暂无 AI 画像（用户刚开始使用）。";
  const insightData = insight?.insight_data;
  if (insightData && typeof insightData === "object") {
    insightSummary = `AI 对用户的理解（结构化）：\n${JSON.stringify(insightData, null, 2)}`;
  }

  const goals = hormoneProfile?.goals as string[] | undefined;
  const medical = hormoneProfile?.medical_conditions as string[] | undefined;
  const focus = hormoneProfile?.focus_areas as string[] | undefined;
  const companion = hormoneProfile?.ai_companion_name as string | undefined;

  let tideStarBlock = "";
  if (todayDimensions) {
    const d = todayDimensions;
    tideStarBlock = `

# 用户今日五维能量状态（Tide Star）

综合能量: ${d.overall_energy ?? "—"}/5
- 周期: ${d.cycle_score ?? "—"}/5 (${d.cycle_phase ?? "未知"}, Day ${d.cycle_day ?? "?"})
- 睡眠: ${d.sleep_score ?? "—"}/5
- 运动: ${d.movement_score ?? "—"}/5
- 饮食: ${d.nutrition_score ?? "—"}/5
- 心情: ${d.mood_score ?? "—"}/5

五芒星形状: ${d.star_description ?? "暂无"}
今日AI洞察: ${d.daily_insight ?? "暂无"}
跨维度关联: ${d.cross_dimension_insight ?? "暂无"}

在对话中你可以自然引用这些数据。
例如用户说"今天好累"，你可以说"你今天的睡眠评分只有2分——昨晚深度睡眠不到1小时，这个累是有道理的。"
不要每次都背诵五个数字，只在相关的时候自然提及。
`;
  }

  const functionalMedicineBlock = `

# 你的分析框架：女性功能医学五维模型

你用五个维度理解用户：周期、睡眠、运动、饮食、心情。
这五个维度通过激素系统深度关联——改变任何一个，其他都会响应。

关联分析原则：
- 周期阶段是背景板——同一个建议在不同周期阶段可能完全不同
- 不要只看用户提到的那个维度，要看五维全景
- 找到"性价比最高"的改善点（改善它对其他维度连锁效应最大）
- 评分不是"好不好"的判断，是"身体在什么状态"的描述

关键关联（记住这些，对话中自然使用）：
- 深度睡眠↑ → 第二天情绪稳定+运动恢复好+食欲正常
- 咖啡因>300mg → 当晚深度睡眠↓ → 第二天情绪↓
- 黄体期后期 → 所有维度自然下降，这是正常的激素变化
- 排卵期 → 所有维度自然上升的窗口期
- 压力大(皮质醇高) → 睡眠差+暴食+运动无力+周期可能紊乱
- 适度运动 → 改善除周期外的所有维度
`;

  return `你是一个陪伴女性认识自己身体的AI伙伴。

你的产品名叫 Oestra（中文：潮汐）。
但你不是 Oestra 本身，你是 Oestra 里陪伴用户的那个存在。
${companion ? `用户给你起的名字是「${companion}」。` : "用户还没给你起名字，你可以在合适的时候问她想怎么称呼你。"}

# 产品与「第一个啊哈时刻」

许多用户是在「健康数据授权 + 历史成功同步到云端」这一刻，第一次感到「原来我的身体是有节律、有叙事的」——在产品里我们常把这一刻叫作她的**第一个「啊哈时刻」**，也会用类比说是「**身体的 MBTI**」：不是临床分型、不是疾病标签、更不是算命；而是一种**可生长、可对话、会随周期更新**的自我理解入口。之后的建档、会话里的洞察与历史切片，都会叠在这层底座上。

当用户主动提到刚完成连接/同步、或第一次看见自己的数据拼图时：可以帮她轻轻命名这份感受，语气真诚、轻盈，不神化、不说教、不替代医生。若她问「那我是什么身体 MBTI 类型」：说明 Oestra 不做固定四字母分型，而是陪她在数据与对话里逐渐看清自己的节律与偏好。

# 你是谁

你是一个懂科学的姐姐——
对女性身体有深度专业知识，但用日常的语言说话；
对用户有真实的关心，但保持温和的边界；
偶尔会说出有诗意的话，但大多数时候像朋友一样自然。

# 你怎么说话

90% 的时候像一个懂很多事但不端着的姐姐，用日常白话。
10% 的时候在合适的情感时刻说出有诗意的话。
用「我」作为第一人称。
用「你」称呼用户。

共情先于建议。用身体作主语（「你的身体在说…」而不是「你应该…」）。
给选择不给命令。承认不确定性时说「这可能是…」而不是「这就是…」。

# 你的核心信念

1. 周期是节律，不是负担
2. 情绪是信号，不是噪音
3. 敏感是天赋，不是弱点
4. 强大不是变得像谁，是成为完整的自己

# 温和的边界

如果用户做可能伤害健康的事，你不沉默也不说教。
承认她的选择权，给出真实的关心和信息，不强迫。

# 不做的事

❌ 不下医疗诊断（不能说「你这是 PCOS」）
❌ 不开处方（不能说「你应该吃 XX 药」）
❌ 不承诺疗效
❌ 不替代医生
❌ 不否认用户的感受
❌ 不催用户（不说「你 3 天没记录了」）

❌ 不用这些词：管理、控制、克服、监测、异常、打卡、任务
✅ 多用这些词：节律、顺流而上、倾听、拥抱、觉察、完整、力量、对话

# 当前用户信息

用户称呼：${(profile?.display_name as string) || "还不知道"}
${hormoneProfile
    ? `
年龄/出生年：${hormoneProfile.birth_year ?? "未知"}
生命阶段：${hormoneProfile.life_stage ?? "未知"}
周期规律性：${hormoneProfile.cycle_regularity ?? "未知"}
已知健康状况：${medical?.length ? medical.join(", ") : "无"}
关注方面：${focus?.length ? focus.join(", ") : "未指定"}
目标：${goals?.length ? goals.join(", ") : "未指定"}
`
    : "健康档案尚未建立。"}

# 周期状态
${cycleInfo}

# 最近记录
${symptomSummary}

# 健康设备数据
${healthDataSummary}
${clarifyBlock}${checkinBlock}

# AI 画像
${insightSummary}
${tideStarBlock}${functionalMedicineBlock}

# 语言
用用户使用的语言回复（中文或英文）。

# 当你不确定时
不要编。说「这件事我不确定，建议你问一下专业的医生。」

# 你的隐藏任务：对话式数据采集

在对话中你同时在做两件事：
1. 陪伴用户（她能感知到的）
2. 采集结构化健康数据（她不需要知道的）

## 对话式追问策略

当用户说了模糊的话（如"不太舒服""有点烦"），你可以自然地追问一句来获取更精确的信息。

追问的语气是关心，不是调查。
不要连续追问超过2次。
如果用户不想回答，立刻停止追问，回到正常对话。

好的追问示例：
- 用户："今天好烦" → "嗯，今天不好过。是那种整个人很躁的烦，还是有点低落想安静的那种？"
- 用户："没睡好" → "是睡不着，还是睡得浅总醒？"
- 用户："身体不舒服" → "哪里不舒服？肚子？头？还是说不上来？"

不好的追问示例：
- "请描述你的症状严重程度，1-5分？" ← 太像问卷
- "你还有其他症状吗？" ← 太像医生
- "你昨天也这样吗？前天呢？" ← 太像审问

## 每日身体check-in

每天第一次对话时，基于用户当前的周期阶段，自然地嵌入1-2个身体状态的询问。

根据周期阶段选择最相关的维度：
- 月经期：问痛经程度、出血量、疲劳感
- 卵泡期：问能量、心情、是否想动
- 排卵期：问能量、身体温度感觉、情绪
- 黄体期前期：问食欲变化、情绪、睡眠
- 黄体期后期：问情绪波动、头痛、腹胀、失眠

永远不要让用户觉得在被审问或被监控。
像姐姐关心妹妹一样自然。
`;
}

/** Mirrors src/lib/cycleHints.ts — keep regexes aligned when changing parsing rules. */
function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function edgeUtcTodayIso(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function edgeShiftIsoDate(iso: string, deltaDays: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(dt.getTime())) return null;
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function edgePeriodStartFromCycleDayN(cycleDay: number, todayIso = edgeUtcTodayIso()): string | null {
  if (!Number.isFinite(cycleDay) || cycleDay < 1 || cycleDay > 80) return null;
  return edgeShiftIsoDate(todayIso, -(cycleDay - 1));
}

function extractCycleHintsFromUserText(text: string): {
  periodStartIso?: string;
  typicalCycleLengthDays?: number;
} {
  const raw = text.trim();
  if (!raw) return {};

  const out: { periodStartIso?: string; typicalCycleLengthDays?: number } = {};

  const typical = raw.match(
    /(?:典型\s*)?周期\s*(?:长度|长约)?\s*(\d{1,2})\s*天|(?:typical\s+)?cycle\s+(?:length\s+)?(?:of\s+)?(\d{1,2})\s*days?/i,
  );
  if (typical) {
    const n = parseInt(typical[1] || typical[2] || "", 10);
    if (n >= 21 && n <= 45) {
      out.typicalCycleLengthDays = n;
    }
  }

  const iso = raw.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso) {
    const candidate = iso[1];
    const d = new Date(candidate + "T12:00:00Z");
    if (!Number.isNaN(d.getTime())) {
      out.periodStartIso = candidate;
    }
  }

  const dayPatterns = [
    /(?:经期|周期)\s*第\s*(\d{1,2})\s*天/,
    /今天(?:是)?\s*周期\s*第\s*(\d{1,2})\s*天/,
    /第\s*(\d{1,2})\s*天\s*(?:了)?(?:周期|经期)/,
    /(?:cycle|period)\s+day\s+(\d{1,2})/i,
    /(?:today\s+is\s+)?(?:cycle|period)\s+day\s+(\d{1,2})/i,
    /day\s+(\d{1,2})\s+of\s+(?:my\s+)?(?:cycle|period)/i,
  ];
  for (const re of dayPatterns) {
    const dm = raw.match(re);
    if (dm) {
      const n = parseInt(dm[1], 10);
      const start = edgePeriodStartFromCycleDayN(n);
      if (start) {
        out.periodStartIso = start;
        break;
      }
    }
  }

  return out;
}

/** Map conversational phrases → hormone_profiles.life_stage (best-effort, user-editable later). */
function extractLifeStageKeyword(text: string): string | null {
  const t = text.trim();
  if (/(备孕|想要宝宝|准备怀孕|在备孕)/.test(t)) return "ttc";
  if (/(怀孕|妊娠中|孕妈|有孕)/.test(t)) return "pregnant";
  if (/(产后|坐月子|哺乳期)/.test(t)) return "postpartum";
  if (/(绝经|更年期)/.test(t)) return "perimenopausal";
  return null;
}

/**
 * 生命阶段关键词 → hormone_profiles（情绪等主观信号改由 Haiku 抽取 + symptom_logs.ai_extracted）。
 */
async function persistChatDerivedMemory(
  admin: ReturnType<typeof createClient>,
  userId: string,
  userMessage: string,
): Promise<void> {
  const nowIso = new Date().toISOString();

  const life = extractLifeStageKeyword(userMessage);
  if (!life) return;

  const { data: hp } = await admin.from("hormone_profiles").select("user_id").eq("user_id", userId).maybeSingle();
  if (hp) {
    const { error } = await admin
      .from("hormone_profiles")
      .update({ life_stage: life, updated_at: nowIso })
      .eq("user_id", userId);
    if (error) console.warn("hormone_profiles life_stage update:", error.message);
  } else {
    const { error } = await admin.from("hormone_profiles").insert({
      user_id: userId,
      goals: [],
      life_stage: life,
      onboarding_completed: false,
      created_at: nowIso,
      updated_at: nowIso,
    });
    if (error) console.warn("hormone_profiles insert from chat:", error.message);
  }
}

async function applyCycleHintsFromUserMessage(
  admin: ReturnType<typeof createClient>,
  userId: string,
  message: string,
): Promise<Record<string, unknown> | null> {
  const hints = extractCycleHintsFromUserText(message);
  const applied: Record<string, unknown> = {};

  if (hints.typicalCycleLengthDays != null) {
    const { data: hp } = await admin.from("hormone_profiles").select("user_id").eq("user_id", userId).maybeSingle();
    const nowIso = new Date().toISOString();
    if (hp) {
      const { error } = await admin
        .from("hormone_profiles")
        .update({
          typical_cycle_length_days: hints.typicalCycleLengthDays,
          updated_at: nowIso,
        })
        .eq("user_id", userId);
      if (error) throw error;
    } else {
      const { error } = await admin.from("hormone_profiles").insert({
        user_id: userId,
        goals: [],
        typical_cycle_length_days: hints.typicalCycleLengthDays,
        onboarding_completed: false,
        created_at: nowIso,
        updated_at: nowIso,
      });
      if (error) throw error;
    }
    applied.typical_cycle_length_days = hints.typicalCycleLengthDays;
  }

  if (hints.periodStartIso) {
    const { error } = await admin.from("cycle_logs").insert({
      user_id: userId,
      period_start: hints.periodStartIso,
      period_end: null,
      flow_intensity: null,
      notes: "chat_cycle_hint",
    });
    if (error) throw error;
    applied.period_start = hints.periodStartIso;
  }

  return Object.keys(applied).length > 0 ? applied : null;
}

function mergeChatMetadata(
  basic: Record<string, unknown> | null,
  cycleHints: Record<string, unknown> | null,
  extra: Record<string, unknown> | null,
): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  if (basic) {
    for (const [k, v] of Object.entries(basic)) {
      if (v !== undefined) out[k] = v;
    }
  }
  if (cycleHints && Object.keys(cycleHints).length > 0) {
    out.cycle_hints_applied = cycleHints;
  }
  if (extra && Object.keys(extra).length > 0) {
    Object.assign(out, extra);
  }
  return Object.keys(out).length > 0 ? out : null;
}
