import { BudgetError } from "../errors.ts"
import { anchorRecord } from "./layer-anchor.ts"
import {
  DEFAULT_RATE_LIMIT,
  formatCost,
  validateCostEstimate,
  type CostUnit,
  type Provider,
  type SubmitContext,
} from "../provider.ts"
import { terrainSettings } from "../hash.ts"
import { saveLock, upsert } from "../lock.ts"
import { currentEntryOutputPath } from "../outputs.ts"
import { resolveStyleImages, type LoadedManifest } from "../manifest.ts"
import { lockKey, type Lock, type LockEntry, type ResolvedSpec, type ResolvedStyleImage } from "../types.ts"
import type { PlanItem } from "./plan.ts"
import { recordedAnimationGroup, recordedEquipmentLink, requireRevisionReady } from "./revision.ts"
import { layerSourceOutputs } from "./layer-preview.ts"
import { historyAfterReplacing, historyLimit } from "./history.ts"
import { heldItemAsset, isHeldItem } from "./attach.ts"
import { deriveMirror, mirrorSourceHash } from "./mirror.ts"
import { deriveAsset } from "./derive.ts"

/**
 * Two distinct limits, easy to conflate:
 *   - submissions must be spaced apart (a rate, global across the account)
 *   - background jobs in flight        (a count)
 *
 * Both are the provider's own constraint (PixelLab: >2s apart; Tier 1=8,
 * Tier 2=10, Tier 3=20 in flight) surfaced through `provider.rateLimit()`,
 * not a number this pipeline layer should know on its own; a second
 * provider with different limits must not silently inherit PixelLab's.
 *
 * Submission is fast and job execution is slow, so the correct shape is a
 * serial submit loop with a global spacing gate, which pauses when too many
 * jobs are still running. Parallel workers each sleeping `spacing` would give a
 * global rate of workers/spacing and quietly breach the first limit.
 */
const IN_FLIGHT_POLL_MS = 5000

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export interface SubmitOptions {
  maxInFlight?: number
  spacingMs?: number
  /** How often to re-check occupied background-job slots. */
  slotPollMs?: number
  /** Stop waiting for an unreadable/stuck slot instead of hanging forever. */
  slotTimeoutMs?: number
  /** Refuse to submit if the run would exceed this much, in the provider's unit. */
  budget?: number
  onProgress?: (msg: string) => void
}

export interface SubmitResult {
  submitted: number
  failed: number
  /** Successful-submission estimates in `unit`. */
  spent: number
  unit: CostUnit
}

export async function submit(
  provider: Provider,
  loaded: LoadedManifest,
  items: PlanItem[],
  lock: Lock,
  lockPath: string,
  opts: SubmitOptions = {},
): Promise<SubmitResult> {
  // Local work (a mirror, a derive, a held item) never reaches the provider, so a
  // batch of only that leaves it untouched and needs no credentials.
  const local = (spec: ResolvedSpec) => Boolean(spec.mirror || spec.derive || isHeldItem(spec))
  const limits = items.every((item) => local(item.spec)) ? DEFAULT_RATE_LIMIT : provider.rateLimit?.() ?? DEFAULT_RATE_LIMIT
  const maxInFlight = opts.maxInFlight ?? limits.maxInFlight
  const spacing = opts.spacingMs ?? limits.spacingMs
  const slotPollMs = opts.slotPollMs ?? IN_FLIGHT_POLL_MS
  const slotTimeoutMs = opts.slotTimeoutMs ?? 15 * 60 * 1000
  const log = opts.onProgress ?? (() => {})

  // A mirror is flipped locally; the provider never sees it and it costs
  // nothing, in whatever unit the rest of the batch is priced in.
  const estimates = new Map(items.map((item) => [
    item.key,
    local(item.spec)
      ? { amount: 0, unit: item.spec.costUnit, candidates: 1 }
      : validateCostEstimate(provider.id, provider.estimate(item.spec)),
  ]))
  // A derived asset is free in every unit, so it does not count toward the batch's.
  const units = new Set(items.filter((item) => !item.spec.derive).map((item) => estimates.get(item.key)!.unit))
  if (units.size > 1) {
    throw new Error(`Provider "${provider.id}" returned mixed cost units for one submission batch`)
  }
  const unit = units.values().next().value ?? "free"

  if (opts.budget != null) {
    const cost = [...estimates.values()].reduce((sum, estimate) => sum + estimate.amount, 0)
    if (cost > opts.budget) {
      throw new BudgetError(
        `This run would spend ${formatCost(unit, cost)} but the budget is ` +
          `${formatCost(unit, opts.budget)}. ` +
          `Narrow it with --only/--style, or raise --budget.`,
      )
    }
  }

  const styleImages = new Map<string, ResolvedStyleImage[]>()
  for (const styleId of new Set(items.map((i) => i.spec.styleId))) {
    styleImages.set(styleId, await resolveStyleImages(loaded, styleId))
  }

  // A batch member never calls provider.submit() itself — its leader's one
  // call already covers it. Looked up by lock key so the leader's own
  // iteration (in either order) can find and write every sibling's entry.
  const byKey = new Map(items.map((item) => [item.key, item]))

  let submitted = 0
  let failed = 0
  let spent = 0
  let lastSubmitAt = 0
  /** Why waiting for a generation slot gave up, once it has. */
  let slotTimedOut: string | null = null

  /** Jobs submitted this run not yet observed as settled, with their generator. */
  const inFlight = new Map<string, ResolvedSpec>()
  let lastSlotError: string | null = null

  async function pruneInFlight(): Promise<void> {
    for (const [id, spec] of [...inFlight]) {
      try {
        const state = await provider.poll(id, spec.generator, { spec, tileFeature: spec.tileFeature })
        if (state.status !== "processing") inFlight.delete(id)
        lastSlotError = null
      } catch (err) {
        // A transient provider/network error is not evidence that a paid job
        // settled. Keep the slot occupied so we never exceed the upstream cap.
        lastSlotError = err instanceof Error ? err.message : String(err)
      }
    }
  }

  async function waitForSlot(): Promise<void> {
    const started = Date.now()
    while (inFlight.size >= maxInFlight) {
      if (Date.now() - started >= slotTimeoutMs) {
        throw new Error(
          `Timed out waiting for a generation slot` +
            (lastSlotError ? `; last poll error: ${lastSlotError}` : ""),
        )
      }
      await sleep(slotPollMs)
      await pruneInFlight()
    }
  }

  /**
   * A batch leader's one submission covers every member too — this writes
   * each member's own lock entry directly from the leader's just-recorded
   * result, without a second `provider.submit()` call. Every member must be
   * in this same submission batch as its leader; there is no way to add one
   * more item to an already-submitted job, so a partial batch is refused
   * rather than left half-written.
   */
  function writeBatchMembers(leaderSpec: ResolvedSpec, leaderKey: string, error: string | null): void {
    if (leaderSpec.batch?.role !== "leader") return
    const leaderEntry = lock.entries[leaderKey]!
    for (const memberAssetId of leaderSpec.batch.memberAssetIds ?? []) {
      const memberKey = lockKey(leaderSpec.styleId, memberAssetId)
      const memberItem = byKey.get(memberKey)
      if (!memberItem) {
        throw new Error(
          `${leaderKey}: batch member "${memberAssetId}" must be submitted in the same run as its leader; ` +
            "run without --only, or include every sibling",
        )
      }
      const memberSpec = memberItem.spec
      const memberEstimate = estimates.get(memberKey)!
      const previousMemberEntry = lock.entries[memberKey]
      const memberSubmittedAt = leaderEntry.submittedAt ?? new Date().toISOString()
      upsert(lock, memberKey, {
        styleId: memberSpec.styleId,
        assetId: memberSpec.assetId,
        specHash: memberSpec.specHash,
        generator: memberSpec.generator,
        prompt: memberSpec.prompt,
        width: memberSpec.width,
        height: memberSpec.height,
        batch: { role: "member", leaderAssetId: leaderSpec.assetId, index: memberSpec.batch!.index },
        status: error ? "failed" : "processing",
        error,
        jobId: error ? null : leaderEntry.jobId,
        submissionComplete: error ? undefined : true,
        reviewObjectId: error ? null : leaderEntry.reviewObjectId,
        objectId: null,
        candidateIndex: null,
        outputs: [],
        supersededOutputs: previousMemberEntry?.outputs.length
          ? previousMemberEntry.outputs
          : previousMemberEntry?.supersededOutputs ?? [],
        providerMetadata: leaderEntry.providerMetadata,
        sourceUrl: null,
        sourceUrls: [],
        submittedAt: memberSubmittedAt,
        history: historyAfterReplacing(previousMemberEntry, historyLimit(loaded.manifest), memberSubmittedAt),
        cost: memberEstimate.amount,
        costUnit: memberEstimate.unit,
        provider: provider.id,
        downloadedAt: null,
      })
      if (error) failed++
      else {
        submitted++
        spent += memberEstimate.amount
        log(`  ${memberKey} → ${leaderEntry.jobId}  (rides on ${leaderKey}'s batch)`)
      }
    }
  }

  for (const { spec, key } of items) {
    const estimate = estimates.get(key)!
    if (spec.batch?.role === "member") {
      // Written by its leader's own iteration below (whichever order this
      // loop reaches them in), from the leader's single submitted job.
      continue
    }
    if (spec.mirror || spec.derive || isHeldItem(spec)) {
      try {
        await requireRevisionReady(spec, lock)
        if (spec.derive) await deriveAsset(spec, lock, lockPath, { onProgress: log })
        else if (isHeldItem(spec)) await heldItemAsset(spec, lock, lockPath, { onProgress: log })
        else await deriveMirror(spec, lock, lockPath, { onProgress: log })
        submitted++
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        failed++
        upsert(lock, key, {
          styleId: spec.styleId,
          assetId: spec.assetId,
          specHash: spec.specHash,
          generator: spec.generator,
          prompt: "",
          width: spec.width,
          height: spec.height,
          status: "failed",
          error: message,
          outputs: lock.entries[key]?.outputs ?? [],
          cost: 0,
          costUnit: spec.costUnit,
          provider: provider.id,
        })
        await saveLock(lockPath, lock)
        log(`  FAILED ${key}: ${message}`)
      }
      continue
    }
    try {
      // One stuck slot is not a reason to wait the full timeout again for
      // every item after it: the rest of the batch is reported unsubmitted.
      if (slotTimedOut) throw new Error(`not submitted: ${slotTimedOut}`)
      try {
        await waitForSlot()
      } catch (err) {
        slotTimedOut = err instanceof Error ? err.message : String(err)
        throw err
      }

      const since = Date.now() - lastSubmitAt
      if (since < spacing) await sleep(spacing - since)

      // Planning already checked this dependency, but inputs can change while a
      // long batch waits for a provider slot. Recheck at the spending boundary.
      await requireRevisionReady(spec, lock)
    } catch (err) {
      // Nothing was sent, so nothing was spent: this item fails, the rest of
      // the batch still runs, and the caller still gets its counts.
      const message = err instanceof Error ? err.message : String(err)
      failed++
      const previous = lock.entries[key]
      const resumable = previous?.jobId && previous.submissionComplete === false && previous.specHash === spec.specHash
      upsert(lock, key, {
        styleId: spec.styleId,
        assetId: spec.assetId,
        specHash: spec.specHash,
        generator: spec.generator,
        prompt: spec.prompt,
        width: spec.width,
        height: spec.height,
        status: "failed",
        error: message,
        outputs: previous?.outputs ?? [],
        providerMetadata: previous?.providerMetadata ?? {},
        // A partial submission from an earlier run keeps its estimate and ids.
        cost: resumable ? previous.cost : 0,
        costUnit: resumable ? previous.costUnit : estimate.unit,
        provider: provider.id,
      })
      writeBatchMembers(spec, key, message)
      await saveLock(lockPath, lock)
      log(`  FAILED ${key}: ${message}`)
      continue
    }

    // A batch leader's one call must cover every member, or none of it
    // should spend: checked before submit() runs, not after, so an
    // incomplete batch never pays for a job some of its own members can't
    // be written from.
    if (spec.batch?.role === "leader") {
      const missing = (spec.batch.memberAssetIds ?? []).filter((id) => !byKey.has(lockKey(spec.styleId, id)))
      if (missing.length) {
        throw new Error(
          `${key}: batch member(s) ${missing.join(", ")} must be submitted in the same run as this leader; ` +
            "run without --only, or include every sibling",
        )
      }
    }

    const previousEntry = lock.entries[key]
    const resumesCheckpoint = Boolean(
      previousEntry?.specHash === spec.specHash &&
      previousEntry.provider === provider.id &&
      previousEntry.generator === spec.generator &&
      previousEntry.submissionComplete === false &&
      previousEntry.jobId,
    )
    const previousJobId = resumesCheckpoint ? previousEntry!.jobId! : undefined
    const previousMetadata = resumesCheckpoint
      ? previousEntry!.providerMetadata[provider.id]
      : undefined
    const supersededOutputs = previousEntry?.outputs.length
      ? previousEntry.outputs
      : previousEntry?.supersededOutputs ?? []
    const submittedAt = resumesCheckpoint ? previousEntry!.submittedAt : new Date().toISOString()
    // The generation being replaced is kept, not forgotten, so it can come back.
    const history = historyAfterReplacing(previousEntry, historyLimit(loaded.manifest), submittedAt ?? new Date().toISOString())

    // An outfit tracks staleness against its source's actual output bytes
    // the way a mirror does, not through specHash: resolving the manifest
    // has no lock to hash the parent's current frames against.
    const outfitParentEntry = spec.character?.kind === "outfit" && spec.character.parentSpec
      ? lock.entries[lockKey(spec.character.parentSpec.styleId, spec.character.parentSpec.assetId)]
      : undefined

    // A connected terrain set is drawn from the other set's current
    // generation; which one is recorded so a regenerated set shows it stale.
    const terrainLinks: NonNullable<SubmitContext["terrainLinks"]> = {}
    const terrainConnect: NonNullable<LockEntry["terrainConnect"]> = {}
    for (const side of ["lower", "upper"] as const) {
      const link = spec.terrainConnect?.[side]
      if (!link) continue
      const other = lock.entries[lockKey(link.spec.styleId, link.spec.assetId)]
      // requireRevisionReady proved the other set downloaded with an id.
      const objectId = other!.objectId!
      const terrainIds = other!.providerMetadata?.[provider.id]?.terrainIds as Record<string, unknown> | undefined
      const terrainId = terrainIds?.[link.terrain]
      terrainLinks[side] = {
        objectId,
        terrain: link.terrain,
        ...(typeof terrainId === "string" && terrainId ? { terrainId } : {}),
      }
      terrainConnect[side] = { sourceAssetId: link.assetId, sourceObjectId: objectId }
    }

    // A sentence loop of a later direction joins its leader's animation group
    // so PixelLab draws it from the same motion. A leader with no recorded
    // group (or name) leaves this loop to be drawn on its own, and the lock
    // says so with a null group.
    const motionLeader = spec.character?.motionLeader
    const leaderGroup = motionLeader
      ? recordedAnimationGroup(lock.entries[lockKey(motionLeader.spec.styleId, motionLeader.spec.assetId)])
      : undefined
    const motionGroup = leaderGroup?.animationGroupId && leaderGroup.animationName
      ? { animationGroupId: leaderGroup.animationGroupId, animationName: leaderGroup.animationName }
      : undefined
    if (motionLeader && !motionGroup) {
      log(`  ${key}: ${motionLeader.assetId} has no animation group recorded; drawing this direction on its own`)
    }

    // An item put on a loop is sent by ids PixelLab gave the loop and the
    // item; requireRevisionReady proved both downloaded and current.
    const equipmentLink = spec.character?.kind === "equipment" && spec.character.equipment?.item
      ? recordedEquipmentLink(
          lock.entries[lockKey(spec.character.parentSpec!.styleId, spec.character.parentSpec!.assetId)],
          lock.entries[lockKey(spec.character.equipment.item.spec.styleId, spec.character.equipment.item.assetId)],
        )
      : undefined

    // Record intent before spending, so an interrupted run stays diagnosable.
    upsert(lock, key, {
      styleId: spec.styleId,
      assetId: spec.assetId,
      specHash: spec.specHash,
      generator: spec.generator,
      tileFeature: spec.tileFeature ?? null,
      prompt: spec.prompt,
      width: spec.width,
      height: spec.height,
      revision: spec.revision
        ? {
            mode: spec.revision.mode,
            sourceAssetId: spec.revision.sourceAssetId,
            ...(spec.revision.sourceStyleId ? { sourceStyleId: spec.revision.sourceStyleId } : {}),
            sourceSha256: spec.revision.sourceSha256!,
            ...(spec.revision.maskSha256 ? { maskSha256: spec.revision.maskSha256 } : {}),
            ...(spec.revision.strength == null ? {} : { strength: spec.revision.strength }),
            ...(spec.revision.numColors == null ? {} : { numColors: spec.revision.numColors }),
            ...(spec.revision.paletteImageSha256 ? { paletteImageSha256: spec.revision.paletteImageSha256 } : {}),
            ...(spec.revision.dithering ? { dithering: spec.revision.dithering } : {}),
            ...(spec.revision.ditheringStrength == null ? {} : { ditheringStrength: spec.revision.ditheringStrength }),
            ...(spec.revision.frames == null ? {} : { frames: spec.revision.frames }),
            ...(spec.revision.fps == null ? {} : { fps: spec.revision.fps }),
            ...(spec.revision.lastFrameSha256 ? { lastFrameSha256: spec.revision.lastFrameSha256 } : {}),
            ...(spec.revision.direction ? { direction: spec.revision.direction } : {}),
            ...(spec.revision.enhancePrompt == null ? {} : { enhancePrompt: spec.revision.enhancePrompt }),
            ...(spec.revision.keypointsSha256 ? { keypointsSha256: spec.revision.keypointsSha256 } : {}),
            ...(spec.revision.skeletonTemplate ? { skeletonTemplate: spec.revision.skeletonTemplate } : {}),
            ...(spec.revision.description ? { description: spec.revision.description } : {}),
            ...(spec.revision.removalTask ? { removalTask: spec.revision.removalTask } : {}),
            ...(spec.revision.convention ? { convention: spec.revision.convention } : {}),
            ...(spec.revision.driftThreshold == null ? {} : { driftThreshold: spec.revision.driftThreshold }),
            ...(spec.revision.subjectDescription ? { subjectDescription: spec.revision.subjectDescription } : {}),
            ...(spec.revision.initialPose ? { initialPose: spec.revision.initialPose } : {}),
            ...(spec.revision.engine ? { engine: spec.revision.engine } : {}),
          }
        : null,
      outfit: spec.character?.kind === "outfit" && outfitParentEntry
        ? {
            sourceAssetId: spec.character.parentAssetId!,
            sourceSha256: mirrorSourceHash(outfitParentEntry),
            referenceSha256: spec.character.outfit!.reference.sha256,
          }
        : null,
      layer: spec.character?.kind === "layer"
        ? {
            sources: spec.character.layer!.sources.map((source) => ({
              assetId: source.assetId,
              sha256: mirrorSourceHash(lock.entries[lockKey(source.spec.styleId, source.spec.assetId)] ?? { outputs: [] }),
            })),
            ...(spec.character.layer!.anchor ? { anchor: anchorRecord(spec, lock)! } : {}),
          }
        : undefined,
      terrainConnect: spec.terrainConnect ? terrainConnect : undefined,
      motionShare: motionLeader
        ? { sourceAssetId: motionLeader.assetId, animationGroupId: motionGroup?.animationGroupId ?? null }
        : undefined,
      // The terrain knobs specHash leaves out, so the plan can tell a
      // changed one; undefined (no key) for every other generator.
      terrainSettings: terrainSettings(spec),
      status: "pending",
      jobId: previousJobId ?? null,
      ...(previousJobId ? { submissionComplete: false } : { submissionComplete: undefined }),
      objectId: null,
      reviewObjectId: null,
      candidateIndex: null,
      error: null,
      outputs: [],
      // Keep the old ownership proof while new bytes are pending. Fetch may
      // replace that file only while its hash still matches this record.
      supersededOutputs,
      providerMetadata: resumesCheckpoint ? previousEntry!.providerMetadata : {},
      sourceUrl: null,
      sourceUrls: [],
      submittedAt,
      history,
      cost: estimate.amount,
      costUnit: estimate.unit,
      // Persist routing before the request starts. If the process stops while
      // the provider is accepting work, a resumed run must not fall back to
      // PixelLab (the legacy lock default) for another provider's entry.
      provider: provider.id,
      downloadedAt: null,
    })
    await saveLock(lockPath, lock)

    lastSubmitAt = Date.now()
    try {
      // The adapter decides whether references are meaningful for this
      // generator. Keeping that policy here used to silently discard valid
      // references for non-PixelLab still providers.
      const refs = styleImages.get(spec.styleId) ?? []
      const parentSpec = spec.character?.parentSpec ?? spec.objectPro?.parentSpec
      const parentEntry = parentSpec ? lock.entries[lockKey(parentSpec.styleId, parentSpec.assetId)] : undefined
      const anchor = spec.character?.styleAnchor
      const anchorEntry = anchor ? lock.entries[lockKey(anchor.spec.styleId, anchor.spec.assetId)] : undefined
      const replacedMetadata = previousEntry?.providerMetadata?.[provider.id]
      const lastGeneration = previousEntry?.status === "downloaded" ? previousEntry : previousEntry?.history?.[0]
      const lastGenerationMetadata = lastGeneration?.providerMetadata?.[provider.id]
      const parentOutputs = spec.character?.kind === "outfit" && parentEntry
        ? parentEntry.outputs.map((output, index) => ({
            path: currentEntryOutputPath(parentEntry, spec.character!.parentSpec!, index),
            role: output.role,
          }))
        : spec.character?.kind === "layer"
          // The anchor's guide frames first, then every frame of every source, in
          // `of` order; requireRevisionReady proved each one downloaded.
          ? layerSourceOutputs(spec, lock)
          : undefined
      const referenceSourceImageId = ownedReferenceImageId(spec, lock, provider.id)
      const { jobId, metadata } = await provider.submit(spec, refs, {
        ...(previousJobId ? { previousJobId } : {}),
        ...(referenceSourceImageId ? { referenceSourceImageId } : {}),
        ...(parentEntry?.objectId ? { parentObjectId: parentEntry.objectId } : {}),
        ...(anchorEntry?.objectId ? { styleObjectId: anchorEntry.objectId } : {}),
        ...(parentOutputs ? { parentOutputs } : {}),
        ...(spec.terrainConnect ? { terrainLinks } : {}),
        ...(motionGroup ? { motionGroup } : {}),
        ...(equipmentLink ? { equipment: equipmentLink } : {}),
        ...(replacedMetadata ? { replacedMetadata } : {}),
        ...(lastGenerationMetadata ? { lastGenerationMetadata } : {}),
        ...(previousMetadata ? { previousMetadata } : {}),
        checkpoint: async (checkpoint) => {
          if (!checkpoint.jobId) throw new Error("Provider checkpoint returned an empty job id")
          const entry = lock.entries[key]!
          upsert(lock, key, {
            jobId: checkpoint.jobId,
            submissionComplete: checkpoint.complete,
            reviewObjectId:
              checkpoint.complete &&
              (spec.generator === "frames" || (estimate.candidates > 1 && !spec.tileFeature))
                ? checkpoint.jobId
                : null,
            status: checkpoint.complete ? "processing" : "pending",
            error: null,
            providerMetadata: checkpoint.metadata
              ? {
                  ...entry.providerMetadata,
                  [provider.id]: {
                    ...entry.providerMetadata[provider.id],
                    ...checkpoint.metadata,
                  },
                }
              : entry.providerMetadata,
          })
          await saveLock(lockPath, lock)
        },
      })
      upsert(lock, key, {
        jobId,
        submissionComplete: true,
        // A multi-candidate generator routes through review; record the parent
        // so `pick` knows where to look.
        reviewObjectId:
          spec.generator === "frames" || (estimate.candidates > 1 && !spec.tileFeature)
            ? jobId
            : null,
        status: "processing",
        providerMetadata: metadata
          ? { ...lock.entries[key]!.providerMetadata, [provider.id]: metadata }
          : lock.entries[key]!.providerMetadata,
      })
      inFlight.set(jobId, spec)
      submitted++
      spent += estimate.amount
      writeBatchMembers(spec, key, null)
      log(
        `  ${key} → ${jobId}  (${spec.width}x${spec.height}` +
          (estimate.candidates > 1
            ? `, ${estimate.candidates} ${spec.tileFeature ? "outputs" : "candidates"}`
            : "") +
          `, ${estimate.amount})`,
      )
      const sheet = (metadata?.character as { sheet?: { necks?: Array<number | null>; neckCorrected?: number[] } } | undefined)?.sheet
      if (sheet?.necks) {
        log(`    neck rows by frame: ${sheet.necks.map((row) => row ?? "-").join(" ")}`)
        if (sheet.neckCorrected?.length) {
          log(`    frame${sheet.neckCorrected.length === 1 ? "" : "s"} ${sheet.neckCorrected.join(", ")}: own narrowest row disagreed; neck taken from the head and the other frames`)
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      const entry = lock.entries[key]!
      if (entry.jobId && entry.submissionComplete === true) {
        // A completed checkpoint is authoritative even if the adapter is
        // interrupted before returning the same job id to this stack frame.
        upsert(lock, key, { status: "processing", error: null })
        inFlight.set(entry.jobId, spec)
        submitted++
        spent += estimate.amount
        writeBatchMembers(spec, key, null)
        log(`  ${key} → ${entry.jobId}  (recovered from completed checkpoint)`)
      } else {
        failed++
        // A request with no checkpoint was rejected before any remote identity
        // was accepted. Partial submissions keep their estimate and every id.
        upsert(lock, key, {
          status: "failed",
          error: message,
          cost: entry.jobId ? estimate.amount : 0,
        })
        writeBatchMembers(spec, key, message)
        log(`  FAILED ${key}: ${message}`)
      }
    }
    await saveLock(lockPath, lock)
  }

  return { submitted, failed, spent, unit }
}

/**
 * A Pro Flash character or object base drawn from a `reference` sprite that
 * is, byte for byte, the downloaded output of an `imageProFlash` asset:
 * PixelLab already holds that image, and its `source_image_id` lets the base
 * reuse it instead of uploading the same pixels again. Found by hash, so the
 * reference can be any path to those bytes; the still's own lock entry is the
 * authority on the id. The price is the same either way (rotations only).
 */
function ownedReferenceImageId(spec: ResolvedSpec, lock: Lock, providerId: string): string | undefined {
  const sha256 = spec.character?.kind === "base" && spec.character.mode === "pro-flash"
    ? spec.character.reference?.south?.sha256
    : spec.objectPro?.kind === "base"
      ? spec.objectPro.reference?.sha256
      : undefined
  if (!sha256) return undefined
  for (const entry of Object.values(lock.entries)) {
    if (entry.provider !== providerId || entry.generator !== "imageProFlash" || entry.status !== "downloaded") continue
    if (entry.outputs.length !== 1 || entry.outputs[0]!.sha256 !== sha256) continue
    const recorded = entry.providerMetadata?.[providerId]?.imageProFlash as { sourceImageId?: unknown } | undefined
    if (typeof recorded?.sourceImageId === "string" && recorded.sourceImageId) return recorded.sourceImageId
  }
  return undefined
}
