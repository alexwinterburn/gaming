"use client";

/**
 * Browser-side API client.
 *
 * Every call funnels through here so error handling is uniform: the server's
 * structured error shape becomes an `ApiError` with a machine code the UI can
 * branch on, and anything unexpected still produces something showable.
 */

export type ApiErrorBody = {
  code: string;
  message: string;
  details?: unknown;
};

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(status: number, body: ApiErrorBody) {
    super(body.message);
    this.name = "ApiError";
    this.code = body.code;
    this.status = status;
    this.details = body.details;
  }

  /** Field-level messages from a validation failure, keyed by field path. */
  get fieldErrors(): Record<string, string> {
    if (!Array.isArray(this.details)) return {};
    const out: Record<string, string> = {};
    for (const issue of this.details as { path?: string; message?: string }[]) {
      if (issue.path && issue.message && !out[issue.path]) out[issue.path] = issue.message;
    }
    return out;
  }
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  init?: RequestInit,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      credentials: "same-origin",
      ...init,
    });
  } catch {
    throw new ApiError(0, {
      code: "NETWORK",
      message: "Couldn't reach Podium. Check your connection and try again.",
    });
  }

  if (res.status === 204) return undefined as T;

  let payload: unknown;
  try {
    payload = await res.json();
  } catch {
    if (res.ok) return undefined as T;
    throw new ApiError(res.status, { code: "INTERNAL", message: "Something went wrong." });
  }

  if (!res.ok) {
    const err = (payload as { error?: ApiErrorBody }).error;
    throw new ApiError(
      res.status,
      err ?? { code: "INTERNAL", message: "Something went wrong on our end." },
    );
  }

  return (payload as { data: T }).data;
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body?: unknown) => request<T>("POST", path, body),
  patch: <T>(path: string, body?: unknown) => request<T>("PATCH", path, body),
  put: <T>(path: string, body?: unknown) => request<T>("PUT", path, body),
  delete: <T>(path: string, body?: unknown) => request<T>("DELETE", path, body),
};

/** Turns any thrown value into a message safe to render. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "Something went wrong. Try again.";
}
