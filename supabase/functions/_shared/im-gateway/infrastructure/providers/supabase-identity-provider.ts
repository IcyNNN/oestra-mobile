// @ts-nocheck
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";

import type { CanonicalTenant } from "../../domain/canonical/types.ts";
import type { IdentityPrincipal, IdentityProvider } from "../../domain/contracts/identity-provider.ts";
import type { InboundVerifyOk } from "../../domain/contracts/channel-connector.ts";

export class SupabaseJwtIdentityProvider implements IdentityProvider {
  constructor(
    private readonly supabaseUrl: string,
    private readonly anonKey: string,
  ) {}

  async resolvePrincipal(verify: InboundVerifyOk): Promise<IdentityPrincipal | null> {
    const h = verify.auth_header;
    if (!h?.startsWith("Bearer ")) return null;
    const client = createClient(this.supabaseUrl, this.anonKey, {
      global: { headers: { Authorization: h } },
    });
    const {
      data: { user },
      error,
    } = await client.auth.getUser();
    if (error || !user) return null;
    return { id: user.id, email: user.email ?? null };
  }

  async resolveTenant(_principal: IdentityPrincipal): Promise<CanonicalTenant> {
    return { id: "default", display_name: "Oestra" };
  }

  async checkPermission(_principal: IdentityPrincipal, _action: string, _resource?: Record<string, unknown>): Promise<boolean> {
    return true;
  }
}
