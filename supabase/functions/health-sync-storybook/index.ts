// @ts-nocheck
/**
 * 健康数据同步后：读取 health_records → 倒叙大纲 → Claude 润色 → upsert self_book_chapters
 * Deploy: npm run deploy:health-sync-storybook
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";
import {
  buildHierarchicalTimelineSummary,
  buildStorybookOutlineMarkdown,
  mergeStorybookWithOutline,
} from "../_shared/health-timeline-summary.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const STORYBOOK_CHAPTER_NUMBER = 100;
const TRIGGERED_BY = "health_sync_timeline";
const HEALTH_ROWS_CAP = 12_000;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function stripMarkdownFence(text: string): string {
  const t = text.trim();
  const m = /^```(?:markdown|md)?\s*([\s\S]*?)```$/im.exec(t);
  return m ? m[1]!.trim() : t;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const anthropicKey = Deno.env.get("ANTHROPIC_API_KEY");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");

  if (!anthropicKey) {
    return jsonResponse({ error: "Server missing ANTHROPIC_API_KEY secret." }, 500);
  }
  if (!supabaseUrl || !serviceRoleKey || !anonKey) {
    return jsonResponse({ error: "Server missing Supabase env configuration." }, 500);
  }

  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const {
    data: { user },
    error: authError,
  } = await userClient.auth.getUser();
  if (authError || !user) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey);

  const { data: rows, error: qErr } = await admin
    .from("health_records")
    .select("recorded_date, category, data_type, value_numeric, value_text")
    .eq("user_id", user.id)
    .order("recorded_date", { ascending: false })
    .limit(HEALTH_ROWS_CAP);

  if (qErr) {
    console.error("health-sync-storybook query:", qErr);
    return jsonResponse({ error: qErr.message }, 500);
  }

  const list = rows ?? [];
  if (list.length === 0) {
    return jsonResponse({ ok: false, skipped: true, reason: "no_health_records" });
  }

  const outline = buildStorybookOutlineMarkdown(list);
  const bundle = buildHierarchicalTimelineSummary(list);
  if (!outline.trim()) {
    return jsonResponse({ ok: false, skipped: true, reason: "empty_summary" });
  }

  const storyModel = Deno.env.get("ANTHROPIC_STORYBOOK_MODEL") ?? "claude-sonnet-4-5-20250929";

  const prompt = `你是 Oestra（潮汐）的叙事写作者。

下面是一篇 **已按倒叙排好章节** 的 Markdown 大纲（最近 → 更早）。你的任务：

1. **保留每一个 \`##\` 标题**，顺序与文字必须完全一致，不得新增、删除或重排。
2. 在每个 \`##\` 标题与其 \`-\` 列表之间（或列表之后），补充 1–3 句温柔叙事（不做医学诊断）。
3. 越近的章节（日期越新）写得越细；越远的章节更概括。
4. 只输出 Markdown 正文，不要代码围栏。

--- 倒叙大纲（勿改标题）---
${outline.slice(0, 24_000)}

--- 原始指标摘要（供参考，勿编造未出现的 data_type）---
${bundle.slice(0, 20_000)}
`;

  let md = outline;

  const ar = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": anthropicKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: storyModel,
      max_tokens: 4000,
      messages: [{ role: "user", content: prompt }],
    }),
  });

  const aiData = await ar.json();
  if (ar.ok) {
    const textBlock = aiData?.content?.find((b: { type?: string }) => b?.type === "text");
    const raw = typeof textBlock?.text === "string" ? textBlock.text : "";
    const aiMd = stripMarkdownFence(raw);
    if (aiMd && aiMd.length >= 80) {
      md = mergeStorybookWithOutline(outline, aiMd);
    }
  } else {
    console.warn("health-sync-storybook Anthropic failed, using outline only:", aiData);
  }

  const nowIso = new Date().toISOString();
  const { data: insightRow } = await admin
    .from("user_insights")
    .select("version")
    .eq("user_id", user.id)
    .eq("is_current", true)
    .maybeSingle();

  const { error: upErr } = await admin.from("self_book_chapters").upsert(
    {
      user_id: user.id,
      chapter_number: STORYBOOK_CHAPTER_NUMBER,
      chapter_title: "身体时间轴之书",
      content: md,
      triggered_by: TRIGGERED_BY,
      based_on_insight_version: typeof insightRow?.version === "number" ? insightRow.version : null,
      is_unlocked: true,
      unlocked_at: nowIso,
      generated_at: nowIso,
    },
    { onConflict: "user_id,chapter_number" },
  );

  if (upErr) {
    console.error("health-sync-storybook upsert:", upErr);
    return jsonResponse({ error: upErr.message }, 500);
  }

  const dates = list.map((r) => r.recorded_date).filter(Boolean).sort();

  return jsonResponse({
    ok: true,
    chapter_number: STORYBOOK_CHAPTER_NUMBER,
    triggered_by: TRIGGERED_BY,
    rows_used: list.length,
    date_range: dates.length ? { oldest: dates[0], newest: dates[dates.length - 1] } : null,
    outline_sections: extractH2Count(outline),
  });
});

function extractH2Count(md: string): number {
  return md.split("\n").filter((line) => line.startsWith("## ")).length;
}
