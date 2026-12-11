import { describe, expect, it, beforeEach, afterEach } from "vitest"
import { mkdir, mkdtemp, writeFile, rm, readFile, unlink } from "node:fs/promises"
import { existsSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { FakeProvider, FAKE_PNG } from "../src/providers/fake.ts"
import { loadManifest, resolveSpecs } from "../src/manifest.ts"
import { buildPlan } from "../src/pipeline/plan.ts"
import { submit } from "../src/pipeline/submit.ts"
import { poll } from "../src/pipeline/poll.ts"
import { fetchAssets, pushTags } from "../src/pipeline/fetch.ts"
import { adopt } from "../src/pipeline/adopt.ts"
import { loadLock, saveLock, spendByUnit, upsert } from "../src/lock.ts"
import { measureBalanceChange, type Provider } from "../src/provider.ts"
import { sha256 } from "../src/hash.ts"
import { lockKey, primaryOutput, type Generator, type Lock } from "../src/types.ts"

/**
 * Integration coverage for the stages that spend money.
 *
 * These were the only modules with no tests, and four of the five real bugs
 * found in this project lived here: rate-limit spacing, the wrong
 * select-frames field, and two baseline-hash mistakes. The FakeProvider drives
 * the genuine state machine with no network and no API key.
 */

let dir: string
let lockPath: string

async function project(opts: {
  generator?: "1dir" | "map"
  assets?: Record<string, unknown>
} = {}) {
  const manifest = {
    name: "itest",
    styles: {
      base: {
        generator: opts.generator ?? "1dir",
        size: 64,
        outDir: "out",
        promptSuffix: "clean",
      },
    },
    assets: opts.assets ?? {
      anvil: { prompt: "an anvil", category: "tools" },
      hammer: { prompt: "a hammer", category: "tools" },
    },
  }
  const p = path.join(dir, "pixelkiln.manifest.json")
  await writeFile(p, JSON.stringify(manifest))
  const loaded = await loadManifest(p)
  return { loaded, specs: await resolveSpecs(loaded) }
}

const emptyLock = (): Lock => ({ version: 2, entries: {} })

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "pixelkiln-itest-"))
  lockPath = path.join(dir, "pixelkiln.lock.json")
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe("submit", () => {
  it("records a job id and marks the entry processing", async () => {
    const provider = new FakeProvider()
    const { loaded, specs } = await project()
    const lock = emptyLock()
    const plan = await buildPlan(specs, lock)

    const res = await submit(provider, loaded, plan.actionable, lock, lockPath, {
      spacingMs: 0,
      yes: true,
    } as never)

    expect(res.submitted).toBe(2)
    expect(res.failed).toBe(0)
    for (const spec of specs) {
      const entry = lock.entries[lockKey(spec.styleId, spec.assetId)]!
      expect(entry.jobId).toMatch(/^job-\d+$/)
      expect(entry.status).toBe("processing")
      expect(entry.provider).toBe("fake")
    }
  })

  // The lockfile must be written before the request is awaited, so a crash
  // mid-run never loses track of work that has already been paid for.
  it("persists the lockfile so an interrupted run is recoverable", async () => {
    const provider = new FakeProvider()
    const { loaded, specs } = await project()
    const lock = emptyLock()
    const plan = await buildPlan(specs, lock)
    await submit(provider, loaded, plan.actionable, lock, lockPath, { spacingMs: 0 })

    const reloaded = await loadLock(lockPath)
    expect(Object.keys(reloaded.entries)).toHaveLength(2)
    expect(reloaded.version).toBe(2)
  })

  it("trusts a completed checkpoint when submission is interrupted before return", async () => {
    const base = new FakeProvider({ candidates: 1 })
    const provider: Provider = {
      id: base.id,
      supports: base.supports.bind(base),
      estimate: base.estimate.bind(base),
      poll: base.poll.bind(base),
      download: base.download.bind(base),
      submit: async (_spec, _images, context) => {
        await context!.checkpoint({ jobId: "complete-job", complete: true })
        throw new Error("process interrupted after checkpoint")
      },
    }
    const { loaded, specs } = await project({
      generator: "map",
      assets: { anvil: { prompt: "an anvil", category: "tools" } },
    })
    const lock = emptyLock()
    const result = await submit(
      provider,
      loaded,
      (await buildPlan(specs, lock)).actionable,
      lock,
      lockPath,
      { spacingMs: 0 },
    )

    expect(result).toMatchObject({ submitted: 1, failed: 0 })
    const entry = (await loadLock(lockPath)).entries[lockKey("base", "anvil")]!
    expect(entry).toMatchObject({
      jobId: "complete-job",
      status: "processing",
      submissionComplete: true,
    })
    expect((await buildPlan(specs, await loadLock(lockPath))).items[0]).toMatchObject({
      state: "in-flight",
    })
  })

  it("does not poll or advance an incomplete submission checkpoint", async () => {
    const base = new FakeProvider({ candidates: 1 })
    let pollCalls = 0
    const provider: Provider = {
      id: base.id,
      supports: base.supports.bind(base),
      estimate: base.estimate.bind(base),
      download: base.download.bind(base),
      submit: async (_spec, _images, context) => {
        await context!.checkpoint({ jobId: "partial-job", complete: false })
        throw new Error("submission interrupted")
      },
      poll: async () => {
        pollCalls++
        return { status: "processing" }
      },
    }
    const { loaded, specs } = await project({
      generator: "map",
      assets: { anvil: { prompt: "an anvil", category: "tools" } },
    })
    const lock = emptyLock()
    await submit(
      provider,
      loaded,
      (await buildPlan(specs, lock)).actionable,
      lock,
      lockPath,
      { spacingMs: 0 },
    )
    const key = lockKey("base", "anvil")
    upsert(lock, key, { status: "pending", error: null })
    await saveLock(lockPath, lock)
    const messages: string[] = []
    const interruptedPlan = await buildPlan(specs, lock)
    expect(interruptedPlan.items[0]).toMatchObject({ state: "failed" })
    expect(interruptedPlan.actionable.map((item) => item.key)).toEqual([key])

    const result = await poll(provider, lock, lockPath, {
      intervalMs: 0,
      specs,
      onProgress: (message) => messages.push(message),
    })

    expect(result).toMatchObject({ review: 0, completed: 0, failed: 0, stillRunning: 1 })
    expect(pollCalls).toBe(0)
    expect(lock.entries[key]).toMatchObject({
      status: "pending",
      jobId: "partial-job",
      submissionComplete: false,
    })
    expect(messages.join("\n")).toMatch(/rerun `pixelkiln submit` to resume/)
  })

  it("persists the provider before awaiting a submission", async () => {
    const provider = new FakeProvider()
    const { loaded, specs } = await project()
    const lock = emptyLock()
    const originalSubmit = provider.submit.bind(provider)
    provider.submit = async (...args) => {
      const saved = await loadLock(lockPath)
      expect(saved.entries[lockKey("base", args[0].assetId)]?.provider).toBe("fake")
      return originalSubmit(...args)
    }

    await submit(provider, loaded, (await buildPlan(specs, lock)).actionable, lock, lockPath, {
      spacingMs: 0,
    })
  })

  it("refuses to exceed an explicit budget", async () => {
    const provider = new FakeProvider()
    const { loaded, specs } = await project()
    const lock = emptyLock()
    const plan = await buildPlan(specs, lock)
    // 2 assets x 40 = 80.
    await expect(
      submit(provider, loaded, plan.actionable, lock, lockPath, { budget: 50, spacingMs: 0 }),
    ).rejects.toThrow(/budget/i)
    expect(provider.submissions).toHaveLength(0)
  })

  it("uses the provider estimate and preserves fractional USD without mixing units", async () => {
    const provider = new FakeProvider({ costUnit: "usd", startingBalance: 10 })
    provider.estimate = (spec) => ({ unit: "usd", amount: 0.25, candidates: spec.candidates })
    const { loaded } = await project()
    const specs = await resolveSpecs(loaded, { provider })
    const lock = emptyLock()
    const before = await provider.balance()
    const plan = await buildPlan(specs, lock)
    expect(plan).toMatchObject({ cost: 0.5, costUnit: "usd" })
    const res = await submit(
      provider,
      loaded,
      plan.actionable,
      lock,
      lockPath,
      { budget: 0.5, spacingMs: 0 },
    )
    const after = await provider.balance()

    expect(res).toMatchObject({ submitted: 2, failed: 0, spent: 0.5, unit: "usd" })
    expect(Object.values(lock.entries).map((entry) => [entry.cost, entry.costUnit]))
      .toEqual([[0.25, "usd"], [0.25, "usd"]])
    expect(spendByUnit(lock)).toEqual({ generations: 0, usd: 0.5, free: 0 })
    expect(measureBalanceChange(before, after)).toMatchObject({
      unit: "usd",
      spent: 0.5,
      credited: 0,
    })
    expect(measureBalanceChange(before, { ...after, unit: "generations" })).toBeNull()
  })

  it("rejects malformed provider estimates before they can weaken a budget", async () => {
    const provider = new FakeProvider()
    provider.estimate = () => ({ unit: "generations", amount: Number.NaN, candidates: 4 })
    const { loaded } = await project()
    await expect(resolveSpecs(loaded, { provider })).rejects.toThrow(/invalid cost amount/)
  })

  it("marks an entry failed without billing it when the request is rejected", async () => {
    const provider = new FakeProvider()
    // Force a submit-time throw by asking for a generator the fake rejects.
    const broken = Object.assign(Object.create(Object.getPrototypeOf(provider)), provider, {
      submit: async () => {
        throw new Error("upstream refused")
      },
    })
    const { loaded, specs } = await project()
    const lock = emptyLock()
    const plan = await buildPlan(specs, lock)
    const res = await submit(broken, loaded, plan.actionable, lock, lockPath, { spacingMs: 0 })

    expect(res.submitted).toBe(0)
    expect(res.failed).toBe(2)
    const entry = lock.entries[lockKey("base", "anvil")]!
    expect(entry.status).toBe("failed")
    expect(entry.cost).toBe(0) // a rejected request is not charged
  })

  // Regression: the spacing/in-flight limits used to be hardcoded constants
  // in this module regardless of which provider was submitting to, which
  // would have silently applied PixelLab's own limits to any other backend.
  it("uses the provider's own rateLimit() instead of the pipeline default", async () => {
    const provider = new FakeProvider()
    expect(provider.rateLimit).toBeUndefined() // FakeProvider declares none
    const fast = Object.assign(Object.create(Object.getPrototypeOf(provider)), provider, {
      rateLimit: () => ({ spacingMs: 0, maxInFlight: 8 }),
    })
    const { loaded, specs } = await project()
    const lock = emptyLock()
    const plan = await buildPlan(specs, lock)

    const start = Date.now()
    // No spacingMs override here; this run relies entirely on the
    // provider's declared 0ms, not the module's own default spacing.
    await submit(fast, loaded, plan.actionable, lock, lockPath, {})
    // DEFAULT_RATE_LIMIT's 2500ms spacing would make 2 submissions take over
    // 2.5s; a provider declaring 0ms should finish orders of magnitude faster.
    expect(Date.now() - start).toBeLessThan(1000)
  })

  it("still lets an explicit spacingMs override the provider's own rateLimit()", async () => {
    const provider = new FakeProvider()
    const slow = Object.assign(Object.create(Object.getPrototypeOf(provider)), provider, {
      rateLimit: () => ({ spacingMs: 5000, maxInFlight: 8 }),
    })
    const { loaded, specs } = await project()
    const lock = emptyLock()
    const plan = await buildPlan(specs, lock)

    const start = Date.now()
    await submit(slow, loaded, plan.actionable, lock, lockPath, { spacingMs: 0 })
    expect(Date.now() - start).toBeLessThan(1000)
  })

  it("keeps a slot occupied when its status poll fails transiently", async () => {
    const provider = new FakeProvider({ candidates: 1 })
    let firstPoll = true
    let submissionsWhenPollFailed = -1
    const cautious = Object.assign(Object.create(Object.getPrototypeOf(provider)), provider, {
      rateLimit: () => ({ spacingMs: 0, maxInFlight: 1 }),
      poll: async (jobId: string, generator: Generator) => {
        if (firstPoll) {
          firstPoll = false
          submissionsWhenPollFailed = provider.submissions.length
          throw new Error("temporary status outage")
        }
        return provider.poll(jobId, generator)
      },
    })
    const { loaded, specs } = await project({ generator: "map" })
    const lock = emptyLock()

    const res = await submit(cautious, loaded, (await buildPlan(specs, lock)).actionable, lock, lockPath, {
      slotPollMs: 0,
      slotTimeoutMs: 1000,
    })

    expect(res.submitted).toBe(2)
    expect(submissionsWhenPollFailed).toBe(1)
  })
})

describe("submit keeps going past an item it cannot send", () => {
  const items = (specs: Awaited<ReturnType<typeof project>>["specs"], order: string[]) =>
    order.map((assetId) => {
      const spec = specs.find((each) => each.assetId === assetId)!
      return { spec, key: lockKey(spec.styleId, spec.assetId), state: "missing" as const, reason: "test" }
    })

  it("fails a revision whose parent is not ready, at no cost, and still submits the rest", async () => {
    const provider = new FakeProvider({ candidates: 1 })
    const { loaded, specs } = await project({
      generator: "map",
      assets: {
        anvil: { prompt: "an anvil" },
        cracked: { prompt: "a cracked anvil", revision: { mode: "image-to-image", from: "anvil" } },
        hammer: { prompt: "a hammer" },
      },
    })
    const lock = emptyLock()
    const logs: string[] = []

    // The parent has no generation yet, so the revision is refused at the
    // spending boundary; it must not take the hammer down with it.
    const res = await submit(provider, loaded, items(specs, ["cracked", "hammer"]), lock, lockPath, {
      spacingMs: 0,
      onProgress: (line) => logs.push(line),
    })

    expect(res).toMatchObject({ submitted: 1, failed: 1 })
    expect(res.spent).toBe(provider.estimate(specs.find((spec) => spec.assetId === "hammer")!).amount)
    expect(provider.submissions).toHaveLength(1)
    const cracked = lock.entries[lockKey("base", "cracked")]!
    expect(cracked).toMatchObject({ status: "failed", cost: 0, provider: provider.id })
    expect(cracked.error).toMatch(/anvil/)
    expect(lock.entries[lockKey("base", "hammer")]!.status).toBe("processing")
    expect(logs.some((line) => line.startsWith("  FAILED base/cracked:"))).toBe(true)
    // The failure is on disk too, not only in memory.
    expect((await loadLock(lockPath)).entries[lockKey("base", "cracked")]!.status).toBe("failed")
  })

  it("fails the item whose slot wait timed out, reports the rest unsubmitted without waiting again, and returns counts", async () => {
    const provider = new FakeProvider({ candidates: 1 })
    let polls = 0
    const stuck = Object.assign(Object.create(Object.getPrototypeOf(provider)), provider, {
      rateLimit: () => ({ spacingMs: 0, maxInFlight: 1 }),
      poll: async () => {
        polls++
        return { status: "processing" as const }
      },
    })
    const { loaded, specs } = await project({
      generator: "map",
      assets: { anvil: { prompt: "an anvil" }, hammer: { prompt: "a hammer" }, tongs: { prompt: "tongs" } },
    })
    const lock = emptyLock()

    let pollsWhenHammerFailed = -1
    const res = await submit(stuck, loaded, items(specs, ["anvil", "hammer", "tongs"]), lock, lockPath, {
      slotPollMs: 1,
      slotTimeoutMs: 30,
      onProgress: (line) => {
        if (line.startsWith("  FAILED base/hammer:")) pollsWhenHammerFailed = polls
      },
    })

    expect(res).toMatchObject({ submitted: 1, failed: 2 })
    expect(provider.submissions).toHaveLength(1)
    const hammer = lock.entries[lockKey("base", "hammer")]!
    const tongs = lock.entries[lockKey("base", "tongs")]!
    expect(hammer).toMatchObject({ status: "failed", cost: 0 })
    expect(hammer.error).toMatch(/Timed out waiting for a generation slot/)
    expect(tongs).toMatchObject({ status: "failed", cost: 0 })
    expect(tongs.error).toMatch(/^not submitted: Timed out waiting for a generation slot/)
    // tongs did not sit through a second full timeout.
    expect(pollsWhenHammerFailed).toBeGreaterThan(0)
    expect(polls).toBe(pollsWhenHammerFailed)
  })
})

describe("poll", () => {
  it("routes a multi-candidate job to review", async () => {
    const provider = new FakeProvider({ candidates: 4 })
    const { loaded, specs } = await project()
    const lock = emptyLock()
    await submit(provider, loaded, (await buildPlan(specs, lock)).actionable, lock, lockPath, {
      spacingMs: 0,
    })

    const res = await poll(provider, lock, lockPath, { intervalMs: 0 })
    expect(res.review).toBe(2)
    expect(res.completed).toBe(0)
    expect(lock.entries[lockKey("base", "anvil")]!.status).toBe("review")
  })

  // A single-candidate generator has nothing to pick, so it must skip review.
  it("takes a single-candidate job straight to selected", async () => {
    const provider = new FakeProvider({ candidates: 1 })
    const { loaded, specs } = await project({ generator: "map" })
    const lock = emptyLock()
    await submit(provider, loaded, (await buildPlan(specs, lock)).actionable, lock, lockPath, {
      spacingMs: 0,
    })

    const res = await poll(provider, lock, lockPath, { intervalMs: 0 })
    expect(res.completed).toBe(2)
    expect(res.review).toBe(0)
    expect(lock.entries[lockKey("base", "anvil")]!.status).toBe("selected")
  })

  it("keeps polling through a processing state", async () => {
    const provider = new FakeProvider({ candidates: 1, processingPolls: 2 })
    const { loaded, specs } = await project({ generator: "map", assets: { anvil: { prompt: "a" } } })
    const lock = emptyLock()
    await submit(provider, loaded, (await buildPlan(specs, lock)).actionable, lock, lockPath, {
      spacingMs: 0,
    })

    const res = await poll(provider, lock, lockPath, { intervalMs: 0 })
    expect(res.completed).toBe(1)
  })

  it("records an upstream failure with its reason", async () => {
    const provider = new FakeProvider({ candidates: 1, failAssets: new Set(["hammer"]) })
    const { loaded, specs } = await project({ generator: "map" })
    const lock = emptyLock()
    await submit(provider, loaded, (await buildPlan(specs, lock)).actionable, lock, lockPath, {
      spacingMs: 0,
    })

    const res = await poll(provider, lock, lockPath, { intervalMs: 0 })
    expect(res.failed).toBe(1)
    expect(lock.entries[lockKey("base", "hammer")]!.error).toMatch(/fake failure/)
  })

  it("stops without hanging when a job id is unknown", async () => {
    const provider = new FakeProvider()
    const lock = emptyLock()
    lock.entries["base/ghost"] = {
      styleId: "base", assetId: "ghost", specHash: "h", generator: "map", prompt: "p",
      width: 32, height: 32, jobId: "job-nope", reviewObjectId: null, objectId: null,
      candidateIndex: null, status: "processing", error: null, sourceUrl: null,
      outputs: [], submittedAt: null, downloadedAt: null, cost: 1, provider: "fake",
    }
    const res = await poll(provider, lock, lockPath, { intervalMs: 0 })
    expect(res.failed).toBe(1)
  })
})

describe("fetch", () => {
  it("writes the file, records its hash, and flips to downloaded", async () => {
    const provider = new FakeProvider({ candidates: 1 })
    const { loaded, specs } = await project({ generator: "map" })
    const lock = emptyLock()
    await submit(provider, loaded, (await buildPlan(specs, lock)).actionable, lock, lockPath, {
      spacingMs: 0,
    })
    await poll(provider, lock, lockPath, { intervalMs: 0 })

    const res = await fetchAssets(provider, specs, lock, lockPath)
    expect(res.downloaded).toBe(2)
    expect(res.failed).toBe(0)

    for (const spec of specs) {
      const entry = lock.entries[lockKey(spec.styleId, spec.assetId)]!
      expect(entry.status).toBe("downloaded")
      expect(existsSync(spec.outFile)).toBe(true)
      const output = primaryOutput(entry)!
      expect(output.path).toBe(path.relative(spec.root, spec.outFile))
      expect(output.sha256).toBe(sha256(await readFile(spec.outFile)))
    }
  })

  it("rejects a response that is not a PNG rather than writing garbage", async () => {
    const provider = new FakeProvider({ candidates: 1 })
    const notPng = Object.assign(Object.create(Object.getPrototypeOf(provider)), provider, {
      download: async () => Buffer.from("<html>error page</html>"),
    })
    const { loaded, specs } = await project({ generator: "map", assets: { anvil: { prompt: "a" } } })
    const lock = emptyLock()
    await submit(notPng, loaded, (await buildPlan(specs, lock)).actionable, lock, lockPath, {
      spacingMs: 0,
    })
    await poll(notPng, lock, lockPath, { intervalMs: 0 })

    const res = await fetchAssets(notPng, specs, lock, lockPath)
    expect(res.downloaded).toBe(0)
    expect(res.failed).toBe(1)
    expect(existsSync(specs[0]!.outFile)).toBe(false)
    expect(lock.entries[lockKey("base", "anvil")]!.error).toMatch(/not a PNG/i)
  })

  it("rejects a signature-correct but structurally corrupt PNG", async () => {
    const provider = new FakeProvider({ candidates: 1 })
    const corruptPng = Object.assign(Object.create(Object.getPrototypeOf(provider)), provider, {
      download: async () => FAKE_PNG.subarray(0, -2),
    })
    const { loaded, specs } = await project({
      generator: "map",
      assets: { anvil: { prompt: "a" } },
    })
    const lock = emptyLock()
    await submit(
      corruptPng,
      loaded,
      (await buildPlan(specs, lock)).actionable,
      lock,
      lockPath,
      { spacingMs: 0 },
    )
    await poll(corruptPng, lock, lockPath, { intervalMs: 0 })

    const res = await fetchAssets(corruptPng, specs, lock, lockPath)
    expect(res).toMatchObject({ downloaded: 0, failed: 1 })
    expect(existsSync(specs[0]!.outFile)).toBe(false)
    expect(lock.entries[lockKey("base", "anvil")]!.error).toMatch(/not a valid PNG/i)
  })

  it("retries a failed download without submitting and spending again", async () => {
    const provider = new FakeProvider({ candidates: 1 })
    let fail = true
    const flaky = Object.assign(Object.create(Object.getPrototypeOf(provider)), provider, {
      download: async (url: string) => {
        if (fail) {
          fail = false
          throw new Error("temporary CDN failure")
        }
        return provider.download(url)
      },
    })
    const { loaded, specs } = await project({ generator: "map", assets: { anvil: { prompt: "a" } } })
    const lock = emptyLock()
    await submit(flaky, loaded, (await buildPlan(specs, lock)).actionable, lock, lockPath, {
      spacingMs: 0,
    })
    await poll(flaky, lock, lockPath, { intervalMs: 0, specs })

    expect((await fetchAssets(flaky, specs, lock, lockPath)).failed).toBe(1)
    expect(lock.entries[lockKey("base", "anvil")]!.status).toBe("download-failed")
    const retryPlan = await buildPlan(specs, lock)
    expect(retryPlan.items[0]!.state).toBe("recoverable")
    expect(retryPlan.actionable).toHaveLength(0)
    expect(retryPlan.cost).toBe(0)

    expect((await fetchAssets(flaky, specs, lock, lockPath)).downloaded).toBe(1)
    expect(provider.submissions).toHaveLength(1)
    expect(lock.entries[lockKey("base", "anvil")]!.status).toBe("downloaded")
  })

  it("replaces an unchanged PixelKiln-owned file after deliberate regeneration", async () => {
    const provider = new FakeProvider({ candidates: 1 })
    const first = await project({ generator: "map", assets: { anvil: { prompt: "an anvil" } } })
    const lock = emptyLock()
    await submit(provider, first.loaded, (await buildPlan(first.specs, lock)).actionable, lock, lockPath, {
      spacingMs: 0,
    })
    await poll(provider, lock, lockPath, { intervalMs: 0, specs: first.specs })
    await fetchAssets(provider, first.specs, lock, lockPath)

    const key = lockKey("base", "anvil")
    const firstOutput = primaryOutput(lock.entries[key]!)!
    const second = await project({ generator: "map", assets: { anvil: { prompt: "a steel anvil" } } })
    await submit(provider, second.loaded, (await buildPlan(second.specs, lock)).actionable, lock, lockPath, {
      spacingMs: 0,
    })
    expect(lock.entries[key]!.outputs).toEqual([])
    expect(lock.entries[key]!.supersededOutputs).toEqual([firstOutput])
    expect((await loadLock(lockPath)).entries[key]!.supersededOutputs).toEqual([firstOutput])

    await poll(provider, lock, lockPath, { intervalMs: 0, specs: second.specs })
    expect(await fetchAssets(provider, second.specs, lock, lockPath)).toMatchObject({
      downloaded: 1,
      failed: 0,
    })
    expect(primaryOutput(lock.entries[key]!)!.sha256).not.toBe(firstOutput.sha256)
    expect(lock.entries[key]!.supersededOutputs).toEqual([])
    expect((await buildPlan(second.specs, lock)).items[0]!.state).toBe("ok")
  })

  it("requires --force before replacing a legacy untracked destination", async () => {
    const provider = new FakeProvider({ candidates: 1 })
    const { loaded, specs } = await project({
      generator: "map",
      assets: { anvil: { prompt: "an anvil" } },
    })
    const lock = emptyLock()
    await submit(provider, loaded, (await buildPlan(specs, lock)).actionable, lock, lockPath, {
      spacingMs: 0,
    })
    await poll(provider, lock, lockPath, { intervalMs: 0, specs })
    await mkdir(path.dirname(specs[0]!.outFile), { recursive: true })
    await writeFile(specs[0]!.outFile, await provider.download("fake://legacy-output.png"))

    expect(await fetchAssets(provider, specs, lock, lockPath)).toMatchObject({
      downloaded: 0,
      failed: 1,
    })
    expect(lock.entries[lockKey("base", "anvil")]!.error).toMatch(/pass --force/)
    expect(await fetchAssets(provider, specs, lock, lockPath, { force: true })).toMatchObject({
      downloaded: 1,
      failed: 0,
    })
    expect(lock.entries[lockKey("base", "anvil")]!.status).toBe("downloaded")
  })

  it("preserves a manual edit made before stale output is replaced", async () => {
    const provider = new FakeProvider({ candidates: 1 })
    const first = await project({ generator: "map", assets: { anvil: { prompt: "an anvil" } } })
    const lock = emptyLock()
    await submit(provider, first.loaded, (await buildPlan(first.specs, lock)).actionable, lock, lockPath, {
      spacingMs: 0,
    })
    await poll(provider, lock, lockPath, { intervalMs: 0, specs: first.specs })
    await fetchAssets(provider, first.specs, lock, lockPath)
    await writeFile(first.specs[0]!.outFile, await provider.download("fake://manual-edit.png"))

    const second = await project({ generator: "map", assets: { anvil: { prompt: "a steel anvil" } } })
    await submit(provider, second.loaded, (await buildPlan(second.specs, lock)).actionable, lock, lockPath, {
      spacingMs: 0,
    })
    await poll(provider, lock, lockPath, { intervalMs: 0, specs: second.specs })

    expect(await fetchAssets(provider, second.specs, lock, lockPath)).toMatchObject({
      downloaded: 0,
      failed: 1,
    })
    const retry = await buildPlan(second.specs, lock)
    expect(retry.items[0]).toMatchObject({ state: "recoverable" })
    expect(retry.items[0]!.reason).toContain("pixelkiln fetch --force")
    expect(await fetchAssets(provider, second.specs, lock, lockPath, { force: true })).toMatchObject({
      downloaded: 1,
      failed: 0,
    })
    expect(provider.submissions).toHaveLength(2)
  })

  it("restores a missing downloaded file from its persisted source URL", async () => {
    const provider = new FakeProvider({ candidates: 1 })
    const { loaded, specs } = await project({ generator: "map", assets: { anvil: { prompt: "a" } } })
    const lock = emptyLock()
    await submit(provider, loaded, (await buildPlan(specs, lock)).actionable, lock, lockPath, {
      spacingMs: 0,
    })
    await poll(provider, lock, lockPath, { intervalMs: 0, specs })
    await fetchAssets(provider, specs, lock, lockPath)
    await unlink(specs[0]!.outFile)

    const orphaned = await buildPlan(specs, lock)
    expect(orphaned.items[0]!.state).toBe("orphaned")
    expect((await fetchAssets(provider, specs, lock, lockPath, { repair: true })).downloaded).toBe(1)
    expect(existsSync(specs[0]!.outFile)).toBe(true)
    expect(provider.submissions).toHaveLength(1)
  })

  it("restores from the content cache after the provider URL is gone", async () => {
    const provider = new FakeProvider({ candidates: 1 })
    const { loaded, specs } = await project({ generator: "map", assets: { anvil: { prompt: "a" } } })
    const lock = emptyLock()
    await submit(provider, loaded, (await buildPlan(specs, lock)).actionable, lock, lockPath, {
      spacingMs: 0,
    })
    await poll(provider, lock, lockPath, { intervalMs: 0, specs })
    await fetchAssets(provider, specs, lock, lockPath)

    const entry = lock.entries[lockKey("base", "anvil")]!
    await unlink(specs[0]!.outFile)
    entry.sourceUrl = null
    entry.sourceUrls = []
    const offline = Object.assign(Object.create(Object.getPrototypeOf(provider)), provider, {
      download: async () => {
        throw new Error("provider should not be called when the cache has the bytes")
      },
    })

    expect((await fetchAssets(offline, specs, lock, lockPath, { repair: true })).downloaded).toBe(1)
    expect(existsSync(specs[0]!.outFile)).toBe(true)
  })

  it("drops machine-local source paths after caching their bytes", async () => {
    const provider = new FakeProvider({ candidates: 1 })
    const local = Object.assign(Object.create(Object.getPrototypeOf(provider)), provider, {
      download: async (url: string) => url.startsWith("file://")
        ? readFile(url.slice("file://".length))
        : provider.download(url),
    })
    const { loaded, specs } = await project({
      generator: "map",
      assets: { anvil: { prompt: "a" } },
    })
    const lock = emptyLock()
    await submit(local, loaded, (await buildPlan(specs, lock)).actionable, lock, lockPath, {
      spacingMs: 0,
    })
    await poll(local, lock, lockPath, { intervalMs: 0, specs })

    const tempSource = path.join(dir, "inline-provider-result.png")
    await writeFile(tempSource, FAKE_PNG)
    const entry = lock.entries[lockKey("base", "anvil")]!
    entry.sourceUrl = `file://${tempSource}`
    entry.sourceUrls = [{ url: `file://${tempSource}` }]

    expect((await fetchAssets(local, specs, lock, lockPath)).downloaded).toBe(1)
    const downloaded = lock.entries[lockKey("base", "anvil")]!
    expect(downloaded.sourceUrl).toBeNull()
    expect(downloaded.sourceUrls).toEqual([])

    await unlink(specs[0]!.outFile)
    await unlink(tempSource)
    const offline = Object.assign(Object.create(Object.getPrototypeOf(provider)), provider, {
      download: async () => { throw new Error("cached bytes should make the local path unnecessary") },
    })
    expect((await fetchAssets(offline, specs, lock, lockPath, { repair: true })).downloaded).toBe(1)
  })

  it("drops credential-bearing source URLs after successful ingestion", async () => {
    const provider = new FakeProvider({ candidates: 1 })
    const signed = new URL("https://cdn.example.test/result.png")
    signed.searchParams.set("X-Amz-Credential", "temporary")
    signed.searchParams.set("X-Amz-Signature", "secret")
    const downloads = Object.assign(Object.create(Object.getPrototypeOf(provider)), provider, {
      download: async () => FAKE_PNG,
    })
    const { loaded, specs } = await project({ generator: "map", assets: { anvil: { prompt: "a" } } })
    const lock = emptyLock()
    await submit(provider, loaded, (await buildPlan(specs, lock)).actionable, lock, lockPath, {
      spacingMs: 0,
    })
    await poll(provider, lock, lockPath, { intervalMs: 0, specs })

    const key = lockKey("base", "anvil")
    upsert(lock, key, { sourceUrl: signed.href, sourceUrls: [{ url: signed.href }] })
    expect((await fetchAssets(downloads, specs, lock, lockPath)).downloaded).toBe(1)
    const downloaded = lock.entries[key]!
    expect(downloaded.sourceUrl).toBeNull()
    expect(downloaded.sourceUrls).toEqual([])
    expect(await readFile(lockPath, "utf8")).not.toContain("X-Amz-Credential")
  })

  it("retains a signed source while its download is still retryable", async () => {
    const provider = new FakeProvider({ candidates: 1 })
    const signed = new URL("https://cdn.example.test/result.png")
    signed.searchParams.set("token", "temporary")
    const failing = Object.assign(Object.create(Object.getPrototypeOf(provider)), provider, {
      download: async () => { throw new Error("temporary CDN failure") },
    })
    const { loaded, specs } = await project({ generator: "map", assets: { anvil: { prompt: "a" } } })
    const lock = emptyLock()
    await submit(provider, loaded, (await buildPlan(specs, lock)).actionable, lock, lockPath, {
      spacingMs: 0,
    })
    await poll(provider, lock, lockPath, { intervalMs: 0, specs })

    const key = lockKey("base", "anvil")
    upsert(lock, key, { sourceUrl: signed.href, sourceUrls: [{ url: signed.href }] })
    expect((await fetchAssets(failing, specs, lock, lockPath)).failed).toBe(1)
    const retryable = lock.entries[key]!
    expect(retryable.sourceUrl).toBe(signed.href)
    expect(retryable.sourceUrls).toEqual([{ url: signed.href }])
  })

  it("closes the loop: a full run ends with plan reporting ok", async () => {
    const provider = new FakeProvider({ candidates: 1 })
    const { loaded, specs } = await project({ generator: "map" })
    const lock = emptyLock()
    await submit(provider, loaded, (await buildPlan(specs, lock)).actionable, lock, lockPath, {
      spacingMs: 0,
    })
    await poll(provider, lock, lockPath, { intervalMs: 0 })
    await fetchAssets(provider, specs, lock, lockPath)

    const plan = await buildPlan(specs, lock)
    expect(plan.items.every((i) => i.state === "ok")).toBe(true)
    expect(plan.actionable).toHaveLength(0)
    expect(plan.cost).toBe(0)
  })
})

describe("pushTags", () => {
  it("applies manifest tags to the generated objects", async () => {
    const provider = new FakeProvider({ candidates: 1 })
    const { loaded, specs } = await project({ generator: "map", assets: { anvil: { prompt: "a" } } })
    const lock = emptyLock()
    await submit(provider, loaded, (await buildPlan(specs, lock)).actionable, lock, lockPath, {
      spacingMs: 0,
    })
    await poll(provider, lock, lockPath, { intervalMs: 0 })

    const tagged = await pushTags(provider, specs, lock)
    expect(tagged).toBe(1)
    const objectId = lock.entries[lockKey("base", "anvil")]!.objectId!
    expect(provider.tags.get(objectId)).toContain("asset:anvil")
  })

  it("is a no-op against a provider without tagging", async () => {
    const provider = new FakeProvider({ candidates: 1 })
    const untagged = Object.assign(Object.create(Object.getPrototypeOf(provider)), provider, {
      setTags: undefined,
    })
    const { loaded, specs } = await project({ generator: "map", assets: { anvil: { prompt: "a" } } })
    const lock = emptyLock()
    await submit(untagged, loaded, (await buildPlan(specs, lock)).actionable, lock, lockPath, {
      spacingMs: 0,
    })
    await poll(untagged, lock, lockPath, { intervalMs: 0 })
    await expect(pushTags(untagged, specs, lock)).resolves.toBe(0)
  })
})

describe("adopt", () => {
  it("maps a pre-existing remote asset to a local file by hash", async () => {
    const provider = new FakeProvider()
    const seeded = provider.seed({ id: "old-1", prompt: "the real prompt used upstream" })
    const bytes = await provider.download(seeded.previewUrl!)

    const { specs } = await project({ assets: { anvil: { prompt: "an anvil", category: "tools" } } })
    const spec = specs[0]!
    await writeFile(spec.outFile, bytes).catch(async () => {
      const { mkdir } = await import("node:fs/promises")
      await mkdir(path.dirname(spec.outFile), { recursive: true })
      await writeFile(spec.outFile, bytes)
    })

    const lock = emptyLock()
    const res = await adopt(provider, specs, lock, lockPath)

    expect(res.matched).toBe(1)
    const entry = lock.entries[lockKey("base", "anvil")]!
    expect(entry.objectId).toBe("old-1")
    // The upstream prompt is recovered rather than the manifest's placeholder.
    expect(entry.prompt).toBe("the real prompt used upstream")
    // Adopted work was already paid for.
    expect(entry.cost).toBe(0)
    expect(entry.outputs[0]!.path).toBe("out/tools/anvil.png")
    // Baselined against today's spec, so plan reports ok rather than stale.
    expect((await buildPlan(specs, lock)).items[0]!.state).toBe("ok")
  })

  it("does not retain a signed preview URL for adopted local bytes", async () => {
    const provider = new FakeProvider()
    const bytes = await provider.download(provider.seed({ id: "signed" }).previewUrl!)
    const signed = "https://cdn.example.test/art.png?X-Amz-Credential=secret&X-Amz-Signature=secret"
    provider.list = async function* () {
      yield {
        id: "signed",
        prompt: "signed source",
        width: 32,
        height: 32,
        createdAt: "2026-01-01T00:00:00Z",
        status: "completed",
        previewUrl: signed,
        tags: [],
      }
    }
    provider.download = async () => bytes
    const { specs } = await project({ assets: { anvil: { prompt: "an anvil" } } })
    await mkdir(path.dirname(specs[0]!.outFile), { recursive: true })
    await writeFile(specs[0]!.outFile, bytes)

    const lock = emptyLock()
    expect((await adopt(provider, specs, lock, lockPath, { noCache: true })).matched).toBe(1)
    expect(lock.entries["base/anvil"]!.sourceUrl).toBeNull()
    expect(lock.entries["base/anvil"]!.sourceUrls).toEqual([])
    expect(await readFile(lockPath, "utf8")).not.toContain("secret")
  })

  it("reports a remote asset that matches nothing local", async () => {
    const provider = new FakeProvider()
    provider.seed({ id: "unrelated" })
    const { specs } = await project({ assets: { anvil: { prompt: "a" } } })
    const res = await adopt(provider, specs, emptyLock(), lockPath)
    expect(res.matched).toBe(0)
    expect(res.unmatchedRemote.map((o) => o.id)).toEqual(["unrelated"])
    expect(res.unmatchedLocal).toHaveLength(1)
  })

  it("does not adopt a corrupt local PNG by hash", async () => {
    const provider = new FakeProvider()
    const { specs } = await project({ assets: { anvil: { prompt: "a" } } })
    const spec = specs[0]!
    await mkdir(path.dirname(spec.outFile), { recursive: true })
    await writeFile(spec.outFile, FAKE_PNG.subarray(0, -2))

    const res = await adopt(provider, specs, emptyLock(), lockPath)
    expect(res.matched).toBe(0)
    expect(res.unmatchedLocal[0]).toMatch(/invalid PNG/)
  })

  it("fails clearly against a provider that cannot list", async () => {
    const provider = new FakeProvider({ supportsList: false })
    const { specs } = await project({ assets: { anvil: { prompt: "a" } } })
    await expect(adopt(provider, specs, emptyLock(), lockPath)).rejects.toThrow(
      /does not support listing/i,
    )
  })
})

describe("concurrent lock writes", () => {
  // Regression: parallel fetch workers each save after their own upsert. With
  // a shared `<path>.tmp` they raced; one worker's rename moved the file out
  // from under another's, failing with ENOENT and losing that write.
  it("survives many concurrent saves without losing one", async () => {
    const lock = emptyLock()
    const saves: Promise<void>[] = []
    for (let i = 0; i < 40; i++) {
      lock.entries[`base/a${i}`] = {
        styleId: "base", assetId: `a${i}`, specHash: "h", generator: "map", prompt: "p",
        width: 32, height: 32, jobId: null, reviewObjectId: null, objectId: null,
        candidateIndex: null, status: "downloaded", error: null, sourceUrl: null,
        outputs: [], submittedAt: null, downloadedAt: null, cost: 1, provider: "fake",
      }
      saves.push(saveLock(lockPath, lock))
    }
    await Promise.all(saves)
    const reloaded = await loadLock(lockPath)
    expect(Object.keys(reloaded.entries)).toHaveLength(40)
  })
})
