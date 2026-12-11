import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { loadManifest, resolveSpecs } from "../src/manifest.ts"
import { sha256, sortKeysDeep } from "../src/hash.ts"
import { buildPlan } from "../src/pipeline/plan.ts"
import { openProject } from "../src/project.ts"
import { FAKE_PNG } from "../src/providers/fake.ts"
import type { Lock, ResolvedSpec } from "../src/types.ts"

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "pixelkiln-hash-order-"))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function manifestWith(providerOptions: Record<string, unknown>): Promise<string> {
  const manifestPath = path.join(dir, "pixelkiln.manifest.json")
  await writeFile(manifestPath, JSON.stringify({
    name: "order",
    provider: "retrodiffusion",
    styles: { base: { generator: "map", size: 64, outDir: "out", providerOptions: { retrodiffusion: providerOptions } } },
    assets: { anvil: { prompt: "an iron anvil" } },
  }))
  return manifestPath
}

async function specFor(providerOptions: Record<string, unknown>): Promise<ResolvedSpec> {
  const [spec] = await resolveSpecs(await loadManifest(await manifestWith(providerOptions)))
  return spec!
}

const written = { promptStyle: "rd_plus__topdown_asset", numImages: 1, removeBg: true }
const reordered = { removeBg: true, numImages: 1, promptStyle: "rd_plus__topdown_asset" }
const sorted = { numImages: 1, promptStyle: "rd_plus__topdown_asset", removeBg: true }

/** A downloaded entry for `spec`'s current art, recorded under `specHash`. */
async function lockedUnder(spec: ResolvedSpec, specHash: string): Promise<Lock> {
  await mkdir(path.join(dir, "out"), { recursive: true })
  await writeFile(path.join(dir, "out", "anvil.png"), FAKE_PNG)
  const lock: Lock = { version: 2, entries: {
    "base/anvil": {
      styleId: "base", assetId: "anvil", specHash, generator: "map", prompt: spec.prompt,
      width: spec.width, height: spec.height, status: "downloaded", jobId: "task-1", objectId: "task-1#0",
      outputs: [{ path: "out/anvil.png", sha256: sha256(FAKE_PNG) }], provider: "retrodiffusion",
    },
  } } as unknown as Lock
  await writeFile(path.join(dir, "pixelkiln.lock.json"), JSON.stringify(lock))
  return JSON.parse(JSON.stringify(lock)) as Lock
}

describe("spec hash and provider option key order", () => {
  it("sorts plain object keys at every depth and leaves arrays in order", () => {
    expect(JSON.stringify(sortKeysDeep({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: undefined } })))
      .toBe(JSON.stringify({ a: { d: [3, { y: 2, z: 1 }] }, b: 1 }))
  })

  // Reordering keys changes nothing that is sent, so it must not make every
  // asset stale and invite a paid regeneration.
  it("gives the same spec the same hash however its providerOptions keys are ordered", async () => {
    const a = await specFor(written)
    const b = await specFor(reordered)
    const c = await specFor(sorted)
    expect(b.specHash).toBe(a.specHash)
    expect(c.specHash).toBe(a.specHash)
    // Options already written in sorted order hashed the same before, so they have no legacy hash.
    expect(c.legacySpecHash).toBeUndefined()
    // Exactly the hash 0.152.0 recorded for this spec, so its lockfiles still match.
    expect(a.legacySpecHash).toBe("4dcdc20238850c157bd05324f65aabd80e1523d0cea8b29ce1052fd2ed3bcf1b")
    expect(a.legacySpecHash).not.toBe(b.legacySpecHash)
  })

  it("still changes the hash when an option's value changes", async () => {
    const a = await specFor(written)
    const b = await specFor({ ...reordered, removeBg: false })
    expect(b.specHash).not.toBe(a.specHash)
  })

  it("plans an entry recorded under the old unsorted hash as current, not stale", async () => {
    const spec = await specFor(written)
    const lock = await lockedUnder(spec, spec.legacySpecHash!)
    const plan = await buildPlan([spec], lock)
    expect(plan.items[0]).toMatchObject({ state: "ok" })
    expect(plan.actionable).toEqual([])
    expect(lock.entries["base/anvil"]!.specHash).toBe(spec.specHash)
  })

  it("rewrites the old hash to the new one the next time the lock is saved", async () => {
    const manifestPath = await manifestWith(written)
    const spec = await specFor(written)
    await lockedUnder(spec, spec.legacySpecHash!)
    const project = await openProject(manifestPath, { env: false })
    expect((await project.plan()).items[0]).toMatchObject({ state: "ok" })
    await project.saveLock()
    const disk = JSON.parse(await readFile(path.join(dir, "pixelkiln.lock.json"), "utf8")) as Lock
    expect(disk.entries["base/anvil"]!.specHash).toBe(spec.specHash)
  })

  it("leaves an entry under some other hash stale", async () => {
    const spec = await specFor(written)
    const lock = await lockedUnder(spec, "f".repeat(64))
    const plan = await buildPlan([spec], lock)
    expect(plan.items[0]).toMatchObject({ state: "stale" })
    expect(lock.entries["base/anvil"]!.specHash).toBe("f".repeat(64))
  })
})
