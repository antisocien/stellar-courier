# Stellar Courier ✦

A browser delivery game where your score is settled as a **real Stellar transaction**. Fly the courier ship, collect golden parcels, dodge asteroids for 60 seconds — then settle the run on-chain: a tiny XLM payment whose memo (`SC1:<score>:<parcels>`) is a public, verifiable proof of your score. Leaderboards can be rebuilt by anyone from Horizon data, no trusted server needed.

Built for **Stellar Hacks: Full Orbit** (DoraHacks). Runs on Stellar **testnet** — free Friendbot XLM, no real funds.

## Run it (one command)

```bash
npm install && npm start
```

Then open http://localhost:8080 — steer with mouse or WASD/arrow keys.

## How settlement works

Implemented in-browser (`public/settle.js` + vendored bundles in
`public/vendor/`, no CDN, so the game deploys as plain static files):

1. Player connects their own **Freighter** wallet via the official
   `@stellar/freighter-api` browser bundle (10,817 B vendored). Keys never
   leave the wallet; the game never custodies funds. The game checks
   Freighter is set to **TESTNET** (`getNetworkDetails`) on connect and
   again before signing, and refuses mainnet signatures.
2. After a run, the game loads the account sequence from Horizon testnet
   and builds the settlement transaction with the vendored
   `@stellar/stellar-sdk` minimal browser bundle (768,575 B, ~183 KB gzip):
   a 0.0000001 XLM payment (fee 1000 stroops, 180 s timeout, testnet
   passphrase) to the **demo treasury**
   `GDPF5WDTKN3I5PFPW667ZO6CE7ZKJBAEOL4I6G3DOJLFNVMUUNEV6ZBE` — a testnet
   demo account, replaced by the production treasury at deploy — with memo
   `SC1:<score>:<parcels>`. Freighter signs it (`signTransaction` with the
   testnet passphrase; both current `{signedTxXdr, signerAddress}` and
   older string return shapes are handled, as are rejection / not-installed
   / wrong-network errors).
3. The signed XDR is submitted to Horizon `POST /transactions`. On success
   the page shows the stellar.expert testnet transaction link and refreshes
   the leaderboard — which scans the demo treasury, so the new score
   appears automatically. On failure Horizon's own error (including
   `extras.result_codes`) is shown; nothing is invented.
4. Anyone verifies a score by reading the transaction memo on Horizon / stellar.expert.

Refresh the vendored bundles after dependency bumps with `npm run vendor`.
Settlement logic tests (fake sequence, XDR round-trip assertions, stubbed
Freighter/Horizon shapes — no signing, no keys): `node scripts/test-settle.mjs`.

### Proof it works (testnet, already settled)

- Transaction: [`5b409ffe28eaed6d83b143df2125cf88688561026395ab555664b0a3f5527bcf`](https://stellar.expert/explorer/testnet/tx/5b409ffe28eaed6d83b143df2125cf88688561026395ab555664b0a3f5527bcf) — memo `SC1:1240:9`, verified via Horizon.
- Reproduce anytime: `npm run demo:tx` — generates ephemeral testnet accounts, funds them via Friendbot, sends a settlement payment, prints the hash. Secrets exist only in memory and are never saved.

## On-chain leaderboard

The page rebuilds the leaderboard live in your browser from public Horizon
testnet data — no game server. Horizon has no global search-by-memo, so
`public/leaderboard.js` scans the transaction history of the game's
settlement account(s) (`SETTLEMENT_ACCOUNTS`) and parses
`SC1:<score>:<parcels>` memos from successful transactions. Scope, honestly:
only settlements touching a scanned account appear. Today that is the demo
treasury (source of the proof transaction above, and destination of every
in-browser Freighter settlement), so its history covers all settled scores;
at deploy the production treasury joins the scan the same way. Each row links to
the score transaction on stellar.expert for verification. If Horizon is
unreachable the board shows an error instead of invented scores.
A `?horizon=https://…` URL parameter points the board at a self-hosted
Horizon. Logic tests: `node scripts/test-leaderboard.mjs`.

Sound effects (collect / hit / finish) are synthesized with Web Audio —
zero external files — with a mute toggle.

## Art & levels

All visuals are procedural Canvas 2D — zero external assets or requests:
nebula + ringed-planet backdrop, 3-layer parallax twinkling starfield with
shooting stars, a detailed courier ship (banking, animated engine flame,
particle trail), glowing golden parcels, faceted cratered asteroids,
collect bursts with floating score text, screen shake + damage flash on
hits, and title / end-of-run stat panels. The 60-second run ramps through
four traffic phases (Calm Lane → Busy Lane → Rush Hour → Final Approach):
spawn interval tightens, asteroids get faster and more frequent, and
chaining parcels within 3 s builds a combo multiplier (up to +200 pts per
parcel). Best score persists in `localStorage`.

Demo video: [`demo/stellar-courier-demo.mp4`](demo/stellar-courier-demo.mp4)
(20.9 s, 960×540 — title → real autopilot gameplay via the `?demo=1` hook →
end panel, with captions and a synthesized soundtrack;
poster frame at `demo/poster.png`). Screenshots: `screenshots/title.png`,
`screenshots/gameplay.png`, `screenshots/end.png` (staged via `?shot=1` /
`?shot=end`; unknown `?shot=` values fall back to the title screen).

## Roadmap

- [x] Playable Canvas game (parcels, asteroids, hull, timer, HUD)
- [x] Testnet settlement transaction with score memo (hash above)
- [x] On-chain leaderboard rebuilt from Horizon memo data (settlement-account scan)
- [x] Sound effects (Web Audio synthesis, mutable)
- [x] In-browser Freighter signing of the settlement XDR (vendored SDK + freighter-api bundles, testnet-guarded)
- [ ] Deploy production treasury account + add it to the leaderboard scan (demo treasury receives settlements meanwhile)
- [ ] XLM reward payouts to top couriers from treasury
- [x] Art/level polish (procedural backdrop, ship/parcel/asteroid art, particles, combo, 4-phase difficulty ramp) + demo video (`demo/stellar-courier-demo.mp4`)

## Tech

Vanilla Canvas 2D (no framework), Node static server, `@stellar/stellar-sdk` +
`@stellar/freighter-api` (browser bundles vendored under `public/vendor/` for
static deployment), Horizon testnet, Freighter wallet. Tests: `npm test`.

## License

MIT — see [LICENSE](LICENSE).
