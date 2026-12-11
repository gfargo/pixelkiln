import { randomUUID } from "node:crypto"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { sha256 } from "../hash.ts"
import { fetchWithRetry, readCapped, type RetryInit, type RetryingFetch, type RetryOptions } from "../http.ts"
import { MAX_DOWNLOAD_BYTES } from "../client.ts"
import { ProviderError } from "../errors.ts"
import { parseJsonBody, providerFailure, withSignal } from "../provider-transport.ts"
import { MediaType } from "../media.ts"
import { assertNoDotSegments } from "../url-path.ts"
import type {
  CostEstimate,
  JobState,
  PollContext,
  Provider,
  ProviderCallOptions,
  ProviderInputContext,
  ProviderInputValue,
  ProviderOptionContext,
  ProviderSubmission,
  RateLimit,
  ResolvedProviderInputs,
  ResolvedProviderOptions,
  SubmitContext,
} from "../provider.ts"
import { FRAME_SET_REVISION_MODES, type Generator, type ResolvedSpec, type ResolvedStyleImage, type RevisionMode } from "../types.ts"

const DEFAULT_BASE_URL = "http://127.0.0.1:8188"

type JsonObject = Record<string, unknown>
type ComfyWorkflow = Record<string, { class_type: string; inputs: JsonObject; [key: string]: unknown }>

export interface ComfyUIBinding {
  nodeId: string
  input: string
}

export interface ComfyUIBindings {
  [name: string]: ComfyUIBinding | undefined
  prompt: ComfyUIBinding
  width?: ComfyUIBinding
  height?: ComfyUIBinding
  batchSize?: ComfyUIBinding
  seed?: ComfyUIBinding
  /** LoadImage-compatible input populated from a hashed revision parent. */
  sourceImage?: ComfyUIBinding
  /** LoadImage-compatible input populated from an inpaint mask. */
  maskImage?: ComfyUIBinding
  /** Sampler denoise/edit-strength input. */
  strength?: ComfyUIBinding
}

export interface ComfyUIImageInput {
  kind: "image"
  /** Absolute local path used only at submission time. */
  path: string
  sha256: string
  format: "png" | "jpeg"
}

export interface ComfyUIFramesOptions {
  /** Project-defined binding whose asset value is an ordered scalar array. */
  vary: string
  /** Optional deterministic seed increment between frames. Defaults to 0. */
  seedStep?: number
}

/** Options stored under `providerOptions.comfyui` in a manifest style. */
export interface ComfyUIOptions {
  /** ComfyUI API-format workflow JSON, relative to the manifest. */
  workflowFile: string
  /** Node whose history output contains the final `images` array. */
  outputNodeId: string
  /** Expected final images from the output node. */
  numImages?: number
  /** Ordered still-frame generation using one varying custom binding. */
  frames?: ComfyUIFramesOptions
  /** Exact workflow inputs PixelKiln is allowed to replace. */
  bindings: ComfyUIBindings
}

interface ResolvedComfyUIOptions extends ComfyUIOptions {
  numImages: number
  frames?: { vary: string; seedStep: number }
  workflow: ComfyWorkflow
  workflowSha256: string
}

interface ComfyImage {
  filename: string
  subfolder: string
  type: "output"
}

interface FrameSetJob {
  expectedCount: number
  outputNodeId: string
  promptIds: string[]
}

const BUILTIN_BINDINGS = new Set([
  "prompt", "width", "height", "batchSize", "seed", "sourceImage", "maskImage", "strength",
])

/** How to reach a ComfyUI server. */
export interface ComfyUIClientOptions {
  /**
   * Server root, an absolute HTTP(S) URL. Defaults to `COMFYUI_BASE_URL` as
   * the environment holds it when the client is constructed, then
   * `http://127.0.0.1:8188`.
   */
  baseUrl?: string
  /** A `fetch`-shaped function every request goes through; the global fetch by default. */
  fetch?: typeof fetch
  /** Retry policy (attempts, per-attempt timeout, backoff sleep) for every request. */
  retry?: RetryOptions
}

/** ComfyUI HTTP client used by `ComfyUIProvider`. */
export class ComfyUIClient {
  readonly baseUrl: string
  private readonly request: RetryingFetch
  /** Set on a view made by `withSignal`; every request carries it. */
  private readonly signal?: AbortSignal

  /** Takes the options object, or (the original form) a base URL string. */
  constructor(options: ComfyUIClientOptions | string = {}) {
    const opts = typeof options === "string" ? { baseUrl: options } : options
    this.baseUrl = normalizeBaseUrl(opts.baseUrl ?? process.env.COMFYUI_BASE_URL ?? DEFAULT_BASE_URL)
    this.request = fetchWithRetry(opts.fetch, opts.retry)
  }

  /** The same client with every request cancelled by `signal`; the original is unchanged. */
  withSignal(signal: AbortSignal | undefined): this {
    return withSignal(this, signal)
  }

  /** A connectivity check should answer fast, so it does not retry. */
  async checkConnection(): Promise<void> {
    const value = await this.json("system_stats", { retries: 0 })
    if (!isObject(value)) throw new ProviderError("comfyui", "ComfyUI returned invalid system stats")
  }

  async submit(workflow: ComfyWorkflow): Promise<string> {
    const value = await this.json("prompt", {
      method: "POST",
      body: JSON.stringify({ prompt: workflow, client_id: randomUUID() }),
    })
    if (!isObject(value)) throw new ProviderError("comfyui", "ComfyUI returned an invalid queue response")
    const promptId = value.prompt_id
    if (typeof promptId !== "string" || !promptId) {
      const nodes = isObject(value.node_errors) ? Object.keys(value.node_errors) : []
      throw new ProviderError(
        "comfyui",
        "ComfyUI did not return a prompt id" +
          (nodes.length ? `; invalid workflow node(s): ${nodes.slice(0, 8).join(", ")}` : ""),
      )
    }
    return promptId
  }

  async uploadImage(
    bytes: Buffer,
    sha256: string,
    format: "png" | "jpeg",
  ): Promise<string> {
    const extension = format === "jpeg" ? "jpg" : "png"
    const form = new FormData()
    form.append(
      "image",
      new Blob([new Uint8Array(bytes)], { type: format === "jpeg" ? "image/jpeg" : "image/png" }),
      `${sha256}.${extension}`,
    )
    form.append("type", "input")
    form.append("subfolder", "pixelkiln")
    form.append("overwrite", "true")
    const url = this.endpoint("upload/image")
    let response: Response
    let text: string
    try {
      response = await this.request(url, { method: "POST", body: form, ...(this.signal ? { signal: this.signal } : {}) })
      text = await response.text()
    } catch (error) {
      throw providerFailure("comfyui", "ComfyUI image upload", error, this.signal)
    }
    let value: unknown = null
    try {
      value = text ? JSON.parse(text) : null
    } catch {
      value = null
    }
    if (!response.ok) {
      throw new ProviderError(
        "comfyui",
        `ComfyUI image upload failed (${response.status})` +
          (apiError(value) ? `: ${apiError(value)}` : ""),
        { status: response.status },
      )
    }
    if (!isObject(value) || typeof value.name !== "string" || !value.name) {
      throw new ProviderError("comfyui", "ComfyUI image upload returned an invalid response")
    }
    const subfolder = typeof value.subfolder === "string" ? value.subfolder : ""
    return subfolder ? `${subfolder.replace(/\/+$/, "")}/${value.name}` : value.name
  }

  async history(promptId: string): Promise<unknown> {
    return this.json(`history/${encodeURIComponent(promptId)}`)
  }

  viewUrl(image: ComfyImage): string {
    const url = this.endpoint("view")
    url.searchParams.set("filename", image.filename)
    url.searchParams.set("subfolder", image.subfolder)
    url.searchParams.set("type", image.type)
    return url.toString()
  }

  async download(source: string): Promise<Buffer> {
    let target = source
    if (source.startsWith("comfyui://")) target = this.viewUrl(parseSource(source))
    let response: Response
    let bytes: Buffer | null
    try {
      response = await this.request(target, this.signal ? { signal: this.signal } : {})
      bytes = response.ok ? await readCapped(response, MAX_DOWNLOAD_BYTES, "ComfyUI download") : null
    } catch (error) {
      throw providerFailure("comfyui", "ComfyUI download", error, this.signal)
    }
    if (!bytes) throw new ProviderError("comfyui", `ComfyUI download failed (${response.status})`, { status: response.status })
    return bytes
  }

  private endpoint(route: string): URL {
    assertNoDotSegments("ComfyUI", route)
    return new URL(route.replace(/^\/+/, ""), `${this.baseUrl}/`)
  }

  private async json(route: string, init: RetryInit = {}): Promise<unknown> {
    const url = this.endpoint(route)
    let response: Response
    let text: string
    try {
      response = await this.request(url, {
        ...init,
        ...(this.signal ? { signal: this.signal } : {}),
        headers: {
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          ...init.headers,
        },
      })
      text = await response.text()
    } catch (error) {
      throw providerFailure("comfyui", `ComfyUI request to ${url.pathname}`, error, this.signal)
    }
    if (response.ok) return parseJsonBody("comfyui", `ComfyUI returned invalid JSON from ${url.pathname}`, text)
    let value: unknown = null
    try {
      value = text ? JSON.parse(text) : null
    } catch {
      value = null
    }
    const detail = apiError(value)
    throw new ProviderError(
      "comfyui",
      `ComfyUI request failed (${response.status}) at ${url.pathname}` +
        (detail ? `: ${detail}` : ""),
      { status: response.status },
    )
  }
}

/** `new ComfyUIProvider(options)` takes the client's options. */
export type ComfyUIProviderOptions = ComfyUIClientOptions

/** Self-hosted ComfyUI workflow adapter. */
export class ComfyUIProvider implements Provider {
  readonly id = "comfyui"

  private readonly client: ComfyUIClient

  /**
   * Built from options (`{ baseUrl, fetch, retry }`) or from a client. With
   * neither, the base URL is `COMFYUI_BASE_URL` or the local default.
   */
  constructor(clientOrOptions: ComfyUIClient | ComfyUIProviderOptions = {}) {
    this.client = clientOrOptions instanceof ComfyUIClient
      ? clientOrOptions
      : new ComfyUIClient(clientOrOptions)
  }

  static fromEnv(): ComfyUIProvider {
    return new ComfyUIProvider()
  }

  static forOffline(): ComfyUIProvider {
    return new ComfyUIProvider({ baseUrl: DEFAULT_BASE_URL })
  }

  static forDownloads(): ComfyUIProvider {
    return new ComfyUIProvider()
  }

  async resolveOptions(
    value: Record<string, unknown>,
    context: ProviderOptionContext,
  ): Promise<ResolvedProviderOptions> {
    const options = parseOptions(value)
    const workflowPath = path.resolve(context.root, options.workflowFile)
    let raw: string
    try {
      raw = await readFile(workflowPath, "utf8")
    } catch (err) {
      throw new Error(
        `ComfyUI workflow for style "${context.styleId}" could not be read at ${workflowPath}: ` +
          `${err instanceof Error ? err.message : String(err)}`,
      )
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new Error(`ComfyUI workflow for style "${context.styleId}" is not valid JSON: ${workflowPath}`)
    }
    const workflow = parseWorkflow(parsed, workflowPath)
    validateWorkflowBindings(workflow, options)
    const workflowSha256 = sha256(JSON.stringify(canonical(workflow)))
    const resolved: ResolvedComfyUIOptions = { ...options, workflow, workflowSha256 }
    return {
      options: resolved as unknown as Record<string, unknown>,
      identity: {
        outputNodeId: options.outputNodeId,
        numImages: options.numImages,
        ...(options.frames ? { frames: options.frames } : {}),
        bindings: options.bindings,
        workflowSha256,
      },
    }
  }

  async resolveInputs(
    value: Record<string, ProviderInputValue>,
    context: ProviderInputContext,
  ): Promise<ResolvedProviderInputs> {
    const options = parseOptions(context.providerOptions)
    if (!options.workflow || !options.workflowSha256) {
      throw new Error("ComfyUI provider inputs require resolved workflow options")
    }
    const inputs: Record<string, unknown> = {}
    const identity: Record<string, unknown> = {}
    for (const [name, input] of Object.entries(value)) {
      if (BUILTIN_BINDINGS.has(name)) {
        throw new Error(
          `ComfyUI providerInputs.${name} is reserved; use PixelKiln's built-in ${name} field`,
        )
      }
      const binding = Object.hasOwn(options.bindings, name) ? options.bindings[name] : undefined
      if (!binding) {
        throw new Error(
          `ComfyUI providerInputs.${name} has no matching bindings.${name} target`,
        )
      }
      const resolveValue = async (
        item: string | number | boolean,
        index?: number,
      ): Promise<{ runtime: unknown; stable: unknown }> => {
        const label = `providerInputs.${name}${index == null ? "" : `[${index}]`}`
        if (isImageBinding(options.workflow!, binding)) {
          if (typeof item !== "string") {
            throw new Error(`ComfyUI ${label} must be a manifest-relative PNG or JPEG path`)
          }
          const file = path.resolve(context.root, item)
          let bytes: Buffer
          try {
            bytes = await readFile(file)
          } catch (error) {
            throw new Error(
              `ComfyUI ${label} could not be read at ${file}: ` +
                `${error instanceof Error ? error.message : String(error)}`,
            )
          }
          const format = inputImageFormat(bytes)
          if (!format) throw new Error(`ComfyUI ${label} is not a PNG or JPEG: ${file}`)
          const hash = sha256(bytes)
          return {
            runtime: { kind: "image", path: file, sha256: hash, format } satisfies ComfyUIImageInput,
            stable: { kind: "image", sha256: hash, format },
          }
        }

        const current = options.workflow![binding.nodeId]!.inputs[binding.input]
        if (typeof current !== "string" && typeof current !== "number" && typeof current !== "boolean") {
          throw new Error(
            `ComfyUI ${label} cannot replace non-scalar ${binding.nodeId}.${binding.input}`,
          )
        }
        if (typeof current !== typeof item) {
          throw new Error(
            `ComfyUI ${label} must be ${typeof current} to match ${binding.nodeId}.${binding.input}`,
          )
        }
        return { runtime: item, stable: item }
      }

      if (Array.isArray(input)) {
        if (!options.frames || name !== options.frames.vary) {
          throw new Error(
            `ComfyUI providerInputs.${name} is an array but frames.vary is ` +
              `${options.frames ? `"${options.frames.vary}"` : "not configured"}`,
          )
        }
        const resolved = await Promise.all(input.map((item, index) => resolveValue(item, index)))
        inputs[name] = resolved.map((item) => item.runtime)
        identity[name] = resolved.map((item) => item.stable)
      } else {
        const resolved = await resolveValue(input)
        inputs[name] = resolved.runtime
        identity[name] = resolved.stable
      }
    }
    return { inputs, identity }
  }

  supports(generator: Generator): boolean {
    return generator === "map" || generator === "frames"
  }

  /**
   * Everything else resolves generically to whatever the user's own
   * workflow does with `bindings.sourceImage`. The frame-set modes
   * (`animate`, `animate-pixminimax`, `animate-skeleton`, `interpolate`,
   * `edit-animation`) are the exception: they produce an ordered frame set,
   * and this adapter's revision path always writes a single output image
   * (see `submit`/`fetch` below) — a real structural gap, not a missing
   * binding, so they are rejected here rather than only failing once
   * `validate` runs.
   */
  supportsRevision(mode: RevisionMode): boolean {
    return !FRAME_SET_REVISION_MODES.includes(mode)
  }

  estimate(spec: ResolvedSpec): CostEstimate {
    return {
      unit: "free",
      amount: 0,
      candidates: spec.generator === "frames" ? 1 : resolvedOptions(spec).numImages,
    }
  }

  validate(spec: ResolvedSpec, styleImages: ResolvedStyleImage[]): void {
    const options = resolvedOptions(spec)
    // A committed source can be a revision parent in the same style, but it is
    // never submitted. Revision-only workflows therefore do not need the
    // text-to-image bindings that this placeholder spec would otherwise imply.
    // A frame set's source is different: it is a hand edit laid beside the
    // generated frames, so the set is still generated and validated as such.
    if (spec.source && !spec.revision && spec.generator !== "frames") return
    if (spec.width < 16 || spec.height < 16 || spec.width > 4096 || spec.height > 4096) {
      throw new Error("ComfyUI output dimensions must be between 16 and 4096 pixels")
    }
    if (styleImages.length) {
      throw new Error("ComfyUI styleImages are not supported yet; keep references inside the workflow")
    }
    if (spec.palette.length) {
      throw new Error("ComfyUI does not map PixelKiln palette values yet; encode palette control in the workflow")
    }
    if (spec.seed != null && !options.bindings.seed) {
      throw new Error("ComfyUI requires bindings.seed when the style declares a seed")
    }
    if (!options.bindings.width !== !options.bindings.height) {
      throw new Error("ComfyUI width and height bindings must be declared together")
    }
    if (!spec.revision && (!options.bindings.width || !options.bindings.height)) {
      throw new Error("ComfyUI text-to-image generation requires width and height bindings")
    }
    if (options.numImages > 1 && !options.bindings.batchSize) {
      throw new Error("ComfyUI numImages greater than 1 requires bindings.batchSize")
    }
    if (spec.generator === "frames") {
      if (!options.frames) throw new Error("ComfyUI frames generation requires providerOptions.comfyui.frames")
      if (options.numImages !== 1) throw new Error("ComfyUI frames generation requires numImages: 1")
      if (spec.revision) throw new Error("ComfyUI frame sets do not support asset revisions yet")
      const values = spec.providerInputs?.[options.frames.vary]
      if (!Array.isArray(values) || values.length < 2 || values.length > 64) {
        throw new Error(
          `ComfyUI frames.vary "${options.frames.vary}" requires a providerInputs array of 2–64 values`,
        )
      }
      if (options.frames.seedStep !== 0 && (spec.seed == null || !options.bindings.seed)) {
        throw new Error("ComfyUI frames.seedStep requires a style seed and bindings.seed")
      }
      if (
        spec.seed != null &&
        !Number.isSafeInteger(spec.seed + (values.length - 1) * options.frames.seedStep)
      ) {
        throw new Error("ComfyUI frame seed schedule exceeds JavaScript's safe integer range")
      }
    } else if (options.frames) {
      throw new Error("ComfyUI providerOptions.frames requires generator: frames")
    }
    if (spec.revision) {
      if (spec.revision.engine) {
        throw new Error(
          `ComfyUI has no "${spec.revision.engine}" revision engine; that selects PixelLab's Pro Flash edit/inpaint ` +
            "endpoints. Drop engine to run the revision through this style's own workflow.",
        )
      }
      if (spec.revision.sourceMembers) {
        throw new Error(
          `ComfyUI revisions read one source image; ${spec.revision.sourceAssetId} is a ` +
            `${spec.revision.sourceMembers.length}-member set (directions or frames)`,
        )
      }
      if (!options.bindings.sourceImage) {
        throw new Error("ComfyUI revisions require bindings.sourceImage")
      }
      if (spec.revision.mode === "inpaint" && !options.bindings.maskImage) {
        throw new Error("ComfyUI inpaint revisions require bindings.maskImage")
      }
      if (spec.revision.strength != null && !options.bindings.strength) {
        throw new Error("ComfyUI revision strength requires bindings.strength")
      }
      if (spec.revision.numColors != null || spec.revision.paletteImageFile || spec.revision.dithering) {
        throw new Error(
          "ComfyUI has no binding for numColors/paletteImage/dithering — those are PixelLab's " +
            "/reduce-colors parameters. A reduce-colors revision on ComfyUI is whatever your own " +
            "workflow does with bindings.sourceImage; write that behavior into the graph directly.",
        )
      }
      if (spec.revision.convention) {
        throw new Error(
          "ComfyUI has no binding for convention — that is PixelLab's /normal-map parameter. A normal-map " +
            "revision on ComfyUI is whatever your own workflow does; build the green-channel convention into the graph.",
        )
      }
      if (
        (!options.bindings.width || !options.bindings.height) &&
        spec.revision.sourceWidth != null &&
        spec.revision.sourceHeight != null &&
        (spec.width !== spec.revision.sourceWidth || spec.height !== spec.revision.sourceHeight)
      ) {
        throw new Error(
          "ComfyUI revisions without width/height bindings must keep the source dimensions",
        )
      }
    }
    validateWorkflowBindings(options.workflow, options)
  }

  rateLimit(): RateLimit {
    return { spacingMs: 0, maxInFlight: 1 }
  }

  async submit(
    spec: ResolvedSpec,
    styleImages: ResolvedStyleImage[],
    context?: SubmitContext,
    callOptions?: ProviderCallOptions,
  ): Promise<ProviderSubmission> {
    const client = this.scoped(callOptions)
    this.validate(spec, styleImages)
    const options = resolvedOptions(spec)
    const uploadedImages = new Map<string, string>()
    const bindInput = async (
      workflow: ComfyWorkflow,
      name: string,
      input: unknown,
    ): Promise<void> => {
      const binding = Object.hasOwn(options.bindings, name) ? options.bindings[name] : undefined
      if (!binding) throw new Error(`ComfyUI provider input "${name}" has no binding`)
      if (!isComfyImageInput(input)) {
        setBinding(workflow, binding, input)
        return
      }
      const bytes = await readFile(input.path)
      if (sha256(bytes) !== input.sha256) {
        throw new Error(`ComfyUI provider input "${name}" changed before upload`)
      }
      let uploaded = uploadedImages.get(input.sha256)
      if (!uploaded) {
        uploaded = await client.uploadImage(bytes, input.sha256, input.format)
        uploadedImages.set(input.sha256, uploaded)
      }
      setBinding(workflow, binding, uploaded)
    }
    const buildWorkflow = async (frameIndex?: number): Promise<ComfyWorkflow> => {
      const workflow = structuredClone(options.workflow)
      setBinding(workflow, options.bindings.prompt, spec.prompt)
      if (options.bindings.width) setBinding(workflow, options.bindings.width, spec.width)
      if (options.bindings.height) setBinding(workflow, options.bindings.height, spec.height)
      if (options.bindings.batchSize) setBinding(workflow, options.bindings.batchSize, options.numImages)
      if (spec.seed != null && options.bindings.seed) {
        const seed = frameIndex == null ? spec.seed : spec.seed + frameIndex * (options.frames?.seedStep ?? 0)
        setBinding(workflow, options.bindings.seed, seed)
      }
      for (const [name, input] of Object.entries(spec.providerInputs ?? {})) {
        const selected = Array.isArray(input)
          ? (frameIndex == null ? input : input[frameIndex])
          : input
        await bindInput(workflow, name, selected)
      }
      return workflow
    }

    const inputs = providerInputProvenance(spec.providerInputs)
    if (spec.generator === "frames") {
      const frames = options.frames!
      const values = spec.providerInputs![frames.vary] as unknown[]
      let promptIds: string[] = []
      if (context?.previousJobId) {
        const previous = decodeFrameSetJob(context.previousJobId)
        if (
          previous.outputNodeId !== options.outputNodeId ||
          previous.expectedCount !== values.length
        ) {
          throw new Error("Saved ComfyUI frame checkpoint does not match the current frame set")
        }
        promptIds = [...previous.promptIds]
      }
      for (let index = promptIds.length; index < values.length; index++) {
        promptIds.push(await client.submit(await buildWorkflow(index)))
        const frameJob = {
          expectedCount: values.length,
          promptIds: [...promptIds],
          outputNodeId: options.outputNodeId,
        }
        await context?.checkpoint({
          jobId: encodeFrameSetJob(frameJob),
          metadata: comfyFrameSubmissionMetadata(spec, frameJob),
          complete: promptIds.length === values.length,
        })
      }
      const frameJob = {
        expectedCount: values.length,
        promptIds,
        outputNodeId: options.outputNodeId,
      }
      return {
        jobId: encodeFrameSetJob(frameJob),
        metadata: comfyFrameSubmissionMetadata(spec, frameJob),
      }
    }

    const workflow = await buildWorkflow()
    if (spec.revision) {
      if (!spec.revision.sourceSha256 || !spec.revision.sourceFormat) {
        throw new Error("ComfyUI revision source is not ready")
      }
      const sourceBytes = await readFile(spec.revision.sourceFile)
      if (sha256(sourceBytes) !== spec.revision.sourceSha256) {
        throw new Error("ComfyUI revision source changed before upload")
      }
      const uploadedSource = await client.uploadImage(
        sourceBytes,
        spec.revision.sourceSha256,
        spec.revision.sourceFormat,
      )
      setBinding(workflow, options.bindings.sourceImage!, uploadedSource)

      if (spec.revision.maskFile) {
        if (!spec.revision.maskSha256 || !spec.revision.maskFormat) {
          throw new Error("ComfyUI revision mask is not ready")
        }
        const maskBytes = await readFile(spec.revision.maskFile)
        if (sha256(maskBytes) !== spec.revision.maskSha256) {
          throw new Error("ComfyUI revision mask changed before upload")
        }
        const uploadedMask = await client.uploadImage(
          maskBytes,
          spec.revision.maskSha256,
          spec.revision.maskFormat,
        )
        setBinding(workflow, options.bindings.maskImage!, uploadedMask)
      }
      if (spec.revision.strength != null) {
        setBinding(workflow, options.bindings.strength!, spec.revision.strength)
      }
    }
    const promptId = await client.submit(workflow)
    const metadata = {
      ...(Object.keys(inputs).length ? { inputs } : {}),
      ...(spec.revision
        ? {
            revision: {
              mode: spec.revision.mode,
              sourceAssetId: spec.revision.sourceAssetId,
              sourceSha256: spec.revision.sourceSha256,
              ...(spec.revision.maskSha256 ? { maskSha256: spec.revision.maskSha256 } : {}),
            },
          }
        : {}),
    }
    return {
      jobId: encodeJob(promptId, options.outputNodeId),
      ...(Object.keys(metadata).length ? { metadata } : {}),
    }
  }

  async poll(jobId: string, generator: Generator, context?: PollContext, callOptions?: ProviderCallOptions): Promise<JobState> {
    const client = this.scoped(callOptions)
    if (generator === "frames") {
      const frameJob = decodeFrameSetJob(jobId)
      if (frameJob.promptIds.length < frameJob.expectedCount) {
        return { status: "processing" }
      }
      const images: ComfyImage[] = []
      for (let index = 0; index < frameJob.promptIds.length; index++) {
        const promptId = frameJob.promptIds[index]!
        const history = await client.history(promptId)
        const entry = historyEntry(history, promptId)
        if (!entry) return { status: "processing" }
        const status = isObject(entry.status) ? entry.status : {}
        if (status.status_str === "error") {
          return { status: "failed", error: `frame ${index}: ${historyError(status)}` }
        }
        if (status.completed === false) return { status: "processing" }
        const output = outputImages(entry, frameJob.outputNodeId)
        if (output instanceof Error) {
          return { status: "failed", error: `frame ${index}: ${output.message}` }
        }
        if (output.length !== 1) {
          return {
            status: "failed",
            error: `frame ${index}: ComfyUI returned ${output.length} images, expected 1`,
          }
        }
        images.push(output[0]!)
      }
      const fps = context?.spec?.quality?.fps ?? 12
      const sources = images.map((image, index) => ({
        url: sourceRef(image),
        role: frameRole(index),
        mediaType: MediaType.PNG,
      }))
      return {
        status: "review-set",
        objectId: jobId,
        frameUrls: images.map((image) => this.client.viewUrl(image)),
        sources,
        fps,
        metadata: context?.spec
          ? comfyFrameMetadata(context.spec, frameJob, images, fps)
          : { frameSet: { count: images.length, fps, promptIds: frameJob.promptIds } },
      }
    }
    const { promptId, outputNodeId } = decodeJob(jobId)
    const history = await client.history(promptId)
    const entry = historyEntry(history, promptId)
    if (!entry) return { status: "processing" }

    const status = isObject(entry.status) ? entry.status : {}
    const statusText = typeof status.status_str === "string" ? status.status_str : ""
    if (statusText === "error") {
      return { status: "failed", error: historyError(status) }
    }
    if (status.completed === false) return { status: "processing" }

    const images = outputImages(entry, outputNodeId)
    if (images instanceof Error) return { status: "failed", error: images.message }
    const expected = context?.spec ? resolvedOptions(context.spec).numImages : null
    if (expected != null && images.length !== expected) {
      return {
        status: "failed",
        error: `ComfyUI output node "${outputNodeId}" returned ${images.length} image(s), expected ${expected}`,
      }
    }
    const metadata = context?.spec ? comfyMetadata(context.spec, promptId, outputNodeId, images) : {
      promptId,
      outputNodeId,
      outputCount: images.length,
    }
    if (images.length > 1) {
      return {
        status: "review",
        candidateUrls: images.map((image) => this.client.viewUrl(image)),
        metadata,
      }
    }
    const sourceUrl = sourceRef(images[0]!)
    return {
      status: "ready",
      objectId: `${promptId}#${outputNodeId}#0`,
      sourceUrl,
      sources: [{ url: sourceUrl, mediaType: MediaType.PNG }],
      metadata,
    }
  }

  async selectCandidate(
    jobId: string,
    index: number,
  ): Promise<{ objectId: string; sourceUrl: string | null }> {
    const { promptId, outputNodeId } = decodeJob(jobId)
    const history = await this.client.history(promptId)
    const entry = historyEntry(history, promptId)
    if (!entry) throw new Error(`ComfyUI prompt ${promptId} is not complete`)
    const images = outputImages(entry, outputNodeId)
    if (images instanceof Error) throw images
    const image = images[index]
    if (!image) throw new Error(`ComfyUI prompt ${promptId} has no candidate at index ${index}`)
    return {
      objectId: `${promptId}#${outputNodeId}#${index}`,
      sourceUrl: sourceRef(image),
    }
  }

  async download(url: string, callOptions?: ProviderCallOptions): Promise<Buffer> {
    return this.scoped(callOptions).download(url)
  }

  async checkConnection(callOptions?: ProviderCallOptions): Promise<void> {
    await this.scoped(callOptions).checkConnection()
  }

  /** The client, cancelled by the caller's signal when one is given. */
  private scoped(callOptions: ProviderCallOptions | undefined): ComfyUIClient {
    callOptions?.signal?.throwIfAborted()
    return this.client.withSignal(callOptions?.signal)
  }
}

function parseOptions(value: Record<string, unknown>): ResolvedComfyUIOptions {
  const allowed = new Set([
    "workflowFile", "outputNodeId", "numImages", "frames", "bindings", "workflow", "workflowSha256",
  ])
  const extra = Object.keys(value).filter((key) => !allowed.has(key))
  if (extra.length) throw new Error(`Unknown ComfyUI option(s): ${extra.join(", ")}`)
  const workflowFile = requiredString(value.workflowFile, "workflowFile")
  const outputNodeId = requiredString(value.outputNodeId, "outputNodeId")
  const numImages = value.numImages ?? 1
  if (!Number.isInteger(numImages) || Number(numImages) < 1 || Number(numImages) > 16) {
    throw new Error("ComfyUI numImages must be a whole number from 1 to 16")
  }
  if (!isObject(value.bindings)) throw new Error("ComfyUI bindings must be an object")
  const bindings = Object.fromEntries(
    Object.entries(value.bindings).map(([name, binding]) => [name, parseBinding(binding, name)]),
  ) as unknown as ComfyUIBindings
  if (!bindings.prompt) throw new Error("ComfyUI bindings.prompt must be an object")
  const frames = value.frames == null ? undefined : parseFrames(value.frames)
  if (frames) {
    if (BUILTIN_BINDINGS.has(frames.vary)) {
      throw new Error(`ComfyUI frames.vary must name a custom binding, not "${frames.vary}"`)
    }
    if (!Object.hasOwn(bindings, frames.vary)) {
      throw new Error(`ComfyUI frames.vary "${frames.vary}" has no matching binding`)
    }
  }
  const workflow = value.workflow == null ? undefined : parseWorkflow(value.workflow, workflowFile)
  const workflowSha256 = value.workflowSha256 == null
    ? undefined
    : requiredString(value.workflowSha256, "workflowSha256")
  return {
    workflowFile,
    outputNodeId,
    numImages: Number(numImages),
    bindings,
    ...(frames ? { frames } : {}),
    ...(workflow ? { workflow } : {}),
    ...(workflowSha256 ? { workflowSha256 } : {}),
  } as ResolvedComfyUIOptions
}

function parseFrames(value: unknown): { vary: string; seedStep: number } {
  if (!isObject(value)) throw new Error("ComfyUI frames must be an object")
  const extra = Object.keys(value).filter((key) => key !== "vary" && key !== "seedStep")
  if (extra.length) throw new Error(`Unknown ComfyUI frames field(s): ${extra.join(", ")}`)
  const vary = requiredString(value.vary, "frames.vary")
  const seedStep = value.seedStep ?? 0
  if (!Number.isSafeInteger(seedStep) || Math.abs(Number(seedStep)) > 1_000_000) {
    throw new Error("ComfyUI frames.seedStep must be a safe integer from -1000000 to 1000000")
  }
  return { vary, seedStep: Number(seedStep) }
}

function resolvedOptions(spec: ResolvedSpec): ResolvedComfyUIOptions {
  const options = parseOptions(spec.providerOptions)
  if (!options.workflow || !options.workflowSha256) {
    throw new Error("ComfyUI workflow options were not resolved from workflowFile")
  }
  return options
}

function parseBinding(value: unknown, name: string): ComfyUIBinding {
  if (!isObject(value)) throw new Error(`ComfyUI bindings.${name} must be an object`)
  const extra = Object.keys(value).filter((key) => key !== "nodeId" && key !== "input")
  if (extra.length) throw new Error(`Unknown ComfyUI bindings.${name} field(s): ${extra.join(", ")}`)
  return {
    nodeId: requiredString(value.nodeId, `bindings.${name}.nodeId`),
    input: requiredString(value.input, `bindings.${name}.input`),
  }
}

function parseWorkflow(value: unknown, label: string): ComfyWorkflow {
  if (!isObject(value) || !Object.keys(value).length) {
    throw new Error(`ComfyUI workflow is not a non-empty API-format object: ${label}`)
  }
  for (const [nodeId, node] of Object.entries(value)) {
    if (!isObject(node) || typeof node.class_type !== "string" || !isObject(node.inputs)) {
      throw new Error(`ComfyUI workflow node "${nodeId}" must contain class_type and inputs`)
    }
  }
  return value as ComfyWorkflow
}

function validateWorkflowBindings(workflow: ComfyWorkflow, options: ComfyUIOptions): void {
  const targets = new Map<string, string>()
  for (const [name, binding] of Object.entries(options.bindings)) {
    if (!binding) continue
    const node = workflow[binding.nodeId]
    if (!node) throw new Error(`ComfyUI ${name} binding refers to missing node "${binding.nodeId}"`)
    if (!Object.hasOwn(node.inputs, binding.input)) {
      throw new Error(
        `ComfyUI ${name} binding refers to missing input "${binding.input}" on node "${binding.nodeId}"`,
      )
    }
    const target = `${binding.nodeId}.${binding.input}`
    const prior = targets.get(target)
    if (prior) {
      throw new Error(`ComfyUI bindings.${name} and bindings.${prior} target the same input ${target}`)
    }
    targets.set(target, name)
  }
  if (!workflow[options.outputNodeId]) {
    throw new Error(`ComfyUI outputNodeId refers to missing node "${options.outputNodeId}"`)
  }
}

function setBinding(workflow: ComfyWorkflow, binding: ComfyUIBinding, value: unknown): void {
  const node = workflow[binding.nodeId]
  if (!node || !Object.hasOwn(node.inputs, binding.input)) {
    throw new Error(`ComfyUI binding ${binding.nodeId}.${binding.input} is unavailable`)
  }
  node.inputs[binding.input] = value
}

function historyEntry(history: unknown, promptId: string): JsonObject | null {
  if (!isObject(history)) throw new ProviderError("comfyui", "ComfyUI returned invalid history JSON")
  const entry = history[promptId]
  if (entry == null) return null
  if (!isObject(entry)) throw new ProviderError("comfyui", `ComfyUI returned invalid history for prompt ${promptId}`)
  return entry
}

function outputImages(entry: JsonObject, outputNodeId: string): ComfyImage[] | Error {
  if (!isObject(entry.outputs)) return new Error("ComfyUI completed without workflow outputs")
  const output = entry.outputs[outputNodeId]
  if (!isObject(output) || !Array.isArray(output.images)) {
    return new Error(`ComfyUI output node "${outputNodeId}" returned no images`)
  }
  const images: ComfyImage[] = []
  for (const value of output.images) {
    if (
      !isObject(value) ||
      typeof value.filename !== "string" ||
      typeof value.subfolder !== "string" ||
      value.type !== "output"
    ) {
      return new Error(`ComfyUI output node "${outputNodeId}" returned an invalid image record`)
    }
    images.push({ filename: value.filename, subfolder: value.subfolder, type: "output" })
  }
  if (!images.length) return new Error(`ComfyUI output node "${outputNodeId}" returned no images`)
  return images
}

function comfyMetadata(
  spec: ResolvedSpec,
  promptId: string,
  outputNodeId: string,
  images: ComfyImage[],
): JsonObject {
  const options = resolvedOptions(spec)
  const inputs = providerInputProvenance(spec.providerInputs)
  return {
    promptId,
    outputNodeId,
    outputCount: images.length,
    workflowFile: options.workflowFile,
    workflowSha256: options.workflowSha256,
    files: images.map((image) => ({ ...image })),
    ...(Object.keys(inputs).length ? { inputs } : {}),
    ...(spec.revision
      ? {
          revision: {
            mode: spec.revision.mode,
            sourceAssetId: spec.revision.sourceAssetId,
            sourceSha256: spec.revision.sourceSha256,
            ...(spec.revision.maskSha256
              ? { maskSha256: spec.revision.maskSha256 }
              : {}),
            ...(spec.revision.strength == null ? {} : { strength: spec.revision.strength }),
          },
        }
      : {}),
  }
}

function comfyFrameMetadata(
  spec: ResolvedSpec,
  job: FrameSetJob,
  images: ComfyImage[],
  fps: number,
): JsonObject {
  const options = resolvedOptions(spec)
  return {
    workflowFile: options.workflowFile,
    workflowSha256: options.workflowSha256,
    outputNodeId: job.outputNodeId,
    inputs: providerInputProvenance(spec.providerInputs),
    frameSet: {
      count: images.length,
      vary: options.frames!.vary,
      seedStep: options.frames!.seedStep,
      fps,
      promptIds: job.promptIds,
      frames: images.map((image, index) => ({ role: frameRole(index), ...image })),
    },
  }
}

function comfyFrameSubmissionMetadata(
  spec: ResolvedSpec,
  job: FrameSetJob,
): JsonObject {
  const options = resolvedOptions(spec)
  return {
    inputs: providerInputProvenance(spec.providerInputs),
    frameSet: {
      count: job.expectedCount,
      vary: options.frames!.vary,
      seedStep: options.frames!.seedStep,
      fps: spec.quality?.fps ?? 12,
      promptIds: job.promptIds,
    },
  }
}

function isImageBinding(workflow: ComfyWorkflow, binding: ComfyUIBinding): boolean {
  const node = workflow[binding.nodeId]
  return binding.input === "image" &&
    (node?.class_type === "LoadImage" || node?.class_type === "LoadImageMask")
}

function isComfyImageInput(value: unknown): value is ComfyUIImageInput {
  return isObject(value) &&
    value.kind === "image" &&
    typeof value.path === "string" &&
    typeof value.sha256 === "string" &&
    (value.format === "png" || value.format === "jpeg")
}

function providerInputProvenance(
  inputs: Record<string, unknown> | undefined,
): Record<string, unknown> {
  return Object.fromEntries(Object.entries(inputs ?? {}).map(([name, input]) => [
    name,
    Array.isArray(input)
      ? { kind: "sequence", values: input.map(providerInputValueProvenance) }
      : providerInputValueProvenance(input),
  ]))
}

function providerInputValueProvenance(input: unknown): unknown {
  return isComfyImageInput(input)
    ? { kind: "image", sha256: input.sha256, format: input.format }
    : { kind: "value", value: input }
}

function inputImageFormat(bytes: Buffer): "png" | "jpeg" | null {
  if (
    bytes.length >= 24 &&
    bytes.readUInt32BE(0) === 0x89504e47 &&
    bytes.readUInt32BE(4) === 0x0d0a1a0a &&
    bytes.toString("ascii", 12, 16) === "IHDR" &&
    bytes.readUInt32BE(16) > 0 &&
    bytes.readUInt32BE(20) > 0
  ) return "png"

  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  let offset = 2
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) return null
    while (bytes[offset] === 0xff) offset++
    const marker = bytes[offset++]
    if (marker == null || marker === 0xd9 || marker === 0xda) break
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (offset + 2 > bytes.length) return null
    const length = bytes.readUInt16BE(offset)
    if (length < 2 || offset + length > bytes.length) return null
    const isStartOfFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)
    if (isStartOfFrame) {
      if (length < 7) return null
      return bytes.readUInt16BE(offset + 3) > 0 && bytes.readUInt16BE(offset + 5) > 0
        ? "jpeg"
        : null
    }
    offset += length
  }
  return null
}

function encodeJob(promptId: string, outputNodeId: string): string {
  return `${promptId}#${encodeURIComponent(outputNodeId)}`
}

function frameRole(index: number): string {
  return `frame-${String(index).padStart(2, "0")}`
}

function encodeFrameSetJob(job: FrameSetJob): string {
  return `frames:${Buffer.from(JSON.stringify(job)).toString("base64url")}`
}

function decodeFrameSetJob(jobId: string): FrameSetJob {
  if (!jobId.startsWith("frames:")) throw new Error(`Invalid ComfyUI frame-set job id "${jobId}"`)
  let value: unknown
  try {
    value = JSON.parse(Buffer.from(jobId.slice(7), "base64url").toString("utf8"))
  } catch {
    throw new Error(`Invalid ComfyUI frame-set job id "${jobId}"`)
  }
  if (!isObject(value) || !Array.isArray(value.promptIds)) {
    throw new Error(`Invalid ComfyUI frame-set job id "${jobId}"`)
  }
  const expectedCount = value.expectedCount === undefined
    ? value.promptIds.length
    : value.expectedCount
  if (
    typeof value.outputNodeId !== "string" ||
    !value.outputNodeId ||
    typeof expectedCount !== "number" ||
    !Number.isSafeInteger(expectedCount) ||
    expectedCount < 2 ||
    expectedCount > 64 ||
    value.promptIds.length < 1 ||
    value.promptIds.length > expectedCount ||
    !value.promptIds.every((id) => typeof id === "string" && id.length > 0)
  ) {
    throw new Error(`Invalid ComfyUI frame-set job id "${jobId}"`)
  }
  return {
    expectedCount,
    outputNodeId: value.outputNodeId,
    promptIds: value.promptIds as string[],
  }
}

function decodeJob(jobId: string): { promptId: string; outputNodeId: string } {
  const split = jobId.lastIndexOf("#")
  if (split < 1 || split === jobId.length - 1) throw new Error(`Invalid ComfyUI job id "${jobId}"`)
  return {
    promptId: jobId.slice(0, split),
    outputNodeId: decodeURIComponent(jobId.slice(split + 1)),
  }
}

function sourceRef(image: ComfyImage): string {
  const url = new URL("comfyui://output")
  url.searchParams.set("filename", image.filename)
  url.searchParams.set("subfolder", image.subfolder)
  url.searchParams.set("type", image.type)
  return url.toString()
}

function parseSource(source: string): ComfyImage {
  let url: URL
  try {
    url = new URL(source)
  } catch {
    throw new Error("Invalid ComfyUI output reference")
  }
  const filename = url.searchParams.get("filename")
  const subfolder = url.searchParams.get("subfolder")
  const type = url.searchParams.get("type")
  if (url.protocol !== "comfyui:" || url.hostname !== "output" || !filename || subfolder == null || type !== "output") {
    throw new Error("Invalid ComfyUI output reference")
  }
  return { filename, subfolder, type }
}

function normalizeBaseUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error("COMFYUI_BASE_URL must be an absolute HTTP(S) URL")
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("COMFYUI_BASE_URL must use HTTP or HTTPS")
  }
  url.hash = ""
  url.search = ""
  return url.toString().replace(/\/$/, "")
}

function historyError(status: JsonObject): string {
  const messages = Array.isArray(status.messages) ? status.messages : []
  for (const message of messages) {
    if (!Array.isArray(message) || message[0] !== "execution_error" || !isObject(message[1])) continue
    const detail = message[1].exception_message
    if (typeof detail === "string" && detail.trim()) {
      return `ComfyUI execution failed: ${detail.trim().slice(0, 300)}`
    }
  }
  return "ComfyUI execution failed"
}

function apiError(value: unknown): string | null {
  if (!isObject(value)) return null
  const raw = typeof value.error === "string"
    ? value.error
    : isObject(value.error) && typeof value.error.message === "string"
      ? value.error.message
      : typeof value.message === "string"
        ? value.message
        : null
  const nodes = isObject(value.node_errors) ? Object.keys(value.node_errors) : []
  if (nodes.length) {
    return `${raw ? `${raw}; ` : ""}invalid workflow node(s): ${nodes.slice(0, 8).join(", ")}`
  }
  return raw?.trim().slice(0, 300) || null
}

function requiredString(value: unknown, name: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`ComfyUI ${name} must be a non-empty string`)
  return value.trim()
}

function isObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (!isObject(value)) return value
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, canonical(value[key])]),
  )
}
