# Multi-stage production image for the Next.js app (standalone output).
# Used by both `web` and the one-shot `migrate` job in docker-compose.prod.yml.

# ---- Stage 1: dependencies + build ------------------------------------------
FROM node:22-alpine AS deps
WORKDIR /app
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

# ---- Stage 2: build ---------------------------------------------------------
FROM node:22-alpine AS build
WORKDIR /app
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
COPY --from=deps /app /app
COPY . .
# Build-time env vars are inlined by Next; secrets must NOT be passed here.
ENV NEXT_TELEMETRY_DISABLED=1
ENV NEXT_OUTPUT=standalone
# Der Build läuft mit NODE_ENV=production und die Env-Prüfung in
# src/server/env.ts verlangt deshalb einen AUTH_SECRET-Wert. Ein
# unschädlicher Platzhalter (server-only, wird nicht in den Client-Bundle
# inline gebacken); das echte Laufzeit-Secret setzt docker-compose aus
# seiner .env und überschreibt diesen Wert beim Start des Containers.
ENV AUTH_SECRET="build-placeholder-not-a-real-secret"
RUN pnpm build

# ---- Stage 3: runtime (non-root) --------------------------------------------
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
RUN addgroup -S nodejs -g 1001 && adduser -S nextjs -u 1001 -G nodejs

# Standalone output: minimal server + traced node_modules
COPY --from=build --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=build --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=build --chown=nextjs:nodejs /app/public ./public

# One-shot migration job (compose service `migrate`): script + generated SQL.
# `pg` is already part of the standalone output; migrate.mjs deliberately
# imports no drizzle-orm (Next only traces packages for the app server).
COPY --chown=nextjs:nodejs scripts/migrate.mjs ./scripts/migrate.mjs
COPY --chown=nextjs:nodejs drizzle ./drizzle

USER nextjs
EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
CMD ["node", "server.js"]
