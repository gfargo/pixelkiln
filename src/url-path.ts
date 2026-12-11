/**
 * Provider ids reach URL paths through encodeURIComponent, which leaves "."
 * and ".." alone, and `new URL` resolves those (and their %2e spellings)
 * against the path. Refuse a path with such a segment so a hand-edited
 * lockfile id cannot aim a request at another resource.
 */
export function assertNoDotSegments(provider: string, path: string): void {
  const pathname = path.split(/[?#]/, 1)[0]!
  for (const segment of pathname.split("/")) {
    if (/^(?:\.|%2e){1,2}$/i.test(segment)) {
      throw new Error(`Refusing ${provider} request path ${JSON.stringify(path)}: an id may not be "." or "..".`)
    }
  }
}
