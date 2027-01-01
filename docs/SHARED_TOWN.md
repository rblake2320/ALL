# The shared town, step 1: players on the same street

This is the first working piece of the headline goal in [ROADMAP.md](../ROADMAP.md) section 4: everyone in the same
town at the same time. It is a **test**, separate from the game: the game has no button for it, and playing alone sends
nothing to anybody.

![Two players on Mildew Lane](../.github/assets/08-shared-town.png)

There are two ways to run it. Both use the same rules, page and renderer:

| | For | Who gets in |
|---|---|---|
| The **home server** (`server/`, Node.js) | Trying it on your own machine, and automatic tests | Any page you open |
| The **online street** (`cloud/street/`, Cloudflare) | Meeting from different homes; always there | Adults the owner has invited. How the owner runs it: [ONLINE_STREET.md](ONLINE_STREET.md) |

## What works today

- One street, Mildew Lane. The server owns it and decides where everybody stands.
- The page draws that street with the game's own renderer and zombie models. Every player sees the others walk, with a
  name tag.
- Your own zombie moves the moment you press a key. The page runs the server's walking rule itself and the server
  confirms it. In the browser tests the page never had to be corrected.
- Up to 24 players share a street. The home server opens another room when one is full (4 by default), and so
  does the online street: 96 players on four streets, the fullest first. Those on different streets do not see each
  other. Whoever comes when all are full is told so.
- The town has one clock for everyone, worked out from real time (one town day lasts two real hours for now).
- A page that is not in always says why: full, closed, out of date, invite switched off, too slow, or no answer. It
  comes back by itself, except where only a person can help (an old page, an invite that was switched off).
- The owner can record how well the street holds up ([test runs](ONLINE_STREET.md#test-runs-which-data-and-why)).

## What is not built

Not built at all: walking off the street, going into homes, regions and "only send what is near you", emotes and preset
phrases, missions, accounts, chat, and any link between the town and your own household's save. Those are steps 2 to 4 of
the roadmap. A full street of 24 has been tried with automatic players on one computer, not yet with people.

## Try it on your own machine

Two terminals:

```sh
npm run town:server
```

```sh
npm run dev
```

Then open <http://localhost:5173/town.html?server=ws://127.0.0.1:8787> in two windows. Walk with W A S D or the arrow
keys, or press and drag. Q and E turn the view.

## What is sent, and what is never sent

| A browser sends | The server sends |
|---|---|
| A look made only of the game's listed options and colours | Each player's number on the street, look and preset-name number |
| The **number** of a preset name (32 names, `TOWN_NAMES`) | Positions, 15 times a second |
| Directions to walk in, 30 steps a second in 10 messages, and which position report it has received | The town clock |
| Online street only: its invite, a random code, and a random word the page makes up when it opens, so that a window that lost its line gets its own place back | Why somebody cannot come in |
| Only while the owner has a test run on, and the page says so: the 20 whole numbers of `PAGE_FIELDS` in `src/shared/townNet/report.ts` every 10 seconds (speed, size and quality of the picture, delay, dropped connections, memory, whether a graphics chip is used) | That a run is on, and the number of this screen in it |

- **There is no free text anywhere.** A player cannot type a name or a message, so nothing typed can reach another
  player. A message with any unknown field is refused whole.
- **Nothing about a player is stored.** When a player leaves, the server forgets them. The home server stores nothing at
  all. The online street stores what its owner makes: the invite list with a nickname the owner types, and the numbers of
  test runs. The full list is in [ONLINE_STREET.md](ONLINE_STREET.md#what-is-stored).
- **Nothing identifies a person,** with one exception that every internet server shares: the server sees the network
  address of each connection. It counts them in memory (so one machine cannot fill the town) and never writes an address
  to its log.
- **Premium bodies are not shown** in the town: the server cannot check that a player owns one.

Children play this game. Opening a shared street to the public is the owner's decision and waits for the
children's-privacy review ([ROADMAP.md](../ROADMAP.md) section 5, rule 1). A network address counts as personal
information under some children's-privacy laws, so that review has to cover it even though nothing else is collected.
Until then the online street is for invited people of 18 or over, who confirm that before they go in (decision D-095).

## Limits the server enforces

Every limit lives in the server. The page is never trusted. Both servers share these; what the online street adds is in
[its own list](ONLINE_STREET.md#limits).

| Limit | Value | Where |
|---|---|---|
| Walking pace | 2.4 tiles a second; one step per tick, at most 6 saved up | `src/shared/townNet/room.ts` |
| Where you can walk | The street, verge to verge | `src/shared/townNet/street.ts` |
| Message size | 640 characters, at most 8 steps | `src/shared/townNet/protocol.ts` |
| Messages per connection | 45 a second, and 4 seconds' worth at once after a line that stalled | `src/shared/townNet/host.ts` |
| Silent connection | Dropped after 30 seconds (5 seconds before saying hello) | `src/shared/townNet/host.ts` |
| Connection that falls behind | Gets no more positions when it is 10 seconds behind, dropped 15 seconds later | `src/shared/townNet/host.ts` |
| Players per room | 24 | `src/shared/townNet/room.ts` |
| Home server: rooms | 4 | `src/shared/townNet/host.ts` |
| Home server: connections per address | 4 (an IPv6 address counts by its /64, the block one home or machine usually owns; an IPv4-mapped address counts as the IPv4 it carries) | `server/townServer.ts`, `src/shared/townNet/address.ts` |
| Home server: which web sites may connect | Only those listed in `TOWN_ORIGINS` | `server/main.ts` |

The built town page carries a rule (its Content-Security-Policy) that lets it connect to the one server named when
it was built and to nothing else. The online street's page may connect to its own address only. The game's own page may
connect to nobody, as before.

## How the code is laid out

| Path | What it is |
|---|---|
| `src/shared/townNet/` | The rules both sides share, with no browser or server code in them: messages, the street, the room, who may send what (`host.ts`), the clock, the browser's prediction, invites (`seal.ts`) and the numbers of a test run (`report.ts`) |
| `server/` | The home server: `townServer.ts` (connections) and `main.ts` (start it from the command line) |
| `cloud/street/` | The online street ([its own table](ONLINE_STREET.md#for-developers)) |
| `src/town/` | The page: `scene.ts` (hands the renderer one zombie per player), `connection.ts` (the WebSocket), `status.ts` (what it tells the player), `meter.ts` (what it measures during a test run), `main.ts` (keys, camera, name tags) |
| `town.html` | The page for the home server. The online street has its own, `cloud/street/street.html` |
| `tests/unit/town/` | 261 tests: the rules, invites and measurements, the page's states, the home server over real connections, and which page may connect to what |
| `tests/e2e/town.mjs` | 23 checks with two real browsers on the built page and the home server |
| `cloud/street/test/` | The online street's own tests |

## Putting the home server on a host (owner only, after the review above)

```sh
npm ci
npm run build:server
TOWN_ORIGINS=https://your-site.example TOWN_TRUST_PROXY=1 PORT=8080 HOST=0.0.0.0 node dist-server/town-server.mjs
```

`dist-server/town-server.mjs` is one file and needs nothing installed beside it. The server refuses to listen beyond
its own machine unless `TOWN_ORIGINS` names the web site whose pages may connect. Build the web pages with
`VITE_TOWN_SERVER=wss://your-town-host.example` so the town page knows its server; without that setting the page
says the shared town is not switched on. `GET /healthz` returns the player and room counts for the host's health
check. Use `wss://` (TLS) on a real host: browsers refuse `ws://` from an `https://` page.

`TOWN_TRUST_PROXY=1` is for a host that puts its own proxy in front of the server, which most hosting services do.
The server then counts connections by the address that proxy reports. Without it every player would appear to come
from the proxy and the fifth player would be turned away. Leave it unset when browsers connect to the server
directly. It has no invites: whoever opens the page gets in.

## Troubleshooting

For the online street see [its own list](ONLINE_STREET.md#troubleshooting).

| What you see | Cause | What to do |
|---|---|---|
| "The shared town is not switched on for this copy of the game." | The page was built without `VITE_TOWN_SERVER`, or the dev address has no `?server=` | Add `?server=ws://127.0.0.1:8787` in development, or rebuild with the setting |
| "Lost the street. Trying again in N s." | The server is not running, or it refused the page's web site | Start the server; on a host, check `TOWN_ORIGINS` matches the page's address exactly (scheme, host, port, no path) |
| "The street does not answer. It may be down for now." | The same, after five tries | The same |
| "This page is out of date." | The page and server were built from different versions of the messages | Rebuild and redeploy both |
| The server exits with "Refusing to start" | `HOST` is not this machine and `TOWN_ORIGINS` is empty | Set `TOWN_ORIGINS` |
| A fifth window from one machine cannot join | The per-address limit | Close a window, or raise `maxPerAddress` for a local test |
| On a host, only four players can ever join | The server sees the host's proxy as everyone's address | Set `TOWN_TRUST_PROXY=1` |
| "This page was in the background, so it left the street." | A page in the background for a minute leaves by itself, because browsers slow hidden pages down | Expected; press **Come back** |
| The build stops with "VITE_TOWN_SERVER must look like..." | The setting is not `ws://` or `wss://` plus a host | Fix the value |

## Open points for the owner

1. **Day length.** One town day is two real hours as a starting value. The attack windows of
   [CORE_CONCEPT.md](CORE_CONCEPT.md) section 5 are meant in real days and are not tied to this clock.
2. **Your own zombie in town.** The page gives everyone a random look today. Bringing the zombie you made in the
   game is a small step and needs no new data: a look is already all that is sent.
3. **The look.** The street is drawn as the game is today. Bringing it up to the quality the game aims for is W-174.
