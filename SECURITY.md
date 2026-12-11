# Security policy

## Supported versions

Security fixes target `main` and the latest npm release. Older versions may
need to upgrade before a fix is backported.

## Reporting a vulnerability

Please use GitHub's private vulnerability report for this repository when it is
available under the **Security** tab. If that option is unavailable, open a
minimal issue asking for a private contact channel and do not include exploit
steps, credentials, private URLs, or affected user data in the issue.

Useful reports include:

- the affected version or commit;
- the smallest safe reproduction;
- expected and observed behavior;
- impact and whether provider quota, local files, credentials, or account
  objects are at risk;
- suggested mitigation, if known.

Please allow the maintainer time to reproduce and coordinate a fix before
public disclosure. Credit and disclosure timing will be coordinated with the
reporter.

## Sensitive areas

PixelKiln handles provider credentials, paid API actions, remote object deletion,
local output paths, a localhost review server, generated HTML containing
provider data, and a downloaded editor build served to the browser. Temporary provider result URLs can also contain signing
credentials in their query string. Reports involving authentication leakage, path traversal,
cross-origin review actions, HTML/script injection, unsafe overwrite/delete
behavior, lockfile corruption, or budget bypass are security relevant.

Never attach a real `PIXELLAB_API_KEY`, `RD_API_KEY`, `SCENARIO_SDK_API_KEY`,
`SCENARIO_SDK_API_SECRET`, `.env` file, private
provider URL, or unredacted lockfile from a confidential project to a public
report.

PixelKiln keeps durable provider references in lockfiles when an adapter can
refresh an expiring result. After successful ingestion it removes signed URLs,
inline data URLs, and local file URLs from settled lock entries. A failed
download may retain its source locally so `fetch` can retry, but that in-flight
lockfile should not be committed. `npm run test:security` checks every tracked
JSON file for credential-bearing URLs and reports only the file and JSON path,
never the sensitive value.

The local servers (`pick`, `salvage`, and `gallery`) bind to 127.0.0.1 and
answer only to `127.0.0.1` or `localhost` on the port they listen on; any other
Host header is refused before a route runs. Every state-changing request must
carry one of those origins (or, with no Origin, be marked same-origin by the
browser) and the per-run session token embedded in the served page. A report
that another site can read a local page, learn its token, or make one of these
servers act is security relevant.

The in-browser editor is fetched from a PixelKiln GitHub release and verified
file by file against SHA-256 hashes pinned inside the package before anything
is served; `PIXELKILN_EDITOR_URL` changes where the bytes come from but not
what is accepted. The gallery serves it only under the pinned release path and
only the pinned file names, with a Content-Security-Policy that keeps the
editor page to its own files and lets only the gallery frame it. A report that
the editor can be served from another location, that verification can be
bypassed, or that the editor page can reach beyond its origin is security
relevant.
