const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

type ApiErrorBody = {
  error?: {
    code?: unknown;
    message?: unknown;
    request_id?: unknown;
  };
};

type CsrfResponse = { csrf_token: string };
type RecoveryBudget = { csrfRenewals: number; accessRefreshes: number };
type CsrfFlight = Readonly<{ epoch: number; forced: boolean; promise: Promise<string> }>;
type RefreshOutcome = Readonly<{ csrfRenewalConsumed: boolean }>;
type RefreshPermission = { csrfRenewalAllowed: boolean };
type RefreshFlight = Readonly<{ permission: RefreshPermission; promise: Promise<RefreshOutcome> }>;
type ResponseParser<T> = (response: Response) => Promise<T>;

const NETWORK_MESSAGE = "ไม่สามารถเชื่อมต่อบริการได้ กรุณาลองใหม่อีกครั้ง";
const REQUEST_MESSAGE = "คำขอไม่สำเร็จ กรุณาลองใหม่อีกครั้ง";
const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

let csrfToken: string | null = null;
let csrfEpoch = 0;
let csrfFlight: CsrfFlight | null = null;
let refreshFlight: RefreshFlight | null = null;

const REFRESH_WITHOUT_CSRF = Object.freeze({ csrfRenewalConsumed: false });
const REFRESH_WITH_CSRF = Object.freeze({ csrfRenewalConsumed: true });

export class ApiError extends Error {
  readonly status: number | null;
  readonly code: string;
  readonly requestId: string | null;

  constructor(message: string, options: { status: number | null; code: string; requestId: string | null }) {
    super(message);
    this.name = "ApiError";
    this.status = options.status;
    this.code = options.code;
    this.requestId = options.requestId;
  }
}

/** ADR-0016: the deployment's daily satellite processing cap is used up; cached results still load. */
export const QUOTA_EXHAUSTED_MESSAGE = "ใช้โควต้าประมวลผลภาพดาวเทียมของวันนี้ครบแล้ว ลองใหม่หลัง 07:00 น.";

export function isQuotaExhausted(error: unknown): boolean {
  return error instanceof ApiError && error.code === "provider_quota_exhausted";
}

/**
 * What to say when signing in or up fails for a reason that is not the person's own typing;
 * null when it may be, so the form can ask to check it.
 */
export function notYourTyping(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  if (error.status === 429) return "ลองหลายครั้งเกินไป รอสักครู่แล้วลองอีกครั้ง";
  return error.status === null || error.status >= 500 ? "ติดต่อระบบไม่ได้ตอนนี้ ลองอีกครั้งในอีกสักครู่" : null;
}

function networkError(): ApiError {
  return new ApiError(NETWORK_MESSAGE, { status: null, code: "network_error", requestId: null });
}

function recoveryExhausted(): ApiError {
  return new ApiError(REQUEST_MESSAGE, {
    status: null,
    code: "recovery_exhausted",
    requestId: null
  });
}

async function rawFetch(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(`${API_BASE}${path}`, { ...init, credentials: "include" });
  } catch {
    throw networkError();
  }
}

async function responseError(response: Response): Promise<ApiError> {
  let code = "request_failed";
  let message = REQUEST_MESSAGE;
  let requestId: string | null = null;
  try {
    const body = (await response.json()) as ApiErrorBody;
    if (typeof body.error?.code === "string") code = body.error.code;
    if (typeof body.error?.message === "string") message = body.error.message;
    if (typeof body.error?.request_id === "string") requestId = body.error.request_id;
  } catch {
    // Malformed error bodies are reduced to the generic safe shape.
  }
  return new ApiError(message, { status: response.status, code, requestId });
}

function requestMethod(init: RequestInit): string {
  return (init.method ?? "GET").toUpperCase();
}

function requestPath(path: string): string {
  return new URL(path, API_BASE).pathname;
}

function refreshEligible(path: string): boolean {
  const pathname = requestPath(path);
  return (
    pathname === "/api/v1/auth/me" ||
    pathname === "/api/v1/organizations" ||
    pathname.startsWith("/api/v1/organizations/") ||
    pathname === "/api/v1/farms" ||
    pathname.startsWith("/api/v1/farms/") ||
    pathname.startsWith("/api/v1/fields/")
  );
}

function startCsrfFlight(epoch: number, forced: boolean): Promise<string> {
  const request = (async () => {
    const response = await rawFetch("/api/v1/auth/csrf", { method: "GET" });
    if (!response.ok) throw await responseError(response);
    let body: CsrfResponse;
    try {
      body = (await response.json()) as CsrfResponse;
    } catch {
      throw new ApiError(REQUEST_MESSAGE, {
        status: response.status,
        code: "invalid_response",
        requestId: null
      });
    }
    if (typeof body.csrf_token !== "string" || body.csrf_token.length === 0) {
      throw new ApiError(REQUEST_MESSAGE, {
        status: response.status,
        code: "invalid_response",
        requestId: null
      });
    }
    if (epoch === csrfEpoch) csrfToken = body.csrf_token;
    return body.csrf_token;
  })();
  const promise = request.finally(() => {
    if (csrfFlight?.epoch === epoch) csrfFlight = null;
  });
  csrfFlight = Object.freeze({ epoch, forced, promise });
  return promise;
}

async function bootstrapCsrf(force: boolean): Promise<string> {
  if (force) {
    if (csrfFlight?.epoch === csrfEpoch && csrfFlight.forced) {
      return csrfFlight.promise;
    }
    csrfEpoch += 1;
    csrfToken = null;
    return startCsrfFlight(csrfEpoch, true);
  }
  if (csrfToken !== null) return csrfToken;
  if (csrfFlight?.epoch === csrfEpoch) return csrfFlight.promise;
  return startCsrfFlight(csrfEpoch, false);
}

function requestHeaders(init: RequestInit, token: string | null): Headers {
  const headers = new Headers(init.headers);
  if (!headers.has("content-type")) headers.set("content-type", "application/json");
  if (token !== null) headers.set("X-CSRF-Token", token);
  return headers;
}

async function internalRefresh(permission: RefreshPermission): Promise<RefreshOutcome> {
  const attempt = async (): Promise<Response> => {
    const token = await bootstrapCsrf(false);
    return rawFetch("/api/v1/auth/refresh", {
      method: "POST",
      headers: requestHeaders({}, token)
    });
  };

  let response = await attempt();
  if (response.ok) return REFRESH_WITHOUT_CSRF;

  let error = await responseError(response);
  if (error.status === 403 && error.code === "csrf_failed" && permission.csrfRenewalAllowed) {
    await bootstrapCsrf(true);
    response = await attempt();
    if (response.ok) return REFRESH_WITH_CSRF;
    error = await responseError(response);
  }
  throw error;
}

async function refreshAccess(allowCsrfRenewal: boolean): Promise<RefreshOutcome> {
  if (refreshFlight === null) {
    const permission: RefreshPermission = { csrfRenewalAllowed: allowCsrfRenewal };
    const request = internalRefresh(permission);
    const promise = request.finally(() => {
      if (refreshFlight?.permission === permission) refreshFlight = null;
    });
    refreshFlight = Object.freeze({ permission, promise });
  } else if (allowCsrfRenewal) {
    refreshFlight.permission.csrfRenewalAllowed = true;
  }
  return refreshFlight.promise;
}

async function apiFetchWithParser<T>(
  path: string,
  init: RequestInit,
  parse: ResponseParser<T>
): Promise<T> {
  const method = requestMethod(init);
  const unsafe = UNSAFE_METHODS.has(method);
  const budget: RecoveryBudget = { csrfRenewals: 0, accessRefreshes: 0 };

  let attempts = 0;
  while (attempts < 3) {
    if (unsafe && csrfToken === null) await bootstrapCsrf(false);
    attempts += 1;
    const response = await rawFetch(path, {
      ...init,
      method,
      headers: requestHeaders(init, unsafe ? csrfToken : null)
    });
    if (response.ok) {
      if (response.status === 204) return undefined as T;
      return parse(response);
    }

    const error = await responseError(response);
    if (
      unsafe &&
      error.status === 403 &&
      error.code === "csrf_failed" &&
      budget.csrfRenewals < 1 &&
      attempts < 3
    ) {
      budget.csrfRenewals += 1;
      await bootstrapCsrf(true);
      continue;
    }
    if (
      error.status === 401 &&
      error.code === "authentication_required" &&
      refreshEligible(path) &&
      budget.accessRefreshes < 1 &&
      attempts < 3
    ) {
      budget.accessRefreshes += 1;
      const refresh = await refreshAccess(budget.csrfRenewals < 1);
      if (refresh.csrfRenewalConsumed) {
        if (budget.csrfRenewals >= 1) throw recoveryExhausted();
        budget.csrfRenewals += 1;
      }
      continue;
    }
    throw error;
  }

  throw recoveryExhausted();
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  return apiFetchWithParser(path, init, async (response) => (await response.json()) as T);
}

export async function apiFetchBlob(path: string, init: RequestInit = {}): Promise<Blob> {
  const blob = await apiFetchWithParser(path, init, (response) => response.blob());
  if (blob.type !== "image/png") {
    throw new ApiError(REQUEST_MESSAGE, {
      status: 200,
      code: "invalid_response",
      requestId: null
    });
  }
  return blob;
}

export type PreviewBounds = [west: number, south: number, east: number, north: number];

const BOUNDS_PATTERN = /^-?\d{1,3}\.\d{6}(,-?\d{1,3}\.\d{6}){3}$/;

/** Reads X-Preview-Bounds; anything malformed is null so the caller can fail closed. */
export function parsePreviewBounds(value: string | null): PreviewBounds | null {
  if (!value || !BOUNDS_PATTERN.test(value)) return null;
  const [west, south, east, north] = value.split(",").map(Number);
  if (!(west < east && south < north)) return null;
  if (west < -180 || east > 180 || south < -90 || north > 90) return null;
  return [west, south, east, north];
}

/** A context preview: the PNG plus the CRS84 frame it covers, both required. */
export async function apiFetchContextPreview(path: string, init: RequestInit = {}): Promise<{ blob: Blob; bounds: PreviewBounds }> {
  const { blob, bounds } = await apiFetchWithParser(path, init, async (response) => ({
    blob: await response.blob(),
    bounds: parsePreviewBounds(response.headers.get("X-Preview-Bounds"))
  }));
  if (blob.type !== "image/png" || bounds === null) {
    throw new ApiError(REQUEST_MESSAGE, {
      status: 200,
      code: "invalid_response",
      requestId: null
    });
  }
  return { blob, bounds };
}

export function resetApiClientStateForTests(): void {
  csrfToken = null;
  csrfEpoch += 1;
  csrfFlight = null;
  refreshFlight = null;
}
