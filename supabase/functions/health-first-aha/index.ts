// @ts-nocheck
/**
 * 首次健康历史同步成功后，写入一条 insight_events（historical_pattern），作为可回顾的「第一个啊哈时刻」卡片。
 * 需 JWT；插入使用 service role（客户端无 insight_events INSERT 策略）。
 *
 * Deploy: supabase functions deploy health-first-aha
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** 与客户端、运营文案对齐；用于幂等去重。 */
const FIRST_AHA_TITLE = "第一个「啊哈时刻」";

const FIRST_AHA_CONTENT = `你刚刚把系统健康里的历史读进了 Oestra。

这一刻，我们常把它叫作你的「第一个啊哈时刻」——有点像拿到一版「身体的 MBTI」：不是医学诊断、不是固定四字母分型，而是第一次看见：睡眠、活动、心率、经期……原来可以连成一条会生长的叙事。

接下来：日常对话里的洞察、周报与历史切片，都会叠在这层底座上。去和潮汐聊聊，从任意一句「我最近身体怎么样」开始都可以。`;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");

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

  const { data: existing, error: exErr } = await admin
    .from("insight_events")
    .select("id")
    .eq("user_id", user.id)
    .eq("insight_type", "historical_pattern")
    .eq("title", FIRST_AHA_TITLE)
    .maybeSingle();

  if (exErr) {
    console.error("health-first-aha lookup:", exErr);
    return jsonResponse({ error: exErr.message }, 500);
  }

  if (existing?.id) {
    return jsonResponse({
      created: false,
      already_exists: true,
      insight_id: existing.id as string,
    });
  }

  const { data: inserted, error: insErr } = await admin
    .from("insight_events")
    .insert({
      user_id: user.id,
      insight_type: "historical_pattern",
      title: FIRST_AHA_TITLE,
      content: FIRST_AHA_CONTENT,
      data_dimensions: [
        "sleep",
        "steps",
        "heart_rate",
        "menstrual",
        "symptoms",
        "energy",
        "mindfulness",
      ],
      model_used: "oestra-product",
      is_delivered: false,
      is_read: false,
    })
    .select("id")
    .single();

  if (insErr) {
    console.error("health-first-aha insert:", insErr);
    return jsonResponse({ error: insErr.message }, 500);
  }

  return jsonResponse({
    created: true,
    already_exists: false,
    insight_id: inserted?.id as string,
  });
});
