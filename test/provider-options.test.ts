import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import {
  clientFromEnv,
  ComfyUIClient,
  ComfyUIProvider,
  errorCode,
  exitCodeFor,
  fetchWithRetry,
  loadManifest,
  MAX_DOWNLOAD_BYTES,
  PixelLabClient,
  PixelLabMcpClient,
  PixelLabProvider,
  ProviderError,
  resolveSpecs,
  RetroDiffusionClient,
  RetroDiffusionProvider,
  ScenarioClient,
  ScenarioProvider,
  UsageError,
  type Provider,
} from "../src/index.ts"

const ENV_KEYS = [
  "PIXELLAB_API_KEY",
  "PIXELLAB_API_BASE",
  "RD_API_KEY",
  "SCENARIO_SDK_API_KEY",
  "SCENARIO_SDK_API_SECRET",
  "SCENARIO_API_BASE_URL",
  "COMFYUI_BASE_URL",
]
const saved: Record<string, string | undefined> = {}

beforeEach(() => {
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key]
    delete process.env[key]
  }
  // Nothing in this file may reach the global fetch: every request goes
  // through the fetch passed in the options.
  vi.stubGlobal("fetch", vi.fn(async () => {
    throw new Error("the global fetch was used")
  }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key]
    else process.env[key] = saved[key]
  }
})

const instant = async () => {}

type Call = { url: string; init: RequestInit }

/** A fetch that answers each request with `answer`, recording what it was sent. */
function recording(answer: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Call[] = []
  const fetch = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input)
    calls.push({ url, init })
    return answer(url, init)
  })
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls }
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } })
}

function header(init: RequestInit, name: string): string | null {
  return new Headers(init.headers).get(name)
}

/** Never answers; rejects with the signal's reason once the request is aborted, as the real fetch does. */
function hanging() {
  const calls: Call[] = []
  const fetch = vi.fn((input: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(input), init })
    return new Promise<Response>((_resolve, reject) => {
      const signal = init.signal
      if (!signal) return
      if (signal.aborted) reject(signal.reason)
      signal.addEventListener("abort", () => reject(signal.reason), { once: true })
    })
  })
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls }
}

describe("building a provider from options, with no environment", () => {
  it("PixelLab sends to the given base URL with the given key and fetch", async () => {
    const { fetch, calls } = recording(() =>
      json({ credits: { usd: 2 }, subscription: { generations: 7, total: 10, plan: "tier" } }))
    const provider = new PixelLabProvider({ apiKey: "pl-key", baseUrl: "https://pixellab.test/v2/", fetch, retry: { sleep: instant } })
    await expect(provider.balance()).resolves.toMatchObject({ unit: "generations", remaining: 7 })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe("https://pixellab.test/v2/balance")
    expect(header(calls[0]!.init, "authorization")).toBe("Bearer pl-key")
  })

  it("Retro Diffusion sends to the given base URL with the given key and fetch", async () => {
    const { fetch, calls } = recording(() => json({ balance: 3.25 }))
    const provider = new RetroDiffusionProvider({ apiKey: "rd-key", baseUrl: "https://rd.test/v1", fetch })
    await expect(provider.balance()).resolves.toEqual({ unit: "usd", remaining: 3.25 })
    expect(calls[0]!.url).toBe("https://rd.test/v1/inferences/credits")
    expect(header(calls[0]!.init, "x-rd-token")).toBe("rd-key")
  })

  it("Scenario sends to the given base URL with the given key pair and fetch", async () => {
    const { fetch, calls } = recording(() => json({ models: [] }))
    const provider = new ScenarioProvider({ apiKey: "sk", apiSecret: "ss", baseUrl: "https://scenario.test/v1", fetch })
    await provider.checkConnection()
    expect(calls[0]!.url).toBe("https://scenario.test/v1/models?pageSize=1")
    expect(header(calls[0]!.init, "authorization")).toBe(`Basic ${Buffer.from("sk:ss").toString("base64")}`)
  })

  it("ComfyUI sends to the given base URL through the given fetch", async () => {
    const { fetch, calls } = recording(() => json({ system: {} }))
    const provider = new ComfyUIProvider({ baseUrl: "http://comfy.test:9000/", fetch })
    await provider.checkConnection()
    expect(calls[0]!.url).toBe("http://comfy.test:9000/system_stats")
  })

  it("applies the retry options", async () => {
    let attempt = 0
    const { fetch, calls } = recording(() => (++attempt === 1 ? new Response("", { status: 503 }) : json({ balance: 1 })))
    const retried = new RetroDiffusionProvider({ apiKey: "k", fetch, retry: { sleep: instant } })
    await expect(retried.balance()).resolves.toMatchObject({ remaining: 1 })
    expect(calls).toHaveLength(2)

    const once = recording(() => new Response("", { status: 503 }))
    const strict = new RetroDiffusionProvider({ apiKey: "k", fetch: once.fetch, retry: { retries: 0 } })
    await expect(strict.balance()).rejects.toMatchObject({ code: "provider", status: 503 })
    expect(once.calls).toHaveLength(1)
  })

  it("exports the client classes, and each provider still takes one", async () => {
    const pl = recording(() => json({ credits: { usd: 0 }, subscription: { generations: 1, total: 1, plan: "p" } }))
    const rd = recording(() => json({ balance: 1 }))
    const sc = recording(() => json({}))
    const cf = recording(() => json({}))
    await new PixelLabProvider(new PixelLabClient("k", { baseUrl: "https://pl.test", fetch: pl.fetch })).balance()
    await new RetroDiffusionProvider(new RetroDiffusionClient({ apiKey: "k", fetch: rd.fetch })).balance()
    await new ScenarioProvider(new ScenarioClient({ apiKey: "k", apiSecret: "s", fetch: sc.fetch })).checkConnection()
    await new ComfyUIProvider(new ComfyUIClient({ baseUrl: "http://comfy.test", fetch: cf.fetch })).checkConnection()
    expect(pl.calls[0]!.url).toBe("https://pl.test/balance")
    expect(rd.calls[0]!.url).toBe("https://api.retrodiffusion.ai/v1/inferences/credits")
    expect(sc.calls[0]!.url).toBe("https://api.cloud.scenario.com/v1/models?pageSize=1")
    expect(cf.calls[0]!.url).toBe("http://comfy.test/system_stats")
  })

  it("keeps the positional PixelLabClient timeout and the ComfyUI base URL string", async () => {
    expect(new PixelLabClient("k", 5_000).baseUrl).toBe("https://api.pixellab.ai/v2")
    expect(new ComfyUIClient("http://10.0.0.2:8188/").baseUrl).toBe("http://10.0.0.2:8188")
  })
})

describe("environment defaults are read when a client is created", () => {
  it("PIXELLAB_API_BASE, set after the module loaded, moves the next client only", async () => {
    const { fetch, calls } = recording(() => json({ credits: { usd: 0 }, subscription: { generations: 0, total: 0, plan: "p" } }))
    const before = new PixelLabClient("k", { fetch })
    process.env.PIXELLAB_API_BASE = "https://staging.pixellab.test/v2"
    const after = new PixelLabClient("k", { fetch })
    delete process.env.PIXELLAB_API_BASE
    await before.balance()
    await after.balance()
    expect(calls.map((call) => call.url)).toEqual([
      "https://api.pixellab.ai/v2/balance",
      "https://staging.pixellab.test/v2/balance",
    ])
    // An explicit base URL wins over the environment.
    process.env.PIXELLAB_API_BASE = "https://ignored.test"
    expect(new PixelLabClient("k", { baseUrl: "https://explicit.test" }).baseUrl).toBe("https://explicit.test")
  })

  it("COMFYUI_BASE_URL is the default for a ComfyUI provider built without one", () => {
    process.env.COMFYUI_BASE_URL = "http://gpu-box.test:8188"
    expect(new ComfyUIClient().baseUrl).toBe("http://gpu-box.test:8188")
  })
})

describe("a caller's signal cancels a pending request", () => {
  async function abortMidway(provider: Provider, call: (signal: AbortSignal) => Promise<unknown>, calls: Call[]) {
    const controller = new AbortController()
    const pending = call(controller.signal)
    await vi.waitFor(() => expect(calls.length).toBe(1))
    controller.abort()
    const error = await pending.then(() => null, (err: unknown) => err)
    expect(error).toBeInstanceOf(DOMException)
    expect((error as DOMException).name).toBe("AbortError")
    expect(error).not.toBeInstanceOf(ProviderError)
    expect(errorCode(error)).toBeUndefined()
    // The abort is a decision: no retry follows it.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(calls).toHaveLength(1)
    expect(provider.id).toBeTruthy()
  }

  it("PixelLab poll", async () => {
    const { fetch, calls } = hanging()
    const provider = new PixelLabProvider({ apiKey: "k", fetch, retry: { sleep: instant } })
    await abortMidway(provider, (signal) => provider.poll("obj-1", "map", undefined, { signal }), calls)
  })

  it("PixelLab download", async () => {
    const { fetch, calls } = hanging()
    const provider = new PixelLabProvider({ apiKey: "k", fetch, retry: { sleep: instant } })
    await abortMidway(provider, (signal) => provider.download("https://cdn.test/a.png", { signal }), calls)
  })

  it("PixelLab MCP tool call", async () => {
    const { fetch, calls } = hanging()
    const mcp = new PixelLabMcpClient("k", { fetch })
    await abortMidway(new PixelLabProvider(new PixelLabClient("k", { fetch }), mcp), (signal) =>
      mcp.withSignal(signal).callTool("vfx_workbench", { argv: [] }), calls)
  })

  it("Retro Diffusion poll", async () => {
    const { fetch, calls } = hanging()
    const provider = new RetroDiffusionProvider({ apiKey: "k", fetch, retry: { sleep: instant } })
    await abortMidway(provider, (signal) => provider.poll("task-1", "map", undefined, { signal }), calls)
  })

  it("Scenario download", async () => {
    const { fetch, calls } = hanging()
    const provider = new ScenarioProvider({ apiKey: "k", apiSecret: "s", fetch, retry: { sleep: instant } })
    await abortMidway(provider, (signal) => provider.download("https://cdn.test/a.png", { signal }), calls)
  })

  it("ComfyUI poll", async () => {
    const { fetch, calls } = hanging()
    const provider = new ComfyUIProvider({ baseUrl: "http://comfy.test", fetch, retry: { sleep: instant } })
    await abortMidway(provider, (signal) => provider.poll("prompt-1#9", "map", undefined, { signal }), calls)
  })

  it("Retro Diffusion submit, before the paid request is sent", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "pixelkiln-options-"))
    try {
      const manifestPath = path.join(dir, "pixelkiln.manifest.json")
      await writeFile(manifestPath, JSON.stringify({
        name: "options",
        provider: "retrodiffusion",
        styles: { base: { generator: "map", size: 64, outDir: "out", providerOptions: { retrodiffusion: { promptStyle: "rd_plus__default" } } } },
        assets: { anvil: { prompt: "an anvil" } },
      }))
      const [spec] = await resolveSpecs(await loadManifest(manifestPath))
      const { fetch, calls } = hanging()
      const provider = new RetroDiffusionProvider({ apiKey: "k", fetch, retry: { sleep: instant } })
      await abortMidway(provider, (signal) => provider.submit(spec!, [], undefined, { signal }), calls)
      // Only the free quote was in flight; the paid request never went out.
      expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({ check_cost: true })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it("rejects with the caller's own reason, and sends nothing for an already aborted signal", async () => {
    const reason = new Error("user closed the tab")
    const { fetch, calls } = hanging()
    const provider = new RetroDiffusionProvider({ apiKey: "k", fetch })
    await expect(provider.balance({ signal: AbortSignal.abort(reason) })).rejects.toBe(reason)
    expect(calls).toHaveLength(0)

    const controller = new AbortController()
    const pending = provider.balance({ signal: controller.signal })
    await vi.waitFor(() => expect(calls.length).toBe(1))
    controller.abort(reason)
    await expect(pending).rejects.toBe(reason)
  })

  it("leaves the provider usable without a signal afterwards", async () => {
    let answer: "hang" | "json" = "hang"
    const calls: Call[] = []
    const fetch = vi.fn((input: string | URL | Request, init: RequestInit = {}) => {
      calls.push({ url: String(input), init })
      if (answer === "json") return Promise.resolve(json({ balance: 2 }))
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal!.reason), { once: true })
      })
    }) as unknown as typeof globalThis.fetch
    const provider = new RetroDiffusionProvider({ apiKey: "k", fetch })
    const controller = new AbortController()
    const pending = provider.balance({ signal: controller.signal })
    await vi.waitFor(() => expect(calls.length).toBe(1))
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: "AbortError" })
    answer = "json"
    await expect(provider.balance()).resolves.toMatchObject({ remaining: 2 })
  })

  it("keeps the per-attempt timeout when the caller brings a signal", async () => {
    const { fetch } = hanging()
    const http = fetchWithRetry(fetch, { timeoutMs: 20, retries: 0 })
    const error = await http("https://api.test/x", { signal: new AbortController().signal }).then(() => null, (err: unknown) => err)
    expect((error as Error).name).toBe("TimeoutError")
  })
})

describe("client failures are typed", () => {
  const refused = () => {
    throw new TypeError("fetch failed")
  }

  const transports: Array<[string, (fetch: typeof globalThis.fetch) => Promise<unknown>]> = [
    ["pixellab", (fetch) => new PixelLabProvider({ apiKey: "k", fetch, retry: { retries: 0 } }).balance()],
    ["retrodiffusion", (fetch) => new RetroDiffusionProvider({ apiKey: "k", fetch, retry: { retries: 0 } }).balance()],
    ["scenario", (fetch) => new ScenarioProvider({ apiKey: "k", apiSecret: "s", fetch, retry: { retries: 0 } }).download("https://cdn.test/a.png")],
    ["comfyui", (fetch) => new ComfyUIProvider({ fetch, retry: { retries: 0 } }).poll("p#9", "map")],
  ]

  it.each(transports)("%s wraps a transport failure in ProviderError with its cause", async (id, run) => {
    const { fetch } = recording(refused)
    const error = await run(fetch).then(() => null, (err: unknown) => err)
    expect(error).toBeInstanceOf(ProviderError)
    expect((error as ProviderError).provider).toBe(id)
    expect((error as ProviderError).message).toMatch(/fetch failed/)
    expect((error as ProviderError).cause).toBeInstanceOf(TypeError)
    expect(errorCode(error)).toBe("provider")
    expect(exitCodeFor(error)).toBe(4)
  })

  it("reports its own timeout as a ProviderError, not a raw TimeoutError", async () => {
    const { fetch } = hanging()
    const provider = new RetroDiffusionProvider({ apiKey: "k", fetch, retry: { retries: 0, timeoutMs: 20 } })
    const error = await provider.balance().then(() => null, (err: unknown) => err)
    expect(error).toBeInstanceOf(ProviderError)
    expect((error as Error).message).toMatch(/timed out/)
    expect(((error as Error).cause as Error).name).toBe("TimeoutError")
  })

  const invalidJson: Array<[string, (fetch: typeof globalThis.fetch) => Promise<unknown>]> = [
    ["pixellab", (fetch) => new PixelLabProvider({ apiKey: "k", fetch }).balance()],
    ["retrodiffusion", (fetch) => new RetroDiffusionProvider({ apiKey: "k", fetch }).poll("task-1", "map")],
    ["scenario", (fetch) => new ScenarioProvider({ apiKey: "k", apiSecret: "s", fetch }).checkConnection()],
    ["comfyui", (fetch) => new ComfyUIProvider({ fetch }).checkConnection()],
  ]

  it.each(invalidJson)("%s reports a 200 with a body that is not JSON as a ProviderError", async (id, run) => {
    const { fetch } = recording(() => new Response("<html>gateway</html>", { status: 200 }))
    const error = await run(fetch).then(() => null, (err: unknown) => err)
    expect(error).toBeInstanceOf(ProviderError)
    expect((error as ProviderError).provider).toBe(id)
    expect((error as Error).message).toMatch(/invalid JSON/)
    expect((error as Error).cause).toBeInstanceOf(SyntaxError)
  })

  it("reports a response that fails validation as a ProviderError", async () => {
    const rd = new RetroDiffusionProvider({ apiKey: "k", fetch: recording(() => json({})).fetch })
    await expect(rd.balance()).rejects.toMatchObject({ code: "provider", provider: "retrodiffusion" })
    await expect(rd.poll("task-1", "map")).rejects.toMatchObject({ code: "provider", message: expect.stringMatching(/invalid task/) })
    const pl = new PixelLabProvider({ apiKey: "k", fetch: recording(() => json({ credits: "lots" })).fetch })
    await expect(pl.balance()).rejects.toMatchObject({ code: "provider", message: expect.stringMatching(/Invalid PixelLab response/) })
    const comfy = new ComfyUIProvider({ fetch: recording(() => json([1, 2])).fetch })
    await expect(comfy.poll("p#9", "map")).rejects.toMatchObject({ code: "provider", message: expect.stringMatching(/invalid history/) })
  })

  it("reports a download over the safety limit as a ProviderError", async () => {
    const { fetch } = recording(() => new Response("x", { status: 200, headers: { "content-length": String(MAX_DOWNLOAD_BYTES + 1) } }))
    await expect(new ScenarioProvider({ fetch }).download("https://cdn.test/a.png")).rejects.toMatchObject({ code: "provider", message: expect.stringMatching(/safety limit/) })
    await expect(new PixelLabProvider({ apiKey: "k", fetch }).download("https://cdn.test/a.png")).rejects.toMatchObject({ code: "provider", message: expect.stringMatching(/safety limit/) })
  })

  it("reports a missing credential as a UsageError before any request", async () => {
    const { fetch, calls } = recording(() => json({}))
    const missing = [
      () => new RetroDiffusionProvider({ fetch }).balance(),
      () => new ScenarioProvider({ apiKey: "k", fetch }).checkConnection(),
      async () => new PixelLabProvider({ apiKey: "", fetch }),
      async () => clientFromEnv(),
      async () => RetroDiffusionProvider.fromEnv().balance(),
    ]
    for (const run of missing) {
      const error = await run().then(() => null, (err: unknown) => err)
      expect(error).toBeInstanceOf(UsageError)
      expect(errorCode(error)).toBe("usage")
      expect(exitCodeFor(error)).toBe(2)
    }
    expect(calls).toHaveLength(0)
  })
})
