/**
 * What a browser on a review page sends: the page's own Origin and the session
 * token the page was served with. Tests that drive a review server (`pick`,
 * `salvage`) read the token from the page the same way the page script does.
 */
export function tokenIn(page: string): string {
  const token = /"X-Pixelkiln-Session":"([0-9a-f]{32})"/.exec(page)?.[1]
  if (!token) throw new Error("the review page carries no session token")
  return token
}

export async function reviewToken(url: string): Promise<string> {
  return tokenIn(await (await fetch(url)).text())
}

/** Headers a same-origin POST from a page already fetched from `url` carries. */
export function pageHeaders(url: string, page: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Origin: new URL(url).origin,
    "X-Pixelkiln-Session": tokenIn(page),
  }
}

/** Headers a same-origin POST from the served page carries. */
export async function reviewHeaders(url: string): Promise<Record<string, string>> {
  return pageHeaders(url, await (await fetch(url)).text())
}

/** POST JSON to a review server route as its own page would. */
export async function reviewPost(
  url: string,
  route: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return fetch(url + route, {
    method: "POST",
    headers: { ...(await reviewHeaders(url)), ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  })
}
