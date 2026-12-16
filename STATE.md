# STATE — ALL (Afterlife Lease, public)

> Owner-approved 2026-12-13. Agents: read this first, keep it current, and give a source for every claim. Built 2026-12-13 from a read-only clone of the public repo (README, CHANGELOG, AGENTS.md, ROADMAP.md, docs/WORKBOARD.md, docs/IP_NOTES.md, git refs).
> Disclosure: PUBLIC REPO. This file is public. Keep host names, business numbers and unbuilt mechanics out of it.

> Project status: PARKED (not on the owner's current active list). Resume note: see Next action.

## Objective
Afterlife Lease: a 3D zombie life sim (TypeScript, Three.js, Preact; Electron for Windows), open source under MIT and open to outside builders. Source: README, AGENTS.md.

## Canonical path
- Repo: https://github.com/rblake2320/ALL (public), default branch `main`. Play link (README): https://rblake2320.github.io/ALL/
- Where current work lives: `main` (last merge 81e303e, 2026-11-19, PR #3 shared town). Newer pushes are PR branches (#9 head 98db87f, pushed 2026-12-12).
- Local path on Ron's machines: not visible from GitHub (unknown).

## Last verified result
- 2026-11-19 — repo says the hosted-runner CI was fixed (commit a0759cd) and the shared-town test passed in two real browsers (CHANGELOG, commit 6accbda). Not checked against CI runs here (API not available for this repo in this session).
- No CI-run evidence read. Looked at: git log, CHANGELOG, WORKBOARD.

## Next action
Review the open PR stack: #6 (six playable zombie presets, non-draft, 2026-11-19), drafts #7 (premium zombie preview), #8 (CI fails on fallback furniture boxes), #9 (low-quality contact shadows, 2026-12-12). Source: GitHub PR search.

## Done test
Repo's own: `npm test`, `npm run typecheck`, `node scripts/verify-features.mjs --check` (feature ledger hash chain) and `npm run e2e` all pass on the merge head (AGENTS.md, Commands). Proposed: the GitHub Pages play link loads the merged build.

## Waiting on Ron
- Merge or close PR #6 (non-draft since 2026-11-19) — unblocks the zombie preset work and the drafts stacked after it — https://github.com/rblake2320/ALL/pull/6 — since 2026-11-19 (inferred)
- Choose the Windows code-signing route (Azure Trusted Signing vs OV/EV cert) and buy it — unblocks a signed installer — docs/WORKBOARD.md W-036 "needs owner decision/purchase" — since before 2026-11-19 (explicit)
- Get counsel's reading of the Meshy/Tripo terms for the five premium bodies and the jukebox model — docs/IP_NOTES.md §1 "Open before any public release" — since 2026-11-19 (explicit). Note the repo is already public.
- Decide on optional Sketchfab CC BY zombies — WORKBOARD W-082 "Owner decision" (explicit)
- Doc conflict to settle: docs/PRODUCTION_READINESS.md row "Patent check before anything is public: Open" vs docs/community/README.md G1 "Closed by the owner, 2026-11-19".

## Open work snapshot
- Open PRs: 4 (#6 ready, #7 #8 #9 draft) · Open issues: 1 (#5 dev-dependency advisories)
- Last push: 2026-12-12 (PR #9 branch)

## Standing order for agents
> Before asking, test the question: does the answer change whether the project completes? If no, decide, record the decision and reason in the repo, and continue. Stop only for: deleting something vital, spending money, signing or filing, publishing unfiled IP, or a credential only Ron holds. Batch those into one list at the end, never mid-task.

- Verification: a separate agent that did not do the build re-runs the Done test on the merge head and records the date, command and result under "Last verified result". A builder's own report does not count.
- Nothing here needs Ron's own key for verification.
