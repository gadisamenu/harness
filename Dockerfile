FROM --platform=linux/amd64 node:22-slim
# One image runs every order: products, change orders and blue-green switches are node processes inside it.
# Rebuild only when the harness code changes (npm run image skips the build when nothing did).
# Layers go from least to most often changed, so a code change rebuilds only the last COPY layers.
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV PORT=8080 NODE_ENV=production HARNESS_CONFIG=/app/config
COPY package.json ./
COPY template ./template
COPY config ./config
COPY src ./src
# What earlier runs learned per product (live code incl. hotfixes, real record shapes, transcript); mount a volume at /app/memory to keep new learning across containers.
COPY memory ./memory
EXPOSE 8080
# Model access: SIMHOURS_MODEL_ANTHROPIC_BASE_URL / SIMHOURS_MODEL_API_KEY / SIMHOURS_BUDGET_USD
# Products + checks live in $SIMHOURS_WORKDIR (mount a volume to keep them across restarts); repos are pushed to $SIMHOURS_GIT_REMOTE.
# Config is re-read on every use: mount a directory at /app/config (or set HARNESS_CONFIG) to change modes, agents, prices or domain packs without a rebuild.
ENTRYPOINT ["node", "src/server.js"]
