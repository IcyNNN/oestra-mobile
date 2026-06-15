import type { CanonicalEvent, ChannelCapabilities } from "../canonical/types.ts";
import type { IdentityPrincipal } from "./identity-provider.ts";

/** Result of inbound verification (auth / signature). */
export type InboundVerifyOk = {
  ok: true;
  /** Raw Authorization header or platform token reference. */
  auth_header: string | null;
  /** Optional pre-resolved principal id when verify already resolved user. */
  principal_id?: string;
};

export type InboundVerifyFail = {
  ok: false;
  status: number;
  error: string;
};

export type InboundVerifyResult = InboundVerifyOk | InboundVerifyFail;

export type ParseInboundResult =
  | { ok: true; event: CanonicalEvent }
  | { ok: false; status: number; error: string };

/**
 * Per-channel ingress + outbound transport.
 * Webchat v1: verify + parse implemented; send/edit/upload are stubs for proactive pushes later.
 */
export interface ChannelConnector {
  verifyInbound(req: Request): Promise<InboundVerifyResult>;
  /** Principal is resolved by IdentityProvider before parse so CanonicalEvent.sender is stable. */
  parseInbound(
    req: Request,
    ctx: { verify: InboundVerifyOk; principal: IdentityPrincipal },
  ): Promise<ParseInboundResult>;
  getCapabilities(): ChannelCapabilities;
  /** Optional: pull extra thread state from channel API (Slack/Lark). */
  fetchContext?(event: CanonicalEvent): Promise<Record<string, unknown>>;
  sendMessage?(event: CanonicalEvent, payload: Record<string, unknown>): Promise<void>;
  editMessage?(
    event: CanonicalEvent,
    targetRef: Record<string, unknown>,
    payload: Record<string, unknown>,
  ): Promise<void>;
  uploadFile?(event: CanonicalEvent, meta: Record<string, unknown>): Promise<Record<string, unknown>>;
}
