import { randomBytes, timingSafeEqual } from "node:crypto"
import type { IncomingMessage } from "node:http"

/**
 * Request checks shared by the local servers (the gallery and the review
 * pages). Both bind to 127.0.0.1 only, but binding to loopback is not enough
 * on its own: a page on another site can point its own hostname at 127.0.0.1
 * and then reach the server as if it were same-origin. These checks pin every
 * request to the names this server is actually opened under.
 */

/** The header that carries a server's per-session token on every write. */
export const SESSION_HEADER = "X-Pixelkiln-Session"

/** A fresh, unguessable session token for one server run. */
export function mintSessionToken(): string {
  return randomBytes(16).toString("hex")
}

/** The Host values a loopback server bound to `port` answers to. */
export function loopbackHosts(port: number): string[] {
  return [`127.0.0.1:${port}`, `localhost:${port}`]
}

/** The page origins a loopback server bound to `port` serves. */
export function loopbackOrigins(port: number): string[] {
  return loopbackHosts(port).map((host) => `http://${host}`)
}

/** The port this request arrived on, which is the port the server is bound to. */
function boundPort(req: IncomingMessage): number | undefined {
  return req.socket.localPort
}

/**
 * True when the request's Host header names this server by one of its
 * loopback names and its bound port. Anything else (another hostname, another
 * port, no Host at all) is refused, whatever address it resolved to.
 */
export function hostIsLoopback(req: IncomingMessage): boolean {
  const port = boundPort(req)
  const host = req.headers.host?.toLowerCase()
  return port !== undefined && host !== undefined && loopbackHosts(port).includes(host)
}

/**
 * True when a state-changing request comes from a page this server served.
 * The browser sends Origin on every same-origin POST it makes; it must be one
 * of this server's loopback origins. A request with no Origin is accepted only
 * when the browser marks it `Sec-Fetch-Site: same-origin`.
 */
export function writeIsSameOrigin(req: IncomingMessage): boolean {
  const port = boundPort(req)
  if (port === undefined) return false
  const origin = req.headers.origin
  if (origin !== undefined) return loopbackOrigins(port).includes(origin.toLowerCase())
  return req.headers["sec-fetch-site"] === "same-origin"
}

/** Constant-time comparison of the session header against the expected token. */
export function sessionMatches(req: IncomingMessage, session: string): boolean {
  const sent = req.headers[SESSION_HEADER.toLowerCase()]
  if (typeof sent !== "string") return false
  const a = Buffer.from(sent)
  const b = Buffer.from(session)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Status and text for a request addressed to a name this server does not answer to. */
export const MISDIRECTED = {
  status: 421,
  message: "this local server answers only to 127.0.0.1 or localhost on its own port",
} as const
