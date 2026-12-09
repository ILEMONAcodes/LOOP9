# Multi-stage Dockerfile for NestJS backend
FROM node:24-bookworm-slim AS builder

WORKDIR /app

# Install build dependencies for native modules (e.g., argon2)
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    && rm -rf /var/lib/apt/lists/*

# Copy package manifests
COPY package.json package-lock.json ./

# Install all dependencies including devDependencies for compilation
RUN npm ci

# Copy source code and build configs
COPY tsconfig*.json nest-cli.json ./
COPY src/ ./src/

# Build TypeScript to dist/
RUN npm run build

# Prune devDependencies to keep production image lightweight
RUN npm prune --omit=dev


# Runner stage
FROM node:24-bookworm-slim AS runner

WORKDIR /app

# Install curl for healthcheck
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV PORT=3000

# Copy package manifests and production node_modules
COPY package.json ./
COPY --from=builder /app/node_modules ./node_modules

# Copy compiled artifacts and database migrations
COPY --from=builder /app/dist ./dist
COPY migrations ./migrations

# Run as non-root user for security
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -f http://localhost:3000/health/live || exit 1

CMD ["node", "dist/main.js"]
