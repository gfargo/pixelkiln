import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { MAX_DOWNLOAD_BYTES } from "../client.ts"
import { sha256 } from "../hash.ts"
import { fetchWithRetry, readCapped, type RetryInit, type RetryingFetch, type RetryOptions } from "../http.ts"
import { ProviderError, UsageError } from "../errors.ts"
import { parseJsonBody, providerFailure, withSignal } from "../provider-transport.ts"
import { MediaType } from "../media.ts"
import { assertNoDotSegments } from "../url-path.ts"
import type {
  CandidateSelection,
  CostEstimate,
  JobState,
  PollContext,
  Provider,
  ProviderCallOptions,
  ProviderMetadata,
  ProviderSubmission,
  RateLimit,
  SubmitContext,
} from "../provider.ts"
import type { Generator, ResolvedSpec, ResolvedStyleImage, RevisionMode } from "../types.ts"

const DEFAULT_BASE_URL = "https://api.cloud.scenario.com/v1"
const SOURCE_PROTOCOL = "scenario:"
/** Attempts after the first for a generation request: 1+2+4+8+16+16+16+16 seconds of backoff, about 80. */
const SUBMIT_RETRIES = 8
const PROTECTED_PARAMETERS = new Set([
  "dryRun",
  "height",
  "maxComputeUnits",
  "numOutputs",
  "projectId",
  "prompt",
  "seed",
  "width",
])

export interface ScenarioOptions {
  /** Scenario model passed to POST /generate/custom/{modelId}. */
  modelId: string
  /** Conservative per-asset ceiling used by offline planning and live preflight. */
  maxComputeUnits: number
  /** Number of images requested. More than one enters PixelKiln review. */
  numOutputs?: number
  /** Optional Scenario project ownership/routing id. */
  projectId?: string
  /** Additional model-specific JSON inputs that cannot replace PixelKiln-owned intent. */
  parameters?: Record<string, unknown>
  /**
   * The model input that takes images: a style's `styleImages` and a
   * revision's parent are uploaded to Scenario and sent here as asset ids.
   * Most image models call it `referenceImages` and take a list.
   */
  referenceParameter?: string
  /** False for a model whose reference input takes one image rather than a list. */
  referenceArray?: boolean
}

/** What the adapter needs to put one local image into a generation request. */
interface ReferenceImage {
  base64: string
  format: "png" | "jpeg"
}

interface ScenarioQuote {
  total: number
  creativeUnitsCost: number
  costDetails: Record<string, number>
  ipDetectionCost: number
}

interface ScenarioJob {
  jobId: string
  status: string
  progress?: number
  metadata?: {
    assetIds?: unknown
    error?: unknown
  }
  billing?: {
    cuCost?: unknown
    cuDiscount?: unknown
    cuCostDetails?: unknown
  }
}

interface ScenarioAsset {
  id: string
  url: string
  originalFileUrl?: string
  originalMimeType?: string
  outputIndex: number
}

/** How to reach Scenario; everything is optional and nothing is read from the environment. */
export interface ScenarioClientOptions {
  /** Scenario API key. Calls that need it fail with a `UsageError` while it or the secret is missing. */
  apiKey?: string
  /** Scenario API secret, sent with the key as HTTP Basic auth. */
  apiSecret?: string
  /** API root, an absolute HTTP(S) URL; `https://api.cloud.scenario.com/v1` by default. */
  baseUrl?: string
  /** A `fetch`-shaped function every request goes through; the global fetch by default. */
  fetch?: typeof fetch
  /** Retry policy (attempts, per-attempt timeout, backoff sleep) for every request. */
  retry?: RetryOptions
}

/** Scenario REST client used by `ScenarioProvider`. */
export class ScenarioClient {
  readonly baseUrl: string
  private readonly apiKey: string | undefined
  private readonly apiSecret: string | undefined
  private readonly request: RetryingFetch
  /** Set on a view made by `withSignal`; every request carries it. */
  private readonly signal?: AbortSignal

  constructor(options: ScenarioClientOptions = {}) {
    this.apiKey = options.apiKey
    this.apiSecret = options.apiSecret
    this.baseUrl = options.baseUrl == null ? DEFAULT_BASE_URL : scenarioBaseUrl(options.baseUrl, "Scenario baseUrl")
    this.request = fetchWithRetry(options.fetch, options.retry)
  }

  /** The same client with every request cancelled by `signal`; the original is unchanged. */
  withSignal(signal: AbortSignal | undefined): this {
    return withSignal(this, signal)
  }

  async quote(modelId: string, body: Record<string, unknown>, projectId?: string): Promise<ScenarioQuote> {
    const response = await this.call(
      `/generate/custom/${encodeURIComponent(modelId)}`,
      { method: "POST", body: JSON.stringify(body) },
      { dryRun: "true", projectId },
    )
    const creativeUnitsCost = finiteNonnegative(
      (response as { creativeUnitsCost?: unknown })?.creativeUnitsCost,
      "Scenario dry run returned an invalid creativeUnitsCost",
    )
    const costDetails = numericRecord((response as { costDetails?: unknown })?.costDetails)
    const ipDetectionCost = optionalFiniteNonnegative(
      (response as { ipDetection?: { creativeUnitsCharged?: unknown } })?.ipDetection
        ?.creativeUnitsCharged,
      "Scenario dry run returned an invalid IP-detection cost",
    )
    return {
      total: creativeUnitsCost + ipDetectionCost,
      creativeUnitsCost,
      costDetails,
      ipDetectionCost,
    }
  }

  async submit(
    modelId: string,
    body: Record<string, unknown>,
    projectId?: string,
  ): Promise<string> {
    const response = await this.call(
      `/generate/custom/${encodeURIComponent(modelId)}`,
      // A 429 here means this account's concurrent-job limit refused the
      // request, so nothing was accepted or billed; wait it out instead of
      // failing the asset. The default four retries give up after about half
      // a minute, before a running job has finished. Anything else (a
      // timeout, a 5xx) may arrive after the job was accepted and billed, so
      // it is not resent.
      { method: "POST", body: JSON.stringify(body), retries: SUBMIT_RETRIES, idempotent: false },
      { projectId },
    )
    const job = (response as { job?: unknown })?.job
    const jobId = readJobId(job)
    if (!jobId) throw new ProviderError("scenario", "Scenario did not return an async job id")
    return jobId
  }

  /**
   * Uploads one image (POST /assets) and returns its asset id, which a model's
   * reference input takes. Free, and idempotent per image: the id is kept by
   * content hash so a rerun does not upload the same bytes again.
   */
  async uploadImage(image: ReferenceImage, projectId?: string): Promise<string> {
    const bytes = Buffer.from(image.base64, "base64")
    const digest = sha256(bytes)
    const cached = readUploadCache()[uploadCacheKey(this.baseUrl, projectId, digest)]
    if (cached) return cached
    const response = await this.call(
      "/assets",
      {
        method: "POST",
        body: JSON.stringify({ image: image.base64, name: `pixelkiln-${digest.slice(0, 12)}.${image.format === "png" ? "png" : "jpg"}` }),
      },
      { projectId },
    )
    const id = (response as { asset?: { id?: unknown } })?.asset?.id
    if (typeof id !== "string" || !id) throw new ProviderError("scenario", "Scenario did not return an uploaded asset id")
    writeUploadCache(uploadCacheKey(this.baseUrl, projectId, digest), id)
    return id
  }

  async job(id: string, projectId?: string): Promise<ScenarioJob> {
    const response = await this.call(`/jobs/${encodeURIComponent(id)}`, {}, { projectId })
    const raw = (response as { job?: unknown })?.job
    if (!raw || typeof raw !== "object") throw new ProviderError("scenario", "Scenario returned an invalid job")
    const record = raw as Record<string, unknown>
    const jobId = readJobId(raw)
    if (!jobId || typeof record.status !== "string") {
      throw new ProviderError("scenario", "Scenario returned an invalid job")
    }
    return {
      jobId,
      status: record.status,
      ...(typeof record.progress === "number" ? { progress: record.progress } : {}),
      ...(record.metadata && typeof record.metadata === "object"
        ? { metadata: record.metadata as ScenarioJob["metadata"] }
        : {}),
      ...(record.billing && typeof record.billing === "object"
        ? { billing: record.billing as ScenarioJob["billing"] }
        : {}),
    }
  }

  async asset(id: string, projectId?: string): Promise<ScenarioAsset> {
    const response = await this.call(
      `/assets/${encodeURIComponent(id)}`,
      {},
      { originalAssets: "true", projectId },
    )
    const raw = (response as { asset?: unknown })?.asset
    if (!raw || typeof raw !== "object") throw new ProviderError("scenario", `Scenario returned an invalid asset ${id}`)
    const asset = raw as Record<string, unknown>
    const assetId = typeof asset.id === "string" && asset.id ? asset.id : id
    const url = typeof asset.url === "string" ? asset.url : ""
    const originalFileUrl = typeof asset.originalFileUrl === "string"
      ? asset.originalFileUrl
      : undefined
    if (!originalFileUrl && !url) throw new ProviderError("scenario", `Scenario asset ${assetId} has no download URL`)
    const metadata = isRecord(asset.metadata) ? asset.metadata : {}
    const rawOutputIndex = asset.outputIndex ?? metadata.outputIndex
    const outputIndex = Number.isInteger(rawOutputIndex) && Number(rawOutputIndex) >= 0
      ? Number(rawOutputIndex)
      : Number.MAX_SAFE_INTEGER
    const originalMimeType = typeof asset.originalMimeType === "string"
      ? asset.originalMimeType
      : typeof asset.mimeType === "string"
        ? asset.mimeType
        : undefined
    return {
      id: assetId,
      url,
      ...(originalFileUrl ? { originalFileUrl } : {}),
      ...(originalMimeType ? { originalMimeType } : {}),
      outputIndex,
    }
  }

  async download(url: string): Promise<Buffer> {
    const parsed = new URL(url)
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("Scenario downloads must use HTTP or HTTPS")
    }
    let response: Response
    let bytes: Buffer | null
    try {
      response = await this.request(parsed, this.signal ? { signal: this.signal } : {})
      bytes = response.ok ? await readCapped(response, MAX_DOWNLOAD_BYTES, "Scenario download") : null
    } catch (error) {
      throw providerFailure("scenario", "Scenario download", error, this.signal)
    }
    if (!bytes) throw new ProviderError("scenario", `Scenario download failed (${response.status})`, { status: response.status })
    return bytes
  }

  /** A connectivity check should answer fast, so it does not retry. */
  async checkConnection(): Promise<void> {
    await this.call("/models", { retries: 0 }, { pageSize: "1" })
  }

  private async call(
    pathname: string,
    init: RetryInit = {},
    query: Record<string, string | undefined> = {},
  ): Promise<unknown> {
    if (!this.apiKey || !this.apiSecret) {
      const missing = [
        !this.apiKey ? "SCENARIO_SDK_API_KEY" : null,
        !this.apiSecret ? "SCENARIO_SDK_API_SECRET" : null,
      ].filter(Boolean)
      throw new UsageError(`${missing.join(" and ")} ${missing.length > 1 ? "are" : "is"} not set`)
    }
    assertNoDotSegments("Scenario", pathname)
    const url = new URL(`${this.baseUrl.replace(/\/$/, "")}${pathname}`)
    for (const [key, value] of Object.entries(query)) {
      if (value != null) url.searchParams.set(key, value)
    }
    const auth = Buffer.from(`${this.apiKey}:${this.apiSecret}`).toString("base64")
    let response: Response
    let text: string
    try {
      response = await this.request(url, {
        ...init,
        ...(this.signal ? { signal: this.signal } : {}),
        headers: {
          Accept: "application/json",
          Authorization: `Basic ${auth}`,
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          ...init.headers,
        },
      })
      text = await response.text()
    } catch (error) {
      throw providerFailure("scenario", `Scenario request to ${pathname}`, error, this.signal)
    }
    if (!response.ok) {
      let value: unknown = text
      try {
        value = text ? JSON.parse(text) : null
      } catch {
        // An error page that is not JSON is reported as its (redacted) text.
      }
      const retry = response.headers.get("retry-after")
      const detail = redactScenarioError(value, [this.apiKey, this.apiSecret, auth])
      throw new ProviderError(
        "scenario",
        `Scenario request failed (${response.status}): ${detail}` +
          (retry ? `; retry after ${retry}s` : ""),
        { status: response.status },
      )
    }
    return parseJsonBody("scenario", `Scenario returned invalid JSON from ${pathname}`, text)
  }
}

/** `new ScenarioProvider(options)` takes the client's options. */
export type ScenarioProviderOptions = ScenarioClientOptions

/** Experimental Scenario still-image adapter with mandatory CU preflight. */
export class ScenarioProvider implements Provider {
  readonly id = "scenario"

  private readonly client: ScenarioClient

  /**
   * Built from options (`{ apiKey, apiSecret, baseUrl, fetch, retry }`),
   * from a client, or with neither for an offline provider. Only `fromEnv`
   * and `forDownloads` read the `SCENARIO_*` variables.
   */
  constructor(clientOrOptions: ScenarioClient | ScenarioProviderOptions = {}) {
    this.client = clientOrOptions instanceof ScenarioClient
      ? clientOrOptions
      : new ScenarioClient(clientOrOptions)
  }

  static fromEnv(): ScenarioProvider {
    return new ScenarioProvider({
      apiKey: process.env.SCENARIO_SDK_API_KEY,
      apiSecret: process.env.SCENARIO_SDK_API_SECRET,
      baseUrl: scenarioBaseUrl(process.env.SCENARIO_API_BASE_URL ?? DEFAULT_BASE_URL),
    })
  }

  static forOffline(): ScenarioProvider {
    return new ScenarioProvider()
  }

  static forDownloads(): ScenarioProvider {
    return ScenarioProvider.fromEnv()
  }

  supports(generator: Generator): boolean {
    return generator === "map"
  }

  /**
   * An edit is a generation with the parent as a reference image, which the
   * editing models (GPT Image, Gemini, FLUX) take. Masked inpainting and the
   * PixelLab-specific modes have no common Scenario input.
   */
  supportsRevision(mode: RevisionMode): boolean {
    return mode === "image-to-image"
  }

  estimate(spec: ResolvedSpec): CostEstimate {
    const options = scenarioOptions(spec)
    return {
      unit: "compute-units",
      amount: options.maxComputeUnits,
      candidates: options.numOutputs ?? 1,
    }
  }

  validate(spec: ResolvedSpec, styleImages: ResolvedStyleImage[]): void {
    const options = scenarioOptions(spec)
    if (typeof options.modelId !== "string" || !options.modelId.trim()) {
      throw new Error("Scenario modelId is required")
    }
    if (!Number.isFinite(options.maxComputeUnits) || options.maxComputeUnits <= 0) {
      throw new Error("Scenario maxComputeUnits must be a positive number")
    }
    const count = options.numOutputs ?? 1
    if (!Number.isInteger(count) || count < 1 || count > 4) {
      throw new Error("Scenario numOutputs must be a whole number from 1 to 4")
    }
    // Models disagree about their canvas (FLUX wants 128 to 2048 in steps of
    // 16, Retro Diffusion Plus 16 to 384, some Kling models 672 and up), so
    // this only rules out nonsense. The free dry-run that precedes every paid
    // request returns the model's own bound, e.g. "Input width must be at
    // least 672", before anything is spent.
    if (
      !Number.isInteger(spec.width) || spec.width < 16 || spec.width > 4096 ||
      !Number.isInteger(spec.height) || spec.height < 16 || spec.height > 4096
    ) {
      throw new Error("Scenario width and height must be whole numbers from 16 to 4096")
    }
    const revision = spec.revision
    if (revision) {
      if (revision.sourceMembers?.length) {
        throw new Error(
          `Scenario edits one image; ${revision.sourceAssetId} is a ${revision.sourceMembers.length}-member set`,
        )
      }
      if (revision.strength != null) {
        throw new Error("Scenario image-to-image takes no strength; use the model's own parameters")
      }
    }
    const parameter = referenceParameter(options)
    if ((styleImages.length || revision) && Object.hasOwn(options.parameters ?? {}, parameter)) {
      throw new Error(
        `Scenario parameters.${parameter} is the reference-image input and is filled from styleImages and revisions`,
      )
    }
    if ((styleImages.length + (revision ? 1 : 0)) > 1 && options.referenceArray === false) {
      throw new Error(`Scenario ${parameter} takes one image; use one style image or a revision, not both`)
    }
    if (options.referenceParameter != null && (typeof options.referenceParameter !== "string" || !options.referenceParameter.trim())) {
      throw new Error("Scenario referenceParameter must be a non-empty string")
    }
    if (options.projectId != null && (typeof options.projectId !== "string" || !options.projectId.trim())) {
      throw new Error("Scenario projectId must be a non-empty string")
    }
    validateParameters(options.parameters ?? {})
  }

  rateLimit(): RateLimit {
    return { spacingMs: 1000, maxInFlight: 4 }
  }

  async submit(
    spec: ResolvedSpec,
    styleImages: ResolvedStyleImage[],
    _context?: SubmitContext,
    callOptions?: ProviderCallOptions,
  ): Promise<ProviderSubmission> {
    const client = this.scoped(callOptions)
    this.validate(spec, styleImages)
    const options = scenarioOptions(spec)
    // The edit's parent goes first, then any style references. Uploading is
    // free, so it happens before the dry run: the model's own quote needs the
    // images in the request it prices.
    const references: ReferenceImage[] = []
    if (spec.revision) references.push(readRevisionSource(spec))
    for (const image of styleImages) references.push({ base64: image.base64, format: image.format })
    const referenceAssetIds: string[] = []
    for (const image of references) referenceAssetIds.push(await client.uploadImage(image, options.projectId))
    const body = requestBody(spec, options, referenceAssetIds)
    const quote = await client.quote(options.modelId, body, options.projectId)
    if (quote.total > options.maxComputeUnits + Number.EPSILON) {
      throw new Error(
        `Scenario quoted ${quote.total} compute-units, above maxComputeUnits ` +
          `${options.maxComputeUnits}; no paid request was sent`,
      )
    }
    const apiJobId = await client.submit(options.modelId, body, options.projectId)
    return {
      jobId: jobRef(apiJobId, options.projectId),
      metadata: {
        modelId: options.modelId,
        projectId: options.projectId ?? null,
        maxComputeUnits: options.maxComputeUnits,
        quotedComputeUnits: quote.total,
        creativeUnitsCost: quote.creativeUnitsCost,
        costDetails: quote.costDetails,
        ipDetectionCost: quote.ipDetectionCost,
        ...(referenceAssetIds.length ? { referenceAssetIds } : {}),
      },
    }
  }

  async poll(jobReference: string, _generator: Generator, context?: PollContext, callOptions?: ProviderCallOptions): Promise<JobState> {
    const client = this.scoped(callOptions)
    const reference = parseJobRef(jobReference)
    const job = await client.job(reference.jobId, reference.projectId)
    const metadata = jobMetadata(job, context?.spec ? scenarioOptions(context.spec) : undefined)
    if (["pending", "queued", "warming-up", "in-progress", "finalizing", "processing"].includes(job.status)) {
      return {
        status: "processing",
        progressPercent: validProgress(job.progress),
      }
    }
    if (["failure", "failed", "canceled"].includes(job.status)) {
      return { status: "failed", error: scenarioJobError(job) }
    }
    if (job.status !== "success") {
      return { status: "failed", error: `Scenario returned unknown job status "${job.status}"` }
    }
    const assetIds = scenarioAssetIds(job)
    if (!assetIds.length) return { status: "failed", error: "Scenario job returned no asset IDs" }
    let assets: ScenarioAsset[]
    try {
      assets = await this.assets(assetIds, reference.projectId, client)
    } catch (error) {
      // An output the adapter cannot take (a JPEG from a model that does not
      // return PNG) will not change on the next poll, and the job is already
      // billed; fail the asset instead of polling it forever.
      if (error instanceof UnsupportedScenarioOutput) return { status: "failed", error: error.message }
      throw error
    }
    if (assets.length > 1) {
      return {
        status: "review",
        candidateUrls: assets.map(assetDownloadUrl),
        metadata: { ...metadata, assetIds: assets.map((asset) => asset.id) },
      }
    }
    const asset = assets[0]!
    return {
      status: "ready",
      objectId: asset.id,
      sourceUrl: assetRef(asset.id, reference.projectId),
      sources: [{ url: assetRef(asset.id, reference.projectId), mediaType: MediaType.PNG }],
      metadata: {
        ...metadata,
        assetId: asset.id,
        outputIndex: asset.outputIndex === Number.MAX_SAFE_INTEGER ? null : asset.outputIndex,
      },
    }
  }

  async selectCandidate(jobReference: string, index: number): Promise<CandidateSelection> {
    const reference = parseJobRef(jobReference)
    const job = await this.client.job(reference.jobId, reference.projectId)
    if (job.status !== "success") throw new Error(`Scenario job ${reference.jobId} is not ready`)
    const assets = await this.assets(scenarioAssetIds(job), reference.projectId)
    const asset = assets[index]
    if (!asset) throw new Error(`Scenario job ${reference.jobId} has no candidate at index ${index}`)
    return {
      objectId: asset.id,
      sourceUrl: assetRef(asset.id, reference.projectId),
      metadata: {
        ...jobMetadata(job),
        assetId: asset.id,
        outputIndex: asset.outputIndex === Number.MAX_SAFE_INTEGER ? null : asset.outputIndex,
      },
    }
  }

  async download(source: string, callOptions?: ProviderCallOptions): Promise<Buffer> {
    const client = this.scoped(callOptions)
    if (!source.startsWith(`${SOURCE_PROTOCOL}//`)) return client.download(source)
    const reference = parseAssetRef(source)
    const asset = await client.asset(reference.assetId, reference.projectId)
    assertPngAsset(asset)
    return client.download(assetDownloadUrl(asset))
  }

  async checkConnection(callOptions?: ProviderCallOptions): Promise<void> {
    await this.scoped(callOptions).checkConnection()
  }

  /** The client, cancelled by the caller's signal when one is given. */
  private scoped(callOptions: ProviderCallOptions | undefined): ScenarioClient {
    callOptions?.signal?.throwIfAborted()
    return this.client.withSignal(callOptions?.signal)
  }

  private async assets(ids: string[], projectId?: string, client = this.client): Promise<ScenarioAsset[]> {
    const assets = await Promise.all(ids.map((id) => client.asset(id, projectId)))
    const jobOrder = new Map(ids.map((id, index) => [id, index]))
    for (const asset of assets) assertPngAsset(asset)
    return assets.sort((left, right) =>
      left.outputIndex - right.outputIndex ||
      (jobOrder.get(left.id) ?? Number.MAX_SAFE_INTEGER) -
        (jobOrder.get(right.id) ?? Number.MAX_SAFE_INTEGER) ||
      left.id.localeCompare(right.id))
  }
}

/** Uploaded asset ids by content, kept across runs; a missing or unreadable file just means uploading again. */
function uploadCachePath(): string {
  return process.env.SCENARIO_UPLOAD_CACHE ?? path.join(os.tmpdir(), "pixelkiln-scenario", "uploads.json")
}

function uploadCacheKey(baseUrl: string, projectId: string | undefined, digest: string): string {
  return createHash("sha256").update(`${baseUrl}\n${projectId ?? ""}\n${digest}`).digest("hex")
}

function readUploadCache(): Record<string, string> {
  try {
    const value = JSON.parse(readFileSync(uploadCachePath(), "utf8")) as unknown
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, string>) : {}
  } catch {
    return {}
  }
}

function writeUploadCache(key: string, assetId: string): void {
  try {
    const file = uploadCachePath()
    mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify({ ...readUploadCache(), [key]: assetId }))
    renameSync(tmp, file)
  } catch {
    // A cache that cannot be written costs one repeat upload, not a failure.
  }
}

function scenarioOptions(spec: ResolvedSpec): ScenarioOptions {
  return spec.providerOptions as unknown as ScenarioOptions
}

function scenarioBaseUrl(value: string, label = "SCENARIO_API_BASE_URL"): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(`${label} must be an absolute HTTP(S) URL`)
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${label} must use HTTP or HTTPS`)
  }
  return url.href.replace(/\/$/, "")
}

function referenceParameter(options: ScenarioOptions): string {
  return options.referenceParameter?.trim() || "referenceImages"
}

/** The parent's bytes, checked against the hash the spec's identity was built from. */
function readRevisionSource(spec: ResolvedSpec): ReferenceImage {
  const revision = spec.revision!
  if (!revision.sourceFile || !revision.sourceSha256 || !revision.sourceFormat) {
    throw new Error(`${spec.styleId}/${spec.assetId}: revision source is not ready`)
  }
  const bytes = readFileSync(revision.sourceFile)
  if (sha256(bytes) !== revision.sourceSha256) {
    throw new Error(`${spec.styleId}/${spec.assetId}: revision source changed after the manifest was resolved`)
  }
  return { base64: bytes.toString("base64"), format: revision.sourceFormat }
}

function requestBody(spec: ResolvedSpec, options: ScenarioOptions, referenceAssetIds: string[] = []): Record<string, unknown> {
  const parameter = referenceParameter(options)
  return {
    ...(options.parameters ?? {}),
    ...(referenceAssetIds.length
      ? { [parameter]: options.referenceArray === false ? referenceAssetIds[0] : referenceAssetIds }
      : {}),
    prompt: spec.prompt,
    width: spec.width,
    height: spec.height,
    numOutputs: options.numOutputs ?? 1,
    ...(spec.seed != null ? { seed: spec.seed } : {}),
  }
}

function validateParameters(parameters: Record<string, unknown>): void {
  if (!parameters || typeof parameters !== "object" || Array.isArray(parameters)) {
    throw new Error("Scenario parameters must be a JSON object")
  }
  for (const key of Object.keys(parameters)) {
    if (PROTECTED_PARAMETERS.has(key)) {
      throw new Error(`Scenario parameters.${key} is managed by PixelKiln and cannot be overridden`)
    }
  }
  assertJsonValue(parameters, "Scenario parameters")
}

function assertJsonValue(value: unknown, label: string, seen = new Set<object>()): void {
  if (value == null || typeof value === "string" || typeof value === "boolean") return
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`${label} contains a non-finite number`)
    return
  }
  if (typeof value !== "object") throw new Error(`${label} must contain only JSON values`)
  if (!Array.isArray(value)) {
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error(`${label} must contain only plain JSON objects`)
    }
  }
  if (seen.has(value)) throw new Error(`${label} contains a circular value`)
  seen.add(value)
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertJsonValue(item, `${label}[${index}]`, seen))
  } else {
    for (const [key, item] of Object.entries(value)) {
      assertJsonValue(item, `${label}.${key}`, seen)
    }
  }
  seen.delete(value)
}

function jobRef(jobId: string, projectId?: string): string {
  const url = new URL("scenario://job")
  url.searchParams.set("id", jobId)
  if (projectId) url.searchParams.set("projectId", projectId)
  return url.href
}

function parseJobRef(value: string): { jobId: string; projectId?: string } {
  if (!value.startsWith(`${SOURCE_PROTOCOL}//`)) return { jobId: value }
  const url = new URL(value)
  const jobId = url.searchParams.get("id")
  if (url.protocol !== SOURCE_PROTOCOL || url.hostname !== "job" || !jobId) {
    throw new Error("Invalid durable Scenario job reference")
  }
  const projectId = url.searchParams.get("projectId") || undefined
  return { jobId, ...(projectId ? { projectId } : {}) }
}

function assetRef(assetId: string, projectId?: string): string {
  const url = new URL("scenario://asset")
  url.searchParams.set("id", assetId)
  if (projectId) url.searchParams.set("projectId", projectId)
  return url.href
}

function parseAssetRef(value: string): { assetId: string; projectId?: string } {
  const url = new URL(value)
  const assetId = url.searchParams.get("id")
  if (url.protocol !== SOURCE_PROTOCOL || url.hostname !== "asset" || !assetId) {
    throw new Error("Invalid durable Scenario asset reference")
  }
  const projectId = url.searchParams.get("projectId") || undefined
  return { assetId, ...(projectId ? { projectId } : {}) }
}

function readJobId(value: unknown): string | null {
  if (!value || typeof value !== "object") return null
  const job = value as Record<string, unknown>
  const id = job.jobId ?? job.id
  return typeof id === "string" && id ? id : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function scenarioAssetIds(job: ScenarioJob): string[] {
  const ids = job.metadata?.assetIds
  return Array.isArray(ids)
    ? [...new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0))]
    : []
}

function assetDownloadUrl(asset: ScenarioAsset): string {
  return asset.originalFileUrl || asset.url
}

/** A finished Scenario asset in a format PixelKiln cannot take; retrying will not help. */
class UnsupportedScenarioOutput extends Error {}

function assertPngAsset(asset: ScenarioAsset): void {
  if (asset.originalMimeType && asset.originalMimeType !== MediaType.PNG) {
    throw new UnsupportedScenarioOutput(
      `Scenario asset ${asset.id} is ${asset.originalMimeType}; PixelKiln's Scenario MVP requires PNG output`,
    )
  }
}

function jobMetadata(job: ScenarioJob, options?: ScenarioOptions): ProviderMetadata {
  const billing = job.billing
  const billedMain = optionalFiniteNonnegative(billing?.cuCost, "Scenario job returned invalid CU billing")
  const billedAddons = Object.values(numericRecord(billing?.cuCostDetails))
    .reduce((sum, amount) => sum + amount, 0)
  return {
    ...(options
      ? {
          modelId: options.modelId,
          projectId: options.projectId ?? null,
          maxComputeUnits: options.maxComputeUnits,
        }
      : {}),
    apiJobId: job.jobId,
    billedComputeUnits: billedMain + billedAddons,
    billing: billing ?? null,
  }
}

function scenarioJobError(job: ScenarioJob): string {
  const raw = job.metadata?.error
  const detail = typeof raw === "string"
    ? raw
    : raw && typeof raw === "object" && typeof (raw as { message?: unknown }).message === "string"
      ? String((raw as { message: string }).message)
      : "job did not complete"
  return `Scenario job ${job.status}: ${detail.slice(0, 500)}`
}

function validProgress(progress: number | undefined): number | null {
  if (typeof progress !== "number" || !Number.isFinite(progress) || progress < 0 || progress > 1) {
    return null
  }
  return Math.round(progress * 100)
}

function finiteNonnegative(value: unknown, message: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new ProviderError("scenario", message)
  return value
}

function optionalFiniteNonnegative(value: unknown, message: string): number {
  if (value == null) return 0
  return finiteNonnegative(value, message)
}

function numericRecord(value: unknown): Record<string, number> {
  if (value == null) return {}
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ProviderError("scenario", "Scenario returned invalid cost details")
  }
  const out: Record<string, number> = {}
  for (const [key, amount] of Object.entries(value)) {
    out[key] = finiteNonnegative(amount, `Scenario returned invalid cost detail "${key}"`)
  }
  return out
}

function redactScenarioError(value: unknown, secrets: string[]): string {
  let detail: string
  if (typeof value === "string") detail = value
  else if (value && typeof value === "object") {
    const record = value as Record<string, unknown>
    const nested = record.error && typeof record.error === "object"
      ? (record.error as Record<string, unknown>).message
      : null
    detail = typeof record.message === "string"
      ? record.message
      : typeof nested === "string"
        ? nested
        : typeof record.detail === "string"
          ? record.detail
          : "request failed"
  } else detail = "request failed"
  for (const secret of secrets) {
    if (secret) detail = detail.split(secret).join("[redacted]")
  }
  return detail.slice(0, 500)
}
