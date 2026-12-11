/**
 * One retry policy for every provider.
 *
 * The policy started life inside the PixelLab client, and its reasoning holds
 * for every backend PixelKiln talks to: retry only what is safe to retry
 * (transport failures, 408, 429, 5xx), honour Retry-After, back off with
 * jitter so parallel workers don't retry in lockstep, and give up after a
 * bounded number of attempts.
 *
 * A request that starts paid work is different. A timeout, a reset after the
 * body went out, or a 5xx can all arrive after the provider accepted the job,
 * and sending it again bills it again. Such calls pass `idempotent: false`
 * and are retried only when the failure proves nothing was accepted: a 429,
 * or a connection that never opened (refused, unresolvable, unreachable).
 * The cost is a failed asset the next run picks up; the alternative is a
 * charge nobody can see from the lockfile.
 *
 * Every attempt gets its own timeout, alongside any signal the caller brings.
 * An abort the caller asked for is never retried; a timeout of our own is,
 * for an idempotent request only. The caller's abort also ends a wait
 * between attempts, and a Retry-After longer than MAX_RETRY_AFTER_MS hands
 * the response back instead of sleeping.
 */

export const MAX_RETRIES = 4
export const DEFAULT_TIMEOUT_MS = 120_000
/**
 * The longest Retry-After PixelKiln sleeps through. A server that asks for
 * more is describing an outage or a spent quota, not a burst, so the response
 * goes back to the caller at once instead of holding a run for hours.
 */
export const MAX_RETRY_AFTER_MS = 60_000

/** A timer that clears itself and rejects with the signal's reason when the signal aborts. */
const sleepFor = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal!.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    signal?.addEventListener("abort", onAbort, { once: true })
  })

/**
 * Settle with `promise`, or reject with the signal's reason as soon as it
 * aborts, whichever comes first. A replaced `sleep` that ignores the signal
 * still cannot hold an aborted call.
 */
function untilAborted<T>(promise: Promise<T>, signal?: AbortSignal | null): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason)
    signal.addEventListener("abort", onAbort, { once: true })
    promise.then(
      (value) => { signal.removeEventListener("abort", onAbort); resolve(value) },
      (error) => { signal.removeEventListener("abort", onAbort); reject(error) },
    )
  })
}

/**
 * Throttling, a timed-out request, and the four 5xx codes that describe a
 * passing condition. 501, 505, 507 and friends describe the server itself
 * and will not clear in the next sixteen seconds.
 */
export function shouldRetry(status: number): boolean {
  return status === 408 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504
}

/**
 * Error codes that mean the connection never opened, so the request body was
 * never sent and nothing can have been accepted or billed.
 */
const NOT_SENT_CODES = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EAI_NONAME",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
])

/**
 * True when a fetch failure clearly happened before the request was sent.
 * Node's fetch wraps the socket error as `TypeError("fetch failed", { cause })`,
 * and dual-stack connects may wrap several in an AggregateError; every one of
 * them has to be a connect failure. A timeout or reset is never proof.
 */
export function failedBeforeSending(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== "object" || depth > 4) return false
  const code = (error as { code?: unknown }).code
  if (typeof code === "string" && NOT_SENT_CODES.has(code)) return true
  const errors = (error as { errors?: unknown }).errors
  if (Array.isArray(errors) && errors.length > 0) {
    return errors.every((inner) => failedBeforeSending(inner, depth + 1))
  }
  return failedBeforeSending((error as { cause?: unknown }).cause, depth + 1)
}

/** Exponential backoff with jitter, so parallel workers don't retry in lockstep. */
export function backoffMs(attempt: number): number {
  const base = Math.min(1000 * 2 ** attempt, 16_000)
  return base + Math.floor(Math.random() * 400)
}

/** Supports both Retry-After forms: seconds and an HTTP date. */
export function retryAfterMs(value: string | null, now = Date.now()): number | null {
  if (!value) return null
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000
  const date = Date.parse(value)
  if (!Number.isFinite(date)) return null
  return Math.max(0, date - now)
}

export interface RetryOptions {
  /** Attempts after the first. 0 disables retrying. */
  retries?: number
  /** Per-attempt timeout, applied alongside any signal the caller passes. */
  timeoutMs?: number
  /** Replaced in tests so backoff costs no wall-clock time. Receives the caller's signal, if any. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  /** Called before each wait; lets a client log or count retries. */
  onRetry?: (info: { attempt: number; waitMs: number; status?: number; error?: unknown }) => void
  /**
   * False when sending the request twice could start (and bill) the work
   * twice. Then only a 429 or a connection that never opened is retried.
   * Defaults to true.
   */
  idempotent?: boolean
}

/** `fetch` init plus per-call overrides of how many times, and whether, to retry. */
export type RetryInit = RequestInit & { retries?: number; idempotent?: boolean }

export type RetryingFetch = (input: string | URL, init?: RetryInit) => Promise<Response>

/**
 * Wrap a `fetch`-shaped function so it retries. When `request` is omitted the
 * global fetch is looked up per call, so tests that stub it after a client
 * was built still take effect.
 */
export function fetchWithRetry(request?: typeof fetch, opts: RetryOptions = {}): RetryingFetch {
  const sleep = opts.sleep ?? sleepFor
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const send: typeof fetch = request ?? ((input, init) => globalThis.fetch(input, init))

  return async (input, init) => {
    const { retries: perCall, idempotent: perCallIdempotent, ...rest } = init ?? {}
    const retries = Math.max(0, perCall ?? opts.retries ?? MAX_RETRIES)
    const idempotent = perCallIdempotent ?? opts.idempotent ?? true
    for (let attempt = 0; ; attempt++) {
      const timeout = AbortSignal.timeout(timeoutMs)
      const signal = rest.signal ? AbortSignal.any([rest.signal, timeout]) : timeout
      let res: Response
      try {
        res = await send(input, { ...rest, signal })
      } catch (error) {
        // The caller's own abort is a decision, not a fault.
        if (rest.signal?.aborted || attempt >= retries) throw error
        if (!idempotent && !failedBeforeSending(error)) throw error
        const waitMs = backoffMs(attempt)
        opts.onRetry?.({ attempt, waitMs, error })
        await untilAborted(sleep(waitMs, rest.signal ?? undefined), rest.signal)
        continue
      }
      if (res.ok || !shouldRetry(res.status) || attempt >= retries) return res
      if (!idempotent && res.status !== 429) return res
      // The server knows better than we do how long to wait, up to a point:
      // past MAX_RETRY_AFTER_MS the caller gets the response now.
      const asked = retryAfterMs(res.headers.get("retry-after"))
      if (asked !== null && asked > MAX_RETRY_AFTER_MS) return res
      const waitMs = asked ?? backoffMs(attempt)
      await res.body?.cancel().catch(() => {})
      opts.onRetry?.({ attempt, waitMs, status: res.status })
      await untilAborted(sleep(waitMs, rest.signal ?? undefined), rest.signal)
    }
  }
}

/**
 * Read a response body into memory, refusing one larger than `maxBytes`.
 * A Content-Length over the cap is refused before any body is read, and the
 * body is streamed with a running count, so a server that sends no length or
 * a false one is cut off at the cap rather than buffered whole. `label` names
 * the download in the error: "<label> exceeds the N-byte safety limit".
 */
export async function readCapped(res: Response, maxBytes: number, label = "response"): Promise<Buffer> {
  const tooLarge = () => new Error(`${label} exceeds the ${maxBytes}-byte safety limit`)
  const declared = res.headers.get("content-length")
  if (declared !== null && declared.trim() !== "") {
    const length = Number(declared)
    if (Number.isFinite(length) && length > maxBytes) {
      await res.body?.cancel().catch(() => {})
      throw tooLarge()
    }
  }
  if (!res.body) return Buffer.alloc(0)
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let received = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    received += value.byteLength
    if (received > maxBytes) {
      await reader.cancel().catch(() => {})
      throw tooLarge()
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks, received)
}
