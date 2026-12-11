import { afterEach, beforeEach, describe, expect, it } from "vitest"
import path from "node:path"
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { existsSync } from "node:fs"
import {
  ARTIFACT_KINDS,
  createArtifactBundleManifest,
  verifyArtifactBundle,
  withArtifactManifest,
  writeArtifactBundle,
  writeManagedArtifactBundle,
} from "../src/artifacts.ts"
import { sha256 } from "../src/hash.ts"
import { encodeRgbaPng } from "../src/png.ts"

const execFileAsync = promisify(execFile)

describe("transactional artifact bundles", () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "pixelkiln-artifacts-"))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it("writes every member and creates parent directories", async () => {
    const png = path.join(dir, "nested", "sheet.png")
    const json = path.join(dir, "nested", "sheet.json")

    const result = await writeArtifactBundle([
      { path: png, data: new Uint8Array([1, 2, 3]) },
      { path: json, data: "{\"ok\":true}\n" },
    ])

    expect(result).toEqual({ changed: [png, json], unchanged: [] })
    expect([...await readFile(png)]).toEqual([1, 2, 3])
    expect(await readFile(json, "utf8")).toBe("{\"ok\":true}\n")
  })

  it("does not rewrite byte-identical members", async () => {
    const png = path.join(dir, "sheet.png")
    const json = path.join(dir, "sheet.json")
    const files = [
      { path: png, data: new Uint8Array([1, 2, 3]) },
      { path: json, data: "{}\n" },
    ]
    await writeArtifactBundle(files)
    const before = [await stat(png), await stat(json)]

    const result = await writeArtifactBundle(files)
    const after = [await stat(png), await stat(json)]

    expect(result).toEqual({ changed: [], unchanged: [png, json] })
    expect(after.map((value) => value.mtimeMs)).toEqual(before.map((value) => value.mtimeMs))

    const mixed = await writeArtifactBundle([
      { path: png, data: new Uint8Array([4, 5, 6]) },
      files[1]!,
    ])
    expect(mixed).toEqual({ changed: [png], unchanged: [json] })
    expect((await stat(json)).mtimeMs).toBe(after[1]!.mtimeMs)
  })

  it("rejects duplicate normalized destinations before changing files", async () => {
    const destination = path.join(dir, "sheet.png")
    await writeFile(destination, "previous")

    await expect(writeArtifactBundle([
      { path: destination, data: "first" },
      { path: path.join(dir, ".", "sheet.png"), data: "second" },
    ])).rejects.toThrow("duplicate destination")
    expect(await readFile(destination, "utf8")).toBe("previous")
  })

  it("leaves prior files untouched when staging cannot finish", async () => {
    const first = path.join(dir, "sheet.png")
    const second = path.join(dir, "sheet.json")
    await writeFile(first, "previous png")
    await writeFile(second, "previous json")

    await expect(writeArtifactBundle([
      { path: first, data: "new png" },
      { path: second, data: "new json" },
    ], {
      beforeStage: (_destination, index) => {
        if (index === 1) throw new Error("injected failure")
      },
    })).rejects.toThrow("Could not stage artifact bundle")

    expect(await readFile(first, "utf8")).toBe("previous png")
    expect(await readFile(second, "utf8")).toBe("previous json")
    expect((await readdir(dir)).some((name) => name.includes(".pixelkiln-"))).toBe(false)
  })

  it("restores the complete prior bundle when promotion fails", async () => {
    const png = path.join(dir, "sheet.png")
    const json = path.join(dir, "sheet.json")
    await writeFile(png, "previous png")
    await writeFile(json, "previous json")

    await expect(writeArtifactBundle([
      { path: png, data: "new png" },
      { path: json, data: "new json" },
    ], {
      beforePromote: (_destination, index) => {
        if (index === 1) throw new Error("injected failure")
      },
    })).rejects.toThrow("Previous bundle restored")

    expect(await readFile(png, "utf8")).toBe("previous png")
    expect(await readFile(json, "utf8")).toBe("previous json")
    expect((await readdir(dir)).some((name) => name.includes(".pixelkiln-"))).toBe(false)
  })

  it("removes newly-created members when their first promotion fails", async () => {
    const nested = path.join(dir, "nested")
    const png = path.join(nested, "sheet.png")
    const json = path.join(nested, "sheet.json")
    await mkdir(nested)

    await expect(writeArtifactBundle([
      { path: png, data: "new png" },
      { path: json, data: "new json" },
    ], {
      beforePromote: () => {
        throw new Error("injected failure")
      },
    })).rejects.toThrow("Previous bundle restored")

    expect(await readdir(nested)).toEqual([])
  })

  it("builds canonical, portable provenance metadata", async () => {
    const source = path.join(dir, "source.png")
    const output = path.join(dir, "dist", "sheet.png")
    const manifestPath = path.join(dir, "dist", "sheet.pixelkiln.json")
    const sourceHash = "a".repeat(64)
    const provenance = {
      kind: "pack" as const,
      sources: [{ id: "sprite", path: source, sha256: sourceHash, included: true }],
      options: { z: 1, nested: { b: true, a: false }, a: 2 },
    }

    const first = createArtifactBundleManifest(
      manifestPath,
      [{ path: output, data: "png bytes" }],
      provenance,
    )
    const second = createArtifactBundleManifest(
      manifestPath,
      [{ path: output, data: "png bytes" }],
      { ...provenance, options: { a: 2, nested: { a: false, b: true }, z: 1 } },
    )

    expect(first.fingerprint).toBe(second.fingerprint)
    expect(first.sources[0]!.path).toBe("../source.png")
    expect(first.outputs[0]!.path).toBe("sheet.png")
    expect(first.options).toEqual({ a: 2, nested: { a: false, b: true }, z: 1 })
  })

  it("verifies source, output, and provenance changes without rebuilding", async () => {
    const source = path.join(dir, "source.png")
    const output = path.join(dir, "sheet.png")
    const manifestPath = path.join(dir, "sheet.pixelkiln.json")
    await writeFile(source, "source one")
    const files = [{ path: output, data: "derived output" }]
    const provenance = {
      kind: "pack" as const,
      sources: [{
        id: "sprite",
        path: source,
        sha256: sha256("source one"),
        included: true,
      }],
      options: { columns: 1 },
    }
    await writeArtifactBundle(withArtifactManifest(manifestPath, files, provenance))

    expect(await verifyArtifactBundle(manifestPath)).toEqual({
      current: true,
      fingerprintValid: true,
      changedSources: [],
      changedOutputs: [],
    })

    await writeFile(source, "source two")
    expect((await verifyArtifactBundle(manifestPath)).changedSources).toEqual(["sprite"])
    await writeFile(source, "source one")
    await writeFile(output, "manual edit")
    expect((await verifyArtifactBundle(manifestPath)).changedOutputs).toEqual(["sheet.png"])

    const manifest = JSON.parse(await readFile(manifestPath, "utf8"))
    manifest.options.columns = 2
    await writeFile(manifestPath, JSON.stringify(manifest))
    expect((await verifyArtifactBundle(manifestPath)).fingerprintValid).toBe(false)
  })

  it("adopts byte-identical legacy output without rewriting it", async () => {
    const output = path.join(dir, "sheet.png")
    const manifestPath = path.join(dir, "sheet.pixelkiln.json")
    await writeFile(output, "already generated")
    const before = await stat(output)

    const result = await writeManagedArtifactBundle(
      manifestPath,
      [{ path: output, data: "already generated" }],
      { kind: "pack", sources: [], options: {} },
    )

    expect(result.unchanged).toContain(output)
    expect((await stat(output)).mtimeMs).toBe(before.mtimeMs)
    expect((await verifyArtifactBundle(manifestPath)).current).toBe(true)
  })

  it("refuses an unowned destination whose bytes would be replaced", async () => {
    const output = path.join(dir, "sheet.png")
    const manifestPath = path.join(dir, "sheet.pixelkiln.json")
    await writeFile(output, "hand drawn")

    await expect(writeManagedArtifactBundle(
      manifestPath,
      [{ path: output, data: "generated" }],
      { kind: "pack", sources: [], options: {} },
    )).rejects.toThrow(/modified or unowned.*--force/s)
    expect(await readFile(output, "utf8")).toBe("hand drawn")
  })

  it("updates owned output but protects a later manual edit", async () => {
    const output = path.join(dir, "sheet.png")
    const manifestPath = path.join(dir, "sheet.pixelkiln.json")
    const provenance = { kind: "pack" as const, sources: [], options: { columns: 1 } }
    await writeManagedArtifactBundle(manifestPath, [{ path: output, data: "version one" }], provenance)

    await writeManagedArtifactBundle(
      manifestPath,
      [{ path: output, data: "version two" }],
      { ...provenance, options: { columns: 2 } },
    )
    expect(await readFile(output, "utf8")).toBe("version two")

    await writeFile(output, "manual edit")
    await expect(writeManagedArtifactBundle(
      manifestPath,
      [{ path: output, data: "version three" }],
      provenance,
    )).rejects.toThrow("modified or unowned")
    expect(await readFile(output, "utf8")).toBe("manual edit")

    await writeManagedArtifactBundle(
      manifestPath,
      [{ path: output, data: "version three" }],
      provenance,
      { force: true },
    )
    expect(await readFile(output, "utf8")).toBe("version three")
    expect((await verifyArtifactBundle(manifestPath)).current).toBe(true)
  })

  it("records parallax among the artifact kinds", () => {
    expect(ARTIFACT_KINDS).toContain("parallax")
  })

  it.each(ARTIFACT_KINDS)("reads back and re-exports its own %s companion without --force", async (kind) => {
    const output = path.join(dir, "layer.png")
    const manifestPath = path.join(dir, "layer.pixelkiln.json")
    const provenance = { kind, sources: [], options: { step: 1 } }
    await writeManagedArtifactBundle(manifestPath, [{ path: output, data: "first" }], provenance)

    const verification = await verifyArtifactBundle(manifestPath)
    expect(verification.current).toBe(true)
    await writeManagedArtifactBundle(
      manifestPath,
      [{ path: output, data: "second" }],
      { ...provenance, options: { step: 2 } },
    )
    expect(await readFile(output, "utf8")).toBe("second")
    expect((await verifyArtifactBundle(manifestPath)).current).toBe(true)
  })

  it("rejects a companion manifest whose kind is not a known artifact kind", async () => {
    const output = path.join(dir, "layer.png")
    const manifestPath = path.join(dir, "layer.pixelkiln.json")
    await writeManagedArtifactBundle(manifestPath, [{ path: output, data: "first" }], {
      kind: "parallax",
      sources: [],
      options: {},
    })
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"))
    manifest.kind = "sprite"
    await writeFile(manifestPath, JSON.stringify(manifest))
    await expect(verifyArtifactBundle(manifestPath)).rejects.toThrow("not a PixelKiln artifact bundle manifest")
  })

  it("requires force when existing provenance was modified", async () => {
    const output = path.join(dir, "sheet.png")
    const manifestPath = path.join(dir, "sheet.pixelkiln.json")
    const provenance = { kind: "pack" as const, sources: [], options: {} }
    await writeManagedArtifactBundle(manifestPath, [{ path: output, data: "one" }], provenance)
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"))
    manifest.options.edited = true
    await writeFile(manifestPath, JSON.stringify(manifest))

    await expect(writeManagedArtifactBundle(
      manifestPath,
      [{ path: output, data: "two" }],
      provenance,
    )).rejects.toThrow(/modified provenance.*--force/)
    expect(await readFile(output, "utf8")).toBe("one")
  })

  it("recovers a prior bundle after abrupt termination during promotion", async () => {
    const first = path.join(dir, "first.png")
    const second = path.join(dir, "second.json")
    const manifestPath = path.join(dir, "bundle.pixelkiln.json")
    await writeManagedArtifactBundle(
      manifestPath,
      [{ path: first, data: "old first" }, { path: second, data: "old second" }],
      { kind: "pack", sources: [], options: { revision: 1 } },
    )

    await expect(execFileAsync(path.resolve("node_modules/.bin/tsx"), [
      path.resolve("test/fixtures/crash-artifact-writer.ts"),
      "during-promotion", manifestPath, first, second,
    ])).rejects.toMatchObject({ code: 86 })
    expect(await readFile(first, "utf8")).toBe("new first")
    expect(existsSync(second)).toBe(false)
    expect(existsSync(`${manifestPath}.transaction`)).toBe(true)

    await writeManagedArtifactBundle(
      manifestPath,
      [{ path: first, data: "new first" }, { path: second, data: "new second" }],
      { kind: "pack", sources: [], options: { revision: 2 } },
    )

    expect(await readFile(first, "utf8")).toBe("new first")
    expect(await readFile(second, "utf8")).toBe("new second")
    expect((await verifyArtifactBundle(manifestPath)).current).toBe(true)
    expect((await readdir(dir)).some((name) => name.includes("pixelkiln-stage") || name.includes("pixelkiln-backup") || name.endsWith(".transaction"))).toBe(false)
  })

  it("finishes cleanup after abrupt termination beyond the commit point", async () => {
    const first = path.join(dir, "first.png")
    const second = path.join(dir, "second.json")
    const manifestPath = path.join(dir, "bundle.pixelkiln.json")
    await writeManagedArtifactBundle(
      manifestPath,
      [{ path: first, data: "old first" }, { path: second, data: "old second" }],
      { kind: "pack", sources: [], options: { revision: 1 } },
    )

    await expect(execFileAsync(path.resolve("node_modules/.bin/tsx"), [
      path.resolve("test/fixtures/crash-artifact-writer.ts"),
      "after-commit", manifestPath, first, second,
    ])).rejects.toMatchObject({ code: 87 })
    expect(await readFile(first, "utf8")).toBe("new first")
    expect(await readFile(second, "utf8")).toBe("new second")
    expect(existsSync(`${manifestPath}.transaction.committed`)).toBe(true)

    const result = await writeManagedArtifactBundle(
      manifestPath,
      [{ path: first, data: "new first" }, { path: second, data: "new second" }],
      { kind: "pack", sources: [], options: { revision: 2 } },
    )

    expect(result.changed).toEqual([])
    expect((await verifyArtifactBundle(manifestPath)).current).toBe(true)
    expect((await readdir(dir)).some((name) => name.includes("pixelkiln-stage") || name.includes("pixelkiln-backup") || name.includes(".transaction"))).toBe(false)
  })

  it("refuses a recovery journal that names a destination outside the bundle", async () => {
    const output = path.join(dir, "sheet.png")
    const victim = path.join(dir, "do-not-touch.txt")
    const manifestPath = path.join(dir, "sheet.pixelkiln.json")
    await writeFile(victim, "safe")
    await writeFile(`${manifestPath}.transaction`, JSON.stringify({
      format: "pixelkiln-artifact-transaction",
      version: 1,
      pid: process.pid,
      createdAt: new Date().toISOString(),
      entries: [{
        destination: victim,
        stage: path.join(dir, ".do-not-touch.txt.pixelkiln-stage-fake-0"),
        // Matching bytes: without the destination check, rollback would
        // remove the victim as a file the interrupted write created.
        sha256: sha256("safe"),
      }],
    }))

    for (const force of [false, true]) {
      await expect(writeManagedArtifactBundle(
        manifestPath,
        [{ path: output, data: "generated" }],
        { kind: "pack", sources: [], options: {} },
        { force },
      )).rejects.toThrow(
        `Refusing unsafe artifact recovery from ${manifestPath}.transaction; it would modify file(s)`,
      )
    }
    expect(await readFile(victim, "utf8")).toBe("safe")
    expect(existsSync(`${manifestPath}.transaction`)).toBe(true)
  })

  it("finishes a committed transaction when the next write has fewer members, with or without force", async () => {
    for (const force of [false, true]) {
      const root = path.join(dir, `force-${force}`)
      await mkdir(root)
      const manifestPath = path.join(root, "sheet.pixelkiln.json")
      const a = path.join(root, "sheet-a.png")
      const b = path.join(root, "sheet-b.png")
      const provenance = { kind: "pack" as const, sources: [], options: {} }
      await expect(writeManagedArtifactBundle(
        manifestPath,
        [{ path: a, data: "1" }, { path: b, data: "2" }],
        provenance,
        { afterCommit: () => { throw new Error("simulated crash after commit") } },
      )).rejects.toThrow("final cleanup was interrupted")
      expect(existsSync(`${manifestPath}.transaction`)).toBe(true)
      expect(existsSync(`${manifestPath}.transaction.committed`)).toBe(true)

      const result = await writeManagedArtifactBundle(
        manifestPath,
        [{ path: a, data: "3" }],
        provenance,
        { force },
      )

      expect(result.changed).toContain(a)
      expect(await readFile(a, "utf8")).toBe("3")
      // Dropping a member never deletes its file.
      expect(await readFile(b, "utf8")).toBe("2")
      expect((await verifyArtifactBundle(manifestPath)).current).toBe(true)
      expect((await readdir(root)).some((name) => name.includes("pixelkiln-stage") || name.includes("pixelkiln-backup") || name.includes(".transaction"))).toBe(false)
    }
  })

  it("rolls back an uncommitted crash when the next write drops a member of the previous bundle", async () => {
    const first = path.join(dir, "first.png")
    const second = path.join(dir, "second.json")
    const manifestPath = path.join(dir, "bundle.pixelkiln.json")
    await writeManagedArtifactBundle(
      manifestPath,
      [{ path: first, data: "old first" }, { path: second, data: "old second" }],
      { kind: "pack", sources: [], options: { revision: 1 } },
    )

    await expect(execFileAsync(path.resolve("node_modules/.bin/tsx"), [
      path.resolve("test/fixtures/crash-artifact-writer.ts"),
      "during-promotion", manifestPath, first, second,
    ])).rejects.toMatchObject({ code: 86 })
    // second and the companion sit in their backups; only the previous
    // companion (itself in a backup) claims second.
    expect(existsSync(second)).toBe(false)
    expect(existsSync(manifestPath)).toBe(false)

    await writeManagedArtifactBundle(
      manifestPath,
      [{ path: first, data: "only first" }],
      { kind: "pack", sources: [], options: { revision: 3 } },
    )

    expect(await readFile(first, "utf8")).toBe("only first")
    expect(await readFile(second, "utf8")).toBe("old second")
    expect((await verifyArtifactBundle(manifestPath)).current).toBe(true)
    expect((await readdir(dir)).some((name) => name.includes("pixelkiln-stage") || name.includes("pixelkiln-backup") || name.endsWith(".transaction"))).toBe(false)
  })

  it("rolls back an uncommitted first write when the next write names different members", async () => {
    const first = path.join(dir, "first.png")
    const second = path.join(dir, "second.json")
    const third = path.join(dir, "third.png")
    const manifestPath = path.join(dir, "bundle.pixelkiln.json")

    await expect(execFileAsync(path.resolve("node_modules/.bin/tsx"), [
      path.resolve("test/fixtures/crash-artifact-writer.ts"),
      "during-promotion", manifestPath, first, second,
    ])).rejects.toMatchObject({ code: 86 })
    // first was promoted by the interrupted write; its staged companion
    // is the only record that the bundle ever claimed it.
    expect(await readFile(first, "utf8")).toBe("new first")

    await writeManagedArtifactBundle(
      manifestPath,
      [{ path: third, data: "third" }],
      { kind: "pack", sources: [], options: { revision: 4 } },
    )

    expect(existsSync(first)).toBe(false)
    expect(existsSync(second)).toBe(false)
    expect(await readFile(third, "utf8")).toBe("third")
    expect((await verifyArtifactBundle(manifestPath)).current).toBe(true)
    expect((await readdir(dir)).some((name) => name.includes("pixelkiln-stage") || name.includes("pixelkiln-backup") || name.endsWith(".transaction"))).toBe(false)
  })

  it("writes a verifiable companion through the no-manifest CLI", async () => {
    const source = path.join(dir, "sprite.png")
    const inputs = path.join(dir, "inputs.json")
    const base = path.join(dir, "dist", "sheet")
    await writeFile(source, encodeRgbaPng(1, 1, Buffer.from([1, 2, 3, 255])))
    await writeFile(inputs, JSON.stringify([{ id: "sprite", path: "sprite.png" }]))

    await execFileAsync(path.resolve("node_modules/.bin/tsx"), [
      path.resolve("src/cli.ts"),
      "pack",
      "--inputs", inputs,
      "--out", base,
    ], { cwd: dir })

    expect(await verifyArtifactBundle(`${base}.pixelkiln.json`)).toMatchObject({ current: true })
    expect(JSON.parse(await readFile(`${base}.json`, "utf8")).frames[0].id).toBe("sprite")

    await writeFile(`${base}.png`, "manual edit")
    await expect(execFileAsync(path.resolve("node_modules/.bin/tsx"), [
      path.resolve("src/cli.ts"),
      "pack",
      "--inputs", inputs,
      "--out", base,
    ], { cwd: dir })).rejects.toThrow("modified or unowned")
    expect(await readFile(`${base}.png`, "utf8")).toBe("manual edit")

    await execFileAsync(path.resolve("node_modules/.bin/tsx"), [
      path.resolve("src/cli.ts"),
      "pack",
      "--inputs", inputs,
      "--out", base,
      "--force",
    ], { cwd: dir })
    expect((await verifyArtifactBundle(`${base}.pixelkiln.json`)).current).toBe(true)
  })
})
