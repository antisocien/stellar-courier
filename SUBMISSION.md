# Stellar Hacks: Full Orbit — DoraHacks submission draft (ready to paste)

Deadline: 2026-12-29 20:00 UTC (2026-12-30 04:00 AWST) · Prize pool $10,000 in XLM, top 10
Event: https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail

## Project name
Stellar Courier

## One-liner
A 60-second arcade courier game where your final score is settled on Stellar testnet — signed by your own Freighter wallet and written into a transaction memo, so the leaderboard is rebuilt from public Horizon data, not a trusted server.

## Description
Stellar Courier is a browser arcade game: pilot a courier ship (mouse / WASD / arrows), collect golden parcels, dodge asteroids, chain combos, and survive four escalating phases over 60 seconds. Procedural Canvas art (nebula, ringed planet, parallax starfield), synthesized Web Audio sound, zero external assets.

The Stellar integration is the score layer. When a run ends, the player connects Freighter (testnet enforced — mainnet signing is refused), and settles the score by signing a 0.0000001 XLM payment whose memo is `SC1:<score>:<parcels>`. The leaderboard scans the settlement account's transactions on Horizon, parses successful SC1 memos, dedupes by hash, and ranks the top 10 — every entry links to its stellar.expert proof transaction. No backend, no database, no custody: players sign with their own wallet, and anyone can independently rebuild the leaderboard from chain data.

Verified on testnet: proof transaction `5b409ffe28eaed6d83b143df2125cf88688561026395ab555664b0a3f5527bcf` (memo `SC1:1240:9`)
https://stellar.expert/explorer/testnet/tx/5b409ffe28eaed6d83b143df2125cf88688561026395ab555664b0a3f5527bcf

## Tech
Vanilla JS + Canvas, vendored @stellar/stellar-sdk (minimal browser build) and @stellar/freighter-api (no CDN), Horizon testnet REST, static hosting, MIT license. 15/15 unit tests (leaderboard parsing/ranking + settlement XDR build/sign-shape/submit).

## Run it
`npm install && npm start` — then open the local URL. To settle a score: Freighter on Testnet + Friendbot-funded account.

## Demo
demo/stellar-courier-demo.mp4 (20.9s) + screenshots/ (title, gameplay, end, leaderboard, settle)

## Honest scope / roadmap
Current settlement destination is a demo treasury account (labeled as such in UI/README); production deployment swaps in a dedicated treasury and adds it to the leaderboard scan list. Next: daily challenges with on-chain seeds, parcel NFT receipts, mainnet mode with real XLM entry/payouts.

## Checklist before submitting (Jun)
- [ ] Public GitHub repo pushed (link here)
- [ ] DoraHacks account registered, project created from this draft
- [ ] Demo video uploaded / linked
- [ ] One real Freighter testnet settlement done from your browser
- [ ] Stellar wallet ready for XLM payout if placed
