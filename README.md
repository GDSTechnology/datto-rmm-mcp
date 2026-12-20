# Datto RMM MCP Server

MCP server for Datto RMM, enabling Claude to interact with your Datto RMM account.

## One-Click Deployment

> [!NOTE]
> **GDS Technology fork.** This is GDSTechnology/datto-rmm-mcp, our own copy of
> [WYRE-AI/datto-rmm-mcp](https://github.com/WYRE-AI/datto-rmm-mcp) (Apache-2.0),
> tracking upstream `main` as of `b540bb9` (it includes #95, #99, #101, #107, #118, #119,
> #120 and #123, so the new tools `datto_list_device_jobs` and `datto_set_device_udf`).
> How it differs from upstream is in [CHANGELOG.GDS.md](CHANGELOG.GDS.md). In short:
>
> - **No private registry.** The Datto RMM client is vendored as the workspace package
>   [`packages/node-datto-rmm`](packages/node-datto-rmm) (from WYRE-AI/node-datto-rmm v1.1.0,
>   Apache-2.0), so `npm ci` and `docker build` need only the public npm registry and no token.
> - **S2S is conditional.** With `CONDUIT_S2S_SECRET` set, every `/mcp` request must carry a
>   valid `X-Gateway-S2S: t=<unix>,v1=<hex>` header (HMAC-SHA256) and a known placeholder
>   refuses to start, as upstream (#95). With it unset or empty, the server starts without S2S,
>   binds `MCP_HTTP_HOST` (default `0.0.0.0`) and logs one warning. Upstream's
>   `MCP_ALLOW_INSECURE_DEV` is not used. Bind the host port to `127.0.0.1` in that case.
> - **Image:** `ghcr.io/gdstechnology/datto-rmm-mcp`, built with `scripts/build-image.sh`.
>
> The one-click deploy buttons below point at upstream and are kept for reference only.

[![Deploy to DO](https://www.deploytodo.com/do-btn-blue.svg)](https://cloud.digitalocean.com/apps/new?repo=https://github.com/WYRE-AI/datto-rmm-mcp/tree/main)

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/WYRE-AI/datto-rmm-mcp)

> [!NOTE]
> The DigitalOcean target builds the full Docker image and runs the complete MCP
> server over HTTP — this is the recommended path for operators. This repo has no
> Cloudflare Workers entrypoint (`src/worker.ts`), so the Workers button is not a
> supported target yet; prefer DigitalOcean or the prebuilt container image
> (`ghcr.io/wyre-ai/datto-rmm-mcp`).

## Features

- **Device Management**: List, search, and get details for devices
- **Alert Management**: View and resolve alerts
- **Interactive Alert Card (MCP Apps)**: `datto_get_alert` renders as an interactive card in MCP Apps hosts (Claude Desktop/web) with an in-card "Resolve alert" round-trip; neutral by default, brandable via `window.__BRAND__` injection or `MCP_BRAND_*` env vars; plain-JSON behavior is unchanged in other hosts
- **Site Management**: List and view site details
- **Quick Jobs**: Run quick jobs on devices
- **Audit Data**: Retrieve full device audit or software inventory

## Installation

### Via MCP Gateway (Recommended)

This server is designed to work with the [MCP Gateway](https://github.com/wyre-technology/mcp-gateway) which handles authentication and credential management.

On HTTP, the gateway proves it is the caller with `X-Gateway-S2S`. The value is `t=<unix seconds>,v1=<hex hmac-sha256>`. The MAC is HMAC-SHA256 over the ASCII string `t=<unix seconds>` (the same prefix that appears in the header), keyed with `CONDUIT_S2S_SECRET`. The timestamp must be within 300 seconds of the server clock. A missing or invalid header is `401`. The secret is never written to logs.

#### Attributing jobs to the end user

Datto RMM records the API account that created a job and offers no way to
override it, so on a shared service account every quick job in the console
reads as the integration rather than the person who asked for it.

If the gateway sends an `X-Mcp-User-Upn` header, that identity is appended to
the job name, which is the only field that reaches the console's activity
list:

```
Restart Service [someone@example.com]
```

**Only honoured when `AUTH_MODE=gateway`.** Without a gateway in front, the
header is whatever the caller chose to send, so attributing a job to it would
look authoritative while being self-declared. It is advisory labelling in
either case and never affects authorization. Brackets and control characters
are stripped from the value, and it is length-capped, so the suffix cannot be
forged or made to corrupt the name.

### Local Development

All dependencies come from the public npm registry; the Datto RMM client is the
workspace package `packages/node-datto-rmm`, built first by `npm run build`:

```bash
npm ci
npm run build
npm start
```

## Configuration

Copy [`.env.example`](.env.example). Stdio and `AUTH_MODE=env` read vendor credentials from the environment. Gateway mode does not.

| Variable | Required | Description |
|----------|----------|-------------|
| `DATTO_API_KEY` | For stdio and `AUTH_MODE=env` | Datto RMM API key |
| `DATTO_API_SECRET` | For stdio and `AUTH_MODE=env` | Datto RMM API secret |
| `DATTO_PLATFORM` | No | API platform: `pinotage`, `merlot`, `concord` (default), `vidal`, `zinfandel`, or `syrah` |
| `MCP_TRANSPORT` | No | `stdio` (default) or `http` |
| `AUTH_MODE` | No | `env` (image default) or `gateway` (Compose default). Gateway mode requires `X-Datto-API-Key` and `X-Datto-API-Secret` on each `/mcp` request and never falls back to `DATTO_*`. `env` uses those variables only after S2S auth succeeds (when S2S is on). |
| `CONDUIT_S2S_SECRET` | No (GDS fork) | Service-to-service secret. **Set:** every `/mcp` request needs a valid `X-Gateway-S2S`, and the HTTP server logs an error and exits non-zero when the value is a known placeholder (`changeme`, `placeholder`, `your-s2s-secret`, `replace-with-a-real-secret`, and the other example values in code). **Unset or empty:** HTTP starts with one `WARNING` and no S2S check; keep the port reachable only by trusted callers. The gateway-mode Compose service will not start without it. Never commit a real value. Generate one with `openssl rand -hex 32`. |
| `MCP_HTTP_HOST` | No | Bind address when `MCP_TRANSPORT=http`, honored with or without `CONDUIT_S2S_SECRET`. Defaults to `0.0.0.0`. The container image sets `0.0.0.0`. |
| `MCP_HTTP_PORT` | No | HTTP port. Defaults to `8080`. |

`/health` stays unauthenticated and does not read credentials. The stdio transport does not use `CONDUIT_S2S_SECRET`.

When used with the MCP Gateway in single-tenant `AUTH_MODE=env`, credentials may also be injected via `X_API_KEY` and `X_API_SECRET` environment variables. That path still requires a valid `X-Gateway-S2S` header on HTTP when `CONDUIT_S2S_SECRET` is set.

### HTTP authentication

With `MCP_TRANSPORT=http` and `CONDUIT_S2S_SECRET` set, every `/mcp` request must include `X-Gateway-S2S: t=<unix seconds>,v1=<hex hmac-sha256 of the string t=...>`. A missing or invalid header returns 401 before any vendor credential is read.

In `AUTH_MODE=gateway`, `/mcp` also requires `X-Datto-API-Key` and `X-Datto-API-Secret` (`X-Datto-Platform` is optional). Those headers are the only credential source for that request. A request missing them returns 401 and does not fall back to `DATTO_API_KEY` / `DATTO_API_SECRET`.

### Platform Selection

Datto RMM uses regional API endpoints. Select the platform that matches your account:

| Platform | Region/Description |
|----------|-------------------|
| `pinotage` | South Africa |
| `merlot` | Europe |
| `concord` | US East (default) |
| `vidal` | Canada |
| `zinfandel` | US West |
| `syrah` | Australia |

## Available Tools

Tools that only read data from Datto RMM carry `annotations: { readOnlyHint: true }`
in their `tools/list` definition. Clients that support this MCP hint (e.g.
Microsoft 365 Copilot / Copilot Studio) can use it to skip the per-call
confirmation prompt for those tools. Tools that create, update, resolve, or
run anything are never annotated as read-only.

| Tool | Description | Read-only |
|------|-------------|-----------|
| `datto_list_devices` | List devices with optional site filter | Yes |
| `datto_find_device` | Find a device by hostname (exact or partial match) and resolve its UID | Yes |
| `datto_get_device` | Get device details by UID | Yes |
| `datto_list_alerts` | List open alerts with optional site filter | Yes |
| `datto_get_alert` | Get alert details by UID (renders as an interactive card in MCP Apps hosts) | Yes |
| `datto_resolve_alert` | Resolve an alert | No |
| `datto_list_sites` | List all sites | Yes |
| `datto_get_site` | Get site details | Yes |
| `datto_list_components` | List components (find a componentUid and its expected `variables` for datto_run_quickjob), optionally by name substring | Yes |
| `datto_run_quickjob` | Run a quick job on a device (returns a job UID for use with the job tools below) | No |
| `datto_get_job` | Get status/details for a quick job by UID | Yes |
| `datto_get_job_components` | Get the components that make up a quick job | Yes |
| `datto_get_job_results` | Get a quick job's result for a specific device | Yes |
| `datto_get_job_stdout` | Get a quick job's captured stdout for a specific device | Yes |
| `datto_get_job_stderr` | Get a quick job's captured stderr for a specific device | Yes |
| `datto_list_device_jobs` | List recent job runs on a device (newest first, optional date window and name filter) to find a job UID for the job tools above. Needs the API user's Audit: View permission | Yes |
| `datto_get_device_audit` | Get device audit data (full or software only) | Yes |
| `datto_get_device_patches` | Get Windows patch installation status for a device | Yes |
| `datto_get_site_patches` | Get Windows patch installation status across all devices in a site | Yes |
| `datto_set_device_udf` | Set user-defined fields (udf1-udf300) on a device | No |

## Docker

### Use the prebuilt image (no build, no token)

The image listens on `0.0.0.0` inside the container (`MCP_HTTP_HOST`) and defaults to `AUTH_MODE=env`. Publish the port on loopback. Pass `CONDUIT_S2S_SECRET` to require signed requests; a known placeholder refuses to start. Without it (GDS fork) HTTP starts with one warning and no S2S check. This fork's image is `ghcr.io/gdstechnology/datto-rmm-mcp`; the commands below still show upstream's.

```bash
docker pull ghcr.io/wyre-ai/datto-rmm-mcp:latest

docker run \
  -e CONDUIT_S2S_SECRET="$CONDUIT_S2S_SECRET" \
  -e DATTO_API_KEY=xxx \
  -e DATTO_API_SECRET=xxx \
  -e DATTO_PLATFORM=concord \
  -p 127.0.0.1:8080:8080 \
  ghcr.io/wyre-ai/datto-rmm-mcp:latest
```

The image is public and pulls anonymously, so this path needs no GitHub token at all.

Gateway mode does not read those vendor variables. Credentials arrive on each request, and the request must also carry `X-Gateway-S2S` signed with `CONDUIT_S2S_SECRET`:

```bash
docker run \
  -e CONDUIT_S2S_SECRET="$CONDUIT_S2S_SECRET" \
  -e AUTH_MODE=gateway \
  -p 127.0.0.1:8080:8080 \
  ghcr.io/wyre-ai/datto-rmm-mcp:latest
```

Compose refuses to start when `CONDUIT_S2S_SECRET` is unset, sets `AUTH_MODE=gateway`, does not inject `DATTO_API_KEY` or `DATTO_API_SECRET`, and publishes `127.0.0.1:8080:8080`:

```bash
CONDUIT_S2S_SECRET="$CONDUIT_S2S_SECRET" docker compose up
```

### Build from source

No token is needed. For a traceable image (version, commit and build date baked in,
tagged `:<version>` and `:<short-sha>`), use `scripts/build-image.sh`, which refuses a
dirty tree. A plain build works too:

```bash
docker build --platform linux/amd64 -t datto-rmm-mcp .

docker run \
  -e CONDUIT_S2S_SECRET="$CONDUIT_S2S_SECRET" \
  -e DATTO_API_KEY=xxx \
  -e DATTO_API_SECRET=xxx \
  -e DATTO_PLATFORM=concord \
  -p 127.0.0.1:8080:8080 \
  datto-rmm-mcp
```

> [!NOTE]
> The image defaults to `MCP_TRANSPORT=http` on port 8080. Publish it on loopback
> (`-p 127.0.0.1:8080:8080`) unless a proxy sits in front. Health check:
> `curl http://127.0.0.1:8080/health` (no credentials).

Local HTTP without a secret (GDS fork) starts with one warning and no S2S check. Bind it to loopback:

```bash
MCP_TRANSPORT=http MCP_HTTP_HOST=127.0.0.1 npm start
```

## License

Apache-2.0
