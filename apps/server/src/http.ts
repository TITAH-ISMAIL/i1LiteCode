export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return "Unknown error";
  }
}

export function errorStatus(error: unknown): number {
  if (error instanceof HttpError) return error.statusCode;
  if (error && typeof error === "object") {
    const candidate = error as { status?: unknown; statusCode?: unknown; _tag?: unknown; name?: unknown };
    if (typeof candidate.statusCode === "number" && candidate.statusCode >= 400) return candidate.statusCode;
    if (typeof candidate.status === "number" && candidate.status >= 400) return candidate.status;
    if (candidate._tag === "SessionNotFoundError" || candidate._tag === "MessageNotFoundError") return 404;
    if (candidate._tag === "SessionBusyError" || candidate._tag === "ConflictError") return 409;
    if (candidate._tag === "UnauthorizedError") return 401;
    if (candidate.name === "OpenCodeUnavailableError") return 503;
  }
  if (error instanceof Error && /not available|Could not connect to OpenCode|ECONNREFUSED|fetch failed/i.test(error.message)) {
    return 503;
  }
  return 500;
}
