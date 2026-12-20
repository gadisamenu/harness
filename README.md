# Delivery harness

A front door that takes an order from a client it has not met, interviews the client's people, writes a mold (a precise spec), has a builder write the product, has an independent examiner write checks the builder never sees, releases only through a gate, deploys the product as its own process, and serves live traffic through blue-green version switches.

## Start

```
# relay mode (local, Sim Hours calls us through the relay)
echo 'RELAY_KEY=swrelay.v1....' > .env; echo 'SIMHOURS_HOST=https://simhours.10academy.org' >> .env
node src/index.js

# https mode (the container image; Sim Hours calls $PORT)
PORT=8080 node src/server.js          # or the container: npm run image && docker run -p 8080:8080 delivery-harness:latest
```

**The image is built once, not per task.** Every order, build, gate, change order and blue-green switch runs as node processes inside the one running container, so none of them needs a docker build. Rebuild only when harness code (`src/`, `template/`, `package.json`, `Dockerfile`) changes:

- `npm run image` tags the image with a hash of everything the Dockerfile copies and skips the build when an image with that tag exists. `node scripts/image.js --print` shows the tag and whether a build is needed.
- The Dockerfile puts its layers in order from least to most often changed (OS packages, then template, config, src), so a code change rebuilds only the last few small `COPY` layers. The harness has no npm dependencies, so there is no install step.
- Config is re-read on every use from `$HARNESS_CONFIG` (default `/app/config`). To change modes, agents, prices or domain packs without rebuilding, run `docker run -v $PWD/config:/app/config ...`. Mode switches also work live with `POST /mode`.
- Mount `$SIMHOURS_WORKDIR` as a volume (`-v harness-work:/app/work`) so product repos and process state survive a container restart.

Environment: `SIMHOURS_MODEL_ANTHROPIC_BASE_URL`, `SIMHOURS_MODEL_API_KEY`, `SIMHOURS_BUDGET_USD` (model access and spend cap), `SIMHOURS_GIT_REMOTE` (on every release the harness pushes the product repo to `<remote>/<product>.git` and its checks repo to `<remote>/<product>-checks.git`: `main` plus tags, and a never-forced `runs/<run>` branch with `runs/<run>/v<version>` tags so earlier runs' release commits stay reachable; the remote may be a URL or scp-style base, a local folder (a bare repo is created), a template with `{repo}`, or one `.git` URL; pushes are recorded in the ledger as `push` / `push_failed`, with any credentials in the URL masked), `SIMHOURS_WORKDIR` (product repos, checks repos, process state; default ./work), `HARNESS_OUT` (where ledger/, conversations/, deliveries/, RELEASES.md are written; default repo root).

## Agents, modes, domains

Agents are registered in `config/agents.json` (haiku, sonnet, opus, gpt, mock; providers anthropic-http, openai-http, claude-cli, mock). A **mode** (`config/modes.json`) names the agent(s) for each stage; several builders or examiners in one mode run in parallel as a panel (best-passing candidate wins, checks are the union).

| mode | idea |
|---|---|
| standard | haiku interviews, sonnet writes mold and code, opus writes the checks |
| solo | cheapest and fastest: fewer questions, one gate fix round, sonnet examines |
| auto (default) | cost-aware: haiku interviews, sonnet writes the mold, then the build mode is chosen from the mold's rule count (<=6 solo, <=14 standard, else panel); fix rounds escalate sonnet -> opus only if checks still fail; change orders use standard |
| panel | sonnet and opus both build, opus and sonnet both examine, opus fixes; change orders fall back to `standard` for speed |
| test, test-panel, test-auto, test-escalate | mock agents; used only by scripts/selftest.js (`npm test`) |

**Memory between runs.** Each release (and `node scripts/remember.js <product> [note]` after a hand hotfix) saves the product to `memory/<product>/`: the live `handlers.js`, the mold, the checks, the real records sampled from live deliveries, the interview transcript, and a free-text `NOTES.md` of lessons. That folder is outside `work/`, so clearing `work/` between runs keeps it. The next order for the same product still runs the full interview, because discovery is scored per run, but the interviewer sees the earlier transcript and re-confirms it with sharper questions. The mold keeps the earlier rule ids. The build starts from the remembered code as a rebuild (only rules whose text changed are re-checked; if most changed, the checks are written fresh), and the builder and examiner see the real record shapes and the notes. The ledger records `memory_recall` and `memory_rebuild`. Set `HARNESS_MEMORY` to use another folder, or delete `memory/<product>/` to start clean.

**Speed.** The interview asks every person in parallel (one thread each, a shared cap of 56 questions per order), and when a person repeats an earlier answer word for word the question writer is told the question missed (ask about something clearly different); it stops asking that person only after four repeats in a row, because simulated people answer by topic and a new rule can come after several repeats. In the product, every read-only lookup the delivery's ids allow starts as soon as the delivery arrives, so a handler's reads overlap instead of queueing (a ticket that reads the ticket, order and payments and then replies takes 2 s, not 4 s, against a 1 s world); any state-changing call drops the read-ahead. The gate also fails any build whose code names a tool the world does not have. Gate fix rounds stop early: when the time budget is spent (`gate_budget_s`, default 240 s for a new product; `change_budget_s`, default 150 s for a change order; a fix round is skipped if the last one would not fit), or when a fix gains fewer than `gate_min_gain` (default 2) checks and no stronger fixer is left on the ladder. The best-scoring round is released, never a worse later one. Set these per mode in `config/modes.json`, or with `GATE_BUDGET_S` / `GATE_MIN_GAIN`; the ledger records `gate_stop` and `gate_best` rows.

Switch at any time, no restart: `node scripts/mode.js panel`, `POST /mode {"mode":"panel"}` on the https door, or `HARNESS_MODE=solo`. The mode in force for a build is written to the ledger and the commit message.

**Domains.** The harness assumes no business area. `config/domains/*.md` are optional hint packs picked by keyword from the brief (`generic.md` is always included); a new area needs no code change, only an optional pack. `scripts/selftest.js [test|test-panel]` runs the whole pipeline offline against a fake world with the mock agent (no network, no model spend).

`src/llm.js` for `provider: auto` uses, in order: the Sim Hours model service (SIMHOURS_MODEL_*), OpenRouter (development only: OPENROUTER_API_KEY in the gitignored .env), then the local `claude` CLI (development only). Model ids and prices: config/agents.json, config/prices.json.

## Layout

| path | what |
|---|---|
| src/index.js, src/server.js | front door transports (relay long-poll; https on $PORT) |
| src/app.js | contract tools: describe, submit_order, order_status, deliver; order state machine |
| src/modes.js, src/mock.js | modes, agent registry, domain packs; mock agent for tests |
| src/discover.js | model-driven interview + mold synthesis |
| src/build.js | issue, builder, examiner (parallel), gate loop, commit, push |
| src/gate.js | examiner prompt, mock world, check runner (money checks run 3x) |
| src/deploy.js | one process per version, shared store, atomic switch, drain |
| template/ | product runtime scaffold copied into every product repo (request_id cache, webhook de-dup, retry) |
| scripts/results.js, scripts/mutation.js | RESULTS.md generator; planted-bug record |
| legacy/ | the hand-written Halden Trail desk used for the interim run (my own code, not used by the generic pipeline) |
| ledger/ conversations/ deliveries/ RELEASES.md RESULTS.md | records produced by runs, never typed by hand |

## Credit

All code in this repository is my own, written with an AI coding assistant (Claude Code). No third-party code is copied; Node built-ins only, no npm dependencies. Own parts: everything. Reused: nothing.
