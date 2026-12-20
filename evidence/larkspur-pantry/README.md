# Evidence: larkspur-pantry, one folder per Sim Hours run

The product repos and checks repos live outside this repository, under `$SIMHOURS_WORKDIR`. Each live dev run had `SIMHOURS_GIT_REMOTE` unset, so none of them were pushed. This folder copies what graders need from them, unchanged:

- `checks/`: the checks repo, `checks.json` (the examiner's checks, rule id per check) and `gate-<version>.json` (each check's result at release).
- `mold.json`: the mold the product was built from, as committed in the product repo (`MOLD.json`).
- `conversations/`: the discovery transcript, mold and change order for that run, taken from the harness repo commit that recorded the run. Later runs overwrite the same file names under `conversations/`.
- `issues/`: the issues the harness opened in the product repo.
- `product-git-log.txt`: every product repo commit with its author. Commits by `delivery-harness <harness@localhost>` were made by the harness; commits whose subject starts with `hotfix` were made by hand, outside the gate (see CLAIMS.md).
- `product-tags.txt`: the product repo's release tags.
- `hotfixes/`: each hand hotfix as a `git format-patch` file.
