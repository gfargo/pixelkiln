import { copyFileSync, mkdirSync, writeFileSync } from "node:fs"
import { defineConfig } from "tsup"
import { bundleGalleryClient } from "./src/gallery/client-bundle.ts"

/**
 * Two bundles. The ESM build takes the library and the CLI as entries of one
 * build with code splitting, so the CLI imports the library from a shared
 * chunk instead of carrying a second copy of it. The CommonJS build is the
 * library alone, for `require`.
 *
 * Chunks land in `dist/` beside the entries, so every module-relative URL
 * (`client/`, `../package.json`, `../recipes/`) resolves the same from a chunk
 * as from an entry. The gallery page reads its stylesheet and client script
 * from `client/` next to the module at runtime, so the stylesheet is copied
 * and the client script bundled beside them; `shims` gives the CJS build an
 * `import.meta.url` to resolve them from.
 *
 * No source maps: the bundles are unminified and keep a `// src/<file>.ts`
 * marker above each module, so stack traces stay readable without them, and
 * the maps were half of the published package.
 *
 * The declarations are written once, by the CommonJS build, as
 * `index.d.cts`. `require` needs them in a CommonJS-format file (TypeScript
 * under node16 refuses a `.d.cts` that re-exports an ESM `.d.ts`), while an
 * ESM `.d.ts` may re-export a CommonJS one, so `index.d.ts` is a one-line
 * re-export instead of a second 1.8 MB copy.
 */
export default defineConfig([
  {
    entry: { index: "src/index.ts", cli: "src/cli.ts" },
    format: ["esm"],
    splitting: true,
    clean: true,
    sourcemap: false,
    shims: true,
    onSuccess: async () => {
      mkdirSync("dist/client", { recursive: true })
      copyFileSync("src/gallery/client/gallery.css", "dist/client/gallery.css")
      writeFileSync("dist/client/gallery.js", bundleGalleryClient())
      writeFileSync("dist/index.d.ts", 'export * from "./index.cjs"\n')
    },
  },
  {
    entry: { index: "src/index.ts" },
    format: ["cjs"],
    dts: true,
    sourcemap: false,
    shims: true,
  },
])
