// @ts-nocheck
import type { CanonicalEvent, CanonicalResponse } from "../../domain/canonical/types.ts";
import type { ConversationProvider } from "../../domain/contracts/conversation-provider.ts";
import type { RunChatPipelineContext } from "../../infrastructure/legacy/chat-pipeline-impl.ts";
import { runChatPipelineFromCanonical } from "../../infrastructure/legacy/chat-pipeline-impl.ts";
import { PipelineHttpError } from "../../infrastructure/pipeline-http-error.ts";

import { ingestCanonicalEvent } from "./ingest-event.ts";

export { PipelineHttpError } from "../../infrastructure/pipeline-http-error.ts";
export { runChatPipelineFromCanonical } from "../../infrastructure/legacy/chat-pipeline-impl.ts";

export type HandleMessageContext = Omit<RunChatPipelineContext, "event"> & { event: CanonicalEvent };

/**
 * Application entry: audit ingest + domain pipeline (canonical in → canonical out).
 */
export async function handleCanonicalChatMessage(ctx: HandleMessageContext): Promise<CanonicalResponse> {
  ingestCanonicalEvent(ctx.event);
  return runChatPipelineFromCanonical(ctx);
}
