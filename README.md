# Datto RMM MCP Server

MCP server for Datto RMM, enabling Claude to interact with your Datto RMM account.

## One-Click Deployment

> [!NOTE]
> **GDS Technology fork.** This is GDSTechnology/datto-rmm-mcp, our own copy of
> [WYRE-AI/datto-rmm-mcp](https://github.com/WYRE-AI/datto-rmm-mcp) (Apache-2.0),
> based on the upstream commit kvm1 ran (`359e450`) plus upstream's later security fixes.
> How it differs from upstream is in [CHANGELOG.GDS.md](CHANGELOG.GDS.md). In short:
>
> - **No private registry.** The Datto RMM client is vendored as the workspace package
>   [`packages/node-datto-rmm`](packages/node-datto-rmm) (from WYRE-AI/node-datto-rmm v1.1.0,
>   Apache-2.0), so `npm ci` and `docker build` need only the public npm registry and no token.
> - **S2S is conditional.** With `CONDUIT_S2S_SECRET` set, every `/mcp` request must carry a
>   valid `X-Gateway-S2S: t=<unix>,v1=<hex>` header (HMAC-SHA256), as upstream. With it unset,
>   the server runs without S2S (`AUTH_MODE=env`, `MCP_HTTP_HOST=0.0.0.0` allowed) and logs a
>   warning at startup. Bind the host port to `127.0.0.1` in that case.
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

The server accepts credentials via environment variables:

| Variable | Description |
|----------|-------------|
| `DATTO_API_KEY` | Your Datto RMM API key |
| `DATTO_API_SECRET` | Your Datto RMM API secret |
| `DATTO_PLATFORM` | API platform: `pinotage`, `merlot`, `concord`, `vidal`, `zinfandel`, or `syrah` (default: `concord`) |

When used with the MCP Gateway, credentials are injected via `X_API_KEY` and `X_API_SECRET` environment variables.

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
| `datto_get_device_audit` | Get device audit data (full or software only) | Yes |
| `datto_get_device_patches` | Get Windows patch installation status for a device | Yes |
| `datto_get_site_patches` | Get Windows patch installation status across all devices in a site | Yes |

## Docker

### Use the prebuilt image (no build, no token)

```bash
docker pull ghcr.io/wyre-ai/datto-rmm-mcp:latest

docker run -p 8080:8080 \
  -e DATTO_API_KEY=xxx \
  -e DATTO_API_SECRET=xxx \
  -e DATTO_PLATFORM=concord \
  ghcr.io/wyre-ai/datto-rmm-mcp:latest
```

The image is public and pulls anonymously, so this path needs no GitHub token at all.

### Build from source

No token is needed. For a traceable image (version, commit and build date baked in,
tagged `:<version>` and `:<short-sha>`), use `scripts/build-image.sh`, which refuses a
dirty tree. A plain build works too:

```bash
docker build --platform linux/amd64 -t datto-rmm-mcp .

docker run -p 8080:8080 \
  -e DATTO_API_KEY=xxx \
  -e DATTO_API_SECRET=xxx \
  -e DATTO_PLATFORM=concord \
  datto-rmm-mcp
```

The token is written to a temporary `.npmrc` that is deleted in the same layer, so
it is never baked into the image.

> [!NOTE]
> The image defaults to `MCP_TRANSPORT=http` on port 8080, so `-p 8080:8080` is
> required to reach it. Health check: `curl http://localhost:8080/health`.

## License

Apache-2.0
