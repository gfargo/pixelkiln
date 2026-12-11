import { randomUUID } from "node:crypto"
import { mkdir, rename, rm, rmdir, stat } from "node:fs/promises"

const FILE_LOCK_TIMEOUT_MS = 10_000
/** A writer holds the lock for one read-merge-rename; anything older died. */
export const STALE_FILE_LOCK_MS = 2 * 60 * 1000

/**
 * Take an advisory `<file>.lock` directory lock, waiting up to ten seconds.
 *
 * A lock older than STALE_FILE_LOCK_MS belongs to a writer that died. Two
 * waiters can both judge the same lock stale, and with stat → rmdir → mkdir
 * the slower one would remove the lock the faster one had just re-created,
 * leaving both believing they hold it. Instead the stale directory is first
 * renamed to a name unique to this waiter: rename is atomic, so only one
 * waiter can move a given directory. The mover then checks that what it moved
 * is the directory it judged stale (same inode and modification time) before
 * removing it; if another waiter had already replaced it with a live lock, that
 * lock is put back untouched.
 *
 * Internal: not part of the package's public API.
 */
export async function acquireFileLock(file: string): Promise<() => Promise<void>> {
  const lockDir = `${file}.lock`
  const deadline = Date.now() + FILE_LOCK_TIMEOUT_MS
  for (;;) {
    try {
      await mkdir(lockDir)
      return async () => {
        await rmdir(lockDir).catch(() => {})
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code !== "EEXIST") throw err
      if (await removeIfStale(lockDir)) continue
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for lockfile writer ${lockDir}`)
      }
      await new Promise((resolve) => setTimeout(resolve, 25 + Math.floor(Math.random() * 25)))
    }
  }
}

/** True when the caller should retry at once: the lock is gone or was removed. */
async function removeIfStale(lockDir: string): Promise<boolean> {
  let observed
  try {
    observed = await stat(lockDir)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return true
    return false
  }
  if (Date.now() - observed.mtimeMs <= STALE_FILE_LOCK_MS) return false

  const moved = `${lockDir}.stale-${process.pid}-${randomUUID()}`
  try {
    await rename(lockDir, moved)
  } catch (err) {
    // Another waiter moved it first (ENOENT), or it cannot be moved; either
    // way it is not ours to remove.
    return (err as NodeJS.ErrnoException).code === "ENOENT"
  }
  let current
  try {
    current = await stat(moved)
  } catch {
    return true
  }
  if (current.ino === observed.ino && current.dev === observed.dev && current.mtimeMs === observed.mtimeMs) {
    await rm(moved, { recursive: true, force: true }).catch(() => {})
    return true
  }
  // Between the stat and the rename another waiter replaced the stale lock
  // with a live one. Put that one back where its holder will release it.
  try {
    await rename(moved, lockDir)
  } catch {
    // A third writer has taken the path in the meantime; the moved lock's
    // holder releases it with an rmdir that tolerates its absence.
    await rm(moved, { recursive: true, force: true }).catch(() => {})
  }
  return false
}
