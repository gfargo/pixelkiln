import { describe, expect, it } from "vitest"
import http from "node:http"
import { serveGallery } from "../src/gallery/server.ts"
import { serveReviewPage } from "../src/pick/review-server.ts"
import type { GalleryBuild } from "../src/gallery/snapshot.ts"
import type { GalleryEditorHandlers } from "../src/gallery/editor.ts"
import type { GallerySkeletonHandlers } from "../src/gallery/skeleton.ts"

/**
 * A raw request, so a test can send the Host header a browser would send for
 * a page opened under some other name. `fetch` always derives Host from the
 * URL it is given.
 */
function request(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: string,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      let text = ""
      res.setEncoding("utf8")
      res.on("data", (chunk) => (text += chunk))
      res.on("end", () => resolve({ status: res.statusCode!, body: text }))
    })
    req.on("error", reject)
    if (body !== undefined) req.write(body)
    req.end()
  })
}

const SESSION = /"X-Pixelkiln-Session":"([0-9a-f]{32})"/

async function reviewServer() {
  let port = 0
  const applied: unknown[] = []
  const rerolled: unknown[] = []
  const done = serveReviewPage({
    open: false,
    html: ({ session, sessionHeader }) => `<script>const HEADERS = ${JSON.stringify({ [sessionHeader]: session })}</script>`,
    onReady: (url) => (port = Number(new URL(url).port)),
    handleApply: async (body) => {
      applied.push(body)
      return { ok: true }
    },
    handleRequest: async (method, url, body) => {
      if (method === "POST" && url === "/reroll") {
        rerolled.push(body)
        return { status: 202, body: { started: true } }
      }
      return undefined
    },
  })
  while (!port) await new Promise((r) => setTimeout(r, 5))
  const page = await request(port, "GET", "/", { Host: `127.0.0.1:${port}` })
  const token = SESSION.exec(page.body)?.[1]
  if (!token) throw new Error("no session token on the review page")
  const own = {
    Host: `127.0.0.1:${port}`,
    Origin: `http://127.0.0.1:${port}`,
    "Content-Type": "application/json",
    "X-Pixelkiln-Session": token,
  }
  return { port, token, own, applied, rerolled, done }
}

describe("review server request checks", () => {
  it("refuses a request addressed to any name but its own loopback host and port", async () => {
    const s = await reviewServer()
    const foreign = `attacker.example:${s.port}`
    const page = await request(s.port, "GET", "/", { Host: foreign })
    expect(page.status).toBe(421)
    expect(page.body).not.toContain(s.token)
    expect((await request(s.port, "GET", "/", { Host: `127.0.0.1:${s.port + 1}` })).status).toBe(421)

    const reroll = await request(
      s.port,
      "POST",
      "/reroll",
      { ...s.own, Host: foreign, Origin: `http://${foreign}` },
      JSON.stringify({ key: "hero" }),
    )
    expect(reroll.status).toBe(421)
    const apply = await request(s.port, "POST", "/apply", { ...s.own, Host: foreign, Origin: `http://${foreign}` }, "{}")
    expect(apply.status).toBe(421)
    expect(s.rerolled).toEqual([])
    expect(s.applied).toEqual([])

    expect((await request(s.port, "POST", "/apply", s.own, JSON.stringify({ selections: [] }))).status).toBe(200)
    await s.done
  })

  it("answers to 127.0.0.1 and localhost on its own port", async () => {
    const s = await reviewServer()
    const viaLocalhost = await request(s.port, "GET", "/", { Host: `localhost:${s.port}` })
    expect(viaLocalhost.status).toBe(200)
    expect(SESSION.exec(viaLocalhost.body)?.[1]).toBe(s.token)
    const reroll = await request(
      s.port,
      "POST",
      "/reroll",
      { ...s.own, Host: `localhost:${s.port}`, Origin: `http://localhost:${s.port}` },
      JSON.stringify({ key: "hero" }),
    )
    expect(reroll.status).toBe(202)
    expect(s.rerolled).toEqual([{ key: "hero" }])
    expect((await request(s.port, "POST", "/apply", s.own, "{}")).status).toBe(200)
    await s.done
  })

  it("refuses a write with no Origin unless the browser marks it same-origin", async () => {
    const s = await reviewServer()
    const { Origin: _origin, ...noOrigin } = s.own
    expect((await request(s.port, "POST", "/reroll", noOrigin, JSON.stringify({ key: "hero" }))).status).toBe(403)
    expect((await request(s.port, "POST", "/apply", noOrigin, "{}")).status).toBe(403)
    expect((await request(s.port, "POST", "/apply", { ...noOrigin, "Sec-Fetch-Site": "cross-site" }, "{}")).status).toBe(403)
    expect(s.rerolled).toEqual([])
    expect(s.applied).toEqual([])

    const sameOrigin = await request(s.port, "POST", "/apply", { ...noOrigin, "Sec-Fetch-Site": "same-origin" }, "{}")
    expect(sameOrigin.status).toBe(200)
    await s.done
  })

  it("refuses a write with a missing or wrong session token", async () => {
    const s = await reviewServer()
    const { "X-Pixelkiln-Session": _token, ...noToken } = s.own
    expect((await request(s.port, "POST", "/reroll", noToken, JSON.stringify({ key: "hero" }))).status).toBe(403)
    expect((await request(s.port, "POST", "/apply", noToken, "{}")).status).toBe(403)
    const wrong = { ...s.own, "X-Pixelkiln-Session": "0".repeat(32) }
    expect((await request(s.port, "POST", "/reroll", wrong, JSON.stringify({ key: "hero" }))).status).toBe(403)
    expect((await request(s.port, "POST", "/apply", wrong, "{}")).status).toBe(403)
    expect(s.rerolled).toEqual([])
    expect(s.applied).toEqual([])

    expect((await request(s.port, "POST", "/apply", s.own, "{}")).status).toBe(200)
    expect(s.applied).toEqual([{}])
    await s.done
  })
})

const emptyBuild = async (): Promise<GalleryBuild> =>
  ({ snapshot: { items: [] }, media: new Map() }) as unknown as GalleryBuild

describe("gallery request checks", () => {
  it("refuses a request addressed to any name but its own loopback host and port", async () => {
    const edited: unknown[] = []
    const server = await serveGallery({
      open: false,
      load: emptyBuild,
      edit: async (body) => {
        edited.push(body)
        return emptyBuild()
      },
    })
    const port = Number(new URL(server.url).port)
    const foreign = `attacker.example:${port}`
    try {
      const page = await request(port, "GET", "/", { Host: foreign })
      expect(page.status).toBe(421)
      expect(page.body).not.toContain(server.session!)
      expect((await request(port, "GET", "/api/gallery.json", { Host: foreign })).status).toBe(421)
      const write = await request(
        port,
        "POST",
        "/api/edit",
        { Host: foreign, Origin: `http://${foreign}`, "Content-Type": "application/json", "X-Pixelkiln-Session": server.session! },
        JSON.stringify({ x: 1 }),
      )
      expect(write.status).toBe(421)
      expect(edited).toEqual([])

      expect((await request(port, "GET", "/api/gallery.json", { Host: `127.0.0.1:${port}` })).status).toBe(200)
      expect((await request(port, "GET", "/api/gallery.json", { Host: `localhost:${port}` })).status).toBe(200)
      const own = await request(
        port,
        "POST",
        "/api/edit",
        { Host: `localhost:${port}`, Origin: `http://localhost:${port}`, "Content-Type": "application/json", "X-Pixelkiln-Session": server.session! },
        JSON.stringify({ x: 1 }),
      )
      expect(own.status).toBe(200)
      expect(edited).toEqual([{ x: 1 }])
    } finally {
      await server.close()
    }
  })

  it("refuses a write with no Origin", async () => {
    const edited: unknown[] = []
    const server = await serveGallery({
      open: false,
      load: emptyBuild,
      edit: async (body) => {
        edited.push(body)
        return emptyBuild()
      },
    })
    const port = Number(new URL(server.url).port)
    try {
      const res = await request(
        port,
        "POST",
        "/api/edit",
        { Host: `127.0.0.1:${port}`, "Content-Type": "application/json", "X-Pixelkiln-Session": server.session! },
        JSON.stringify({ x: 1 }),
      )
      expect(res.status).toBe(403)
      expect(edited).toEqual([])
    } finally {
      await server.close()
    }
  })

  it("answers a failing skeleton status or editor file with an error instead of crashing", async () => {
    const skeleton = {
      estimate: async () => {
        throw new Error("unused")
      },
      status: () => {
        throw new Error("skeleton session is unreadable")
      },
    } as unknown as GallerySkeletonHandlers
    const editor = {
      status: async () => ({ installed: false }),
      install: async () => ({ installed: false }),
      file: async () => {
        throw new Error("editor build is unreadable")
      },
    } as unknown as GalleryEditorHandlers
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    process.on("unhandledRejection", onUnhandled)
    const server = await serveGallery({ open: false, load: emptyBuild, skeleton, editor })
    try {
      const status = await fetch(new URL("/api/skeleton", server.url))
      expect(status.status).toBe(500)
      expect(await status.text()).toContain("skeleton session is unreadable")
      const file = await fetch(new URL("/editor/v1/index.html", server.url))
      expect(file.status).toBe(500)
      expect(await file.text()).toContain("editor build is unreadable")
      // Still serving after both failures.
      expect((await fetch(new URL("/api/gallery.json", server.url))).status).toBe(200)
      await new Promise((r) => setTimeout(r, 20))
      expect(unhandled).toEqual([])
    } finally {
      process.off("unhandledRejection", onUnhandled)
      await server.close()
    }
  })
})
