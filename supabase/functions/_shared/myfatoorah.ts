// MyFatoorah v3 API helper. EDGE-FUNCTION ONLY — uses the secret token.
export interface MyFatoorahConfig {
  baseUrl: string;
  token: string;
  currency: string;
  countryIso: string;
  appPublicUrl: string;
  webhookSecret: string;
  mode: string;
}

/**
 * Hosted invoice lifetime in minutes (`MYFATOORAH_PAYMENT_EXPIRY_MINUTES`).
 * Null keeps the MyFatoorah account default. Read only where an invoice is
 * created: a bad value must not take the webhook or the status check down.
 */
export function readPaymentExpiryMinutes(): number | null {
  const raw = (Deno.env.get("MYFATOORAH_PAYMENT_EXPIRY_MINUTES") ?? "").trim();
  if (!raw) return null;
  const minutes = Number(raw);
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 1440) {
    throw new Error("MYFATOORAH_PAYMENT_EXPIRY_MINUTES must be an integer between 5 and 1440");
  }
  return minutes;
}

export function getMyFatoorahConfig(): MyFatoorahConfig {
  const token = Deno.env.get("MYFATOORAH_TOKEN") ?? "";
  const baseUrl = (Deno.env.get("MYFATOORAH_BASE_URL") ?? "https://apitest.myfatoorah.com")
    .replace(/\/+$/, "");
  if (!token) throw new Error("MYFATOORAH_TOKEN is not configured");
  return {
    baseUrl,
    token,
    currency: Deno.env.get("MYFATOORAH_CURRENCY") ?? "KWD",
    countryIso: Deno.env.get("MYFATOORAH_COUNTRY_ISO") ?? "KWT",
    appPublicUrl: (Deno.env.get("APP_PUBLIC_URL") ?? "").replace(/\/+$/, ""),
    webhookSecret: Deno.env.get("MYFATOORAH_WEBHOOK_SECRET") ?? "",
    mode: Deno.env.get("MYFATOORAH_MODE") ?? "test",
  };
}

export interface MyFatoorahResult<T> {
  IsSuccess: boolean;
  Message: string;
  ValidationErrors?: Array<{ Name: string; Error: string }> | null;
  Data: T;
}

/**
 * How a failed provider call must be treated by a payment writer:
 * - `rejected`: MyFatoorah answered and nothing was created, so the caller may start a new attempt.
 * - `uncertain`: the outcome is unknown (timeout, network failure, server error), so the
 *   original request must be replayed under the same Idempotency-Key instead.
 */
export type MyFatoorahErrorKind = "rejected" | "uncertain";

export class MyFatoorahError extends Error {
  validationErrors?: unknown;
  /** Defaults to `uncertain`: an unknown outcome is never assumed to be safe to repeat. */
  kind: MyFatoorahErrorKind;
  status?: number;
  constructor(
    message: string,
    validationErrors?: unknown,
    kind: MyFatoorahErrorKind = "uncertain",
    status?: number,
  ) {
    super(message);
    this.name = "MyFatoorahError";
    this.validationErrors = validationErrors;
    this.kind = kind;
    this.status = status;
  }
}

/**
 * A 5xx, a conflict or a request timeout never proves that the provider
 * refused the request: a 408 may come from a gateway after the request was
 * forwarded, so whether an invoice was created is unknown.
 */
function classifyStatus(status: number): MyFatoorahErrorKind {
  return status >= 500 || status === 408 || status === 409 ? "uncertain" : "rejected";
}

/**
 * Calls the MyFatoorah API. Throws MyFatoorahError on transport/validation
 * failures with a safe message (never leaks the token).
 */
export async function myfatoorahRequest<T>(
  config: MyFatoorahConfig,
  path: string,
  options: {
    method: "GET" | "POST";
    body?: unknown;
    idempotencyKey?: string;
    timeoutMs?: number;
  },
): Promise<MyFatoorahResult<T>> {
  const url = `${config.baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 30_000);

  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.token}`,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;

  try {
    const res = await fetch(url, {
      method: options.method,
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed: MyFatoorahResult<T>;
    try {
      parsed = JSON.parse(text);
    } catch {
      // A non-JSON 2xx answer says nothing about what the provider did.
      throw new MyFatoorahError(
        `MyFatoorah returned a non-JSON response (HTTP ${res.status})`,
        null,
        res.status >= 200 && res.status < 300 ? "uncertain" : classifyStatus(res.status),
        res.status,
      );
    }
    if (!res.ok || parsed?.IsSuccess === false) {
      const msg = parsed?.Message || `MyFatoorah request failed (HTTP ${res.status})`;
      throw new MyFatoorahError(msg, parsed?.ValidationErrors ?? null, classifyStatus(res.status), res.status);
    }
    return parsed;
  } catch (err) {
    if (err instanceof MyFatoorahError) throw err;
    if ((err as Error).name === "AbortError") {
      throw new MyFatoorahError("MyFatoorah request timed out");
    }
    throw new MyFatoorahError(`MyFatoorah request error: ${(err as Error).message}`);
  } finally {
    clearTimeout(timeout);
  }
}

/** Fixed UTC instant for a hosted invoice, in the format MyFatoorah v3 expects. */
export function paymentExpiryUtc(minutes: number, now: Date = new Date()): string {
  return new Date(now.getTime() + minutes * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z");
}
