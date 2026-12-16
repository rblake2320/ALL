# STATE — ALL (Afterlife Lease, public)

> Owner-approved 2026-12-13. Agents: read this first, keep it current, and give a source for every claim. Built 2026-12-13 from a read-only clone of the public repo (README, CHANGELOG, AGENTS.md, ROADMAP.md, docs/WORKBOARD.md, docs/IP_NOTES.md, git refs).
> Disclosure: PUBLIC REPO. This file is public. Keep host names, business numbers and unbuilt mechanics out of it.

> Project status: PARKED (not on the owner's current active list). Resume note: see Next action.

## Objective
Afterlife Lease: a 3D zombie life sim (TypeScript, Three.js, Preact; Electron for Windows), open source under MIT and open to outside builders. Source: README, AGENTS.md.

## Canonical path
- Repo: https://github.com/rblake2320/ALL (public), default branch `main`. Play link (README): https://rblake2320.github.io/ALL/
- Where current work lives: `main` (last merge 2228337, 2026-12-14, PR #13 home perks; PRs #7 to #13 merged 2026-12-14). Open work is on PR branches (see Open work snapshot).
- Local path on Ron's machines: not visible from GitHub (unknown).

## Last verified result
- 2026-12-16 — Done test re-run on `main` 2228337 by an agent that did not build it, in a fresh checkout after `npm ci` (Linux, Node 22.23.5, npm 10.9.9; 02:06–02:34 UTC): `npm run typecheck` exit 0; `npx vitest run` 425 files passed, 4 skipped; 8007 tests passed, 45 skipped; `node scripts/verify-features.mjs --check` Ledger OK, registry OK (160 features); `npm run e2e` E2E PASSED (130 steps ok, 0 failed, 450 s).
- 2026-12-14 — GitHub Actions CI on `main` 2228337 (run 49385150012): Build and test on ubuntu-latest and windows-latest, and Browser e2e smoke, all success.
- 2026-12-16 — the play link https://rblake2320.github.io/ALL/ answers HTTP 200 (loaded, not played).

## Next action
Merge the ready PRs in this order: #14 (town e2e flake fix), #17 (docs only), then decide #16 (contract pin) and #6 (merge conflict). Source: GitHub PR list, 2026-12-16.

## Done test
Repo's own: `npm test`, `npm run typecheck`, `node scripts/verify-features.mjs --check` (feature ledger hash chain) and `npm run e2e` all pass on the merge head (AGENTS.md, Commands). Proposed: the GitHub Pages play link loads the merged build.

## Waiting on Ron
- PR #6 (six playable zombie presets, non-draft since 2026-11-19) conflicts with `main` in CHANGELOG.md only. A merge of `main` into it, checked with typecheck, the ledger and 719 related unit tests, is ready but was not pushed: pushing to that branch needs your permission. Merge `main` into it (or let the agent push), then merge or close it — https://github.com/rblake2320/ALL/pull/6
- PR #16 moves the Vitest pin in docs/CONTRACTS.md from 3.2.7 to 4.1.12 to clear the two critical dev-tooling advisories of issue #5. Changing a contract pin is your decision — https://github.com/rblake2320/ALL/pull/16
- Choose the Windows code-signing route (Azure Trusted Signing vs OV/EV cert) and buy it — unblocks a signed installer — docs/WORKBOARD.md W-036 "needs owner decision/purchase" — since before 2026-11-19 (explicit)
- Get counsel's reading of the Meshy/Tripo terms for the five premium bodies and the jukebox model — docs/IP_NOTES.md §1 "Open before any public release" — since 2026-11-19 (explicit). Note the repo is already public.
- Decide on optional Sketchfab CC BY zombies — WORKBOARD W-082 "Owner decision" (explicit)

## Open work snapshot
- Open PRs (2026-12-16): #6 presets (non-draft, merge conflict), #14 town e2e fix (ready), #15 Style tab (owner's draft, CI green), #16 Vitest 4.1.12 for issue #5 (draft, contract pin), #17 patent-row doc fix (draft; settles the doc conflict this file listed). Open issues: 1 (#5 dev-dependency advisories; the electron-builder part stays open until electron-builder 27 is stable).
- Last push: 2026-12-16 (PR branches).

## Standing order for agents
> Before asking, test the question: does the answer change whether the project completes? If no, decide, record the decision and reason in the repo, and continue. Stop only for: deleting something vital, spending money, signing or filing, publishing unfiled IP, or a credential only Ron holds. Batch those into one list at the end, never mid-task.

- Verification: a separate agent that did not do the build re-runs the Done test on the merge head and records the date, command and result under "Last verified result". A builder's own report does not count.
- Nothing here needs Ron's own key for verification.
