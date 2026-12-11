import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readdir, rm, utimes } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { acquireFileLock, STALE_FILE_LOCK_MS } from "../src/file-lock.ts"

/**
 * Reproduces two processes that both see the same stale lock: the second
 * waiter's stat of the stale directory is taken at once, but its result is
 * delivered only after the first waiter has removed the stale lock and
 * created its own.
 */
const race = vi.hoisted(() => ({
  lockDir: null as string | null,
  stats: 0,
  firstAcquired: null as null | Promise<void>,
  signalAcquired: null as null | (() => void),
}))
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>()
  const stat = (async (file: Parameters<typeof actual.stat>[0], ...rest: unknown[]) => {
    const result = await (actual.stat as (...args: unknown[]) => Promise<unknown>)(file, ...rest)
    if (race.lockDir && String(file) === race.lockDir) {
      race.stats++
      if (race.stats === 2) await race.firstAcquired
    }
    return result
  }) as typeof actual.stat
  const mkdirHooked = (async (file: Parameters<typeof actual.mkdir>[0], ...rest: unknown[]) => {
    const result = await (actual.mkdir as (...args: unknown[]) => Promise<unknown>)(file, ...rest)
    if (race.lockDir && String(file) === race.lockDir) race.signalAcquired?.()
    return result
  }) as typeof actual.mkdir
  return { ...actual, stat, mkdir: mkdirHooked, default: { ...actual, stat, mkdir: mkdirHooked } }
})

describe("advisory lockfile lock", () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "pixelkiln-file-lock-"))
  })
  afterEach(async () => {
    race.lockDir = null
    race.stats = 0
    await rm(dir, { recursive: true, force: true })
  })

  it("lets only one of two waiters that saw the same stale lock take it", async () => {
    const file = path.join(dir, "pixelkiln.lock.json")
    const lockDir = `${file}.lock`
    await mkdir(lockDir)
    const old = new Date(Date.now() - STALE_FILE_LOCK_MS - 60_000)
    await utimes(lockDir, old, old)

    race.lockDir = lockDir
    race.firstAcquired = new Promise<void>((resolve) => { race.signalAcquired = resolve })

    const holders = new Set<string>()
    const take = async (name: string) => {
      const release = await acquireFileLock(file)
      expect(holders.size).toBe(0)
      holders.add(name)
      return async () => {
        holders.delete(name)
        await release()
      }
    }
    const first = take("first")
    const second = take("second")

    // The first waiter holds the lock; the second, which judged the old lock
    // stale before it was replaced, must not remove the live one.
    const releaseFirst = await Promise.race([first, second])
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(holders.size).toBe(1)
    expect(existsSync(lockDir)).toBe(true)

    // Once the holder lets go, the waiter acquires in turn.
    await releaseFirst()
    const [a, b] = await Promise.all([first, second])
    expect(holders.size).toBe(1)
    await (a === releaseFirst ? b : a)()
    expect(holders.size).toBe(0)
    // No stale-lock leftovers beside the lockfile.
    expect((await readdir(dir)).filter((name) => name.includes(".lock"))).toEqual([])
  })
})
