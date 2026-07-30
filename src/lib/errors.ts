/**
 * Application error taxonomy.
 *
 * Every error that can reach an API boundary carries a stable machine code and
 * an HTTP status, so route handlers never have to guess how to serialise it.
 */
export type ErrorCode =
  | "BAD_REQUEST"
  | "VALIDATION_ERROR"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "INSUFFICIENT_FUNDS"
  | "WALLET_FROZEN"
  | "LEDGER_IMBALANCE"
  | "COMPLIANCE_BLOCKED"
  | "ELIGIBILITY_FAILED"
  | "CONNECTOR_ERROR"
  | "PAYMENT_ERROR"
  | "INTERNAL";

const STATUS: Record<ErrorCode, number> = {
  BAD_REQUEST: 400,
  VALIDATION_ERROR: 422,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  INSUFFICIENT_FUNDS: 402,
  WALLET_FROZEN: 403,
  LEDGER_IMBALANCE: 500,
  COMPLIANCE_BLOCKED: 403,
  ELIGIBILITY_FAILED: 403,
  CONNECTOR_ERROR: 502,
  PAYMENT_ERROR: 502,
  INTERNAL: 500,
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: unknown;
  /** Safe to surface verbatim to end users. */
  readonly expose: boolean;

  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = STATUS[code];
    this.details = details;
    this.expose = this.status < 500;
  }
}

export const badRequest = (m: string, d?: unknown) => new AppError("BAD_REQUEST", m, d);
export const unauthenticated = (m = "You need to sign in to do that.") =>
  new AppError("UNAUTHENTICATED", m);
export const forbidden = (m = "You do not have access to this resource.") =>
  new AppError("FORBIDDEN", m);
export const notFound = (m = "Not found.") => new AppError("NOT_FOUND", m);
export const conflict = (m: string, d?: unknown) => new AppError("CONFLICT", m, d);
export const insufficientFunds = (m = "Not enough available balance.") =>
  new AppError("INSUFFICIENT_FUNDS", m);
export const complianceBlocked = (m: string, d?: unknown) =>
  new AppError("COMPLIANCE_BLOCKED", m, d);
export const eligibilityFailed = (m: string, d?: unknown) =>
  new AppError("ELIGIBILITY_FAILED", m, d);

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError;
}

/** Normalises anything thrown into a serialisable shape. */
export function toErrorPayload(e: unknown): {
  status: number;
  body: { error: { code: ErrorCode; message: string; details?: unknown } };
} {
  if (isAppError(e)) {
    return {
      status: e.status,
      body: {
        error: {
          code: e.code,
          message: e.expose ? e.message : "Something went wrong on our end.",
          ...(e.expose && e.details !== undefined ? { details: e.details } : {}),
        },
      },
    };
  }
  if (process.env.NODE_ENV !== "production") {
    console.error("[unhandled]", e);
  }
  return {
    status: 500,
    body: { error: { code: "INTERNAL", message: "Something went wrong on our end." } },
  };
}
