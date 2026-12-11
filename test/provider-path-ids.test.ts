import { afterEach, describe, expect, it, vi } from "vitest"
import { PixelLabClient } from "../src/client.ts"
import { assertNoDotSegments } from "../src/url-path.ts"

// A lockfile is hand-editable, so an id read from it is untrusted input. It
// must stay one path segment and never resolve to another resource.
const HOSTILE = "../characters/victim"

type Call = (client: PixelLabClient, id: string) => Promise<unknown>

const CALLS: Array<[string, string, Call, string]> = [
  ["getTilesPro", "GET", (c, id) => c.getTilesPro(id), "/v2/tiles-pro/"],
  ["getTileset", "GET", (c, id) => c.getTileset(id), "/v2/tilesets/"],
  ["getIsometricTile", "GET", (c, id) => c.getIsometricTile(id), "/v2/isometric-tiles/"],
  ["getObject", "GET", (c, id) => c.getObject(id), "/v2/objects/"],
  ["getMapObject", "GET", (c, id) => c.getMapObject(id), "/v2/map-objects/"],
  ["selectFrames", "POST", (c, id) => c.selectFrames(id, [0]), "/v2/objects/"],
  ["deleteObject", "DELETE", (c, id) => c.deleteObject(id), "/v2/objects/"],
  ["dismissReview", "POST", (c, id) => c.dismissReview(id), "/v2/objects/"],
  ["setTags", "PATCH", (c, id) => c.setTags(id, ["a"]), "/v2/objects/"],
]

describe("provider ids in URL paths", () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each(CALLS)("%s keeps a hostile id inside one encoded path segment", async (_name, method, call, prefix) => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })))
    await call(new PixelLabClient("key"), HOSTILE).catch(() => undefined)
    const [input, init] = vi.mocked(fetch).mock.calls[0]!
    const url = new URL(String(input))
    expect(url.pathname.startsWith(`${prefix}..%2Fcharacters%2Fvictim`)).toBe(true)
    expect(url.pathname).not.toContain("/characters/victim")
    expect((init as RequestInit | undefined)?.method ?? "GET").toBe(method)
  })

  it.each(["..", "."])("refuses the dot segment %j before any request", async (id) => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }))
    vi.stubGlobal("fetch", fetchMock)
    const client = new PixelLabClient("key")
    await expect(client.deleteObject(id)).rejects.toThrow(/may not be "\." or "\.\."/)
    await expect(client.setTags(id, [])).rejects.toThrow(/may not be "\." or "\.\."/)
    await expect(client.getCharacter(id)).rejects.toThrow(/may not be "\." or "\.\."/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("accepts ordinary ids, query strings and empty trailing segments", () => {
    expect(() => assertNoDotSegments("X", "/objects/abc.def/tags")).not.toThrow()
    expect(() => assertNoDotSegments("X", "/objects?limit=1&offset=..")).not.toThrow()
    expect(() => assertNoDotSegments("X", "history/..x")).not.toThrow()
    expect(() => assertNoDotSegments("X", "/assets/")).not.toThrow()
    expect(() => assertNoDotSegments("X", "/assets/../models")).toThrow(/Refusing X request path/)
    expect(() => assertNoDotSegments("X", "history/%2E%2e")).toThrow(/Refusing X request path/)
    expect(() => assertNoDotSegments("X", "/jobs/.%2e?x=1")).toThrow(/Refusing X request path/)
  })
})
