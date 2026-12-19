FROM --platform=linux/amd64 node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY template ./template
COPY config ./config
ENV PORT=8080 NODE_ENV=production
EXPOSE 8080
# Model access: SIMHOURS_MODEL_ANTHROPIC_BASE_URL / SIMHOURS_MODEL_API_KEY / SIMHOURS_BUDGET_USD
# Products + checks live in $SIMHOURS_WORKDIR, product repos are pushed to $SIMHOURS_GIT_REMOTE.
ENTRYPOINT ["node", "src/server.js"]
