# Multi-stage build for efficient container size.
# GDS fork: every dependency comes from the public npm registry. The Datto RMM
# client is vendored as the workspace package packages/node-datto-rmm (built
# here), so no GitHub Packages token is needed. See CHANGELOG.GDS.md.
FROM node:26.15.1-alpine AS builder

# Build arguments
ARG VERSION="unknown"
ARG COMMIT_SHA="unknown"
ARG BUILD_DATE="unknown"

# Set working directory
WORKDIR /app

# Copy package files (root + workspace packages) so `npm ci` can be cached
COPY package*.json ./
COPY packages/node-datto-rmm/package.json ./packages/node-datto-rmm/

RUN npm ci --ignore-scripts && \
    npm audit signatures

# Copy source code
COPY . .

# Build the vendored client, then the server
RUN npm run build

# Prune dev dependencies in builder stage
RUN npm prune --omit=dev

# Production stage
FROM node:26.15.1-alpine AS production

# Pull patched busybox (1.38.0-r13+) for CVE-2026-124747, CVE-2026-38753,
# CVE-2026-38755 and CVE-2025-60876 (upstream #123)
RUN apk upgrade --no-cache busybox busybox-binsh

# Create a non-root user for security
RUN addgroup -g 1001 -S datto && \
    adduser -S datto -u 1001 -G datto

# Set working directory
WORKDIR /app

# Copy package files and built application from builder stage
COPY package*.json ./
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
# node_modules/@gdstechnology/node-datto-rmm is a workspace symlink to here
COPY --from=builder /app/packages/node-datto-rmm/package.json ./packages/node-datto-rmm/
COPY --from=builder /app/packages/node-datto-rmm/dist ./packages/node-datto-rmm/dist
COPY --from=builder /app/packages/node-datto-rmm/LICENSE ./packages/node-datto-rmm/

# Clean npm cache
RUN npm cache clean --force

# Create logs directory
RUN mkdir -p /app/logs && chown -R datto:datto /app

# Switch to non-root user
USER datto

# Expose port for HTTP transport
EXPOSE 8080

# Health check against the actual HTTP endpoint
# 127.0.0.1, not localhost: in node:26 alpine localhost resolves to ::1 first and
# busybox wget does not fall back to IPv4, so the check always failed (GDS fork).
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://127.0.0.1:8080/health || exit 1

# Set environment variables
ENV NODE_ENV=production
ENV MCP_TRANSPORT=http
ENV MCP_HTTP_PORT=8080
# All interfaces inside the container. With CONDUIT_S2S_SECRET unset (how kvm1
# runs it) the server starts without S2S enforcement and logs a warning; keep the
# host port bound to 127.0.0.1. With the secret set, every /mcp request must carry
# a valid X-Gateway-S2S header.
ENV MCP_HTTP_HOST=0.0.0.0
# Default to env mode for backward compatibility; set to 'gateway' for hosted deployment
ENV AUTH_MODE=env

# Start the application
CMD ["node", "dist/index.js"]

# Build arguments for runtime
ARG VERSION="unknown"
ARG COMMIT_SHA="unknown"
ARG BUILD_DATE="unknown"

# OCI labels for metadata
LABEL maintainer="GDS Technology"
LABEL version="${VERSION}"
LABEL description="Datto RMM MCP Server - Model Context Protocol server for Datto RMM"
LABEL org.opencontainers.image.title="datto-rmm-mcp"
LABEL org.opencontainers.image.description="Model Context Protocol server for Datto RMM integration"
LABEL org.opencontainers.image.version="${VERSION}"
LABEL org.opencontainers.image.created="${BUILD_DATE}"
LABEL org.opencontainers.image.revision="${COMMIT_SHA}"
LABEL org.opencontainers.image.source="https://github.com/GDSTechnology/datto-rmm-mcp"
LABEL org.opencontainers.image.documentation="https://github.com/GDSTechnology/datto-rmm-mcp/blob/main/README.md"
LABEL org.opencontainers.image.url="https://github.com/GDSTechnology/datto-rmm-mcp"
LABEL org.opencontainers.image.vendor="GDS Technology (fork of Wyre Technology datto-rmm-mcp)"
LABEL org.opencontainers.image.licenses="Apache-2.0"
LABEL io.modelcontextprotocol.server.name="io.github.GDSTechnology/datto-rmm-mcp"
