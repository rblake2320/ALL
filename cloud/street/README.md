# The online street

An invite-only copy of the shared town's street for a Cloudflare account: the front door and two pages (a Worker) and
one live room (a Durable Object). How to put it online, invite people, run a test and what is stored:
[docs/ONLINE_STREET.md](../../docs/ONLINE_STREET.md). What a visitor's page sends:
[docs/SHARED_TOWN.md](../../docs/SHARED_TOWN.md).

The street's rules are not here: `src/shared/townNet/` is shared with the home server, and the page itself is
`src/town/`. This folder needs the repository's own `npm ci` first, then its own.
