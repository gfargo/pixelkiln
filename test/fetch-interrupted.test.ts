import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { existsSync } from "node:fs"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { FakeProvider } from "../src/providers/fake.ts"
import { openProject } from "../src/project.ts"
import { submit } from "../src/pipeline/submit.ts"
import { poll } from "../src/pipeline/poll.ts"
import { fetchAssets } from "../src/pipeline/fetch.ts"
import { encodeRgbaPng } from "../src/png.ts"
import { sha256 } from "../src/hash.ts"
import { lockKey } from "../src/types.ts"

/**
 * Simulates a process that dies between recording a replacement in the lock
 * and renaming `<target>.pixelkiln.tmp` into place: the rename of the named
 * target never settles, so nothing after it (or in a finally) runs, exactly as
 * if the process had exited there.
 */
const crash = vi.hoisted(() => ({
  target: null as string | null,
  reached: null as null | (() => void),
  /** Reject instead of hanging: an ordinary error, not a crash. */
  fail: false,
}))
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>()
  const rename: typeof actual.rename = async (from, to) => {
    if (crash.target && String(to) === crash.target && String(from).endsWith(".pixelkiln.tmp")) {
      if (crash.fail) throw Object.assign(new Error("simulated EIO"), { code: "EIO" })
      crash.reached?.()
      return new Promise<void>(() => {})
    }
    return actual.rename(from, to)
  }
  return { ...actual, rename, default: { ...actual, rename } }
})

const px = (r: number, g: number, b: number) => [r, g, b, 255]
/** Provider art close to, but not on, a two-colour palette. */
const OFF_PALETTE = encodeRgbaPng(2, 1, Buffer.from([...px(12, 9, 14), ...px(240, 244, 250)]))
/** Different provider art, as if edited in the provider's own editor. */
const EDITED = encodeRgbaPng(2, 1, Buffer.from([...px(255, 0, 0), ...px(0, 0, 255)]))

class PaintedProvider extends FakeProvider {
  constructor(private bytes: Buffer) {
    super({ candidates: 1 })
  }
  paint(bytes: Buffer) { this.bytes = bytes }
  override async download(url: string): Promise<Buffer> {
    if (!url.startsWith("fake://")) throw new Error(`cannot download ${url}`)
    return Buffer.from(this.bytes)
  }
}

describe("a fetch interrupted between the lock save and the rename", () => {
  let dir: string
  let manifestPath: string
  const outFile = () => path.join(dir, "out", "anvil.png")
  const tmpFile = () => `${outFile()}.pixelkiln.tmp`

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "pixelkiln-fetch-interrupted-"))
    manifestPath = path.join(dir, "pixelkiln.manifest.json")
  })
  afterEach(async () => {
    crash.target = null
    crash.reached = null
    crash.fail = false
    await rm(dir, { recursive: true, force: true })
  })

  async function writeManifest(enforcePalette: boolean) {
    await writeFile(manifestPath, JSON.stringify({
      name: "interrupted",
      styles: { base: { generator: "map", outDir: "out", promptSuffix: "two tone", palette: ["#000000", "#ffffff"], enforcePalette } },
      assets: { anvil: { prompt: "an anvil", width: 16, height: 16 } },
    }))
  }

  async function generate(provider: FakeProvider) {
    const project = await openProject(manifestPath, { env: false })
    const plan = await project.plan()
    await submit(provider, project.loaded, plan.actionable, project.lock, project.lockPath, { spacingMs: 0 })
    await poll(provider, project.lock, project.lockPath, { intervalMs: 0, specs: project.specs })
    await fetchAssets(provider, project.specs, project.lock, project.lockPath)
  }

  /** Start a fetch in a "process" that dies at the rename of the anvil. */
  async function crashedFetch(provider: FakeProvider, opts: { refresh?: boolean } = {}) {
    const project = await openProject(manifestPath, { env: false })
    const reached = new Promise<void>((resolve) => { crash.reached = resolve })
    crash.target = outFile()
    void fetchAssets(provider, project.specs, project.lock, project.lockPath, opts)
    await reached
    crash.target = null
  }

  it("finishes a re-applied post-processing write on the next fetch without --force", async () => {
    await writeManifest(false)
    const provider = new PaintedProvider(OFF_PALETTE)
    await generate(provider)
    const before = await readFile(outFile())

    await writeManifest(true)
    await crashedFetch(provider)
    // The lock already records the snapped bytes; the file still holds the
    // old ones, and the temp file holds exactly what the lock records.
    const recorded = (await openProject(manifestPath, { env: false })).lock.entries[lockKey("base", "anvil")]!
    expect((await readFile(outFile())).equals(before)).toBe(true)
    expect(sha256(await readFile(tmpFile()))).toBe(recorded.outputs[0]!.sha256)
    expect(recorded.outputs[0]!.sha256).not.toBe(sha256(before))

    let project = await openProject(manifestPath, { env: false })
    expect((await project.plan()).items[0]).toMatchObject({
      state: "recoverable",
      reason: expect.stringContaining("interrupted fetch"),
    })

    const result = await fetchAssets(provider, project.specs, project.lock, project.lockPath)
    expect(result).toMatchObject({ failed: 0 })
    expect(existsSync(tmpFile())).toBe(false)
    const entry = (await openProject(manifestPath, { env: false })).lock.entries[lockKey("base", "anvil")]!
    expect(sha256(await readFile(outFile()))).toBe(entry.outputs[0]!.sha256)
    expect(entry.postprocess?.palette?.colors).toHaveLength(2)
    expect(entry.supersededOutputs ?? []).toEqual([])
    project = await openProject(manifestPath, { env: false })
    expect((await project.plan()).items[0]).toMatchObject({ state: "ok" })
  })

  it("finishes an interrupted --refresh write, and never promotes it over a hand edit made since", async () => {
    await writeManifest(false)
    const provider = new PaintedProvider(OFF_PALETTE)
    await generate(provider)

    provider.paint(EDITED)
    await crashedFetch(provider, { refresh: true })
    expect((await readFile(outFile())).equals(OFF_PALETTE)).toBe(true)
    expect((await readFile(tmpFile())).equals(EDITED)).toBe(true)

    let project = await openProject(manifestPath, { env: false })
    expect((await project.plan()).items[0]).toMatchObject({ state: "recoverable" })
    const result = await fetchAssets(provider, project.specs, project.lock, project.lockPath, { refresh: true })
    expect(result).toMatchObject({ failed: 0 })
    expect((await readFile(outFile())).equals(EDITED)).toBe(true)
    expect(existsSync(tmpFile())).toBe(false)
    const entry = (await openProject(manifestPath, { env: false })).lock.entries[lockKey("base", "anvil")]!
    expect(entry.status).toBe("downloaded")
    expect(entry.supersededOutputs ?? []).toEqual([])
    project = await openProject(manifestPath, { env: false })
    expect((await project.plan()).items[0]).toMatchObject({ state: "ok" })

    // The same crash, but the file is changed by hand before the next run:
    // the temp file is not promoted over the edit.
    provider.paint(OFF_PALETTE)
    await crashedFetch(provider, { refresh: true })
    const handEdit = encodeRgbaPng(1, 1, Buffer.from([1, 2, 3, 255]))
    await writeFile(outFile(), handEdit)
    project = await openProject(manifestPath, { env: false })
    expect((await project.plan()).items[0]).toMatchObject({ state: "orphaned" })
    await fetchAssets(provider, project.specs, project.lock, project.lockPath, { refresh: true })
    await fetchAssets(provider, project.specs, project.lock, project.lockPath)
    expect((await readFile(outFile())).equals(handEdit)).toBe(true)
    project = await openProject(manifestPath, { env: false })
    expect((await project.plan()).items[0]).toMatchObject({
      state: "orphaned",
      reason: expect.stringContaining("modified"),
    })
  })

  it("removes the temp file when the write fails for an ordinary reason, and the retry needs no --force", async () => {
    await writeManifest(false)
    const provider = new PaintedProvider(OFF_PALETTE)
    await generate(provider)
    provider.paint(EDITED)

    let project = await openProject(manifestPath, { env: false })
    crash.target = outFile()
    crash.fail = true
    const result = await fetchAssets(provider, project.specs, project.lock, project.lockPath, { refresh: true })
    crash.target = null
    expect(result).toMatchObject({ failed: 1 })
    expect(existsSync(tmpFile())).toBe(false)
    expect((await readFile(outFile())).equals(OFF_PALETTE)).toBe(true)

    // The old bytes are recorded as superseded, so the retry replaces them.
    project = await openProject(manifestPath, { env: false })
    const retry = await fetchAssets(provider, project.specs, project.lock, project.lockPath)
    expect(retry).toMatchObject({ downloaded: 1, failed: 0 })
    expect((await readFile(outFile())).equals(EDITED)).toBe(true)
  })
})
