# STATE — ALL (Afterlife Lease, public)

> Owner-approved 2026-12-13. Agents: read this first, keep it current, and give a source for every claim. Built 2026-12-13 from a read-only clone of the public repo (README, CHANGELOG, AGENTS.md, ROADMAP.md, docs/WORKBOARD.md, docs/IP_NOTES.md, git refs).
> Disclosure: PUBLIC REPO. This file is public. Keep host names, business numbers and unbuilt mechanics out of it.

> Project status: PARKED (not on the owner's current active list). Resume note: see Next action.

## Objective
Afterlife Lease: a 3D zombie life sim (TypeScript, Three.js, Preact; Electron for Windows), open source under MIT and open to outside builders. Source: README, AGENTS.md.

## Canonical path
- Repo: https://github.com/rblake2320/ALL (public), default branch `main`. Play link (README): https://rblake2320.github.io/ALL/
- Where current work lives: `main` (last merge c0248a7, 2026-12-16, PR #16; on 2026-12-16 PRs #14, #17 and #16 merged). Open work is on PR branches (see Open work snapshot).
- Local path on Ron's machines: not visible from GitHub (unknown).

## Last verified result
- 2026-12-16 — Done test re-run on `main` 2228337 by an agent that did not build it, in a fresh checkout after `npm ci` (Linux, Node 22.23.5, npm 10.9.9; 02:06–02:34 UTC): `npm run typecheck` exit 0; `npx vitest run` 425 files passed, 4 skipped; 8007 tests passed, 45 skipped; `node scripts/verify-features.mjs --check` Ledger OK, registry OK (160 features); `npm run e2e` E2E PASSED (130 steps ok, 0 failed, 450 s).
- 2026-12-14 — GitHub Actions CI on `main` 2228337 (run 49385150012): Build and test on ubuntu-latest and windows-latest, and Browser e2e smoke, all success.
- 2026-12-16 — the play link https://rblake2320.github.io/ALL/ answers HTTP 200 (loaded, not played).

## Next action
Merge #6 (six zombie presets; all CI green, no conflict) and #19 (town server security fixes, once its browser job passes), then this file's PR. Decide the save-format change for the import autosave finding (Waiting on Ron). Source: GitHub PR list, 2026-12-16.

## Done test
Repo's own: `npm test`, `npm run typecheck`, `node scripts/verify-features.mjs --check` (feature ledger hash chain) and `npm run e2e` all pass on the merge head (AGENTS.md, Commands). Proposed: the GitHub Pages play link loads the merged build.

## Waiting on Ron
- Merge PR #6 (six playable zombie presets): its merge conflict is resolved, CI (unit and browser) is green — https://github.com/rblake2320/ALL/pull/6
- One decision from the 2026-12-16 security review: a fix that adds an optional field to imported saves (older saves unchanged). Details were given to the owner privately and stay out of this public file until the fix ships.
- Choose the Windows code-signing route (Azure Trusted Signing vs OV/EV cert) and buy it — unblocks a signed installer — docs/WORKBOARD.md W-036 "needs owner decision/purchase" — since before 2026-11-19 (explicit)
- Get counsel's reading of the Meshy/Tripo terms for the five premium bodies and the jukebox model — docs/IP_NOTES.md §1 "Open before any public release" — since 2026-11-19 (explicit). Note the repo is already public.
- Decide on optional Sketchfab CC BY zombies — WORKBOARD W-082 "Owner decision" (explicit)

## Open work snapshot
- Open PRs (2026-12-16): #6 presets (green, ready to merge), #15 Style tab (owner's draft, CI green), #18 this STATE refresh, #19 town server security fixes (unit CI green, browser job running). Open issues: 1 (#5: the Vitest part is fixed by #16; the electron-builder part stays open until electron-builder 27 is stable).
- Last push: 2026-12-16.

## Standing order for agents
> Before asking, test the question: does the answer change whether the project completes? If no, decide, record the decision and reason in the repo, and continue. Stop only for: deleting something vital, spending money, signing or filing, publishing unfiled IP, or a credential only Ron holds. Batch those into one list at the end, never mid-task.

- Verification: a separate agent that did not do the build re-runs the Done test on the merge head and records the date, command and result under "Last verified result". A builder's own report does not count.
- Nothing here needs Ron's own key for verification.
