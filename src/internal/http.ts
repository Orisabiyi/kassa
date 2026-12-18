import { GatewayError } from "../errors";

export interface HttpOptions {
  fetch: typeof fetch;
  timeoutMs: number;
}

/**
 * Make a gateway request and parse the JSON response.
 *
 * Failures become a `GatewayError`. Network errors, timeouts, HTTP 5xx and 429 are marked
 * retryable, meaning the same call may succeed later; other 4xx responses are not.
 */
export async function requestJson(
  gateway: string,
  url: string,
  init: RequestInit,
  { fetch: fetchImpl, timeoutMs }: HttpOptions,
): Promise<unknown> {
  let response: Response;

  try {
    response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    const reason =
      error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")
        ? `timed out after ${timeoutMs}ms`
        : `network error: ${error instanceof Error ? error.message : String(error)}`;
    throw new GatewayError(`${gateway}: ${reason}`, gateway, true);
  }

  const text = await response.text();
  let body: unknown;

  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { raw: text };
  }

  if (!response.ok) {
    const retryable = response.status >= 500 || response.status === 429;
    throw new GatewayError(
      `${gateway}: HTTP ${response.status}: ${errorMessage(body)}`,
      gateway,
      retryable,
      response.status,
    );
  }

  return body;
}

function errorMessage(body: unknown): string {
  if (body && typeof body === "object") {
    const b = body as { message?: unknown; detail?: unknown; error?: { message?: unknown } };
    if (typeof b.message === "string") return b.message;
    if (typeof b.detail === "string") return b.detail;
    if (typeof b.error?.message === "string") return b.error.message;
  }

  return "request failed";
}
