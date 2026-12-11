import { isHeldItem } from "../attach.ts"
import { existsSync, readFileSync } from "node:fs"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import type { OutputSource, Provider } from "../provider.ts"
import { sha256, sha256File } from "../hash.ts"
import { saveLock, upsert } from "../lock.ts"
import {
  expectedOutputPath,
  currentEntryOutputPath,
  currentOutputPath,
  normalizeLockOutputPaths,
  portableOutputPath,
  resolveOutputPath,
} from "../outputs.ts"
import { lockKey, type Lock, type LockEntry, type LockOutput, type ResolvedSpec } from "../types.ts"
import {
  cacheFileName,
  detectMediaType,
  MediaType,
  validateMedia,
  type MediaType as MediaKind,
} from "../media.ts"
import { shouldPersistSourceUrl } from "../source-url.ts"
import { pngSize } from "./init.ts"
import { applyPostprocess, CLEAN_DAMAGE_SHARE, postprocessCurrent, postprocessFor } from "./postprocess.ts"

export interface FetchResult {
  downloaded: number
  skipped: number
  failed: number
  /** `refresh` only: outputs re-downloaded and found byte-identical upstream. */
  unchanged?: number
}

/**
 * Downloads every selected object to its manifest-defined path and records the
 * file hash. The hash is what lets `plan` tell "untouched" from "edited by
 * hand" on later runs, so a manual retouch is never silently clobbered. The
 * same hash keys a local content cache, allowing `restore` to outlive a
 * provider's temporary storage URL.
 */
export async function fetchAssets(
  provider: Provider,
  specs: ResolvedSpec[],
  lock: Lock,
  lockPath: string,
  opts: {
    onProgress?: (msg: string) => void
    concurrency?: number
    repair?: boolean
    /** Replace an existing untracked or modified destination. Explicit ownership override. */
    force?: boolean
    /**
     * Re-download `downloaded` outputs from their durable provider reference
     * and replace the local file when the upstream bytes changed, an object
     * edited in the provider's own editor, say. Unchanged objects are left
     * alone; a locally modified file is still refused without `force`.
     */
    refresh?: boolean
    /** Content-addressed media cache. Defaults beside the lockfile; false disables it. */
    cacheDir?: string | false
  } = {},
): Promise<FetchResult> {
  const log = opts.onProgress ?? (() => {})
  const result: FetchResult = { downloaded: 0, skipped: 0, failed: 0, ...(opts.refresh ? { unchanged: 0 } : {}) }
  const specByKey = new Map(specs.map((s) => [lockKey(s.styleId, s.assetId), s]))
  normalizeLockOutputPaths(lock, specs)
  const cacheDir =
    opts.cacheDir === false
      ? null
      : path.resolve(opts.cacheDir ?? path.join(path.dirname(lockPath), ".pixelkiln", "cache"))

  // A run that died between recording a replacement in the lock and renaming
  // its temp file into place is finished first, so the ownership checks
  // below see the bytes the lock records instead of a "modified" file.
  for (const [key, entry] of Object.entries(lock.entries)) {
    const spec = specByKey.get(key)
    if (entry.provider !== provider.id || !spec) continue
    if (spec.mirror || spec.derive || spec.external || isHeldItem(spec)) continue
    for (const write of await interruptedOutputWrites(entry, spec)) {
      try {
        if (write.action === "rename") {
          await rename(write.tmp, write.file)
          log(`  resumed ${path.relative(process.cwd(), write.file)} (interrupted write finished)`)
        } else {
          await rm(write.tmp, { force: true })
        }
      } catch (err) {
        // Left as it was; the entry's own ownership checks still apply.
        log(`  warning: could not finish the interrupted write of ${path.relative(process.cwd(), write.file)}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
  }

  // Downloads are independent and IO-bound, so they run concurrently. The
  // lockfile is still written after each one, keeping an interrupted run
  // recoverable.
  const pending = Object.entries(lock.entries).filter(([key, e]) => {
    if (e.provider !== provider.id || !specByKey.has(key)) return false
    // A mirror has nothing upstream; a missing or drifted one is flipped
    // again by the next gen, which the plan says.
    if (specByKey.get(key)?.mirror) return false
    // A derived or external asset has no provider object to download.
    if (specByKey.get(key)?.derive || specByKey.get(key)?.external) return false
    // A held item is placed locally from files on disk; gen makes it again.
    if (specByKey.get(key) && isHeldItem(specByKey.get(key)!)) return false
    if (e.status === "selected" || e.status === "download-failed") return true
    if (e.status !== "downloaded") return false
    if (opts.refresh) return e.outputs.length > 0 && Boolean(e.sourceUrls?.length || e.sourceUrl)
    const spec = specByKey.get(key)
    // The manifest asks for different post-processing than the files got.
    // Re-applying it needs no provider, only the raw bytes, and replaces a
    // file PixelKiln wrote; a hand-changed one is left for --force.
    if (spec && e.specHash === spec.specHash && e.outputs.length && !postprocessCurrent(e, spec)) {
      return Boolean(opts.force) || e.outputs.every((output) => {
        const file = resolveOutputPath(output.path, spec.root)
        if (!existsSync(file)) return false
        const current = sha256(readFileSync(file))
        // A file still holding the outgoing bytes of an interrupted
        // re-application is PixelKiln's to replace, as in a repair.
        return current === output.sha256 || (e.supersededOutputs ?? []).some((old) => old.sha256 === current)
      })
    }
    if (!opts.repair) return false
    if (e.outputs.length === 0 || !spec) return true
    return e.outputs.some((output) => {
      const file = resolveOutputPath(output.path, spec.root)
      if (!existsSync(file)) return true
      const current = sha256(readFileSync(file))
      if (current === output.sha256) return false
      // A file holding an outgoing generation's bytes (a revert in progress)
      // is PixelKiln's to replace; `restore --force` also puts the recorded
      // bytes back over a file that was changed after download.
      return Boolean(opts.force) || (e.supersededOutputs ?? []).some((old) => old.sha256 === current)
    })
  })
  const concurrency = Math.min(Math.max(1, opts.concurrency ?? 8), Math.max(1, pending.length))
  let cursor = 0

  async function worker(): Promise<void> {
    for (;;) {
      const next = pending[cursor++]
      if (!next) return
      const [key, entry] = next

      const spec = specByKey.get(key)
      if (!spec) {
        // In the lockfile but no longer in the manifest; the asset was removed.
        log(`  skip    ${key} (not in current manifest)`)
        result.skipped++
        continue
      }
      if (entry.specHash !== spec.specHash) {
        log(`  skip    ${key} (source belongs to a stale spec)`)
        result.skipped++
        continue
      }
      const recordedSources: OutputSource[] = entry.sourceUrls?.length
        ? entry.sourceUrls
        : entry.sourceUrl
          ? [{ url: entry.sourceUrl }]
          // A layer's frames are cut locally, so it has no URL to keep. Re-applying
          // its post-processing starts from the cached raw bytes, like a repair.
          : (opts.repair || (entry.status === "downloaded" && !postprocessCurrent(entry, spec))) && entry.outputs.length
            ? entry.outputs.map((o) => ({ url: "", role: o.role, mediaType: o.mediaType }))
          : []
      let sources = recordedSources
      // A refresh asks for the object's current URLs when the provider's
      // rotate; the recorded ones may name bytes a cache still holds.
      let rotated = false
      if (opts.refresh && entry.status === "downloaded" && entry.objectId && provider.refreshSources) {
        let current: OutputSource[] | null | undefined
        try {
          current = await provider.refreshSources(entry.objectId, {
            generator: entry.generator,
            metadata: entry.providerMetadata?.[provider.id],
            sources: recordedSources,
          })
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          upsert(lock, key, { status: "download-failed", error: `download failed: ${message}` })
          result.failed++
          log(`  FAILED  ${key}: ${message}`)
          await saveLock(lockPath, lock)
          continue
        }
        if (current === null) {
          upsert(lock, key, { status: "download-failed", error: `download failed: ${entry.objectId} no longer exists upstream` })
          result.failed++
          log(`  FAILED  ${key}: ${entry.objectId} no longer exists upstream`)
          await saveLock(lockPath, lock)
          continue
        }
        if (current) {
          sources = current.map((source) => ({
            ...source,
            mediaType: source.mediaType ?? recordedSources.find((r) => r.role === source.role)?.mediaType,
          }))
          rotated = sources.length !== recordedSources.length
            || sources.some((source, index) => source.url !== recordedSources[index]?.url || source.role !== recordedSources[index]?.role)
        }
      }
      if (!sources.length) {
        upsert(lock, key, {
          status: "download-failed",
          error: "no persisted source URL to download; poll the job again if it still exists upstream",
        })
        result.failed++
        continue
      }

      const outputs: LockOutput[] = []
      // The size the first PNG was written at. A PixelLab character can be
      // drawn larger than planned (a head, hair, or back item grows its
      // canvas), and the entry records the files as they are.
      let drawnSize: { width: number; height: number } | null = null
      let wrote = false
      const wanted = postprocessFor(spec)
      const reapply = entry.status === "downloaded" && !postprocessCurrent(entry, spec)
      try {
        // A loop that asks to be cleaned is judged against its parent's
        // rotations as they are on disk now.
        const reference: Buffer[] = []
        if (wanted?.despeckle) {
          const parentSpec = spec.character?.parentSpec
          const parentEntry = parentSpec ? lock.entries[lockKey(parentSpec.styleId, parentSpec.assetId)] : undefined
          if (!parentSpec || !parentEntry?.outputs.length) {
            throw new Error(`cannot clean ${key}: ${wanted.despeckle.of} has no downloaded rotations to judge against`)
          }
          for (let index = 0; index < parentEntry.outputs.length; index++) {
            const file = currentEntryOutputPath(parentEntry, parentSpec, index)
            if (!existsSync(file)) throw new Error(`cannot clean ${key}: ${wanted.despeckle.of}'s rotation is missing on disk: ${file}`)
            reference.push(await readFile(file))
          }
        }
        for (let index = 0; index < sources.length; index++) {
          const source = sources[index]!
          const recorded = entry.outputs.find((o) =>
            source.role ? o.role === source.role : !o.role && sources.length === 1,
          )
          const target = recorded
            ? resolveOutputPath(recorded.path, spec.root)
            : expectedOutputPath(spec, source.role, index, sources.length, source.mediaType)
          const expectedMediaType = source.mediaType ?? recorded?.mediaType ?? MediaType.PNG
          // The provider's bytes before post-processing; what a refresh
          // compares against and what a re-application starts from.
          const recordedRaw = recorded?.raw ?? recorded?.sha256

          // A refresh asks the provider first: only a changed object touches
          // disk, and the ownership rules below still apply to that write.
          let fresh: Buffer | null = null
          if (opts.refresh) {
            if (!source.url) throw new Error(`no durable source URL to refresh ${source.role ?? "asset"} from`)
            fresh = await provider.download(source.url)
            if (recorded && sha256(fresh) === recordedRaw && !reapply) {
              log(`  current ${path.relative(process.cwd(), target)}`)
              outputs.push({ ...recorded, path: portableOutputPath(target, spec.root) })
              continue
            }
          }

          // Raw bytes on hand without asking the provider: the file itself
          // when it holds the provider's bytes, or the cache.
          let raw: Buffer | null = null
          // Bytes already post-processed the way the record says, so they
          // are written as they are.
          let final: Buffer | null = null

          if (existsSync(target)) {
            const currentHash = await sha256File(target)
            if (recorded && currentHash === recorded.sha256) {
              if (!fresh && !reapply) {
                if (cacheDir) {
                  await cacheMedia(
                    cacheDir,
                    await readFile(target),
                    recorded.mediaType ?? MediaType.PNG,
                    recorded.sha256,
                  )
                }
                outputs.push({ ...recorded, path: portableOutputPath(target, spec.root) })
                continue
              }
              if (reapply && !fresh) {
                if (!recorded.raw) raw = await readFile(target)
                log(`  reapply ${path.relative(process.cwd(), target)}`)
              } else {
                // The local file is exactly what PixelKiln wrote; the object
                // changed upstream, so replacing it takes nothing from anyone.
                log(`  changed ${path.relative(process.cwd(), target)} (upstream)`)
              }
            } else {
              const superseded = (entry.supersededOutputs ?? []).find((output, oldIndex, all) =>
                currentOutputPath(output, spec, oldIndex, all.length) === target,
              )
              const outgoing = Boolean(superseded && currentHash === superseded.sha256)
              if (!opts.force) {
                if (outgoing) {
                  // A stale spec was intentionally regenerated, or an older
                  // generation is being brought back. The bytes on disk are
                  // still exactly the ones PixelKiln wrote, so replacing them
                  // does not take ownership of a manual edit.
                } else if (recorded || superseded) {
                  throw new Error(
                    `refusing to overwrite modified output ${target}; pass --force to replace it`,
                  )
                } else {
                  throw new Error(
                    `refusing to overwrite untracked output ${target}; pass --force to replace it`,
                  )
                }
              }
              if (outgoing && cacheDir) {
                // This file holds the generation `historyAfterReplacing` just
                // retired into `history`. Cache its bytes before they are
                // overwritten below, or a later restore has nothing to show a
                // thumbnail for and must re-download from upstream.
                try {
                  const oldBytes = await readFile(target)
                  const oldMediaType = detectMediaType(oldBytes)
                  if (oldMediaType) await cacheMedia(cacheDir, oldBytes, oldMediaType, currentHash)
                } catch {
                  // Best-effort: failing to cache the outgoing bytes must not
                  // block the write already in progress.
                }
              }
              log(
                `  replace ${path.relative(process.cwd(), target)}` +
                  (opts.force ? " (--force)" : " (previous tracked generation)"),
              )
            }
          }

          if (fresh) {
            raw = fresh
          } else if (!raw && recorded && cacheDir) {
            // The recorded output is the finished article; the raw bytes are
            // the way back to it when the manifest now asks for something else.
            if (!reapply) final = await readCachedMedia(cacheDir, recorded.sha256, expectedMediaType)
            if (!final && recordedRaw) raw = await readCachedMedia(cacheDir, recordedRaw, expectedMediaType)
            if (final || raw) log(`  cached  ${path.relative(process.cwd(), target)}`)
          }
          if (!final && !raw) {
            if (!source.url) {
              throw new Error(`no source URL or cached bytes remain for ${source.role ?? "asset"}`)
            }
            // A candidate applied from the local candidate cache names its
            // file directly; not every provider's download reads file://.
            const localFile = source.url.startsWith("file://") ? source.url.slice("file://".length) : null
            raw = localFile && existsSync(localFile)
              ? await readFile(localFile)
              : await provider.download(source.url)
          }

          let mediaType: MediaKind
          const bytes = final ?? raw!
          try {
            mediaType = validateMedia(bytes, expectedMediaType)
          } catch (err) {
            const label = expectedMediaType === MediaType.GIF ? "GIF" : "PNG"
            const mismatch = detectMediaType(bytes) !== expectedMediaType
            throw new Error(
              `response for ${source.role ?? "asset"} was not ${mismatch ? "a" : "a valid"} ${label}` +
                (mismatch ? ` (${bytes.length} bytes)` : `: ${err instanceof Error ? err.message : String(err)}`),
            )
          }
          // Finished bytes from the cache keep the raw hash they were made from.
          let rawHash: string | undefined = final ? recorded?.raw : undefined
          let buf = bytes
          if (!final) {
            // The provider's bytes are cached under their own hash so the
            // post-processing can be undone or redone later without a download.
            if (cacheDir) await cacheMedia(cacheDir, raw!, mediaType)
            const processed = applyPostprocess(raw!, mediaType, wanted, reference, source.role)
            buf = processed.bytes
            if (processed.changed) rawHash = sha256(raw!)
            if (processed.moved?.clipped) log(`  moved   ${path.relative(process.cwd(), target)}: ${processed.moved.clipped} pixels fell off the canvas; raise layer.padding to keep them`)
            if (processed.removed) log(`  cleaned ${path.relative(process.cwd(), target)} (${processed.removed} ghost pixels)`)
            if (processed.removed && processed.opaque && processed.removed > processed.opaque * CLEAN_DAMAGE_SHARE) {
              log(`  warning: cleaning took ${processed.removed} of ${processed.opaque} opaque pixels (${(100 * processed.removed / processed.opaque).toFixed(1)}%) from ${path.relative(process.cwd(), target)}; check the frame for holes, and set clean: false then fetch to restore the provider's bytes`)
            }
            if (processed.snapped) log(`  snapped ${path.relative(process.cwd(), target)} to ${wanted!.palette!.colors.length} colours`)
          }
          if (cacheDir) await cacheMedia(cacheDir, buf, mediaType)
          await mkdir(path.dirname(target), { recursive: true })
          const tmp = `${target}.pixelkiln.tmp`
          let renamed = false
          try {
            await writeFile(tmp, buf)
            outputs.push({
              path: portableOutputPath(target, spec.root),
              sha256: sha256(buf),
              ...(source.role ? { role: source.role } : {}),
              mediaType,
              ...(rawHash ? { raw: rawHash } : {}),
            })
            if (!drawnSize && mediaType === MediaType.PNG) drawnSize = pngSize(buf)
            // Record the intended rename before performing it. If the process
            // dies in either half of this two-step commit, the next run finds
            // the temp file holding exactly the recorded bytes and finishes the
            // rename (interruptedOutputWrites); a first download with no temp
            // file left is simply downloaded again. Replacing a file that was
            // already downloaded (re-applied post-processing, --refresh) also
            // records the outgoing outputs as superseded, so the old bytes
            // still on disk read as PixelKiln's own and not as a hand edit.
            upsert(lock, key, {
              outputs: mergeOutputs(entry.outputs, outputs),
              ...(entry.status === "downloaded" && !entry.supersededOutputs?.length && entry.outputs.length
                ? { supersededOutputs: entry.outputs }
                : {}),
            })
            await saveLock(lockPath, lock)
            await rename(tmp, target)
            renamed = true
          } finally {
            // Any other failure leaves no stray temp file behind. A crash
            // cannot reach this, which is what the roll-forward is for.
            if (!renamed) await rm(tmp, { force: true })
          }
          wrote = true
          log(`  wrote   ${path.relative(process.cwd(), target)}`)
        }
        if (opts.refresh && !wrote && !entry.supersededOutputs?.length) {
          // Every object is still what the record says; there is nothing to
          // write and no reason to touch the entry's download time. New URLs
          // for the same bytes are still worth keeping.
          if (rotated) {
            const persistent = sources.filter((source) => shouldPersistSourceUrl(source.url))
            upsert(lock, key, { sourceUrl: persistent[0]?.url ?? null, sourceUrls: persistent })
          }
          result.unchanged = (result.unchanged ?? 0) + 1
          continue
        }
        // A generation with fewer members than the one it replaced (a loop
        // drawn again at 8 frames instead of 9) leaves the old high-numbered
        // files beside the new ones, and anything that globs the directory
        // picks them up. Those still holding the bytes PixelKiln wrote are
        // removed (their bytes go to the cache first, so a restore can show
        // them); one changed by hand is left and named.
        const written = new Set(outputs.map((output) => resolveOutputPath(output.path, spec.root)))
        const retired = entry.supersededOutputs ?? []
        for (const [oldIndex, old] of retired.entries()) {
          const file = currentOutputPath(old, spec, oldIndex, retired.length)
          if (written.has(file) || !existsSync(file)) continue
          const current = await sha256File(file)
          if (current !== old.sha256) {
            log(`  left    ${path.relative(process.cwd(), file)}: from the previous generation, changed since; delete it if it is not wanted`)
            continue
          }
          if (cacheDir) {
            const bytes = await readFile(file)
            const kind = detectMediaType(bytes)
            if (kind) await cacheMedia(cacheDir, bytes, kind, current)
          }
          await rm(file)
          log(`  removed ${path.relative(process.cwd(), file)} (previous generation had more outputs)`)
        }
        const persistentSources = sources.filter((source) => shouldPersistSourceUrl(source.url))
        upsert(lock, key, {
          status: "downloaded",
          provider: provider.id,
          outputs,
          // A finished lock may be committed. Inline bytes, machine-local
          // paths, and credential-bearing signed URLs are useful while a
          // download is retryable but must not survive successful ingestion.
          sourceUrl: persistentSources[0]?.url ?? null,
          sourceUrls: persistentSources,
          downloadedAt: new Date().toISOString(),
          error: null,
          supersededOutputs: [],
          postprocess: wanted,
          ...(spec.generator === "character" && drawnSize ? drawnSize : {}),
        })
        result.downloaded++
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        upsert(lock, key, {
          status: "download-failed",
          outputs: mergeOutputs(entry.outputs, outputs),
          error: `download failed: ${message}`,
        })
        result.failed++
        log(`  FAILED  ${key}: ${message}`)
      }
      await saveLock(lockPath, lock)
    }
  }

  await Promise.all(Array.from({ length: concurrency }, worker))
  await saveLock(lockPath, lock)
  return result
}

export interface InterruptedOutputWrite {
  /** The recorded destination. */
  file: string
  /** `<file>.pixelkiln.tmp`, holding exactly the bytes the lock records for it. */
  tmp: string
  /**
   * `rename`: the destination is missing or still holds bytes PixelKiln owned
   * (a recorded superseded output), so the write can be finished. `discard`:
   * the destination already holds the recorded bytes and the temp file is a
   * redundant copy.
   */
  action: "rename" | "discard"
}

/**
 * Writes `fetchAssets` recorded in the lock but did not rename into place
 * before the process died. Only a temp file whose hash is the recorded one
 * counts, and only over a destination that is missing or holds a superseded
 * output's bytes; a destination changed by hand is never listed, so finishing
 * these never takes ownership of a manual edit. Read-only.
 */
export async function interruptedOutputWrites(
  entry: LockEntry,
  spec: ResolvedSpec,
): Promise<InterruptedOutputWrite[]> {
  const writes: InterruptedOutputWrite[] = []
  const superseded = entry.supersededOutputs ?? []
  for (let index = 0; index < entry.outputs.length; index++) {
    const output = entry.outputs[index]!
    const file = currentEntryOutputPath(entry, spec, index)
    const tmp = `${file}.pixelkiln.tmp`
    if (!existsSync(tmp) || (await sha256File(tmp)) !== output.sha256) continue
    if (!existsSync(file)) {
      writes.push({ file, tmp, action: "rename" })
      continue
    }
    const current = await sha256File(file)
    if (current === output.sha256) {
      writes.push({ file, tmp, action: "discard" })
    } else if (superseded.some((old, oldIndex) =>
      old.sha256 === current && currentOutputPath(old, spec, oldIndex, superseded.length) === file,
    )) {
      writes.push({ file, tmp, action: "rename" })
    }
  }
  return writes
}

export async function readCachedMedia(
  cacheDir: string,
  hash: string,
  mediaType: MediaKind,
): Promise<Buffer | null> {
  const file = path.join(cacheDir, cacheFileName(hash, mediaType))
  if (!existsSync(file)) return null
  try {
    const buf = await readFile(file)
    if (sha256(buf) !== hash) return null
    validateMedia(buf, mediaType)
    return buf
  } catch {
    return null
  }
}

export async function cacheMedia(
  cacheDir: string,
  buf: Buffer,
  mediaType: MediaKind,
  knownHash?: string,
): Promise<void> {
  const hash = knownHash ?? sha256(buf)
  validateMedia(buf, mediaType)
  const file = path.join(cacheDir, cacheFileName(hash, mediaType))
  if (await readCachedMedia(cacheDir, hash, mediaType)) return
  await mkdir(cacheDir, { recursive: true })
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  await writeFile(tmp, buf)
  try {
    await rename(tmp, file)
  } catch (err) {
    // Two workers can discover the same content concurrently. If the other
    // one won the rename race, the cache is already complete.
    if (!existsSync(file)) throw err
  } finally {
    await rm(tmp, { force: true })
  }
}

function mergeOutputs(previous: LockOutput[], current: LockOutput[]): LockOutput[] {
  const merged = new Map<string, LockOutput>()
  for (const output of [...previous, ...current]) {
    merged.set(output.role ? `role:${output.role}` : `path:${output.path}`, output)
  }
  return [...merged.values()]
}

/**
 * Applies the manifest's tags to each generated object upstream. Tagging is
 * free and synchronous, and it makes the account itself queryable, the thing
 * that was missing when 350 objects accumulated with no way to tell which 65
 * were the keepers.
 */
export async function pushTags(
  provider: Provider,
  specs: ResolvedSpec[],
  lock: Lock,
  opts: { onProgress?: (msg: string) => void } = {},
): Promise<number> {
  const log = opts.onProgress ?? (() => {})
  const specByKey = new Map(specs.map((s) => [lockKey(s.styleId, s.assetId), s]))
  let tagged = 0

  for (const [key, entry] of Object.entries(lock.entries)) {
    const spec = specByKey.get(key)
    if (!spec || entry.provider !== provider.id || !entry.objectId) continue
    // pixflux results are local files with a synthetic id, and an effect is
    // a My effects id; neither is an account object, so tagging would 404.
    if (entry.generator === "pixflux" || entry.generator === "vfx") continue
    if (!provider.setTags) return tagged // capability absent; nothing to do
    try {
      await provider.setTags(entry.objectId, spec.tags, entry.generator)
      tagged++
    } catch (err) {
      log(`  tag failed ${key}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return tagged
}
