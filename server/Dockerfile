# syntax=docker/dockerfile:1
#
# Build from the REPO ROOT (the letter PDFs need two images from client/):
#   docker build -f server/Dockerfile -t hrms-api:<tag> .
# The ignore rules are in server/Dockerfile.dockerignore.

ARG NODE_VERSION=22

# ---- build: install everything, generate the Prisma client, compile ----
FROM node:${NODE_VERSION}-slim AS build
WORKDIR /app/server
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY server/ ./
# prisma.config.ts reads DATABASE_URL, but `generate` never connects, so a placeholder is enough.
RUN DATABASE_URL="mysql://build:build@localhost:3306/build" npx prisma generate \
    && npm run build

# ---- deps: production dependencies only ----
FROM node:${NODE_VERSION}-slim AS deps
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
# The generated Prisma client lives in node_modules/.prisma; bring it over from the build stage.
COPY --from=build /app/server/node_modules/.prisma ./node_modules/.prisma

# ---- runtime ----
FROM node:${NODE_VERSION}-slim AS runtime
ENV NODE_ENV=production \
    PORT=3000
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app/server
COPY --from=deps  /app/server/node_modules ./node_modules
COPY --from=build /app/server/dist ./dist
COPY server/package.json ./
# pdf-generator.ts looks for these at ../client/... relative to the working directory.
COPY client/public/malogo.png /app/client/public/malogo.png
COPY client/src/assets/hr-stamp.png /app/client/src/assets/hr-stamp.png
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/').then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
