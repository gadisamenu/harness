# Routing changes

Routing lives in config/modes.json (mode -> stage -> agents) and config/agents.json (agent -> provider, model). Every change is recorded here with its reason and the measured effect, citing ledger rows. Initial routing is a design choice, not a measured one:

| date | stage | from | to | reason | measured effect |
|---|---|---|---|---|---|
| (initial) | interviewer | - | haiku | questions are short and cheap; quality comes from the transcript prompt, not model size | not yet measured |
| (initial) | mold | - | sonnet | structured extraction with citations | not yet measured |
| (initial) | builder, fixer, change | - | sonnet | code generation against a precise mold | not yet measured |
| (initial) | examiner | - | opus | different model family tier from the builder so the checks do not share the builder's blind spots; also reads the mold only | not yet measured |
