// @ts-nocheck
/**
 * Weekly L1 user_insights refresh + optional insight_events (patterns / correlations).
 * Invoke with service role (cron / Dashboard). Secrets: ANTHROPIC_API_KEY, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL.
 *
 * pg_cron + pg_net: enable in Supabase Dashboard, then schedule HTTP POST to this function.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function extractDimensionsFromPattern(pattern: string): string[] {
  const dimensionKeywords: Record<string, string> = {
    心率: "heart_rate",
    HRV: "hrv",
    睡眠: "sleep",
    情绪: "mood",
    步数: "steps",
    体重: "weight",
    体温: "body_temperature",
    经期: "menstrual",
    排卵: "ovulation",
    头痛: "symptoms",
    疲劳: "symptoms",
    能量: "energy",
  };
  const found: string[] = [];
  for (const [keyword, dimension] of Object.entries(dimensionKeywords)) {
    if (pattern.includes(keyword) && !found.includes(dimension)) {
      found.push(dimension);
    }
  }
  return found;
}

function stripJsonFence(text: string): string {
  const t = text.trim();
  const m = /^```(?:json)?\s*([\s\S]*?)```$/im.exec(t);
  return m ? m[1]!.trim() : t;
}

async function updateUserInsight(
  supabase: ReturnType<typeof createClient>,
  anthropicKey: string,
  userId: string,
): Promise<void> {
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().split("T")[0]!;
  const sevenDaysAgoTs = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString().split("T")[0]!;

  const [
    currentInsight,
    hormoneProfile,
    recentSymptoms,
    recentHealth,
    recentChats,
    allCycles,
  ] = await Promise.all([
    supabase.from("user_insights").select("*").eq("user_id", userId).eq("is_current", true).maybeSingle(),
    supabase.from("hormone_profiles").select("*").eq("user_id", userId).maybeSingle(),
    supabase.from("symptom_logs").select("*").eq("user_id", userId).gte("logged_on", ninetyDaysAgo),
    supabase.from("health_records").select("*").eq("user_id", userId).gte("recorded_date", ninetyDaysAgo),
    supabase
      .from("chat_messages")
      .select("role, content, metadata, created_at")
      .eq("user_id", userId)
      .gte("created_at", sevenDaysAgoTs)
      .order("created_at", { ascending: true }),
    supabase
      .from("cycle_logs")
      .select("*")
      .eq("user_id", userId)
      .gte("period_start", ninetyDaysAgo)
      .order("period_start", { ascending: false }),
  ]);

  const currentRow = currentInsight.data;
  const priorInsightData = currentRow?.insight_data as Record<string, unknown> | undefined;

  const updatePrompt = `你是Oestra的用户画像分析引擎。请基于以下数据更新用户画像。

## 当前画像（如果有）
${currentRow ? JSON.stringify(currentRow.insight_data, null, 2) : "这是该用户的第一次画像生成。"}

## 用户基础信息
${JSON.stringify(hormoneProfile.data || {}, null, 2)}

## 近90天症状/情绪记录（来自对话和手动输入）
${JSON.stringify(recentSymptoms.data || [], null, 2)}

## 近90天健康设备数据（来自 HealthKit / Health Connect，已同步至 health_records）
${JSON.stringify(recentHealth.data || [], null, 2)}

## 本周对话摘要（只看 metadata 与用户内容片段）
${(recentChats.data || [])
  .map((m: { role: string; content: string; metadata: unknown; created_at: string }) =>
    JSON.stringify({
      role: m.role,
      content: m.role === "user" ? m.content.slice(0, 200) : "(AI回复省略)",
      metadata: m.metadata,
      time: m.created_at,
    }),
  )
  .join("\n")}

## 周期历史（最近90天）
${JSON.stringify(allCycles.data || [], null, 2)}

## 请输出更新后的完整画像JSON

格式要求：
{
  "cycle_characteristics": {
    "average_length": null,
    "regularity_score": 0.5,
    "common_premenstrual_symptoms": [],
    "worst_pms_days": "",
    "flow_pattern": "",
    "ovulation_estimated_day": null
  },
  "emotional_patterns": {
    "high_energy_phase": "",
    "low_energy_phase": "",
    "emotional_triggers": [],
    "coping_strategies_observed": []
  },
  "health_data_patterns": {
    "hrv_trend": "",
    "sleep_pattern": "",
    "activity_pattern": "",
    "resting_hr_pattern": ""
  },
  "cross_dimension_correlations": [
    {
      "dimensions": ["维度1", "维度2"],
      "pattern": "",
      "confidence": 0.7,
      "cycles_observed": 1
    }
  ],
  "communication_preferences": {
    "preferred_tone": "",
    "preferred_response_length": "medium",
    "language": "zh",
    "responds_well_to": ""
  },
  "key_moments": [],
  "current_focus": [],
  "health_summary": "",
  "new_patterns_this_week": [],
  "patterns_needing_more_data": []
}

规则：
1. 如果某个模式只出现了1个周期，放在 patterns_needing_more_data
2. 如果某个模式在2个+周期中重复出现，放在对应的特征字段里
3. cross_dimension_correlations 只放你有信心的关联（confidence > 0.6）
4. 不要编造数据没有支撑的模式
5. 如果数据不足以更新某个字段，保留当前画像中的值
6. new_patterns_this_week 是增量更新的关键

只返回JSON，不要任何其他文字。`;

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": anthropicKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: Deno.env.get("ANTHROPIC_WEEKLY_MODEL") ?? "claude-sonnet-4-5-20250929",
      max_tokens: 2000,
      messages: [{ role: "user", content: updatePrompt }],
    }),
  });

  const aiData = await response.json();
  if (!response.ok) {
    throw new Error(aiData?.error?.message || "Anthropic weekly insight failed");
  }

  const textBlock = aiData?.content?.find((b: { type?: string }) => b?.type === "text");
  const rawText = typeof textBlock?.text === "string" ? textBlock.text : "";
  let newInsightData: Record<string, unknown>;
  try {
    newInsightData = JSON.parse(stripJsonFence(rawText)) as Record<string, unknown>;
  } catch {
    throw new Error("Weekly insight JSON parse failed");
  }

  if (currentRow?.id) {
    await supabase.from("user_insights").update({ is_current: false }).eq("id", currentRow.id);
  }

  const newVersion = (typeof currentRow?.version === "number" ? currentRow.version : 0) + 1;

  const { error: insErr } = await supabase.from("user_insights").insert({
    user_id: userId,
    version: newVersion,
    insight_data: newInsightData,
    data_sources_summary: `Run ${sevenDaysAgo}: last-90d symptom rows ${(recentSymptoms.data || []).length}, last-90d health_records ${(recentHealth.data || []).length}, last-7d chat rows ${(recentChats.data || []).length}`,
    is_current: true,
  });
  if (insErr) throw insErr;

  const patterns = newInsightData.new_patterns_this_week;
  if (Array.isArray(patterns)) {
    for (const pattern of patterns) {
      if (typeof pattern !== "string" || !pattern.trim()) continue;
      await supabase.from("insight_events").insert({
        user_id: userId,
        insight_type: "pattern_repeat",
        title: "发现新模式",
        content: pattern,
        data_dimensions: extractDimensionsFromPattern(pattern),
        is_delivered: false,
        is_read: false,
      });
    }
  }

  const correlations = newInsightData.cross_dimension_correlations;
  const previousCorrelations = Array.isArray(priorInsightData?.cross_dimension_correlations)
    ? (priorInsightData.cross_dimension_correlations as { dimensions?: string[] }[])
    : [];
  const previousDimPairs = new Set(
    previousCorrelations.map((c) =>
      [...(c.dimensions || [])].sort((a, b) => a.localeCompare(b)).join("+"),
    ),
  );

  if (Array.isArray(correlations)) {
    for (const corr of correlations) {
      if (!corr || typeof corr !== "object") continue;
      const dims = Array.isArray(corr.dimensions) ? corr.dimensions.map(String) : [];
      const dimPair = [...dims].sort((a, b) => a.localeCompare(b)).join("+");
      const conf = typeof corr.confidence === "number" ? corr.confidence : 0;
      const pattern = typeof corr.pattern === "string" ? corr.pattern : "";
      if (!previousDimPairs.has(dimPair) && conf > 0.7 && pattern) {
        await supabase.from("insight_events").insert({
          user_id: userId,
          insight_type: "correlation_discovery",
          title: `发现关联：${dims.join(" × ")}`,
          content: pattern,
          data_dimensions: dims,
          confidence_score: conf,
          is_delivered: false,
          is_read: false,
        });
      }
    }
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const anthropicKey = Deno.env.get("ANTHROPIC_API_KEY");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!anthropicKey || !supabaseUrl || !serviceRoleKey) {
    return new Response(JSON.stringify({ error: "Missing env configuration" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);
  const sevenDaysAgoTs = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  const { data: activeRows, error: qErr } = await supabase
    .from("chat_messages")
    .select("user_id")
    .gte("created_at", sevenDaysAgoTs);

  if (qErr) {
    return new Response(JSON.stringify({ error: qErr.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const uniqueUserIds = [...new Set((activeRows ?? []).map((r: { user_id: string }) => r.user_id))];
  const results = { processed: 0, errors: 0, user_count: uniqueUserIds.length };

  for (const userId of uniqueUserIds) {
    try {
      await updateUserInsight(supabase, anthropicKey, userId);
      results.processed++;
    } catch (error) {
      console.error(`weekly-insight-update user ${userId}:`, error);
      results.errors++;
    }
  }

  return new Response(JSON.stringify(results), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
