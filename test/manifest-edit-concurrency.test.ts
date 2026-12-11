import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { sha256File } from "../src/hash.ts"

// Resolving a candidate manifest is the slow step between the drift check
// and the rename; this hook runs inside it so a test can land a write there.
const during = vi.hoisted(() => ({ hook: null as null | (() => Promise<void>) }))
vi.mock("../src/manifest.ts", async (original) => {
  const actual = await original<typeof import("../src/manifest.ts")>()
  return {
    ...actual,
    resolveSpecs: async (...args: Parameters<typeof actual.resolveSpecs>) => {
      const hook = during.hook
      during.hook = null
      if (hook) await hook()
      return actual.resolveSpecs(...args)
    },
  }
})

const { applyManifestEdit, ManifestDriftError } = await import("../src/manifest-edit.ts")

let dir: string
let manifestPath: string

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "pixelkiln-edit-race-"))
  manifestPath = path.join(dir, "pixelkiln.manifest.json")
  await writeFile(manifestPath, JSON.stringify({
    name: "race",
    provider: "pixellab",
    styles: { props: { outDir: "out/props" } },
    assets: {
      potion: { prompt: "a potion", width: 32, height: 32 },
      compass: { prompt: "a compass", width: 32, height: 32 },
    },
  }, null, 2) + "\n")
})
afterEach(async () => {
  during.hook = null
  await rm(dir, { recursive: true, force: true })
})

describe("concurrent manifest edits", () => {
  it("lands one of two simultaneous edits and refuses the other as drift, never losing a reported change", async () => {
    const expectedSha256 = await sha256File(manifestPath)
    const results = await Promise.allSettled([
      applyManifestEdit(manifestPath, { action: "patch-asset", assetId: "potion", expectedSha256, patch: { prompt: "A" } }),
      applyManifestEdit(manifestPath, { action: "patch-asset", assetId: "compass", expectedSha256, patch: { prompt: "B" } }),
    ])
    const landed = results.filter((result) => result.status === "fulfilled" && result.value.changed)
    const refused = results.filter((result) => result.status === "rejected")
    expect(landed).toHaveLength(1)
    expect(refused).toHaveLength(1)
    expect((refused[0] as PromiseRejectedResult).reason).toBeInstanceOf(ManifestDriftError)

    const final = JSON.parse(await readFile(manifestPath, "utf8"))
    expect([final.assets.potion.prompt, final.assets.compass.prompt]).toEqual(["A", "a compass"])
    expect((landed[0] as PromiseFulfilledResult<{ sha256: string }>).value.sha256).toBe(await sha256File(manifestPath))
  })

  it("queued edits that each carry the previous hash all land", async () => {
    const first = applyManifestEdit(manifestPath, {
      action: "patch-asset", assetId: "potion", expectedSha256: await sha256File(manifestPath), patch: { prompt: "A" },
    })
    const second = first.then((result) => applyManifestEdit(manifestPath, {
      action: "patch-asset", assetId: "compass", expectedSha256: result.sha256, patch: { prompt: "B" },
    }))
    await Promise.all([first, second])
    const final = JSON.parse(await readFile(manifestPath, "utf8"))
    expect([final.assets.potion.prompt, final.assets.compass.prompt]).toEqual(["A", "B"])
  })

  it("re-checks the file just before the rename, so a write during validation is kept", async () => {
    const expectedSha256 = await sha256File(manifestPath)
    const handWritten = (await readFile(manifestPath, "utf8")).replace("a compass", "a brass compass")
    during.hook = () => writeFile(manifestPath, handWritten)

    await expect(applyManifestEdit(manifestPath, {
      action: "patch-asset", assetId: "potion", expectedSha256, patch: { prompt: "A" },
    })).rejects.toBeInstanceOf(ManifestDriftError)
    expect(await readFile(manifestPath, "utf8")).toBe(handWritten)
  })
})
