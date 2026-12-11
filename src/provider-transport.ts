import { PixelKilnError, ProviderError } from "./errors.ts"

/**
 * How a built-in client turns a failure inside its request path into
 * something a caller can branch on.
 *
 * - The caller's own abort is a decision, not a fault: it surfaces as the
 *   signal's reason (an `AbortError` by default), never wrapped.
 * - An error PixelKiln already typed passes through unchanged.
 * - Anything else (fetch's `TypeError` for a refused connection, the
 *   `TimeoutError` of a per-attempt timeout, a body that broke off while
 *   reading) becomes a `ProviderError` that keeps the original as `cause`.
 *
 * Internal: not exported from the package entry.
 */
export function providerFailure(
  provider: string,
  label: string,
  error: unknown,
  signal?: AbortSignal,
): unknown {
  if (signal?.aborted) return signal.reason
  if (error instanceof PixelKilnError) return error
  const detail = error instanceof Error
    ? error.name === "TimeoutError" ? "timed out" : error.message || error.name
    : String(error)
  return new ProviderError(provider, `${label} failed: ${detail}`, { cause: error })
}

/** Parse a 2xx body, or fail with `message` as the provider answering with something unusable. */
export function parseJsonBody(provider: string, message: string, text: string): unknown {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new ProviderError(provider, message, { cause: error })
  }
}

/**
 * A view of `client` whose requests all carry `signal`. Clients keep their
 * state in ordinary fields, so a shallow copy on the same prototype shares
 * the key, base URL, and retrying fetch with the original.
 */
export function withSignal<T extends object>(client: T, signal: AbortSignal | undefined): T {
  if (!signal) return client
  return Object.assign(Object.create(Object.getPrototypeOf(client)) as T, client, { signal })
}
