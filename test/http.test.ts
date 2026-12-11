import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { backoffMs, failedBeforeSending, fetchWithRetry, MAX_RETRIES, MAX_RETRY_AFTER_MS, readCapped, retryAfterMs, shouldRetry } from "../src/http.ts"
import { MAX_DOWNLOAD_BYTES, PixelLabClient } from "../src/client.ts"
import { createProvider } from "../src/providers/registry.ts"
import { FAKE_PNG } from "../src/providers/fake.ts"

const instant = async () => {}

function reply(status: number, body = "", headers: Record<string, string> = {}): Response {
  return new Response(body, { status, headers })
}

describe("retry policy", () => {
  it("retries throttling, timeouts, and passing server faults only", () => {
    for (const status of [408, 429, 500, 502, 503, 504]) expect(shouldRetry(status)).toBe(true)
    for (const status of [400, 401, 404, 422, 501, 505, 507]) expect(shouldRetry(status)).toBe(false)
  })

  it("backs off exponentially and caps", () => {
    expect(backoffMs(0)).toBeLessThan(backoffMs(3))
    expect(backoffMs(MAX_RETRIES + 5)).toBeLessThanOrEqual(16_400)
  })

  it("understands both Retry-After seconds and HTTP dates", () => {
    expect(retryAfterMs("2", 0)).toBe(2000)
    expect(retryAfterMs("Thu, 01 Jan 1970 00:00:03 GMT", 1000)).toBe(2000)
    expect(retryAfterMs("not a date", 0)).toBeNull()
  })
})

describe("fetchWithRetry", () => {
  it("returns the first successful response and resends the same request", async () => {
    const request = vi.fn(async () => reply(200, "ok"))
    const http = fetchWithRetry(request as unknown as typeof fetch, { sleep: instant })
    const res = await http("https://api.test/x", { method: "POST", body: "{}" })
    expect(await res.text()).toBe("ok")
    expect(request).toHaveBeenCalledTimes(1)
    const [, init] = request.mock.calls[0]! as unknown as [string, RequestInit]
    expect(init.method).toBe("POST")
    expect(init.body).toBe("{}")
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it("retries a transport failure and a 503, then succeeds", async () => {
    let calls = 0
    const request = vi.fn(async () => {
      calls++
      if (calls === 1) throw new TypeError("fetch failed")
      if (calls === 2) return reply(503)
      return reply(200, "third time")
    })
    const waits: number[] = []
    const http = fetchWithRetry(request as unknown as typeof fetch, {
      sleep: async (ms) => { waits.push(ms) },
    })
    expect(await (await http("https://api.test/x")).text()).toBe("third time")
    expect(calls).toBe(3)
    expect(waits).toHaveLength(2)
  })

  it("honours Retry-After over its own backoff", async () => {
    let calls = 0
    const request = vi.fn(async () => (++calls === 1 ? reply(429, "", { "retry-after": "7" }) : reply(200)))
    const waits: number[] = []
    const http = fetchWithRetry(request as unknown as typeof fetch, { sleep: async (ms) => { waits.push(ms) } })
    await http("https://api.test/x")
    expect(waits).toEqual([7000])
  })

  it("gives up after the configured attempts and hands back the last response", async () => {
    const request = vi.fn(async () => reply(502))
    const http = fetchWithRetry(request as unknown as typeof fetch, { retries: 2, sleep: instant })
    const res = await http("https://api.test/x")
    expect(res.status).toBe(502)
    expect(request).toHaveBeenCalledTimes(3)
  })

  it("rethrows a transport failure once attempts run out", async () => {
    const request = vi.fn(async () => { throw new TypeError("fetch failed") })
    const http = fetchWithRetry(request as unknown as typeof fetch, { retries: 1, sleep: instant })
    await expect(http("https://api.test/x")).rejects.toThrow("fetch failed")
    expect(request).toHaveBeenCalledTimes(2)
  })

  it("does not retry a 4xx", async () => {
    const request = vi.fn(async () => reply(404))
    const http = fetchWithRetry(request as unknown as typeof fetch, { sleep: instant })
    expect((await http("https://api.test/x")).status).toBe(404)
    expect(request).toHaveBeenCalledTimes(1)
  })

  it("lets one call opt out of retrying", async () => {
    const request = vi.fn(async () => reply(503))
    const http = fetchWithRetry(request as unknown as typeof fetch, { sleep: instant })
    expect((await http("https://api.test/x", { retries: 0 })).status).toBe(503)
    expect(request).toHaveBeenCalledTimes(1)
  })

  it("does not retry when the caller aborted", async () => {
    const controller = new AbortController()
    const request = vi.fn(async (_input: unknown, init?: RequestInit) => {
      controller.abort()
      throw init!.signal!.reason ?? new Error("aborted")
    })
    const http = fetchWithRetry(request as unknown as typeof fetch, { sleep: instant })
    await expect(http("https://api.test/x", { signal: controller.signal })).rejects.toBeTruthy()
    expect(request).toHaveBeenCalledTimes(1)
  })

  it("hands back a response whose Retry-After is longer than it will wait", async () => {
    const request = vi.fn(async () => reply(429, "", { "retry-after": "86400" }))
    const waits: number[] = []
    const http = fetchWithRetry(request as unknown as typeof fetch, { sleep: async (ms) => { waits.push(ms) } })
    expect((await http("https://api.test/x")).status).toBe(429)
    expect(request).toHaveBeenCalledTimes(1)
    expect(waits).toEqual([])
    expect(MAX_RETRY_AFTER_MS).toBe(60_000)
  })

  it("still waits on a Retry-After at the limit", async () => {
    let calls = 0
    const request = vi.fn(async () => (++calls === 1 ? reply(503, "", { "retry-after": "60" }) : reply(200)))
    const waits: number[] = []
    const http = fetchWithRetry(request as unknown as typeof fetch, { sleep: async (ms) => { waits.push(ms) } })
    expect((await http("https://api.test/x")).status).toBe(200)
    expect(waits).toEqual([60_000])
  })

  it("stops waiting between attempts as soon as the caller aborts", async () => {
    const request = vi.fn(async (_input: unknown, init?: RequestInit) => {
      init?.signal?.throwIfAborted()
      return reply(503, "", { "retry-after": "30" })
    })
    // The real timer: a 30-second wait that the abort must cut short.
    const http = fetchWithRetry(request as unknown as typeof fetch)
    const controller = new AbortController()
    const reason = new Error("caller gave up")
    setTimeout(() => controller.abort(reason), 20)
    const started = Date.now()
    await expect(http("https://api.test/x", { signal: controller.signal })).rejects.toBe(reason)
    expect(Date.now() - started).toBeLessThan(1000)
    expect(request).toHaveBeenCalledTimes(1)
  })

  it("stops waiting on abort even when the injected sleep ignores the signal", async () => {
    const request = vi.fn(async () => { throw new TypeError("fetch failed") })
    const controller = new AbortController()
    const http = fetchWithRetry(request as unknown as typeof fetch, {
      sleep: () => {
        queueMicrotask(() => controller.abort(new Error("stop")))
        return new Promise(() => {})
      },
    })
    await expect(http("https://api.test/x", { signal: controller.signal })).rejects.toThrow("stop")
    expect(request).toHaveBeenCalledTimes(1)
  })

  it("looks the global fetch up per call when none is injected", async () => {
    const http = fetchWithRetry(undefined, { sleep: instant })
    let calls = 0
    vi.stubGlobal("fetch", vi.fn(async () => (++calls === 1 ? reply(500) : reply(200, "later"))))
    try {
      expect(await (await http("https://api.test/x")).text()).toBe("later")
      expect(calls).toBe(2)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

/** The shape Node's fetch throws when the socket fails: a TypeError wrapping the system error. */
function socketError(code: string): TypeError {
  return new TypeError("fetch failed", { cause: Object.assign(new Error(`connect ${code}`), { code }) })
}

/**
 * A request that starts paid work must not be sent again once the provider
 * may have accepted it: a 5xx, a reset, or our own timeout can all come back
 * after the job was billed.
 */
describe("non-idempotent requests", () => {
  it("are not resent after a 5xx", async () => {
    for (const status of [500, 502, 503, 504, 408]) {
      const request = vi.fn(async () => reply(status))
      const http = fetchWithRetry(request as unknown as typeof fetch, { sleep: instant })
      const res = await http("https://api.test/paid", { method: "POST", body: "{}", idempotent: false })
      expect(res.status).toBe(status)
      expect(request).toHaveBeenCalledTimes(1)
    }
  })

  it("are not resent after our own timeout or a reset mid-request", async () => {
    for (const error of [
      new DOMException("The operation was aborted due to timeout", "TimeoutError"),
      socketError("ECONNRESET"),
      socketError("UND_ERR_SOCKET"),
      new TypeError("fetch failed"),
    ]) {
      const request = vi.fn(async () => { throw error })
      const http = fetchWithRetry(request as unknown as typeof fetch, { sleep: instant, idempotent: false })
      await expect(http("https://api.test/paid", { method: "POST" })).rejects.toBe(error)
      expect(request).toHaveBeenCalledTimes(1)
    }
  })

  it("are still resent after a 429 or a connection that never opened", async () => {
    for (const first of [() => reply(429, "", { "retry-after": "0" }), () => { throw socketError("ECONNREFUSED") }, () => { throw socketError("ENOTFOUND") }]) {
      let calls = 0
      const request = vi.fn(async () => (++calls === 1 ? first() : reply(200, "accepted")))
      const http = fetchWithRetry(request as unknown as typeof fetch, { sleep: instant })
      const res = await http("https://api.test/paid", { method: "POST", idempotent: false })
      expect(await res.text()).toBe("accepted")
      expect(request).toHaveBeenCalledTimes(2)
    }
  })

  it("recognise a refused connection only when every attempt was refused", () => {
    expect(failedBeforeSending(socketError("ECONNREFUSED"))).toBe(true)
    expect(failedBeforeSending(socketError("EAI_AGAIN"))).toBe(true)
    const refused = Object.assign(new Error("refused"), { code: "ECONNREFUSED" })
    const reset = Object.assign(new Error("reset"), { code: "ECONNRESET" })
    expect(failedBeforeSending(new TypeError("fetch failed", { cause: new AggregateError([refused, refused]) }))).toBe(true)
    expect(failedBeforeSending(new TypeError("fetch failed", { cause: new AggregateError([refused, reset]) }))).toBe(false)
    expect(failedBeforeSending(new DOMException("timeout", "TimeoutError"))).toBe(false)
    expect(failedBeforeSending(undefined)).toBe(false)
  })

  it("let a per-call flag override the client default", async () => {
    const request = vi.fn(async () => reply(503))
    const http = fetchWithRetry(request as unknown as typeof fetch, { sleep: instant, retries: 1, idempotent: false })
    expect((await http("https://api.test/free", { idempotent: true })).status).toBe(503)
    expect(request).toHaveBeenCalledTimes(2)
  })

  it("PixelLab sends a paid POST once on a 5xx", async () => {
    const request = vi.fn(async () => reply(503, "busy"))
    vi.stubGlobal("fetch", request)
    try {
      const client = new PixelLabClient("key")
      await expect(client.createImagePixflux({ description: "a sword", width: 32, height: 32 })).rejects.toThrow(/503/)
      expect(request).toHaveBeenCalledTimes(1)
      expect((request.mock.calls[0] as unknown as [string, RequestInit])[1].method).toBe("POST")
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("PixelLab resends a paid POST refused with a 429", async () => {
    let calls = 0
    const request = vi.fn(async () => (++calls === 1
      ? reply(429, "", { "retry-after": "0" })
      : new Response(JSON.stringify({ image: { type: "base64", base64: FAKE_PNG.toString("base64") }, usage: { type: "usd", usd: 0.01 } }), { status: 200 })))
    vi.stubGlobal("fetch", request)
    try {
      await new PixelLabClient("key").createImagePixflux({ description: "a sword", width: 32, height: 32 })
      expect(request).toHaveBeenCalledTimes(2)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

/**
 * Each client goes through the shared policy. A 429 carrying Retry-After: 0
 * proves it without waiting on a timer: the second attempt runs at once.
 */
describe("every provider client retries", () => {
  const env: Record<string, string | undefined> = {}
  const keys = ["RD_API_KEY", "SCENARIO_SDK_API_KEY", "SCENARIO_SDK_API_SECRET", "PIXELLAB_API_KEY"]
  beforeEach(() => {
    for (const key of keys) env[key] = process.env[key]
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    for (const key of keys) {
      if (env[key] === undefined) delete process.env[key]
      else process.env[key] = env[key]
    }
  })

  function throttleOnce(body: string) {
    let calls = 0
    const request = vi.fn(async () => (++calls === 1
      ? reply(429, "", { "retry-after": "0" })
      : new Response(body, { status: 200, headers: { "Content-Type": "application/json" } })))
    vi.stubGlobal("fetch", request)
    return request
  }

  it("PixelLab", async () => {
    const request = throttleOnce(JSON.stringify({ credits: { usd: 1 }, subscription: { generations: 2, total: 3, plan: "p" } }))
    await expect(new PixelLabClient("key").balance()).resolves.toMatchObject({ usd: 1 })
    expect(request).toHaveBeenCalledTimes(2)
  })

  it("Retro Diffusion", async () => {
    process.env.RD_API_KEY = "rdpk-test"
    const request = throttleOnce(JSON.stringify({ balance: 4.5 }))
    await expect(createProvider("retrodiffusion", "online").balance?.()).resolves.toMatchObject({ remaining: 4.5 })
    expect(request).toHaveBeenCalledTimes(2)
  })

  it("Scenario", async () => {
    process.env.SCENARIO_SDK_API_KEY = "k"
    process.env.SCENARIO_SDK_API_SECRET = "s"
    let calls = 0
    // Throttle the check and the first download attempt; the second attempt gets bytes.
    const request = vi.fn(async () => (++calls <= 2
      ? reply(429, "", { "retry-after": "0" })
      : new Response(FAKE_PNG, { status: 200 })))
    vi.stubGlobal("fetch", request)
    const provider = createProvider("scenario", "online")
    // The connectivity check opts out of retrying so doctor answers fast.
    await expect(provider.checkConnection?.()).rejects.toThrow(/429/)
    expect(request).toHaveBeenCalledTimes(1)
    // A download goes through the retrying path.
    await expect(provider.download("https://cdn.test/out.png")).resolves.toBeInstanceOf(Buffer)
    expect(request).toHaveBeenCalledTimes(3)
  })

  it("ComfyUI", async () => {
    let calls = 0
    vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
      calls++
      if (String(input).endsWith("/system_stats")) return reply(429, "", { "retry-after": "0" })
      return calls === 2
        ? reply(429, "", { "retry-after": "0" })
        : new Response(JSON.stringify({}), { status: 200 })
    }))
    const provider = createProvider("comfyui", "online")
    await expect(provider.checkConnection?.()).rejects.toThrow(/429/)
    expect(calls).toBe(1)
    // history polls go through the retrying path
    await expect(provider.poll("missing-prompt#9", "map")).resolves.toMatchObject({ status: "processing" })
    expect(calls).toBeGreaterThanOrEqual(3)
  })
})

/** A body that never ends, one shared chunk at a time, and counts what was asked of it. */
function endless(chunkBytes = 1024 * 1024) {
  const chunk = new Uint8Array(chunkBytes)
  const state = { pulled: 0, cancelled: false }
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      state.pulled += chunkBytes
      controller.enqueue(chunk)
    },
    cancel() {
      state.cancelled = true
    },
  })
  return { stream, state }
}

describe("readCapped", () => {
  it("returns a body within the cap", async () => {
    expect((await readCapped(reply(200, "abcdef"), 6)).toString()).toBe("abcdef")
  })

  it("refuses an over-cap Content-Length before reading the body", async () => {
    const { stream, state } = endless()
    const res = new Response(stream, { headers: { "content-length": "101" } })
    await expect(readCapped(res, 100, "download x")).rejects.toThrow("download x exceeds the 100-byte safety limit")
    expect(state.cancelled).toBe(true)
  })

  it("stops a body with no length, or a false one, at the cap", async () => {
    for (const headers of [{}, { "content-length": "10" }]) {
      const { stream, state } = endless(64)
      await expect(readCapped(new Response(stream, { headers }), 1000)).rejects.toThrow(/exceeds the 1000-byte safety limit/)
      expect(state.cancelled).toBe(true)
      expect(state.pulled).toBeLessThan(2000)
    }
  })
})

/**
 * Every download path stops at MAX_DOWNLOAD_BYTES while the body streams,
 * and refuses an over-cap Content-Length without reading.
 */
describe("every download is capped while it streams", () => {
  const env: Record<string, string | undefined> = {}
  const keys = ["RD_API_KEY", "SCENARIO_SDK_API_KEY", "SCENARIO_SDK_API_SECRET"]
  beforeEach(() => {
    for (const key of keys) env[key] = process.env[key]
    process.env.RD_API_KEY = "rdpk-test"
    process.env.SCENARIO_SDK_API_KEY = "k"
    process.env.SCENARIO_SDK_API_SECRET = "s"
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    for (const key of keys) {
      if (env[key] === undefined) delete process.env[key]
      else process.env[key] = env[key]
    }
  })

  const downloads: Array<[string, () => Promise<Buffer>]> = [
    ["PixelLab download", () => new PixelLabClient("key").download("https://cdn.test/a.png")],
    ["PixelLab exportAsset", () => new PixelLabClient("key").exportAsset("object", "obj-1", "zip")],
    ["PixelLab exportEquipment", () => new PixelLabClient("key").exportEquipment("char-1")],
    ["Retro Diffusion", () => createProvider("retrodiffusion", "online").download("https://cdn.test/a.png")],
    ["Scenario", () => createProvider("scenario", "online").download("https://cdn.test/a.png")],
    ["ComfyUI", () => createProvider("comfyui", "online").download("https://comfy.test/view?filename=a.png")],
  ]

  it.each(downloads)("%s stops an endless body at the cap", async (_name, download) => {
    const { stream, state } = endless()
    vi.stubGlobal("fetch", vi.fn(async () => new Response(stream, { status: 200 })))
    await expect(download()).rejects.toThrow(`exceeds the ${MAX_DOWNLOAD_BYTES}-byte safety limit`)
    expect(state.cancelled).toBe(true)
    expect(state.pulled).toBeLessThanOrEqual(MAX_DOWNLOAD_BYTES + 4 * 1024 * 1024)
  })

  it.each(downloads)("%s refuses an over-cap Content-Length", async (_name, download) => {
    const { stream, state } = endless()
    vi.stubGlobal("fetch", vi.fn(async () => new Response(stream, { status: 200, headers: { "content-length": String(MAX_DOWNLOAD_BYTES + 1) } })))
    await expect(download()).rejects.toThrow(`exceeds the ${MAX_DOWNLOAD_BYTES}-byte safety limit`)
    expect(state.pulled).toBeLessThanOrEqual(2 * 1024 * 1024)
  })
})
