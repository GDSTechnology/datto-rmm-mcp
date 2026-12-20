#!/usr/bin/env node
/**
 * Datto RMM MCP Server
 *
 * This MCP server provides tools for interacting with Datto RMM API.
 * It accepts credentials via environment variables from the MCP Gateway.
 * Supports both stdio (default) and HTTP (StreamableHTTP) transports.
 *
 * HTTP S2S authentication (GDS fork: conditional, see CHANGELOG.GDS.md):
 * - CONDUIT_S2S_SECRET set: enforced exactly as upstream. A known
 *   placeholder refuses to start, and every /mcp request must carry a valid
 *   X-Gateway-S2S header before any credential is read.
 * - CONDUIT_S2S_SECRET unset or empty: the server starts, logs one WARNING
 *   and does not check X-Gateway-S2S. Keep the host port reachable only by
 *   trusted callers (bind it to 127.0.0.1 on the host).
 * Either way the listener binds MCP_HTTP_HOST (default 0.0.0.0) and an
 * explicit AUTH_MODE wins (default env). Gateway mode never falls back to
 * DATTO_* env credentials. /health stays unauthenticated. stdio does not
 * use S2S auth.
 */

import { createServer, IncomingMessage, ServerResponse, Server as HttpServer } from "node:http";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import {
  createMcpServer,
  resolveGatewayCredentials,
  type DattoCredentials,
} from "./mcp-server.js";
import { runWithServerRef, bindServerRef } from "./utils/server-ref.js";
import { verifyS2sHeader, S2S_HEADER } from "./s2s-verify.js";

/**
 * Public example values. A copied placeholder must not verify as a real
 * secret and must not boot the HTTP server.
 */
const KNOWN_PLACEHOLDER_SECRETS = new Set([
  "replace-with-a-real-secret",
  "your-s2s-secret",
  "your-secret",
  "changeme",
  "change-me",
  "placeholder",
  "secret",
  "example",
  "replace-me",
  "s2s-secret",
]);

const PLACEHOLDER_S2S_SECRET_ERROR =
  "Refusing to start HTTP transport: CONDUIT_S2S_SECRET is a known placeholder. " +
  "Generate a secret with `openssl rand -hex 32` and set CONDUIT_S2S_SECRET to that value.";

function headerValue(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * Secret for X-Gateway-S2S on /mcp. Read at HTTP startup, not module load.
 * A known placeholder is refused, as upstream: the process exits. Unset or
 * empty returns "" and S2S enforcement is off (GDS fork: conditional S2S);
 * startHttpTransport logs one WARNING for that case. The secret value is
 * never written to logs.
 */
function resolveHttpS2sSecret(): string {
  const secret = (process.env.CONDUIT_S2S_SECRET ?? "").trim();
  if (secret && KNOWN_PLACEHOLDER_SECRETS.has(secret.toLowerCase())) {
    console.error(PLACEHOLDER_S2S_SECRET_ERROR);
    process.exit(1);
  }
  return secret;
}

/** Bind address: MCP_HTTP_HOST, else 0.0.0.0, with or without a secret. */
function resolveHttpBindHost(): string {
  return (process.env.MCP_HTTP_HOST ?? "").trim() || "0.0.0.0";
}

// ---------------------------------------------------------------------------
// Transport: stdio (default)
// ---------------------------------------------------------------------------

async function startStdioTransport(): Promise<void> {
  const server = createMcpServer();
  // stdio is single-session (one process = one caller), so there is no
  // concurrent tenant to isolate from — bind once for the process
  // lifetime rather than per-request. See utils/server-ref.ts.
  bindServerRef(server);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Datto RMM MCP server running on stdio");
}

// ---------------------------------------------------------------------------
// Transport: HTTP (StreamableHTTPServerTransport)
// ---------------------------------------------------------------------------

let httpServer: HttpServer | undefined;

export async function startHttpTransport(): Promise<HttpServer> {
  const s2sSecret = resolveHttpS2sSecret();
  const port = parseInt(process.env.MCP_HTTP_PORT || "8080", 10);
  const host = resolveHttpBindHost();
  const authMode = process.env.AUTH_MODE || "env";
  const isGatewayMode = authMode === "gateway";

  httpServer = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

    // Health endpoint - no auth required
    if (url.pathname === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        status: "ok",
        transport: "http",
        authMode: isGatewayMode ? "gateway" : "env",
        timestamp: new Date().toISOString(),
      }));
      return;
    }

    // MCP endpoint — stateless: fresh server + transport per request
    if (url.pathname === "/mcp") {
      // Empty s2sSecret means CONDUIT_S2S_SECRET is unset (GDS: conditional S2S).
      // A configured secret is always enforced, before credential extraction.
      if (s2sSecret && !verifyS2sHeader(headerValue(req.headers[S2S_HEADER]), s2sSecret)) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: "Missing or invalid X-Gateway-S2S header: this endpoint only accepts requests signed by the gateway.",
          })
        );
        return;
      }

      // Only POST is supported in stateless mode
      if (req.method !== "POST") {
        res.writeHead(405, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          jsonrpc: "2.0",
          error: { code: -32000, message: "Method not allowed" },
          id: null,
        }));
        return;
      }

      // In gateway mode, credentials must arrive on this request. Do not
      // fall through to DATTO_* / X_API_* in process.env: that is not
      // request-scoped and would let any caller who reached this process
      // use the container's vendor credentials (CWE-306).
      let gatewayCredentials: DattoCredentials | undefined;
      if (isGatewayMode) {
        const { creds, error } = resolveGatewayCredentials(
          (name) => headerValue(req.headers[name])
        );
        if (error || !creds) {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({
            error: "Missing credentials",
            message: error ?? "Gateway mode requires X-Datto-API-Key and X-Datto-API-Secret headers",
            required: ["X-Datto-API-Key", "X-Datto-API-Secret"],
          }));
          return;
        }
        gatewayCredentials = creds;
      }

      // Stateless: create fresh server + transport for each request
      const server = createMcpServer(gatewayCredentials);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });

      res.on("close", () => {
        transport.close();
        server.close();
      });

      // Bind this request's server into the per-request async context (not
      // a module-level global) so elicitation helpers resolve *this*
      // server/transport even after await gaps, and never a concurrent
      // request's — see utils/server-ref.ts. The whole connect/handleRequest
      // chain, including the .catch(), must stay inside this callback so the
      // bound context survives every await/then gap it spans.
      runWithServerRef(server, () => {
        server.connect(transport as unknown as Transport).then(() => {
          transport.handleRequest(req, res);
        }).catch((err) => {
          console.error("MCP transport error:", err);
          if (!res.headersSent) {
            res.writeHead(500, { "Content-Type": "application/json" });
            res.end(JSON.stringify({
              jsonrpc: "2.0",
              error: { code: -32603, message: "Internal error" },
              id: null,
            }));
          }
        });
      });

      return;
    }

    // 404 for everything else
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Not found", endpoints: ["/mcp", "/health"] }));
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => reject(err);
    httpServer!.once("error", onError);
    httpServer!.listen(port, host, () => {
      httpServer!.off("error", onError);
      console.error(`Datto RMM MCP server listening on http://${host}:${port}/mcp`);
      console.error(`Health check available at http://${host}:${port}/health`);
      console.error(`Authentication mode: ${isGatewayMode ? "gateway (header-based)" : "env (environment variables)"}`);
      if (s2sSecret) {
        console.error("S2S enforcement: ON (every /mcp request must carry a valid X-Gateway-S2S header)");
      } else {
        // GDS fork: S2S is conditional. kvm1's callers (n8n, the OpenAI tunnel
        // client) cannot sign X-Gateway-S2S, so the image runs without the
        // secret and its host port is bound to 127.0.0.1 only.
        console.error(
          `WARNING: CONDUIT_S2S_SECRET is not set, so S2S enforcement is OFF: /mcp accepts unsigned requests on ${host}:${port}. ` +
            "Keep this port reachable only from trusted callers (bind it to 127.0.0.1 on the host), or set CONDUIT_S2S_SECRET to require signed requests."
        );
      }
      resolve();
    });
  });

  return httpServer!;
}

// ---------------------------------------------------------------------------
// Graceful shutdown
// ---------------------------------------------------------------------------

function setupShutdownHandlers(): void {
  const shutdown = async () => {
    console.error("Shutting down Datto RMM MCP server...");
    if (httpServer) {
      await new Promise<void>((resolve, reject) => {
        httpServer!.close((err) => (err ? reject(err) : resolve()));
      });
    }
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  setupShutdownHandlers();

  const transportType = process.env.MCP_TRANSPORT || "stdio";

  if (transportType === "http") {
    await startHttpTransport();
  } else {
    await startStdioTransport();
  }
}

// Vitest imports this module to call startHttpTransport. Skip the CLI
// entrypoint there. `node dist/index.js` still starts stdio or HTTP.
if (process.env.VITEST !== "true") {
  main().catch(console.error);
}
