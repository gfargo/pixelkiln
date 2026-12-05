import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { deflateRawSync } from "node:zlib"
import { tmpdir } from "node:os"
import path from "node:path"
import { PixelLabClient } from "../src/client.ts"
import { PixelLabProvider, equipmentLoopFrames } from "../src/providers/pixellab.ts"
import { buildPlan } from "../src/pipeline/plan.ts"
import { submit } from "../src/pipeline/submit.ts"
import { openProject } from "../src/project.ts"
import { encodeRgbaPng } from "../src/png.ts"
import { sha256 } from "../src/hash.ts"
import { upsert } from "../src/lock.ts"
import { readZip } from "../src/zip.ts"
import type { LockEntry } from "../src/types.ts"

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "pixelkiln-equipment-"))
})
afterEach(async () => {
  vi.unstubAllGlobals()
  await rm(dir, { recursive: true, force: true })
})

const px = (shade: number) => encodeRgbaPng(8, 8, Buffer.alloc(8 * 8 * 4, shade))
const manifestPath = () => path.join(dir, "pixelkiln.manifest.json")
type Project = Awaited<ReturnType<typeof openProject>>

const ASSETS = {
  hero: { prompt: "an adventurer in a green tunic" },
  "hero-bare": { state: { of: "hero", paperdoll: true } },
  tunic: { equipment: { of: "hero-bare", slot: "top" } },
  helm: { prompt: "a steel knight helmet with a visor", equipment: { of: "hero-bare", slot: "head" } },
  "bare-walk": { animation: { of: "hero-bare", template: "walking-8-frames", direction: "south" } },
  "helm-walk": { equipment: { of: "bare-walk", item: "helm" } },
}

async function writeManifest(assets: Record<string, unknown> = ASSETS) {
  await writeFile(manifestPath(), JSON.stringify({
    name: "equipment-test",
    styles: { cast: { generator: "character", mode: "v3", outDir: "art/characters", size: 64 } },
    assets,
  }))
}

/** An asset in the lock as downloaded, with real files whose hashes match. */
async function markDownloaded(p: Project, assetId: string, patch: Partial<LockEntry> = {}, shade = 10) {
  const spec = p.specs.find((s) => s.assetId === assetId)!
  const stem = spec.outFile.replace(/\.png$/, "")
  const still = spec.character?.kind !== "animation" && !spec.character?.equipment?.item
  const roles = still ? ["south", "west"] : ["frame-00", "frame-01"]
  const outputs = []
  for (const [index, role] of roles.entries()) {
    const file = `${stem}-${role}.png`
    await mkdir(path.dirname(file), { recursive: true })
    const bytes = px(shade + index)
    await writeFile(file, bytes)
    outputs.push({ path: path.relative(dir, file), sha256: sha256(bytes), role })
  }
  upsert(p.lock, `cast/${assetId}`, {
    styleId: "cast", assetId, specHash: spec.specHash, generator: "character", prompt: spec.prompt,
    width: spec.width, height: spec.height, status: "downloaded", objectId: "char-x",
    outputs, provider: "pixellab", downloadedAt: "now", ...patch,
  } as Partial<LockEntry>)
}

/** Download assets one after another, re-resolving between them so each child hashes its parent's file. */
async function openWith(downloaded: Array<[string, Partial<LockEntry>]>, assets?: Record<string, unknown>) {
  await writeManifest(assets)
  let p = await openProject(manifestPath(), { env: false })
  for (const [assetId, patch] of downloaded) {
    const next = await openProject(manifestPath(), { env: false })
    next.lock.entries = p.lock.entries
    p = next
    await markDownloaded(p, assetId, patch)
  }
  const last = await openProject(manifestPath(), { env: false })
  last.lock.entries = p.lock.entries
  for (const spec of last.specs) {
    const entry = last.lock.entries[`cast/${spec.assetId}`]
    if (entry) upsert(last.lock, `cast/${spec.assetId}`, { specHash: spec.specHash })
  }
  return last
}

const meta = (character: Record<string, unknown>) => ({ providerMetadata: { pixellab: { character } } })

interface Sent { method: string; path: string; body: Record<string, unknown> | null }

/** Just enough of PixelLab's equipment endpoints to see what is sent. */
function stubPixelLab(opts: {
  quote?: number
  equipment?: Record<string, unknown>
} = {}) {
  const sent: Sent[] = []
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(String(input))
    const method = init?.method ?? "GET"
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null
    sent.push({ method, path: url.pathname, body })
    const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200 })
    if (url.pathname === "/v2/create-character-state") {
      return json({ character_id: "char-bare", background_job_id: "job-state", status: "queued", usage: null })
    }
    if (/^\/v2\/characters\/[^/]+\/equipment$/.test(url.pathname)) {
      return json({ character_id: "char-bare", items: [], animations: [], running: [], ...opts.equipment })
    }
    if (url.pathname.endsWith("/equipment/items") && method === "POST") {
      return json(body?.estimate
        ? { generations: opts.quote ?? 6 }
        : { job_id: "job-item", generations: opts.quote ?? 6, status: "processing", item_id: "item-helm", canvas_grown: { from: { width: 64, height: 64 }, to: { width: 100, height: 100 } } })
    }
    if (/\/equipment\/animations\/[^/]+$/.test(url.pathname) && method === "POST") {
      return json(body?.estimate ? { generations: opts.quote ?? 0 } : { job_id: "job-dress", generations: opts.quote ?? 0, status: "processing" })
    }
    throw new Error(`unexpected request: ${method} ${url.pathname}`)
  }))
  return sent
}

async function submitAsset(p: Project, assetId: string) {
  const provider = new PixelLabProvider(new PixelLabClient("key"))
  const plan = await buildPlan(p.specs, p.lock)
  const item = plan.actionable.find((i) => i.spec.assetId === assetId)
  if (!item) throw new Error(`${assetId} is not actionable: ${plan.items.find((i) => i.spec.assetId === assetId)?.reason}`)
  await submit(provider, p.loaded, [item], p.lock, p.lockPath, { spacingMs: 0 })
}

const posts = (sent: Sent[]) => sent.filter((call) => call.method === "POST")

describe("resolving equipment", () => {
  it("plans a paperdoll base, a taken item, a drawn item, and an item on a loop", async () => {
    await writeManifest()
    const p = await openProject(manifestPath(), { env: false })
    const spec = (id: string) => p.specs.find((s) => s.assetId === id)!
    expect(spec("hero-bare").character).toMatchObject({ kind: "state", state: { paperdoll: true } })
    expect(spec("hero-bare").cost).toBe(40)
    expect(spec("tunic").character).toMatchObject({ kind: "equipment", parentAssetId: "hero-bare", equipment: { slot: "top", taken: true } })
    expect(spec("tunic").cost).toBe(0)
    expect(spec("helm").character).toMatchObject({ kind: "equipment", equipment: { slot: "head" } })
    expect(spec("helm").character!.equipment!.taken).toBeUndefined()
    expect(spec("helm").cost).toBe(8)
    expect(spec("helm-walk").character).toMatchObject({ kind: "equipment", parentAssetId: "bare-walk", equipment: { slot: "head", item: { assetId: "helm" } } })
    expect(spec("helm-walk").character!.animation!.direction).toBe("south")
    expect(spec("helm-walk").cost).toBe(8)
  })

  it("keeps an ordinary state's hash: paperdoll is absent unless set", async () => {
    await writeManifest({ hero: { prompt: "a knight" }, sad: { prompt: "sad", state: { of: "hero" } } })
    const p = await openProject(manifestPath(), { env: false })
    expect(p.specs.find((s) => s.assetId === "sad")!.character!.state).toEqual({ paletteFromReference: false })
  })

  it("refuses shapes PixelLab cannot draw", async () => {
    const refused = async (assets: Record<string, unknown>, message: RegExp) => {
      await writeManifest(assets)
      await expect(openProject(manifestPath(), { env: false })).rejects.toThrow(message)
    }
    await refused({ hero: { prompt: "a knight" }, bare: { prompt: "bald", state: { of: "hero", paperdoll: true } } }, /a paperdoll base takes no prompt/)
    await refused({ hero: { prompt: "a knight" }, hat: { equipment: { of: "hero", slot: "head", item: "x" } } }, /slot .* or item .*not both/)
    await refused({ hero: { prompt: "a knight" }, hat: { equipment: { of: "hero" } } }, /slot .* or item .*not both or neither/)
    await refused({
      hero: { prompt: "a knight" },
      walk: { animation: { of: "hero", template: "walking-8-frames", direction: "south" } },
      hat: { prompt: "a hat", equipment: { of: "walk", slot: "head" } },
    }, /walk is not a character base or state/)
    await refused({
      hero: { prompt: "a knight" },
      other: { prompt: "a mage" },
      walk: { animation: { of: "other", template: "walking-8-frames", direction: "south" } },
      hat: { prompt: "a hat", equipment: { of: "hero", slot: "head" } },
      "hat-walk": { equipment: { of: "walk", item: "hat" } },
    }, /hat is an item of hero, but walk animates other/)
  })
})

describe("a paperdoll base", () => {
  it("is sent as measured: an empty edit and the paperdoll flag, nothing else", async () => {
    const p = await openWith([["hero", {}]])
    const sent = stubPixelLab()
    await submitAsset(p, "hero-bare")
    expect(posts(sent)).toHaveLength(1)
    expect(posts(sent)[0]!.body).toEqual({ character_id: "char-x", edit_description: "", paperdoll_base: true, no_background: true })
    expect(p.lock.entries["cast/hero-bare"]!.providerMetadata.pixellab).toMatchObject({ character: { kind: "state", paperdoll: true } })
  })

  it("is not finished until its outfit is taken apart", async () => {
    const client = new PixelLabClient("key")
    const provider = new PixelLabProvider(client)
    vi.spyOn(client, "getCharacter").mockResolvedValue({
      id: "char-bare", name: "hero (paperdoll)", status: "completed", size: { width: 64, height: 64 }, directions: 8,
      rotation_urls: { south: "https://cdn.test/s.png", west: "https://cdn.test/w.png" }, animations: [],
    } as never)
    const equipment = vi.spyOn(client, "getEquipment")
    const context = { metadata: { character: { kind: "state", paperdoll: true } } }
    // Right after the bare sprite is drawn, before the take-apart starts.
    equipment.mockResolvedValueOnce({ character_id: "char-bare", items: [], animations: [], running: [] } as never)
    expect(await provider.poll("char-bare", "character", context)).toEqual({ status: "processing" })
    equipment.mockResolvedValueOnce({ character_id: "char-bare", items: [], animations: [], running: [{ job_id: "take" }] } as never)
    expect(await provider.poll("char-bare", "character", context)).toEqual({ status: "processing" })
    equipment.mockResolvedValueOnce({
      character_id: "char-bare", animations: [], running: [],
      items: [{ item_id: "a:top:item", slot: "top", description: "green tunic", worn: true, status: "ready" }],
    } as never)
    const done = await provider.poll("char-bare", "character", context)
    expect(done).toMatchObject({ status: "ready", metadata: { character: { paperdoll: true, outfit: [{ itemId: "a:top:item", slot: "top", description: "green tunic" }] } } })
  })

  it("bills the state and the take-apart's quote together", async () => {
    const client = new PixelLabClient("key")
    const provider = new PixelLabProvider(client)
    vi.spyOn(client, "getCharacter").mockResolvedValue({
      id: "char-bare", name: "hero (paperdoll)", status: "completed", size: { width: 64, height: 64 }, directions: 8,
      rotation_urls: { south: "https://cdn.test/s.png", west: "https://cdn.test/w.png" }, animations: [],
    } as never)
    vi.spyOn(client, "getEquipment").mockResolvedValue({
      character_id: "char-bare", animations: [], running: [],
      items: [{ item_id: "a:top:item", slot: "top", worn: true, status: "ready" }],
    } as never)
    vi.spyOn(client, "getBackgroundJob").mockResolvedValue({ id: "job-state", status: "completed", usage: { type: "generations", generations: 10 } } as never)
    const quote = vi.spyOn(client, "takeApartEquipment").mockResolvedValue({ generations: 21 } as never)
    const context = { metadata: { character: { kind: "state", paperdoll: true, parentCharacterId: "char-hero", backgroundJobId: "job-state" } } }
    const done = await provider.poll("char-bare", "character", context)
    expect(quote).toHaveBeenCalledWith("char-bare", { fromCharacterId: "char-hero", estimate: true })
    expect(done).toMatchObject({ status: "ready", billed: { amount: 31, unit: "generations" }, metadata: { character: { takeApartQuoted: 21 } } })

    // A take-apart PixelLab will not quote leaves the state's own bill.
    quote.mockRejectedValueOnce(new Error("rotations are two sizes"))
    expect(await provider.poll("char-bare", "character", context)).toMatchObject({ billed: { amount: 10, unit: "generations" }, metadata: { character: { takeApartQuoted: null } } })
  })
})

describe("the canvas a drawn item grows", () => {
  it("makes a loop of the same character wait for a drawn head, hair, or back item", async () => {
    await writeManifest({
      ...ASSETS,
      cloak: { prompt: "a long green cloak", equipment: { of: "hero-bare", slot: "back" } },
      belt: { prompt: "a leather belt", equipment: { of: "hero-bare", slot: "waist" } },
      hood: { equipment: { of: "hero-bare", slot: "hair" } },
    })
    const p = await openProject(manifestPath(), { env: false })
    const walk = p.specs.find((s) => s.assetId === "bare-walk")!
    // Drawn helm and cloak grow the canvas; a drawn belt and a taken item do not.
    expect(walk.character!.canvasWaitsFor!.map((grower) => grower.assetId).sort()).toEqual(["cloak", "helm"])
  })

  it("draws the helm before the walk in one run", async () => {
    const p = await openWith([
      ["hero", {}],
      ["hero-bare", { ...meta({ kind: "state", characterId: "char-bare", paperdoll: true }), objectId: "char-bare" }],
    ])
    const plan = await buildPlan(p.specs, p.lock)
    const state = (id: string) => plan.items.find((i) => i.spec.assetId === id)!
    expect(state("helm").state).toBe("missing")
    expect(state("bare-walk")).toMatchObject({ state: "blocked", reason: expect.stringMatching(/cast\/helm is being generated in this run/) })
  })
})

describe("an equipment item", () => {
  const bare = meta({ kind: "state", characterId: "char-bare", paperdoll: true })

  it("takes an item from the outfit for free, by slot, worn first", async () => {
    const p = await openWith([["hero", {}], ["hero-bare", { ...bare, objectId: "char-bare" }]])
    const sent = stubPixelLab({
      equipment: {
        items: [
          { item_id: "old:top:item", slot: "top", worn: false, status: "ready" },
          { item_id: "a:top:item", slot: "top", worn: true, status: "ready" },
        ],
      },
    })
    await submitAsset(p, "tunic")
    expect(posts(sent)).toEqual([])
    expect(p.lock.entries["cast/tunic"]!.providerMetadata.pixellab).toMatchObject({ character: { kind: "equipment", itemId: "a:top:item", taken: true, quoted: 0 } })
  })

  it("names the slots there are when the outfit has none in this one", async () => {
    const p = await openWith([["hero", {}], ["hero-bare", { ...bare, objectId: "char-bare" }]])
    stubPixelLab({ equipment: { items: [{ item_id: "a:shoes:item", slot: "shoes", worn: true, status: "ready" }] } })
    await submitAsset(p, "tunic")
    expect(p.lock.entries["cast/tunic"]).toMatchObject({ status: "failed", error: expect.stringMatching(/no top item to take\. Its items are in: shoes/) })
  })

  it("quotes a drawn item first and then makes it, named after the asset", async () => {
    const p = await openWith([["hero", {}], ["hero-bare", { ...bare, objectId: "char-bare" }]])
    const sent = stubPixelLab({ quote: 6 })
    await submitAsset(p, "helm")
    expect(posts(sent).map((call) => call.body)).toEqual([
      { slot: "head", description: "a steel knight helmet with a visor", estimate: true },
      { slot: "head", description: "a steel knight helmet with a visor", name: "helm" },
    ])
    expect(posts(sent)[0]!.path).toBe("/v2/characters/char-bare/equipment/items")
    expect(p.lock.entries["cast/helm"]!.providerMetadata.pixellab).toMatchObject({
      character: { itemId: "item-helm", quoted: 6, canvasGrown: { to: { width: 100, height: 100 } } },
    })
  })

  it("refuses, before spending, a quote above the plan", async () => {
    const p = await openWith([["hero", {}], ["hero-bare", { ...bare, objectId: "char-bare" }]])
    const sent = stubPixelLab({ quote: 11 })
    await submitAsset(p, "helm")
    expect(posts(sent)).toHaveLength(1)
    expect(posts(sent)[0]!.body).toMatchObject({ estimate: true })
    expect(p.lock.entries["cast/helm"]).toMatchObject({ status: "failed", error: expect.stringMatching(/quotes 11 generations .* above the 8 the plan budgeted/) })
  })

  it("reads an item's layers, one per direction, once it is ready", async () => {
    const client = new PixelLabClient("key")
    const provider = new PixelLabProvider(client)
    vi.spyOn(client, "getBackgroundJob").mockResolvedValue({ id: "job-item", status: "completed" } as never)
    const layers = Object.fromEntries(["south", "south-east", "east", "north-east", "north", "north-west", "west", "south-west"].map((d) => [d, `https://cdn.test/${d}.png`]))
    vi.spyOn(client, "getEquipment").mockResolvedValue({
      character_id: "char-bare", canvas: { width: 100, height: 100 }, animations: [], running: [],
      items: [{ item_id: "item-helm", slot: "head", name: "helm", worn: true, status: "ready", layers }],
    } as never)
    const jobId = `character-equipment:${Buffer.from(JSON.stringify({ characterId: "char-bare", itemId: "item-helm", jobId: "job-item" })).toString("base64url")}`
    const state = await provider.poll(jobId, "character", { metadata: { character: { quoted: 6 } } })
    expect(state).toMatchObject({ status: "ready", billed: { amount: 6, unit: "generations" }, metadata: { character: { slot: "head", canvas: { width: 100, height: 100 } } } })
    if (state.status !== "ready") throw new Error("not ready")
    expect(state.sources!.map((source) => source.role)).toEqual(["south", "south-east", "east", "north-east", "north", "north-west", "west", "south-west"])
  })
})

describe("an item put on a loop", () => {
  const downloaded = (): Array<[string, Partial<LockEntry>]> => [
    ["hero", {}],
    ["hero-bare", { ...meta({ kind: "state", characterId: "char-bare", paperdoll: true }), objectId: "char-bare" }],
    ["helm", meta({ kind: "equipment", characterId: "char-bare", itemId: "item-helm" })],
    ["bare-walk", meta({ kind: "animation", characterId: "char-bare", animationGroupId: "grp-walk", animationName: "walk", direction: "south" })],
  ]

  it("quotes, then dresses the loop's animation group with the one item", async () => {
    const p = await openWith(downloaded())
    const sent = stubPixelLab({ quote: 6 })
    await submitAsset(p, "helm-walk")
    expect(posts(sent).map((call) => [call.path, call.body])).toEqual([
      ["/v2/characters/char-bare/equipment/animations/grp-walk", { item_ids: ["item-helm"], estimate: true }],
      ["/v2/characters/char-bare/equipment/animations/grp-walk", { item_ids: ["item-helm"] }],
    ])
  })

  it("sends nothing when another asset already put the item on this direction", async () => {
    const p = await openWith(downloaded())
    const sent = stubPixelLab({
      equipment: { animations: [{ animation_group_id: "grp-walk", directions: ["south", "west"], items: { "item-helm": { on: ["south", "west"], working: [] } } }] },
    })
    await submitAsset(p, "helm-walk")
    expect(posts(sent)).toEqual([])
    expect(p.lock.entries["cast/helm-walk"]!.status).toBe("processing")
  })

  it("waits for the loop and the item, and refuses an item recorded on another character", async () => {
    const early = await openWith(downloaded().slice(0, 3))
    const plan = await buildPlan(early.specs, early.lock)
    expect(plan.items.find((i) => i.spec.assetId === "helm-walk")!.state).toBe("blocked")

    const steps = downloaded()
    steps[2] = ["helm", meta({ kind: "equipment", characterId: "char-elsewhere", itemId: "item-helm" })]
    const p = await openWith(steps)
    const sent = stubPixelLab()
    await expect(submitAsset(p, "helm-walk")).rejects.toThrow(/no PixelLab character, animation group, and item id recorded on the same character/)
    expect(posts(sent)).toEqual([])
  })
})

/** A stored-and-deflated ZIP, enough for the reader. */
function zip(files: Record<string, Buffer>): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const [index, [name, content]] of Object.entries(files).entries()) {
    const deflate = index % 2 === 1
    const data = deflate ? deflateRawSync(content) : content
    const nameBytes = Buffer.from(name)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(deflate ? 8 : 0, 8)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(content.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(deflate ? 8 : 0, 10)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(content.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(offset, 42)
    locals.push(local, nameBytes, data)
    centrals.push(central, nameBytes)
    offset += 30 + nameBytes.length + data.length
  }
  const directory = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(Object.keys(files).length, 8)
  end.writeUInt16LE(Object.keys(files).length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

describe("the equipment export", () => {
  const outfit = {
    items: [{ item_id: "item-helm", folder: "items/head-helm-0b37f7d4" }],
    animations: [{ animation_group_id: "grp-walk", folder: "walking-1db325c9" }],
  }
  const archive = () => zip({
    "outfit.json": Buffer.from(JSON.stringify(outfit)),
    "items/head-helm-0b37f7d4/animations/walking-1db325c9/south/frame_001.png": px(2),
    "items/head-helm-0b37f7d4/animations/walking-1db325c9/south/frame_000.png": px(1),
    "items/head-helm-0b37f7d4/animations/walking-1db325c9/east/frame_000.png": px(9),
    "dressed/animations/walking-1db325c9/south/frame_000.png": px(7),
  })

  it("reads stored and deflated entries", () => {
    const files = readZip(archive())
    expect(files.size).toBe(5)
    expect(files.get("dressed/animations/walking-1db325c9/south/frame_000.png")).toEqual(px(7))
  })

  it("finds one item's frames on one direction, in order", () => {
    const frames = equipmentLoopFrames(archive(), { itemId: "item-helm", animationGroupId: "grp-walk", direction: "south" })
    expect(frames).toEqual([px(1), px(2)])
  })

  it("says which folder is missing", () => {
    expect(() => equipmentLoopFrames(archive(), { itemId: "item-gone", animationGroupId: "grp-walk", direction: "south" })).toThrow(/no item folder for item-gone/)
    expect(() => readZip(Buffer.from("not a zip at all, not even close......"))).toThrow(/not a ZIP archive/)
  })
})
