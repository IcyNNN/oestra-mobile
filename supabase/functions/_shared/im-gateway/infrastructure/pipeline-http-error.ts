/** Typed HTTP failure from application pipeline (mapped to JSON in ingress). */
export class PipelineHttpError extends Error {
  readonly status: number;
  readonly body: Record<string, unknown>;

  constructor(status: number, body: Record<string, unknown>) {
    const msg =
      typeof body.error === "string" ? body.error : `HTTP ${status}`;
    super(msg);
    this.name = "PipelineHttpError";
    this.status = status;
    this.body = body;
  }
}
