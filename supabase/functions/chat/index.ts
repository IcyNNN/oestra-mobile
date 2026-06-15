// @ts-nocheck
/**
 * IM Channel Gateway — ingress for Oestra `webchat` (Supabase Functions + App invoke).
 *
 * Flow: HTTP → ChannelConnector.verify/parse → CanonicalEvent → ingest → Identity
 * → handle (canonical pipeline) → CanonicalResponse → Renderer → legacy JSON body.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";

import { handleCanonicalChatMessage } from "../_shared/im-gateway/application/services/handle-message.ts";
import { renderOutboundResponse } from "../_shared/im-gateway/application/services/render-response.ts";
import { WebchatChannelConnector } from "../_shared/im-gateway/infrastructure/adapters/webchat/connector.ts";
import { WebchatRenderer } from "../_shared/im-gateway/infrastructure/adapters/webchat/renderer.ts";
import { PipelineHttpError } from "../_shared/im-gateway/infrastructure/pipeline-http-error.ts";
import { SupabaseChatConversationProvider } from "../_shared/im-gateway/infrastructure/providers/supabase-conversation-provider.ts";
import { SupabaseJwtIdentityProvider } from "../_shared/im-gateway/infrastructure/providers/supabase-identity-provider.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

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

  const connector = new WebchatChannelConnector();
  const verify = await connector.verifyInbound(req);
  if (!verify.ok) {
    return jsonResponse({ error: verify.error }, verify.status);
  }

  const identity = new SupabaseJwtIdentityProvider(supabaseUrl, anonKey);
  const principal = await identity.resolvePrincipal(verify);
  if (!principal) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  const tenant = await identity.resolveTenant(principal);
  const allowed = await identity.checkPermission(principal, "chat.send", { tenant: tenant.id });
  if (!allowed) {
    return jsonResponse({ error: "Forbidden" }, 403);
  }

  const parsed = await connector.parseInbound(req, { verify, principal });
  if (!parsed.ok) {
    return jsonResponse({ error: parsed.error }, parsed.status);
  }

  const event = parsed.event;
  event.tenant = tenant;

  const admin = createClient(supabaseUrl, serviceRoleKey);
  const conversation = new SupabaseChatConversationProvider(admin);
  const renderer = new WebchatRenderer();
  const caps = connector.getCapabilities();

  try {
    const canonical = await handleCanonicalChatMessage({
      event,
      admin,
      user: { id: principal.id },
      anthropicKey,
      conversation,
    });
    const wire = renderOutboundResponse(renderer, canonical, caps);
    return jsonResponse(wire, 200);
  } catch (e) {
    if (e instanceof PipelineHttpError) {
      return jsonResponse(e.body, e.status);
    }
    console.error("chat gateway error:", e);
    return jsonResponse({ error: "Something went wrong. Please try again." }, 500);
  }
});
