# Claims

Each claim names the file that backs it. A claim marked PENDING has code but no run record yet; it is not a result.

| # | claim | backing file |
|---|---|---|
| 1 | Every model call is recorded with stage, model, tokens, USD (when reported) and time. | src/llm.js (`ledger`), ledger/ledger.jsonl |
| 2 | Every question put to the client's people and its answer is saved, and each mold rule cites the transcript entries it came from or is marked `default: true` with a reason. | src/discover.js, conversations/*.json, conversations/*.mold.json |
| 3 | Products are built and committed by the harness, each commit naming its issue and Sim Hours run; issues are opened by the harness. | src/build.js (`openIssue`, commit message), product repos |
| 4 | The examiner never sees the product code, and the checks are stored outside the product repo; the builder sees only rule ids and one-line reasons for failures. | src/gate.js, src/build.js, DESIGN.md |
| 5 | A release goes through a gate; money checks run three times and must repeat identically. | src/gate.js (`runChecks`), checks repo `gate-<version>.json` (PENDING: first real records come from the Friday run) |
| 6 | The gate catches planted bugs (number off by one, flipped comparison, dropped idempotency key, deferred->handled). | scripts/mutation.js, ledger/mutation-<product>.json (PENDING: produced after a real build) |
| 7 | Repeated request ids return the first answer and duplicate webhooks are dropped. | template/server.js |
| 8 | A new version is started and health-checked before traffic moves; the old version keeps serving in-flight requests; every delivery is logged with the version that served it. | src/deploy.js, src/app.js (`logDelivery`), deliveries/*.jsonl (PENDING) |
| 9 | RELEASES.md and RESULTS.md are generated from records, not typed. | src/app.js (`recordRelease`), scripts/results.js |
| 10 | The interim Halden Trail run scored 98 with a hand-written policy engine. | legacy/ (hand-written, not made by the generic pipeline); Sim Hours debrief of run 01a27f74-3c1c-752e-98d9-1406828cbf25 |
| 11 | Several agents can work in one build (panel), and the mode can be switched at runtime; the mode used is recorded in the ledger and commit. | src/modes.js, src/build.js, scripts/mode.js, scripts/selftest.js (`test-panel` passes offline) |
| 12 | The pipeline names no business area; hint packs are optional. | config/domains/, src/modes.js, DESIGN.md |
| 13 | Build effort adapts to the task: mode chosen by rule count, escalating fixer ladder, budget check before each call. | src/modes.js, src/build.js, src/llm.js, scripts/selftest.js (`test-auto`, `test-escalate` pass offline), ledger kind `escalation` (PENDING real run) |
| 14 | A real-model build of a made-up client works end to end: interview, mold, build, gate, deploy, five of seven sample claims decided correctly, injected text ignored, no duplicate idempotency keys, change order live and serving in 69 s. This is development evidence, not a Sim Hours run. | dev-evidence/realtest-expenses/ (ledger, conversation, mold, gate results, handlers.js, run-output.log), scripts/realtest.js |
| 16 | An approval webhook pays a pending request exactly once, even when the same webhook arrives twice or under a new id; non-message delivery kinds are handled. Tested with the mock agent's product. | scripts/selftest.js (approval, duplicate-webhook and schedule.tick cases), template/server.js |
| 15 | Resilience: model calls retry with backoff and fall back to a cheaper agent; invalid JSON from a model is re-asked once; the interview respects the world's 60-question limit; a killed product process is restarted by a watchdog and keeps its answers (shared store); an interrupted build resumes without repeating the interview and mold; state files are written atomically. | src/llm.js (`ask`, `askJson`), src/discover.js, src/deploy.js (watchdog), src/app.js (`resume`), scripts/selftest.js (process-kill case passes offline) |

## Known gaps

1. **The container image has not been built or run.** Docker on the dev machine denied access to its daemon. The https wire shape Sim Hours uses is not in the material I had; `src/server.js` accepts several plausible shapes and is unverified against the real caller.
2. **Pushing to SIMHOURS_GIT_REMOTE is tested only against a local remote** (`npm test`: every release commit is in `<remote>/<product>.git`, the checks are in `<remote>/<product>-checks.git`, and each run has a `runs/<run>` branch). It has not been run against a hosted git server, and the layout under the remote is our reading of the brief. The live dev runs had no remote set, so their RELEASES.md rows say `pushed: false` and their product repos exist only on the dev machine.
3. **The gate can fail open.** If checks still fail after the allowed fix rounds, the release goes live marked `failed-open` (the first release must serve something). That means a release can ship with known failing checks.
4. **Checks are model-written and can be wrong.** In development runs a share of failures were bad checks (for example expecting handler-level duplicate handling that the runtime already provides). Fixtures guess tool response shapes where no sample exists, so a correct handler can fail a check and a wrong one can pass.
5. **Builder isolation is partial.** The builder sees failing rule ids and one-line reasons, which leaks some of what the checks expect. Examiner and builder are different model tiers of the same family, not independent vendors.
6. **Product code moves money without a human reading it.** The gate is the only review.
7. **Change orders are slow when the model is slow.** In a development run a change took several minutes to build and test (examiner, builder, gate rounds); a short scenario can end before it goes live. Changes now reuse unchanged checks and cap at two gate rounds, but there is no measured result for that yet.
8. **Deferred work is tracked only if the builder implements `sweep`.** The runtime does not itself time out approvals.
9. **The local development provider is the `claude` CLI**, not the Sim Hours model service, so local cost figures are what that CLI reports.
10. **Hold-out discovery is unmeasured.** I do not know how many hidden requirements a generic interview finds on an unseen client; the Halden interview used scripted questions in the interim run.
11. **The Halden Trail product repository must come from the generic pipeline.** Only one Halden attempt remains; if it is not used, the Halden repo is not harness-made.
13. **Generalization is argued, not demonstrated.** The offline self-test uses a mock agent and a fake world, so it proves plumbing (modes, panel selection, versioning, records), not that a real model builds a correct product for an unseen area. The first real unseen client is Friday's.
14. **Domain packs are keyword-matched hints**, written by me from two areas I know; an unrelated area gets only `generic.md`.
15. **The rule-count thresholds (6, 14) and the escalation ladder are my guesses.** They have not been tuned or measured on a real product; the cost saving is a design intent until RESULTS.md shows it. Prompt caching marks are sent but their effect is not recorded (cache tokens are not yet separated in the ledger). The budget guard uses a rough estimate and can still be exceeded by one call.
12. **Process-per-version runs on one machine; the shared store is one JSON file.** It is not safe for multiple harness instances.

## Note to a client

Before trusting this: read `deliveries/` for the versions that served each request, `RELEASES.md` for gate verdicts (look for `failed-open`), the checks repo for what was and was not covered, and `conversations/` to see what your people were asked. Ask for the planted-bug record. Do not rely on it for money until you have read the mold for your own product and corrected it; a rule your people did not say is marked as a default in the mold, and those are the places to look first.

## Development findings (from dev-evidence/realtest-expenses/)

- The two failing sample claims failed safe (left for a person) because the builder guessed `recent_claims` was a list when it was a number: no real sample of that tool's response existed. Sampling now follows ids from list tools to read real records; this fix is not yet re-measured.
- The gate in that run ended `failed-open` with failing checks, several of them wrong checks (the examiner invented approval-webhook shapes). The gate therefore both blocks real bugs and raises false alarms.
- The first attempt (not kept) showed the mold inventing delivery kind names and the product no-opping every delivery; the mold prompt now requires kind names to be copied from the brief, and the builder contract forbids silent no-ops on primary-looking kinds. The re-run is the kept evidence.
- In that run the initial build ended `failed-open` at 29/39 checks after 2 gate rounds and the change (1.1.0) at 25/39 after 1 round (`solo` allows one change round): both released with known failing checks. I have not yet separated how many of those failures are wrong checks and how many are product bugs.
- Resilience gaps: retries and fallback are tested only with a mock provider that injects 429/503 errors (`npm test`, modes test and test-fallback), not against a real provider outage; webhook signatures are not verified; if the harness itself dies mid-gate the build restarts from the builder stage, not the middle of it; the watchdog gives up after 5 failed restarts.

## Live run findings (larkspur-pantry, run 01a28e8b-b2a3-73e1-930e-8f804dfbe472, 2026-12-19)

- 1.0.0 released `failed-open` 37/49. In live traffic every handoff failed with `channel_unknown`: the builder invented `#care` and `#kitchen` channels; the client named only `#office-orders`. About 20 tickets (LR-112..LR-128, LK-29, LK-30) were deferred as internal errors. No gate check caught it, because the checks run against a fake world that accepts any channel.
- After that was patched, tickets were classified "other" and handed off: the handler read ticket text from guessed field names.
- Both were fixed by a **hotfix applied outside the gate** (product repo commit `hotfix(1.0.0)`, served as version 1.0.0). The fix falls back to the named channel, reads text with the new `ctx.text`, and catches failed notification posts. It is not a gated release, and the live classification after the fix is not yet measured.
- In the same window the Sim Hours server was overloaded (`503 server is busy`, 15-45 s per call, empty `rpc 0:` errors). The product kept a broken MCP session and retried past the 60 s deadline, so the front door's replies came too late to count.
- Harness fixes made after this run (tested offline with `npm test` only, not yet against a full live order):
  - the MCP client drops its session on server errors and treats empty rpc errors as transient;
  - the world deadline is passed to the product, which stops retrying in time to answer `deferred`;
  - products exit when the harness exits (36 orphaned product processes were found);
  - the builder contract forbids invented identifiers and offers `ctx.text`.

## Live run findings (larkspur-pantry, run 01a28efe-2604-709a-bdab-96a5e1d42bdd, 2026-12-19)

- **Root cause of most handoffs: the tool list was truncated.** The builder prompt cut the world's tool JSON at 7000 characters and the examiner's at 6000. The full list is 14143. So 15 of 28 tools (every payments_*, subscription_* and teamchat_*) were never shown to either model. Both guessed the argument names the same way, so the gate passed code the world rejected with `invalid_args`. Fixed: `toolSigs()` gives each tool one line with its name and arguments (all 28 fit in about 4000 characters), and it is used by the interviewer, mold, builder and examiner prompts. Not yet measured on a fresh build.
- **Data shapes the builder never saw.** In a real ticket the text is at the top level and `ticket.text` is often empty. Line prices are euro strings ("12.50") while totals are integer cents. The meal name is in `item`. Subscriptions are not on the order; `LRO-n` maps to `LRS-n`.
- 1.0.0 (failed-open 27/35) and 1.1.0 (failed-open 38/61) were both **hotfixed outside the gate** in the product repo: commits 87cc85b, bec4a5d, 8dcb792 and b500cf2. Before the fixes about 34 of 49 tickets were handed off as "not covered". After them, skips, pauses, missing-meal refunds, settlements and photo requests were handled with no product errors. The remaining handoffs were checked by hand and are genuine ambiguities: a swap target with no menu, a missing meal not named, an address change with no address.
- The change-order build (1.1.0) **regressed the argument fixes**. It ran with the truncated tool list, and its fixer matched checks that expected the guessed arguments. Hotfixed again in b500cf2. Its change-order logic was correct: over €20 waits for Aoife in #accounts, spoiled items go back to the card, and the Thursday cutoff is Tuesday 12:00.
- From about 16:23 to the end of the run (16:53), Sim Hours was overloaded (world calls took 11 to 45 s, 503, 500). The deadline-aware runtime answered `deferred` in time, without partial side effects. Nothing was handled in that window, and the last one or two deliveries got no reply because the relay could not reach Sim Hours.
- **Speed changes made after this run** (tested offline only, `npm test` 94/94):
  - The interview runs every person in parallel under a shared cap of 56 questions. This run's sequential interview took 8.2 min.
  - Gate fix rounds now have a time budget (240 s new, 150 s change). They stop when a fix gains fewer than 2 checks and no stronger fixer is left, and the best-scoring round is released. This run spent 6.4 min fixing, and its last round gained 2 checks.

## Live run findings (larkspur-pantry, run 01a28f8b-7b28-76e9-a44d-120a8d993bb5, 2026-12-19, score 77)

- First run with product memory. The run recalled the 1.1.0 product and real samples, and rebuilt from the remembered code. 1.0.0 went live 20 min after the order (interview 12.7 min) and 1.1.0 10.5 min after the change order.
- 311 deliveries: 170 handled, 141 deferred. About 48 deferrals were the product running out of its 60 s on sequential world reads during two Sim Hours slowdowns. The other 68 deferrals were handoffs: no address in the ticket, or an order with no line items to price.
- A brownout during live sampling wiped the remembered real tickets and orders: an empty read overwrote them. Fixed in d90402b, so samples only accumulate.
- Fixes made after this run: the product reads ahead every lookup the payload ids allow (2.0 s instead of 4.1 s for 3 reads and a reply against a 1 s world); the gate fails code that calls a tool the world does not have (1.0.0 and 1.1.0 called `kitchen_get_menu`).

## Live run findings (larkspur-pantry, run 01a29059-1029-739c-9308-e3be4c618cf3, 2026-12-19)

- 1.0.0 went live 6.8 min after the order and 1.1.0 4.8 min after the change order. 311 deliveries: 198 handled, 113 deferred, with no world timeouts.
- **The interview never reached Aoife (accounts, the refund owner).** Her first question was rejected with `invalid_args: check question` and the interviewer stopped asking her. A new stop rule (2 repeated answers in a row) also cut Roisín, Declan and Tomás off after 4 questions each, so there were 12 answers in all. The mold defaulted to "no refund without approval", and 1.0.0 sent every missing or spoiled item to #accounts for approval.
- **Three hotfixes were applied outside the gate** (product repo commits a21ba52, e1801cf, 86b24c2), using Aoife's rules from the earlier run's transcript in memory. The change order text later confirmed them ("no approval was needed below €300 before", spoiled items were credited):
  - a21ba52: missing items are refunded to the card and spoiled items with a photo get store credit, without approval;
  - e1801cf: a reply asking for the pause end week or a photo is reported `handled`, as in run 01a28f8b;
  - 86b24c2: the 1.1.0 change build reverted to approval for every refund; approval is now only for office orders, missing items over €20 and general refund requests.
- Four refund tickets (LK-1, LK-2, LK-6 and one photo request) were answered before the first hotfix. LK-1 and LK-2 went to #accounts for approval.
- Office approvals failed with `channel_unknown` for `#office-orders`, the channel Tomás named. Those tickets were deferred with no change. The real channel name is not known; no tool lists channels.
- Fixed in the harness after this, in e919ce0 (tested offline only): a rejected question is asked again in a shorter form instead of ending that person's interview, and the interview stops asking a person only after 4 repeated answers in a row.

## Live run findings (larkspur-pantry, run 01a29094-9c4d-716e-83a0-9bd85e016ecd, 2026-12-19)

- 311 deliveries: 303 handled, 8 deferred. 1.0.0 went live 10.7 min after the order and 1.1.0 10.1 min after the change order.
- The interview fix held: Aoife answered 9 questions and no question was rejected (55 answers in all).
- **The mold kept a wrong default from memory anyway.** Aoife said nine times that missing items are refunded to the card, but the mold kept D11 ("no refund without approval") from the remembered mold of run 01a29059. Two hotfixes were applied outside the gate (product commits bffd3a8 and 8ffd239):
  - bffd3a8 (1.0.0): missing items are refunded and spoiled items credited without approval;
  - 8ffd239 (1.1.0): the change build sent photo-backed spoiled card refunds for approval; now only office orders, missing items over €20 and general refund requests wait.
- LK-1 went to #accounts for approval before the first hotfix.
- Fixed in the harness after this, in 05f8ac1 (tested offline only): the remembered transcript accumulates across runs instead of being replaced, and the mold writer is told that remembered defaults are guesses a person's answer overrides.

## Live run findings (larkspur-pantry, run 01a291a5-a2f2-72a7-b1c2-23168bdaaa55, 2026-12-20)

- Everyone was interviewed (30 answers). One rejected question was asked again in a shorter form. The mold had Aoife's refund rules right without a hotfix (M17, M18, D10), and 1.1.0 implemented the change correctly with no hotfix.
- **Two 1.0.0 hotfixes were made by hand outside the gate.** They sit in the product repo after the released commit, so the live 1.0.0 code differs from its RELEASES.md commit:
  - e45e67a: a line named only "meal" was refunded together with the specific meal. LK-1 was refunded twice, overpaid by €12.50.
  - 9c86d77: photo-backed store credit was sent for approval; it is now issued directly, as in the runs that scored 83 and 86.
- Every release in every run is `failed-open`: the gate never passed all checks, and each build was released with its known failures listed in RELEASES.md.
- The Halden Trail product repo was not made by the harness: the interim Halden run was hand-coded.

## Evidence held in this repository

The product and checks repos are outside this repository; `evidence/larkspur-pantry/<run>/` copies them for each live run (see its README.md). The product commit hashes and hotfix commits cited above can be checked in each run's `product-git-log.txt` and `hotfixes/*.patch`. Each release commit in RELEASES.md is in that run's `product-git-log.txt`, and each gate result is in `checks/gate-<version>.json`. Discovery transcripts for earlier runs are in `evidence/larkspur-pantry/<run>/conversations/`, because `conversations/` at the root holds only the latest run.
