# STATE — ALL (Afterlife Lease, public)

> Owner-approved 2026-12-13. Agents: read this first, keep it current, and give a source for every claim. Built 2026-12-13 from a read-only clone of the public repo (README, CHANGELOG, AGENTS.md, ROADMAP.md, docs/WORKBOARD.md, docs/IP_NOTES.md, git refs).
> Disclosure: PUBLIC REPO. This file is public. Keep host names, business numbers and unbuilt mechanics out of it.

> Project status: ACTIVE since 2026-12-23 (parked before that). Source: the pull requests from #29 on. Updated 2026-12-24.

## Objective
Afterlife Lease: a 3D zombie life sim (TypeScript, Three.js, Preact; Electron for Windows), open source under MIT and open to outside builders. Source: README, AGENTS.md.

## Canonical path
- Repo: https://github.com/rblake2320/ALL (public), default branch `main`. Play link (README): https://rblake2320.github.io/ALL/
- Where current work lives: `main` (9e2cb6e, 2026-12-24, PR #35) and the open pull requests below.
- Local path on Ron's machines: not visible from GitHub (unknown).

## Last verified result
- 2026-12-24 — GitHub Actions on `main` 9e2cb6e (run 51612277989): Build and test on ubuntu-latest and windows-latest, and Browser e2e smoke, all success; the play link was rebuilt from it (run 51612278002, success; not opened).
- 2026-12-16 — the last re-run of the Done test by an agent that did not build it, on `main` 2228337, in a fresh checkout after `npm ci` (Linux, Node 22.23.5, npm 10.9.9; 02:06–02:34 UTC): `npm run typecheck` exit 0; `npx vitest run` 425 files passed, 4 skipped; 8007 tests passed, 45 skipped; `node scripts/verify-features.mjs --check` Ledger OK, registry OK (160 features); `npm run e2e` E2E PASSED (130 steps ok, 0 failed, 450 s). Not repeated on a later `main`.
- 2026-12-16 — the play link https://rblake2320.github.io/ALL/ answers HTTP 200 (loaded, not played).

## Next action
Proposed order, from a review of everything asked for against what exists (2026-12-24); the owner may change it:
1. Merge what is waiting: #40, then #36, #38, #39 (each needs the owner's word; #36 also needs the rating answer below).
2. Real devices and a real player (W-176).
3. The online street with invited people (W-173), then W-180.
4. The showpiece (W-175, D-097).
5. W-184 (contributors), W-178 and W-179 (bodies). New fight features after the first three.

## Done test
Repo's own: `npm test`, `npm run typecheck`, `node scripts/verify-features.mjs --check` (feature ledger hash chain) and `npm run e2e` all pass on the merge head (AGENTS.md, Commands). Proposed: the GitHub Pages play link loads the merged build.

## Waiting on Ron
- **The rating.** #36 brings heavy blood in the arcade, on by default from 15 up, and every merge to `main` is published on the play link; AGENTS.md and MONETIZATION.md say E10+ (D-085). A switch does not lower a rating (D-077). Choose before #36 is merged.
- The word to merge, per pull request — GitHub PR list, 2026-12-24.
- One approval on a Cloudflare sign-in page, to put the invite-only street online (W-173, `docs/ONLINE_STREET.md`).
- Protect `main` on GitHub and require the checks (branch API: `protected: false`, 2026-12-24).
- The owner's laptop, a phone, a controller and 20 minutes of play (W-176).
- The children's-privacy review by a lawyer (W-095). The online street stays invite-only for adults until then (D-095).
- Get counsel's reading of the Meshy/Tripo terms for the five premium bodies and the jukebox model — docs/IP_NOTES.md §1 "Open before any public release" — since 2026-11-19 (explicit). Note the repo is already public.
- The Unreal look test on the owner's PC (D-097, `docs/UE5_LOOK_TEST.md`): agreed 2026-12-13, not run.
- One decision from the 2026-12-16 security review: a fix that adds an optional field to imported saves (older saves unchanged). Details were given to the owner privately and stay out of this public file until the fix ships.
- Choose the Windows code-signing route (Azure Trusted Signing vs OV/EV cert) and buy it — unblocks a signed installer — docs/WORKBOARD.md W-036 "needs owner decision/purchase" — since before 2026-11-19 (explicit)
- Decide on optional Sketchfab CC BY zombies — WORKBOARD W-082 "Owner decision" (explicit)

## Open work snapshot
- Open PRs (2026-12-24): #40 online street (draft, on `main`); #36 arcade powers (ready, on `main`) with #38 classes and #39 beasts and contact on top of it (drafts); #37 README line (draft). Open issues: 1 (#5: the Vitest part is fixed by #16; the electron-builder part stays open until electron-builder 27 is stable).
- #40 and the fights touch the same lines only in CHANGELOG.md, docs/DECISIONS.md and docs/WORKBOARD.md. #39 and #40 both add a rule 15 to AGENTS.md; #39's becomes 16.

## Standing order for agents
> Before asking, test the question: does the answer change whether the project completes? If no, decide, record the decision and reason in the repo, and continue. Stop only for: deleting something vital, spending money, signing or filing, publishing unfiled IP, or a credential only Ron holds. Batch those into one list at the end, never mid-task.

- Verification: a separate agent that did not do the build re-runs the Done test on the merge head and records the date, command and result under "Last verified result". A builder's own report does not count.
- Nothing here needs Ron's own key for verification.
