import type { CanonicalTenant } from "../canonical/types.ts";
import type { InboundVerifyOk } from "./channel-connector.ts";

export interface IdentityPrincipal {
  id: string;
  email?: string | null;
}

export interface IdentityProvider {
  resolvePrincipal(verify: InboundVerifyOk): Promise<IdentityPrincipal | null>;
  resolveTenant(principal: IdentityPrincipal): Promise<CanonicalTenant>;
  checkPermission(principal: IdentityPrincipal, action: string, resource?: Record<string, unknown>): Promise<boolean>;
}
