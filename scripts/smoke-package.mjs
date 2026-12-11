import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const scratch = mkdtempSync(path.join(tmpdir(), "pixelkiln-package-"))
const npm = process.platform === "win32" ? "npm.cmd" : "npm"

function run(command, args, cwd = root) {
  return execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
}

try {
  const packed = run(npm, ["pack", "--silent", "--pack-destination", scratch])
    .trim()
    .split(/\r?\n/)
    .at(-1)
  if (!packed?.endsWith(".tgz")) throw new Error(`npm pack did not return a tarball: ${packed}`)

  const consumer = path.join(scratch, "consumer")
  mkdirSync(consumer)
  writeFileSync(
    path.join(consumer, "package.json"),
    JSON.stringify({ name: "pixelkiln-smoke-consumer", private: true, type: "module" }),
  )
  run(npm, ["install", "--ignore-scripts", "--no-audit", "--no-fund", path.join(scratch, packed)], consumer)

  const installed = path.join(consumer, "node_modules", "pixelkiln")
  for (const required of [
    "dist/index.js",
    "dist/index.cjs",
    "dist/index.d.ts",
    "dist/client/gallery.css",
    "dist/client/gallery.js",
    "bin/pixelkiln.js",
    "schema/manifest.schema.json",
    "schema/recipe.schema.json",
    "schema/quality-baseline.schema.json",
    "docs/README.md",
    "docs/CLI.md",
    "docs/GETTING_STARTED.md",
    "docs/MANIFEST.md",
    "docs/ARTIFACTS.md",
    "skills/pixelkiln/SKILL.md",
    "skills/pixelkiln/references/pixellab.md",
    "skills/pixelkiln/references/tiles.md",
    "skills/pixelkiln/references/vfx.md",
    "skills/pixelkiln/references/retro-diffusion.md",
    "skills/pixelkiln/references/mixed-providers.md",
    "skills/pixelkiln/references/recipes.md",
    "recipes/comfyui/pixel-art-xl-environment/1.0.0/pixelkiln.recipe.json",
    "recipes/comfyui/pixel-art-xl-environment/1.0.0/workflow-api.json",
    "SECURITY.md",
  ]) {
    if (!existsSync(path.join(installed, required))) {
      throw new Error(`published package is missing ${required}`)
    }
  }
  if (existsSync(path.join(installed, "src"))) {
    throw new Error("published package unexpectedly contains raw src/")
  }

  // Source maps, a CLI bundle that carried its own copy of the library, and
  // the research notes once made up over half of the package. Keep them out,
  // and keep the whole install under a budget so a new heavy file is a
  // decision, not an accident.
  const shipped = []
  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const resolved = path.join(directory, entry.name)
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules") walk(resolved)
      } else {
        shipped.push({ file: path.relative(installed, resolved).split(path.sep).join("/"), size: statSync(resolved).size })
      }
    }
  }
  walk(installed)
  const maps = shipped.filter(({ file }) => file.endsWith(".map"))
  if (maps.length > 0) {
    throw new Error(`published package contains source maps: ${maps.map(({ file }) => file).join(", ")}`)
  }
  const research = shipped.filter(({ file }) => /^docs\/RESEARCH_[^/]*\.md$/.test(file))
  if (research.length > 0) {
    throw new Error(`published package contains research notes: ${research.map(({ file }) => file).join(", ")}`)
  }
  const budget = 8 * 1024 * 1024
  const unpacked = shipped.reduce((sum, { size }) => sum + size, 0)
  if (unpacked > budget) {
    const largest = [...shipped].sort((a, b) => b.size - a.size).slice(0, 5)
    throw new Error(
      `published package is ${(unpacked / 1024 / 1024).toFixed(1)} MB unpacked, over its ${budget / 1024 / 1024} MB budget; ` +
        `largest: ${largest.map(({ file, size }) => `${file} (${(size / 1024).toFixed(0)} KB)`).join(", ")}`,
    )
  }

  const installedManifest = JSON.parse(readFileSync(path.join(installed, "package.json"), "utf8"))
  if (installedManifest.bin?.pixelkiln !== "bin/pixelkiln.js") {
    throw new Error(
      `published package has an invalid pixelkiln bin mapping: ${String(installedManifest.bin?.pixelkiln)}`,
    )
  }

  run(process.execPath, [
    "--input-type=module",
    "--eval",
    "const m = await import('pixelkiln'); if (typeof m.buildPlan !== 'function' || typeof m.verifyArtifactBundle !== 'function' || typeof m.verifyRecipe !== 'function' || typeof m.checkQualityBaseline !== 'function' || typeof m.shouldPersistSourceUrl !== 'function' || typeof m.RetroDiffusionClient !== 'function' || typeof m.ScenarioClient !== 'function' || typeof m.ComfyUIClient !== 'function') process.exit(1); const html = m.renderGallery({ project: { name: 'smoke' }, items: [], totals: { entries: 0 } }); if (!html.includes('function renderJobs') || !html.includes('--checker:')) process.exit(2)",
  ], consumer)
  run(process.execPath, [
    "--input-type=commonjs",
    "--eval",
    "const m = require('pixelkiln'); if (typeof m.buildPlan !== 'function' || typeof m.verifyArtifactBundle !== 'function' || typeof m.verifyRecipe !== 'function' || typeof m.checkQualityBaseline !== 'function' || typeof m.shouldPersistSourceUrl !== 'function' || typeof m.RetroDiffusionClient !== 'function' || typeof m.ScenarioClient !== 'function' || typeof m.ComfyUIClient !== 'function') process.exit(1); const html = m.renderGallery({ project: { name: 'smoke' }, items: [], totals: { entries: 0 } }); if (!html.includes('function renderJobs') || !html.includes('--checker:')) process.exit(2)",
  ], consumer)

  // The full declarations ship once, as index.d.cts; index.d.ts re-exports
  // them. Check that both conditions still resolve to real types (not `any`)
  // under each module resolution a consumer is likely to use.
  const typeCheck = [
    "type IsAny<T> = 0 extends 1 & T ? true : false",
    "export const notAny: [IsAny<typeof buildPlan>, IsAny<Manifest>] = [false, false]",
  ]
  writeFileSync(path.join(consumer, "import.mts"), [`import { buildPlan, type Manifest } from "pixelkiln"`, ...typeCheck].join("\n"))
  writeFileSync(path.join(consumer, "require.cts"), [
    `import pixelkiln = require("pixelkiln")`,
    "const buildPlan = pixelkiln.buildPlan",
    "type Manifest = pixelkiln.Manifest",
    ...typeCheck,
  ].join("\n"))
  writeFileSync(path.join(consumer, "bundler.ts"), [`import { buildPlan, type Manifest } from "pixelkiln"`, ...typeCheck].join("\n"))
  const tsc = path.join(root, "node_modules", "typescript", "bin", "tsc")
  for (const [mode, files] of [
    ["node16", ["import.mts", "require.cts"]],
    ["nodenext", ["import.mts", "require.cts"]],
    ["bundler", ["bundler.ts"]],
  ]) {
    writeFileSync(path.join(consumer, "tsconfig.json"), JSON.stringify({
      compilerOptions: {
        module: mode === "bundler" ? "esnext" : mode,
        moduleResolution: mode,
        strict: true,
        noEmit: true,
        skipLibCheck: false,
        typeRoots: [path.join(root, "node_modules", "@types")],
        types: ["node"],
      },
      files,
    }))
    try {
      run(process.execPath, [tsc, "-p", "tsconfig.json"], consumer)
    } catch (error) {
      throw new Error(`published types do not check under moduleResolution ${mode}:\n${error.stdout ?? error}`)
    }
  }

  const cli = path.join(
    consumer,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "pixelkiln.cmd" : "pixelkiln",
  )
  if (!existsSync(cli)) throw new Error("package install did not create the pixelkiln CLI shim")
  const version = run(cli, ["--version"], consumer).trim()
  if (!/^pixelkiln \d+\.\d+\.\d+/.test(version)) {
    throw new Error(`installed CLI returned an unexpected version: ${version}`)
  }
  const recipes = run(cli, ["recipe", "list", "--json"], consumer)
  if (!recipes.includes("comfyui/pixel-art-xl-environment@1.0.0")) {
    throw new Error("installed CLI did not expose the bundled ComfyUI recipe")
  }

  console.log(`package smoke passed: ESM, CommonJS, types, CLI (${version})`)
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
