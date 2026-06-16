// @ts-nocheck
/**
 * Tide Star: compute daily five-dimension scores → daily_dimensions.
 * Deploy: npm run deploy:calculate-dimensions
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";
import { computeAndUpsertDailyDimensions } from "../_shared/tide-star/compute-daily-dimensions.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

function utcToday(): string {
  return new Date().toISOString().slice(0, 10);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !serviceKey || !anonKey) {
    return json({ error: "Missing Supabase env" }, 500);
  }

  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const {
    data: { user },
    error: authErr,
  } = await userClient.auth.getUser();
  if (authErr || !user) return json({ error: "Unauthorized" }, 401);

  let body: { date?: string; force?: boolean } = {};
  try {
    body = await req.json();
  } catch {
    /* empty */
  }
  const targetDate = (body.date ?? utcToday()).slice(0, 10);
  const force = body.force === true;
  const admin = createClient(supabaseUrl, serviceKey);

  try {
    const result = await computeAndUpsertDailyDimensions(admin, user.id, targetDate, {
      force,
      anthropicKey: Deno.env.get("ANTHROPIC_API_KEY"),
    });
    return json(result);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Compute failed";
    return json({ error: msg }, 500);
  }
});
