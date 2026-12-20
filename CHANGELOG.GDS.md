# GDS datto-rmm-mcp — Fork Changelog

This file records how GDSTechnology/datto-rmm-mcp diverges from upstream
(`WYRE-AI/datto-rmm-mcp`, Apache-2.0). It is kept by hand; the automated
`CHANGELOG.md` is upstream's and is left as it was. Newest entry first.

---

## Unreleased — 2026-12-20 — Track upstream main (b540bb9), S2S stays conditional

- **Why:** GDS wants upstream's later work (new tools, the site patches fix, fail-closed S2S when a
  secret is configured) without losing the peel. `upstream/main` is merged into
  `gds/peel-2026-12` (a merge, not a rebase, so both histories are kept).
- **Upstream base:** WYRE-AI/datto-rmm-mcp `main` at `b540bb9` (2026-12-18). Upstream PRs now
  included on top of `359e450`:
  - #95 fail-closed S2S auth for HTTP MCP (CWE-306) — taken with one change, see below
  - #99 docs: remove the Smithery hosted install (`smithery.yaml` deleted)
  - #101 `datto_list_device_jobs` (find job UIDs for a device via the activity log)
  - #107 site patches route fix (WYREAI-805) and `datto_set_device_udf` (WYREAI-745)
  - #118 / #119 Node 26 (`engines.node >=22`), #120 cross-spawn and zod, #123 busybox
    (#118–#123 were already applied in the peel; the merge now records them as upstream's)
- **Tools:** 18 → 20. Added `datto_list_device_jobs` (read-only) and `datto_set_device_udf`
  (write: sets udf1–udf300 on one device). No tool removed or renamed.
- **Authentication (conditional S2S, kept):** upstream #95 makes HTTP refuse to start without
  `CONDUIT_S2S_SECRET` and adds `MCP_ALLOW_INSECURE_DEV=1`, a loopback-only bypass. kvm1 runs
  `AUTH_MODE=env` with no secret and callers that cannot sign, so this fork keeps S2S conditional:
  - Secret set: upstream's code as is — the known-placeholder refusal (`changeme`,
    `your-s2s-secret`, …), `verifyS2sHeader` before any credential is read, `MCP_HTTP_HOST`
    honored, default `0.0.0.0`.
  - Secret unset or empty (or whitespace): starts with one `WARNING` line, no S2S check, binds
    `MCP_HTTP_HOST` (default `0.0.0.0`).
  - `MCP_ALLOW_INSECURE_DEV` and its loopback forcing are removed; the variable is ignored.
  - An explicit `AUTH_MODE` always wins (default `env`). Upstream's gateway-mode hardening is
    kept: `AUTH_MODE=gateway` requires `X-Datto-API-Key` / `X-Datto-API-Secret` on each request
    and never falls back to `DATTO_*` env credentials.
  - `src/__tests__/http-fail-closed.test.ts` is adapted: the empty-secret and insecure-dev
    refusals are replaced by tests for the conditional behaviour (start + one WARNING, 0.0.0.0,
    unsigned env-mode request served, explicit gateway mode still 401 without headers).
- **Vendored client unchanged:** upstream `main` still depends on `node-datto-rmm ^1.1.0`, and the
  new tools use only `devices.setUdf` (present in v1.1.0) and a direct `/v2/activity-logs` call,
  so `packages/node-datto-rmm` stays at WYRE-AI/node-datto-rmm `v1.1.0` (`5f7dab8`). The new files'
  imports point at `@gdstechnology/node-datto-rmm`. No `@wyre*` package and no
  `npm.pkg.github.com` in package.json, the lockfile, the Dockerfile or `.npmrc` (absent).
- **Lockfile:** regenerated with `npm install --package-lock-only` in `node:26.15.1-alpine`
  (only `engines.node` changed). `npm audit --omit=dev`: 0 vulnerabilities.
- **Image:** as in the peel — `node:26.15.1-alpine`, non-root `USER datto`, busybox
  upgrade, healthcheck. Fix: the healthcheck now calls `http://127.0.0.1:8080/health`. With
  `localhost`, busybox wget in node:26 alpine tried `::1` only, so the container never became
  healthy (the peel image `:1ec38da` and upstream have the same bug; the server binds IPv4
  `0.0.0.0`).
- **Docs:** README and `.env.example` describe the conditional S2S; `MCP_ALLOW_INSECURE_DEV` is
  gone from both. The compose file is upstream's (gateway mode, needs a secret, loopback publish);
  kvm1 uses its own compose.

---

## 2026-12-20 — Peel: our own image, no private registry, conditional S2S (superseded base: see above)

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
