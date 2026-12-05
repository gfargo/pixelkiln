import { existsSync } from "node:fs"
import { anchorGuides } from "./layer-anchor.ts"
import path from "node:path"
import { sha256File } from "../hash.ts"
import { currentEntryOutputPath } from "../outputs.ts"
import { lockKey, type Lock, type LockEntry, type ResolvedSpec } from "../types.ts"
import { inspectQualityProfile } from "./quality-profile.ts"

export interface RevisionReadiness {
  ready: boolean
  reason: string
}

/**
 * Prove that a revision points at the current bytes of a current parent, or
 * that a character state or animation has its parent character downloaded
 * and current.
 *
 * This runs during planning and again immediately before submission. The
 * second check closes the gap where a source or mask changes after a plan was
 * printed but before a paid provider request begins.
 */
export async function inspectRevisionReadiness(
  spec: ResolvedSpec,
  lock: Lock,
): Promise<RevisionReadiness | null> {
  if (spec.mirror) return inspectMirror(spec, lock, new Set())
  if (spec.derive) return inspectDerive(spec, lock, new Set())
  // An outfit's dependency is its source loop's whole frame set, checked
  // the way a mirror's is; `character.parentSpec` is also set (so the
  // family shares parentAssetId plumbing), but there is no single
  // south-facing file for inspectCharacterParent to look for.
  if (spec.character?.kind === "outfit") return inspectOutfit(spec, lock, new Set())
  if (spec.character?.kind === "layer") return inspectLayer(spec, lock, new Set())
  if (spec.character?.kind === "equipment" && spec.character.equipment?.item) return inspectEquipmentOnLoop(spec, lock, new Set())
  if (spec.character?.parentSpec) {
    const parent = await inspectCharacterParent(spec, lock, new Set())
    return parent.ready && spec.character.motionLeader ? inspectMotionLeader(spec, lock, new Set()) : parent
  }
  if (spec.character?.styleAnchor) return inspectStyleAnchor(spec, lock, new Set())
  if (spec.objectPro?.parentSpec) return inspectObjectProParent(spec, lock, new Set())
  if (spec.scene) return inspectScene(spec)
  if (spec.vfx?.sprite && "file" in spec.vfx.sprite) return inspectVfxSprite(spec)
  if (spec.terrainConnect) return inspectTerrainConnect(spec, lock, new Set())
  if (!spec.revision) return null
  return inspectRevision(spec, lock, new Set())
}

/**
 * A pro base drawn in another character's style needs that character
 * downloaded, current, untouched, and known to PixelLab; its south file is
 * what this base's identity hashed at resolve time.
 */
async function inspectStyleAnchor(spec: ResolvedSpec, lock: Lock, seen: Set<string>): Promise<RevisionReadiness> {
  const anchor = spec.character!.styleAnchor!
  const label = `style anchor ${spec.styleId}/${anchor.assetId}`
  const dependency = await inspectParent(anchor.spec, lock, seen)
  if (!dependency.ready) return { ready: false, reason: `${label} is not ready: ${dependency.reason}` }
  if (!anchor.sha256 || !existsSync(anchor.file)) return { ready: false, reason: `${label} has no generated south-facing file yet` }
  if ((await sha256File(anchor.file)) !== anchor.sha256) {
    return { ready: false, reason: `${label} changed after the manifest was resolved` }
  }
  if (!lock.entries[lockKey(anchor.spec.styleId, anchor.spec.assetId)]?.objectId) {
    return { ready: false, reason: `${label} has no PixelLab character id recorded` }
  }
  return { ready: true, reason: `${label} is current` }
}

/**
 * A connected terrain set is drawn from the other set's terrain as PixelLab
 * holds it, so that set must be downloaded, current, and untouched, with
 * its tileset id recorded; its terrain id is read through that at submit.
 */
async function inspectTerrainConnect(spec: ResolvedSpec, lock: Lock, seen: Set<string>): Promise<RevisionReadiness> {
  for (const link of [spec.terrainConnect!.lower, spec.terrainConnect!.upper]) {
    if (!link) continue
    const label = `connected set ${spec.styleId}/${link.assetId}`
    const dependency = await inspectParent(link.spec, lock, seen)
    if (!dependency.ready) return { ready: false, reason: `${label} is not ready: ${dependency.reason}` }
    if (!lock.entries[lockKey(link.spec.styleId, link.spec.assetId)]?.objectId) {
      return { ready: false, reason: `${label} has no PixelLab tileset id recorded` }
    }
  }
  return { ready: true, reason: "connected sets are current" }
}

/**
 * The animation group a downloaded loop was drawn into, and the name it holds
 * there, as the last poll (or an adoption) recorded them. Either is missing
 * for a loop from before groups were recorded, or one adopted without them.
 */
export function recordedAnimationGroup(
  entry: LockEntry | undefined,
): { animationGroupId: string | null; animationName: string | null } {
  const character = entry?.providerMetadata?.[entry.provider]?.character as
    | { animationGroupId?: unknown; animationName?: unknown }
    | undefined
  const text = (value: unknown) => typeof value === "string" && value ? value : null
  return { animationGroupId: text(character?.animationGroupId), animationName: text(character?.animationName) }
}

/**
 * What an item put on a loop is sent with: the loop's character and
 * animation group, and the item's id, from their lockfile entries. Null
 * when either is missing one.
 */
export function recordedEquipmentLink(
  loopEntry: LockEntry | undefined,
  itemEntry: LockEntry | undefined,
): { characterId: string; animationGroupId: string; itemId: string } | null {
  const loop = loopEntry?.providerMetadata?.[loopEntry.provider]?.character as { characterId?: unknown } | undefined
  const item = itemEntry?.providerMetadata?.[itemEntry.provider]?.character as { characterId?: unknown; itemId?: unknown } | undefined
  const { animationGroupId } = recordedAnimationGroup(loopEntry)
  const characterId = typeof loop?.characterId === "string" && loop.characterId ? loop.characterId : null
  const itemId = typeof item?.itemId === "string" && item.itemId ? item.itemId : null
  if (!characterId || !animationGroupId || !itemId) return null
  if (item?.characterId !== characterId) return null
  return { characterId, animationGroupId, itemId }
}

/**
 * An item put on a loop needs the loop and the item both downloaded and
 * current, and the ids PixelLab gave them recorded, on the same character.
 */
async function inspectEquipmentOnLoop(spec: ResolvedSpec, lock: Lock, seen: Set<string>): Promise<RevisionReadiness> {
  const character = spec.character!
  const item = character.equipment!.item!
  const loop = character.parentSpec!
  for (const [label, dependency] of [
    [`loop ${spec.styleId}/${loop.assetId}`, loop],
    [`item ${spec.styleId}/${item.assetId}`, item.spec],
  ] as const) {
    const inspection = await inspectParent(dependency, lock, seen)
    if (!inspection.ready) return { ready: false, reason: `${label} is not ready: ${inspection.reason}` }
  }
  const link = recordedEquipmentLink(
    lock.entries[lockKey(loop.styleId, loop.assetId)],
    lock.entries[lockKey(item.spec.styleId, item.assetId)],
  )
  if (!link) {
    return {
      ready: false,
      reason: `loop ${loop.assetId} and item ${item.assetId} have no PixelLab character, animation group, and item id ` +
        "recorded on the same character; generate them again",
    }
  }
  return { ready: true, reason: `loop ${loop.assetId} and item ${item.assetId} are current` }
}

/**
 * A sentence loop that shares another direction's motion is drawn into that
 * loop's animation group, so the leader must be downloaded, current, and
 * untouched. Its group id is read from the lockfile at submit; a leader
 * without one is not a blocker (this loop is then drawn on its own).
 */
async function inspectMotionLeader(spec: ResolvedSpec, lock: Lock, seen: Set<string>): Promise<RevisionReadiness> {
  const leader = spec.character!.motionLeader!
  const label = `motion leader ${spec.styleId}/${leader.assetId}`
  const dependency = await inspectParent(leader.spec, lock, seen)
  return dependency.ready
    ? { ready: true, reason: `${label} is current` }
    : { ready: false, reason: `${label} is not ready: ${dependency.reason}` }
}

/**
 * A map object drawn into a scene sends the scene (and a mask placement's
 * mask) as it was hashed at resolve time. The scene is often another
 * asset's output, so a missing file is "not yet", not an error.
 */
async function inspectScene(spec: ResolvedSpec): Promise<RevisionReadiness> {
  const scene = spec.scene!
  const files = [{ label: "scene image", file: scene.file, sha256: scene.sha256 }]
  if (scene.placement.type === "mask") files.push({ label: "scene mask", file: scene.placement.file, sha256: scene.placement.sha256 })
  for (const { label, file, sha256 } of files) {
    if (!sha256 || !existsSync(file)) return { ready: false, reason: `${label} does not exist yet: ${file}` }
    if ((await sha256File(file)) !== sha256) return { ready: false, reason: `${label} changed after the manifest was resolved` }
  }
  return { ready: true, reason: "scene is current" }
}

/**
 * An effect built around a local sprite sends that sprite as it was hashed
 * at resolve time. It is often another asset's output (a character's south
 * view), so a missing file is "not yet", not an error.
 */
async function inspectVfxSprite(spec: ResolvedSpec): Promise<RevisionReadiness> {
  const sprite = spec.vfx!.sprite as { file: string; sha256: string | null }
  if (!sprite.sha256 || !existsSync(sprite.file)) return { ready: false, reason: `vfx sprite does not exist yet: ${sprite.file}` }
  if ((await sha256File(sprite.file)) !== sprite.sha256) return { ready: false, reason: "vfx sprite changed after the manifest was resolved" }
  return { ready: true, reason: "vfx sprite is current" }
}

/**
 * A mirror is flipped from its source's downloaded files, so the source has
 * to be downloaded, current, and untouched. Its own parents (a loop's
 * character, a revision's source) are checked through it.
 */
async function inspectMirror(spec: ResolvedSpec, lock: Lock, seen: Set<string>): Promise<RevisionReadiness> {
  const source = spec.mirror!.sourceSpec
  const label = `mirror source ${spec.styleId}/${spec.mirror!.sourceAssetId}`
  const dependency = await inspectParent(source, lock, seen)
  return dependency.ready
    ? { ready: true, reason: `${label} is current` }
    : { ready: false, reason: `${label} is not ready: ${dependency.reason}` }
}

/**
 * A derived asset reads its source's downloaded image, so an asset source has
 * to be downloaded, current, and untouched, and a file source has to exist.
 */
async function inspectDerive(spec: ResolvedSpec, lock: Lock, seen: Set<string>): Promise<RevisionReadiness> {
  const source = spec.derive!.source
  if (source.kind === "file") {
    return existsSync(path.resolve(spec.root, source.file))
      ? { ready: true, reason: `source file ${source.file} exists` }
      : { ready: false, reason: `derive source file does not exist: ${source.file}` }
  }
  const label = `derive source ${spec.styleId}/${source.assetId}`
  const dependency = await inspectParent(source.spec, lock, seen)
  return dependency.ready
    ? { ready: true, reason: `${label} is current` }
    : { ready: false, reason: `${label} is not ready: ${dependency.reason}` }
}

/**
 * An outfit re-clothes its source loop's whole downloaded frame set (like a
 * mirror's dependency, not a single south-facing file) and needs its own
 * reference image current too.
 */
/**
 * A layer dresses every frame of every source, so each source's whole frame
 * set must be downloaded and current, and a mask or keyed sheet the author
 * supplied must be on disk and unchanged since the manifest was resolved.
 */
async function inspectLayer(spec: ResolvedSpec, lock: Lock, seen: Set<string>): Promise<RevisionReadiness> {
  const layer = spec.character!.layer!
  for (const source of layer.sources) {
    const dependency = await inspectParent(source.spec, lock, seen)
    if (!dependency.ready) {
      return { ready: false, reason: `layer source ${spec.styleId}/${source.assetId} is not ready: ${dependency.reason}` }
    }
  }
  if (layer.anchor) {
    const guides = anchorGuides(spec, lock)
    if (!guides.ok) return { ready: false, reason: guides.reason }
  }
  for (const [name, file] of [["mask", layer.mask], ["keyed sheet", layer.keyed]] as const) {
    if (!file) continue
    if (!existsSync(file.path)) return { ready: false, reason: `layer ${name} is missing: ${file.path}` }
    if ((await sha256File(file.path)) !== file.sha256) {
      return { ready: false, reason: `layer ${name} changed after the manifest was resolved` }
    }
  }
  if (layer.attach) {
    const files = [
      ...layer.attach.item.map((file) => [`item image (${file.direction})`, file] as const),
      ["anchors file", layer.attach.anchors] as const,
    ]
    for (const [name, file] of files) {
      if (!existsSync(file.path)) {
        return {
          ready: false,
          reason: name === "anchors file"
            ? `held item anchors file is missing: ${file.path}; write it with: pixelkiln anchors ${spec.assetId}`
            : `held item ${name} is missing: ${file.path}`,
        }
      }
      if ((await sha256File(file.path)) !== file.sha256) {
        return { ready: false, reason: `held item ${name} changed after the manifest was resolved` }
      }
    }
  }
  return { ready: true, reason: "layer sources are current" }
}

async function inspectOutfit(spec: ResolvedSpec, lock: Lock, seen: Set<string>): Promise<RevisionReadiness> {
  const character = spec.character!
  const outfit = character.outfit!
  const label = `outfit source ${spec.styleId}/${character.parentAssetId}`
  const dependency = await inspectParent(character.parentSpec!, lock, seen)
  if (!dependency.ready) return { ready: false, reason: `${label} is not ready: ${dependency.reason}` }
  if (!existsSync(outfit.reference.path)) {
    return { ready: false, reason: `outfit reference is missing: ${outfit.reference.path}` }
  }
  if ((await sha256File(outfit.reference.path)) !== outfit.reference.sha256) {
    return { ready: false, reason: "outfit reference changed after the manifest was resolved" }
  }
  return { ready: true, reason: `${label} is current` }
}

/**
 * A state or animation is drawn by PixelLab from the character it holds, so
 * the parent must be downloaded, current, and untouched; its south-facing
 * file is what the child's identity hashed at resolve time.
 */
async function inspectCharacterParent(
  spec: ResolvedSpec,
  lock: Lock,
  seen: Set<string>,
): Promise<RevisionReadiness> {
  const character = spec.character!
  const parentSpec = character.parentSpec!
  const label = `${character.kind} parent ${spec.styleId}/${character.parentAssetId}`
  const dependency = await inspectParent(parentSpec, lock, seen)
  if (!dependency.ready) return { ready: false, reason: `${label} is not ready: ${dependency.reason}` }
  if (!character.parentSha256 || !character.parentFile || !existsSync(character.parentFile)) {
    return { ready: false, reason: `${label} has no generated south-facing file yet` }
  }
  if ((await sha256File(character.parentFile)) !== character.parentSha256) {
    return { ready: false, reason: `${label} changed after the manifest was resolved` }
  }
  const parentEntry = lock.entries[lockKey(parentSpec.styleId, parentSpec.assetId)]
  if (!parentEntry?.objectId) {
    return { ready: false, reason: `${label} has no PixelLab character id recorded` }
  }
  return { ready: true, reason: `${label} is current` }
}

/** Same shape as `inspectCharacterParent`, for objectPro's own family. */
async function inspectObjectProParent(
  spec: ResolvedSpec,
  lock: Lock,
  seen: Set<string>,
): Promise<RevisionReadiness> {
  const object = spec.objectPro!
  const parentSpec = object.parentSpec!
  const label = `${object.kind} parent ${spec.styleId}/${object.parentAssetId}`
  const dependency = await inspectParent(parentSpec, lock, seen)
  if (!dependency.ready) return { ready: false, reason: `${label} is not ready: ${dependency.reason}` }
  if (!object.parentSha256 || !object.parentFile || !existsSync(object.parentFile)) {
    return { ready: false, reason: `${label} has no generated south-facing file yet` }
  }
  if ((await sha256File(object.parentFile)) !== object.parentSha256) {
    return { ready: false, reason: `${label} changed after the manifest was resolved` }
  }
  const parentEntry = lock.entries[lockKey(parentSpec.styleId, parentSpec.assetId)]
  if (!parentEntry?.objectId) {
    return { ready: false, reason: `${label} has no PixelLab object id recorded` }
  }
  return { ready: true, reason: `${label} is current` }
}

async function inspectRevision(
  spec: ResolvedSpec,
  lock: Lock,
  seen: Set<string>,
): Promise<RevisionReadiness> {
  const revision = spec.revision
  if (!revision) return { ready: true, reason: "asset has no revision inputs" }
  const dependency = await inspectParent(revision.sourceSpec, lock, seen)
  if (!dependency.ready) {
    return {
      ready: false,
      reason: `revision source ${revision.sourceStyleId ?? spec.styleId}/${revision.sourceAssetId} is not ready: ${dependency.reason}`,
    }
  }

  if (revision.sourceMembers) {
    const members = await inspectSourceMembers(spec, lock)
    if (!members.ready) return members
  } else {
    if (!revision.sourceSha256 || !existsSync(revision.sourceFile)) {
      return { ready: false, reason: `revision source is missing: ${revision.sourceFile}` }
    }
    if ((await sha256File(revision.sourceFile)) !== revision.sourceSha256) {
      return { ready: false, reason: "revision source changed after the manifest was resolved" }
    }
  }

  if (revision.maskFile) {
    if (!revision.maskSha256 || !existsSync(revision.maskFile)) {
      return { ready: false, reason: `revision mask is missing: ${revision.maskFile}` }
    }
    if ((await sha256File(revision.maskFile)) !== revision.maskSha256) {
      return { ready: false, reason: "revision mask changed after the manifest was resolved" }
    }
  }

  // A pinned ending frame is often another asset's generated output (the
  // chained-animation and interpolate-between-key-poses cases), so it can
  // be as not-yet-there as the source itself.
  if (revision.lastFrameFile) {
    if (!revision.lastFrameSha256 || !existsSync(revision.lastFrameFile)) {
      return { ready: false, reason: `revision last frame is missing: ${revision.lastFrameFile}` }
    }
    if ((await sha256File(revision.lastFrameFile)) !== revision.lastFrameSha256) {
      return { ready: false, reason: "revision last frame changed after the manifest was resolved" }
    }
  }

  return { ready: true, reason: "revision inputs are current" }
}

/**
 * A member-set source was found on disk by file name at resolve time; the
 * parent's own lock entry is the authority on which files make up the set
 * now. A leftover `-frame-11.png` from an older, longer generation, or a
 * set with a member missing, would otherwise be sent as if it belonged.
 */
async function inspectSourceMembers(spec: ResolvedSpec, lock: Lock): Promise<RevisionReadiness> {
  const revision = spec.revision!
  const members = revision.sourceMembers!
  for (const member of members) {
    if (!existsSync(member.file)) return { ready: false, reason: `revision source member is missing: ${member.file}` }
    if ((await sha256File(member.file)) !== member.sha256) {
      return { ready: false, reason: `revision source member changed after the manifest was resolved: ${member.file}` }
    }
  }
  const parent = revision.sourceSpec
  if (parent.source) return { ready: true, reason: "declared source set is present" }
  const entry = lock.entries[lockKey(parent.styleId, parent.assetId)]
  if (!entry) return { ready: false, reason: "revision source is not in the lockfile" }
  const recorded = entry.outputs.map((_, index) => path.resolve(currentEntryOutputPath(entry, parent, index))).sort()
  const found = members.map((member) => path.resolve(member.file)).sort()
  if (recorded.length !== found.length || recorded.some((file, index) => file !== found[index])) {
    return {
      ready: false,
      reason:
        `revision source ${parent.assetId} records ${recorded.length} output(s) but ${found.length} member file(s) ` +
        "were found beside it; remove files left over from an earlier generation, or re-fetch the parent",
    }
  }
  return { ready: true, reason: "revision source set is current" }
}

export async function requireRevisionReady(spec: ResolvedSpec, lock: Lock): Promise<void> {
  const inspection = await inspectRevisionReadiness(spec, lock)
  if (inspection && !inspection.ready) throw new Error(inspection.reason)
}

async function inspectParent(
  spec: ResolvedSpec,
  lock: Lock,
  seen: Set<string>,
): Promise<RevisionReadiness> {
  const key = lockKey(spec.styleId, spec.assetId)
  if (seen.has(key)) return { ready: false, reason: `revision dependency cycle at ${key}` }
  const nextSeen = new Set(seen)
  nextSeen.add(key)

  if (spec.mirror) {
    const inputs = await inspectMirror(spec, lock, nextSeen)
    if (!inputs.ready) return inputs
  }
  if (spec.revision) {
    const inputs = await inspectRevision(spec, lock, nextSeen)
    if (!inputs.ready) return inputs
  }
  if (spec.character?.kind === "outfit") {
    const inputs = await inspectOutfit(spec, lock, nextSeen)
    if (!inputs.ready) return inputs
  } else if (spec.character?.kind === "layer") {
    const inputs = await inspectLayer(spec, lock, nextSeen)
    if (!inputs.ready) return inputs
  } else if (spec.character?.kind === "equipment" && spec.character.equipment?.item) {
    const inputs = await inspectEquipmentOnLoop(spec, lock, nextSeen)
    if (!inputs.ready) return inputs
  } else if (spec.character?.parentSpec) {
    const inputs = await inspectCharacterParent(spec, lock, nextSeen)
    if (!inputs.ready) return inputs
  }
  if (spec.character?.motionLeader) {
    const inputs = await inspectMotionLeader(spec, lock, nextSeen)
    if (!inputs.ready) return inputs
  }
  if (spec.character?.styleAnchor) {
    const inputs = await inspectStyleAnchor(spec, lock, nextSeen)
    if (!inputs.ready) return inputs
  }
  if (spec.objectPro?.parentSpec) {
    const inputs = await inspectObjectProParent(spec, lock, nextSeen)
    if (!inputs.ready) return inputs
  }
  if (spec.terrainConnect) {
    const inputs = await inspectTerrainConnect(spec, lock, nextSeen)
    if (!inputs.ready) return inputs
  }

  if (spec.quality) {
    const quality = await inspectQualityProfile(spec, lock)
    return quality?.state === "approved"
      ? { ready: true, reason: "approved quality output is current" }
      : {
          ready: false,
          reason: `quality output is ${quality?.state ?? "missing"}` +
            (quality?.reason ? ` (${quality.reason})` : ""),
        }
  }

  if (spec.source) {
    const source = path.resolve(spec.root, spec.source)
    return existsSync(source)
      ? { ready: true, reason: "declared source is present" }
      : { ready: false, reason: `declared source is missing: ${spec.source}` }
  }

  const entry = lock.entries[key]
  if (!entry) return { ready: false, reason: "parent is not in the lockfile" }
  if (entry.specHash !== spec.specHash) {
    return { ready: false, reason: "parent generation spec is stale" }
  }
  if (entry.status !== "downloaded") {
    return { ready: false, reason: `parent is ${entry.status}, not downloaded` }
  }
  if (!entry.outputs.length) return { ready: false, reason: "parent has no recorded output" }
  for (let index = 0; index < entry.outputs.length; index++) {
    const output = entry.outputs[index]!
    const file = currentEntryOutputPath(entry, spec, index)
    if (!existsSync(file)) return { ready: false, reason: `parent output is missing: ${file}` }
    if ((await sha256File(file)) !== output.sha256) {
      return { ready: false, reason: `parent output was modified: ${file}` }
    }
  }
  return { ready: true, reason: "parent output is current" }
}
