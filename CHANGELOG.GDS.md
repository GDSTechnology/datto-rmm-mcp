# GDS datto-rmm-mcp — Fork Changelog

This file records how GDSTechnology/datto-rmm-mcp diverges from upstream
(`WYRE-AI/datto-rmm-mcp`, Apache-2.0). It is kept by hand; the automated
`CHANGELOG.md` is upstream's and is left as it was. Newest entry first.

---

## Unreleased — 2026-12-20 — Peel: our own image, no private registry, conditional S2S

- **Why:** GDS stops running vendor (WYRE) MCP images and waiting on WYRE for fixes. kvm1 ran
  `ghcr.io/wyre-ai/datto-rmm-mcp@sha256:03a2e8419a3d…` (18 tools), built from upstream commit
  `359e450` (2026-10-05, label `org.opencontainers.image.revision`). Upstream `main` has since moved
  to fail-closed S2S (#95), which kvm1's callers (n8n, the OpenAI tunnel client) cannot satisfy because
  they cannot sign `X-Gateway-S2S`. So this fork is based on `359e450`, not on upstream `main`.
- **Base:** branch `gds/peel-2026-12` starts at `359e450`, so the code and its 18 tools are exactly
  what kvm1 ran.
- **Vendored client:** `@wyre-ai/node-datto-rmm` (GitHub Packages, token-only) is replaced by the
  workspace package `packages/node-datto-rmm`, published here as `@gdstechnology/node-datto-rmm`.
  - Source: WYRE-AI/node-datto-rmm tag `v1.1.0` (`5f7dab8`), the same version kvm1's image
    contains. GDSTechnology/node-datto-rmm stops at 1.0.9, so the upstream tag was used.
  - Licence: Apache-2.0; its `LICENSE` is kept in `packages/node-datto-rmm/` and copied into the
    image. Upstream ships no NOTICE file.
  - The client has no runtime dependencies. It builds with `tsup` (ESM + CJS + types) as upstream,
    and `npm run build` / `npm test` at the root build and test it first.
  - Imports changed from `@wyre-ai/node-datto-rmm` to `@gdstechnology/node-datto-rmm`.
  - `.npmrc` (the `npm.pkg.github.com` scope mappings) is removed; the Dockerfile no longer takes
    a `GITHUB_TOKEN` build arg. `npm ci` needs only the public registry.
- **Authentication (conditional S2S):** at `359e450` enforcement is already conditional, and it
  stays that way:
  - `CONDUIT_S2S_SECRET` set: every `/mcp` request must carry a valid
    `X-Gateway-S2S: t=<unix>,v1=<hex>` (HMAC-SHA256 of `t=<unix>`, 300 s skew), exactly as upstream.
  - `CONDUIT_S2S_SECRET` unset: no S2S, `AUTH_MODE=env`, `MCP_HTTP_HOST=0.0.0.0` allowed, as the
    kvm1 image behaves today. New: one clear `WARNING` line at startup saying enforcement is off and
    the port must stay bound to `127.0.0.1` on the host. kvm1's port mapping is already
    localhost-only, so exposure is unchanged.
- **Upstream security fixes brought in:**
  - Runtime image runs `apk upgrade busybox busybox-binsh` (upstream #123: CVE-2026-124747,
    CVE-2026-38753, CVE-2026-38755, CVE-2025-60876).
  - Lockfile refreshed for upstream #120 (cross-spawn, zod) and any other high/critical advisory,
    so `npm audit --omit=dev` shows 0 critical and 0 high.
  - `engines.node` is `>=22.0.0` (upstream #118).
  - Not brought in: #95 fail-closed S2S (see above). The feature commits #101 (`datto_list_device_jobs`),
    #107 (site patches route fix, `datto_set_device_udf`) are left for a later, separate change so the
    peel keeps kvm1's tool set exactly.
- **Image:** `FROM node:26.15.1-alpine` (pinned) for both stages, non-root `USER datto`. Build
  with `scripts/build-image.sh` (from psarelay): `--platform linux/amd64`, tags `:<version>` and
  `:<short-sha>`, VERSION / COMMIT_SHA / BUILD_DATE baked into the labels, refuses a dirty tree.
  Image name `ghcr.io/gdstechnology/datto-rmm-mcp`.
