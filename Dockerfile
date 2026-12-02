# Orvanta Business — production image (multi-stage, standalone output)
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci

FROM node:22-alpine AS builder
WORKDIR /app
ARG DB_PROVIDER=sqlite
ARG NEXT_PUBLIC_DEMO_MODE=false
ENV NEXT_PUBLIC_DEMO_MODE=${NEXT_PUBLIC_DEMO_MODE}
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Switch Prisma provider to postgresql when building for Postgres deployment
RUN if [ "$DB_PROVIDER" = "postgresql" ]; then \
      node scripts/prepare-postgres-schema.mjs; \
    fi
ENV NEXT_TELEMETRY_DISABLED=1
# dummy DATABASE_URL for build-time env validation; real value injected at runtime
ENV DATABASE_URL="file:./build.db"
RUN npx prisma generate && npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
RUN addgroup -S businessos && adduser -S businessos -G businessos && mkdir -p /app/data && chown -R businessos:businessos /app
COPY --from=builder --chown=businessos:businessos /app/.next/standalone ./
COPY --from=builder --chown=businessos:businessos /app/.next/static ./.next/static
COPY --from=builder --chown=businessos:businessos /app/public ./public
COPY --from=builder --chown=businessos:businessos /app/prisma ./prisma
COPY --from=builder --chown=businessos:businessos /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder --chown=businessos:businessos /app/node_modules/prisma ./node_modules/prisma
COPY --from=builder --chown=businessos:businessos /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=builder --chown=businessos:businessos /app/scripts ./scripts
RUN chmod +x /app/scripts/docker-entrypoint.sh
USER businessos
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/v1/health > /dev/null || exit 1
ENTRYPOINT ["/app/scripts/docker-entrypoint.sh"]
