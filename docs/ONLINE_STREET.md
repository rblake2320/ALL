# The online street: how the owner runs it

An invite-only copy of the shared town's street, for a Cloudflare account. It is always there, people meet on it from
their own homes, and it costs nothing while nobody is on it. It is a **test for invited adults**: no link to it from
the game, and no public address in this repository. What the street is and what it sends is in
[SHARED_TOWN.md](SHARED_TOWN.md); why it may exist before the children's-privacy review is decision D-095.

Commands are for Windows PowerShell and are the same on Linux.

## Put it online

You need [Node.js](https://nodejs.org/) 22.19 or newer, Git, and a Cloudflare account. The free plan is enough.

Get the project and its packages. The street has its own small set on top of the game's:

```powershell
git clone https://github.com/rblake2320/ALL.git afterlife-lease
cd afterlife-lease
npm ci
cd cloud/street
npm ci
```

Sign in to Cloudflare. A page opens in your browser; approve it there within five minutes. The three permissions are all
the street needs; without `--scopes` the tool asks for everything in the account, billing and DNS included:

```powershell
npx cf auth login --scopes account:read user:read workers_scripts:write
```

Put the street online:

```powershell
npm run deploy
```

The first time, this makes the street's two secrets, uploads everything, waits until the street answers, and shows
your **owner link**. Open that link on your own device: it works once, for 24 hours, and makes you the owner. The page
then shows your **owner key** once. Save it in a password manager; you need it on another device, or after 30 days.

`npm run deploy -- --dry-run` goes through everything except the upload and needs no account.

### Confirm that it works

1. Open `https://afterlife-street.<your account's name>.workers.dev/healthz`. It answers `{"ok":true,"v":2,"code":"..."}`,
   where `code` is the commit that is running (with the time behind it when files had been changed).
2. On the owner page press **Check now**. Two test zombies come in through the front door, one watches the other walk,
   a made-up invite is refused, and switching an invite off sends its visitors away. The page must say
   **All 8 checks passed**.
3. Make an invite for yourself, open its link, and walk.

## Day to day

Everything is on the owner page, `https://afterlife-street.<your account's name>.workers.dev/owner`.

| You want to | Do this |
|---|---|
| Invite somebody | **Make the invite**, **Copy the link**, send it to that person only. A nickname is enough. Adults only |
| Send somebody away for good | **Switch off** (can be undone) or **Delete** (cannot). They leave at once |
| Close the street for a while | **Close the street**. Everybody leaves, nobody gets in, invites stay |
| Sign in on another device | Open the owner page there and enter the owner key |
| Get in after losing the owner key | `npm run deploy -- --new-owner`, then open the new owner link. The old key stops working |
| Put a newer version online | `git pull`, then `npm ci` in both folders as above, then `npm run deploy`. Invites, owner and results stay |
| Go back to the version before | Cloudflare dashboard, **Workers & Pages**, `afterlife-street`, **Deployments**, the three dots next to the version, **Rollback** ([Cloudflare's page](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)) |
| Take it down for good | `npx cf workers delete afterlife-street`. This also deletes the invites and the results |

An invite may have two windows open at once; opening a third closes the oldest. An update or a rollback interrupts
everybody on the street for a few seconds, and their pages come back by themselves. A rollback cannot cross a change to
the stored lists: older code refuses to start on newer lists. There has been one form of the lists so far.

## What it costs

Nothing on Cloudflare's free plan at this size. The prices and limits are
[Cloudflare's](https://developers.cloudflare.com/durable-objects/platform/pricing/), read on 2026-12-24.

| | Free each day | What uses it |
|---|---|---|
| Time the street is awake | 13,000 GB-s | 10,800 if somebody is on it for 24 hours. Nothing while it is empty |
| Requests | 100,000 | 20 incoming messages count as one. A walking player sends 10 a second, so this is about 55 hours of non-stop walking a day, all players together |

The allowance belongs to the whole account: other live rooms on it use the same one. When it is used up the street
stops until 00:00 UTC; no bill follows. On the paid plan ($5 a month at least), 24 players walking day and night for a
month would come to about $9.50.

## Test runs: which data, and why

Decide what you want to know before you test. A run is started and stopped on the owner page (**Start a test run**).
While it is on, every page on the street and the street itself note their numbers every 10 seconds, and everybody on
the street sees that a run is on. The results page judges them:

| Question | Number | Good | When it is not |
|---|---|---|---|
| Does it look smooth? | Pictures a second; how fast 95 of 100 pictures were ready | 30 or more; 50 ms | See "Graphics chip" first. If the chip is used, look at the picture quality the game chose and the picture size: the look has to become cheaper on that machine |
| Is the graphics chip used? | Yes or no | Yes | The browser draws with the processor. Fix the browser before judging anything else on that screen |
| Does it answer fast? | Delay to the street and back, middle and worst | 150 ms | All screens alike: the internet line or the distance. One screen: that machine or its Wi-Fi |
| Do the others move evenly? | Longest wait for news of the others | 1,000 ms | Compare with the street's longest pause: both long means the street, only this one means the line |
| Is anybody pulled back? | Times a minute, biggest jump | 1 a minute | The page and the street disagreed about a step. That is a fault to find |
| Does the connection hold? | Lost connections | None | Compare with "Restarts" of the street |
| Does the street keep up? | Steps a second; longest pause; errors; restarts | 29 or more; 500 ms; none; none | A fault to find. The log has the reason (see Troubleshooting) |
| Does it get worse with time? | Page memory at the start and the end | Steady | Growth that goes on through a long run is a leak |
| What does it use? | Messages received, data sent and received | For information | Compare with the free allowance above |

**Download the numbers** gives every line as a file for a spreadsheet. It holds numbers only: no nickname, no address,
no position. Screens are numbered; while the run is on, the owner page shows which invite has which number, and that
link is deleted when the run ends. The street keeps the last 20 runs and switches a forgotten one off after two hours.
At a sudden restart of the street up to 10 seconds of numbers are lost.

To add a number: `src/shared/townNet/report.ts` holds the one list that the page, the street, the results and the
download all use. It says how to add to it without changing what old results mean.

### The run on two DGX Sparks: four players at once

Two windows on each Spark, all four on the street together.

**Before**

1. Make four invites on the owner page: `Spark 1 left`, `Spark 1 right`, `Spark 2 left`, `Spark 2 right`. One invite for
   each window keeps its screen number when a window has to reconnect.
2. On each Spark install Chrome for ARM64
   ([NVIDIA's announcement](https://forums.developer.nvidia.com/t/now-available-google-chrome-as-browser-option/380528)),
   open `chrome://gpu` and look for **WebGL: Hardware accelerated**. We found no published result for WebGL on a Spark, so
   this is the first thing the run finds out.
3. Put the two windows side by side. A covered or minimised window is not drawn, and after a minute it leaves the street.
4. Open one invite link in each window, enter, start the run, and tick **Walk by itself, nobody is here** in each window.

**The runs.** Stop and start a new run for each line, so that each has its own results.

| Run | Who | Minutes | What it answers |
|---|---|---|---|
| 1 | One window on Spark 1 | 5 | The baseline: one game alone on the machine |
| 2 | Both windows on Spark 1 | 5 | What a second game on the same machine costs |
| 3 | All four | 30 | Four players at once: smoothness, delay, and whether anything gets worse with time |
| 4 | All four, and a phone on mobile data | 10 | Whether a slow, far-away player disturbs the others |
| 5 | All four, broken on purpose: one Spark's network off for 20 seconds, one window minimised for two minutes, one invite switched off and on | 10 | Whether only the screen you broke notices |

**After.** Download the numbers of each run and compare 2 with 1, 3 with 2, and 5 with 3. In run 5 the screens you broke
will miss targets; the other screens must not.

**What these runs cannot show:** four windows in one home share one internet line, so they say nothing about distance.
A full street of 24 has only been tried with automatic players on one computer (below). Both need invited people in
other places.

## Measured so far

On Cloudflare's own server software, running on a 4-core Linux machine, not yet on Cloudflare's network (2026-12-24):

| Test | Result |
|---|---|
| 24 automatic players walking (`test/crowd.test.ts`) | 29.9 of 30 steps a second, longest pause 53 ms, 219 messages a second in, 10 kB a second out per player, nobody held back or pulled back, no errors |
| A player walking on the street during every attack of `test/attack.test.ts`, 15 s | Waited 82 ms for news at most |
| Two real browsers without a graphics chip (`test/browser/street.e2e.ts`) | 30.0 steps a second, nobody pulled back, no lost connection. 6 to 7 pictures a second: that is this machine's processor drawing, not what a real computer shows |
| Restart with people on the street | Both pages were back by themselves after 3.2 to 4.4 seconds |
| What a first visit downloads (`test/browser/street.e2e.ts`, which fails above 15 MB) | 11.6 MB in 113 files. A later visit asks again but downloads only what changed |

## What is stored

| Stored on Cloudflare, in the street's own storage | Until |
|---|---|
| Each invite: a random id, the nickname the owner typed, on or off, when it was made | The owner deletes it |
| A fingerprint (SHA-256) of the owner key and of the last owner link used, never the key itself | Replaced |
| Open or closed | |
| The numbers of the last 20 test runs | The 21st run, or the owner deletes them |
| While a run is on: which invite has which screen number | The run ends |

Not stored anywhere: who came, when, from where, how long, or what anybody did. Internet addresses are used in memory
for the "too many tries" limits and are never written down, also not in the log; Cloudflare itself sees them, as every
web host does. The log holds the street's own short lines (woke up, a run started, an error) and no invite.

There is no second copy of these lists. If they were lost you would make the invites again; download results you want
to keep.

## Limits

| Limit | Value | Where |
|---|---|---|
| Players at once | 24 | `src/shared/townNet/room.ts` |
| Invites; nickname | 200; 40 characters | `cloud/street/src/book.ts` |
| Windows for one invite | 2 | `cloud/street/src/street.ts` |
| Tries to enter from one address | 60 a minute, counted for each Cloudflare location | `cloud/street/cloudflare.config.ts` |
| Tries to sign in as the owner | 10 a minute from one address | same |
| A message; messages from one player | 640 characters; 45 a second | `protocol.ts`, `host.ts` in `src/shared/townNet/` |
| A silent connection | Ended after 30 seconds, 5 before it says hello | `host.ts` |
| A connection that falls behind | Gets no more positions after 10 seconds, ended 15 seconds later | `host.ts` |
| A page in the background | Leaves after a minute; after 15 minutes when nobody touches it | `src/town/` |

An invite is a random id with a seal only the street can make (HMAC-SHA-256), so a made-up or altered one is refused at
the door without looking anything up. It travels in the part of the link after `#`, which browsers never send with a
page request, and leaves the address bar at once.

## Troubleshooting

| What you see | Cause | What to do |
|---|---|---|
| `You are not signed in to Cloudflare` | No sign-in on this computer, or it ran out | Sign in as in [Put it online](#put-it-online) |
| `Cloudflare did not say clearly whether the street exists already` | The account could not be read; the lines under it say why. Nothing was changed | With several accounts, name one: `$env:CLOUDFLARE_ACCOUNT_ID = "<id from the dashboard>"`. Otherwise try again |
| `This account has something else named afterlife-street` | Another project uses the name | Rename that one, or change the name in `cloudflare.config.ts` and `WORKER` in `scripts/steps.mjs` |
| `has not answered with this version` | A brand-new address can take a few minutes | Open `/healthz` in a browser and wait for the `code` the message names |
| "This setup link has expired" or "has been used already" | An owner link works once, for 24 hours | `npm run deploy -- --new-owner` |
| "This invite does not work any more" | Switched off, deleted, or cut short when it was copied | Look at the invite on the owner page and send the link again |
| "The street is closed right now" | You closed it | **Open the street** |
| "The street does not answer. It may be down for now." | Your line, or the daily allowance is used up, or a fault | `/healthz`, then the log below |
| "This connection was too slow to keep up" | The player's line could not take about 10 kB a second | The page tries again by itself |
| A Spark or PC shows "Graphics chip: not used" | The browser draws with the processor | In Chrome: Settings, System, **Use graphics acceleration when available**; restart it; look at `chrome://gpu` |
| Something failed and you want the reason | | Dashboard, **Workers & Pages**, `afterlife-street`, **Logs**: lines with `"event":"fault"` |

## For developers

| Path | What it is |
|---|---|
| `cloud/street/src/index.ts` | The front door (a Worker): the two pages, the checks before anybody gets in, the owner's sign-in |
| `cloud/street/src/street.ts` | The live room (a Durable Object). It runs the same `src/shared/townNet/host.ts` as the home server |
| `cloud/street/src/book.ts` | What is stored, and the numbered steps that change its form |
| `cloud/street/street.html`, `owner.html`, `pages/` | The street page (its code is `src/town/`) and the owner page |
| `cloud/street/scripts/` | The deployment |
| `cloud/street/test/` | Tests on Cloudflare's own server software, on your machine, and checks in real browsers |

In `cloud/street`, after `npm ci` there and in the main folder:

```powershell
npm run typecheck
npm test
npm run test:browser
```

Both test commands first rehearse the deployment, so they always test a fresh build. The browser checks need Playwright
and axe, as in [the street's workflow](../.github/workflows/street.yml), which runs all of this on GitHub: the tests on
Linux and Windows, the browser checks on Linux. It has no account and no secrets, so it cannot deploy.

| Tests | Count | What they show |
|---|---|---|
| `door`, `attack` | 81 | Forged, altered, switched-off and deleted invites are refused; other web sites, floods, broken and oversized messages, stolen cookies and used setup links get nowhere |
| `crowd`, `slow` | 7 | A full street keeps its pace; a slow or stuck connection holds up nobody else |
| `book`, `runs`, `results` | 40 | Lists and results survive restarts and crashes; a run records only the listed numbers; the results judge them rightly |
| `deploy` | 30 | An update never replaces the signing key; an unclear answer stops it; no secret is shown or left behind |
| `guide` | 30 | This page and [SHARED_TOWN.md](SHARED_TOWN.md) name the limits, targets, data, buttons and messages that the code has |
| `test/browser/` | 24 | Two people meet and see each other walk; a first visit stays small enough for a phone; the owner page works; both pages fit from 360 to 1920 px and at 200% zoom and pass the axe accessibility rules |
