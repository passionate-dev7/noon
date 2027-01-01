# Noon

**The bigger your trade, the worse your price. Noon flips that: one sealed auction a day, one price for everyone, set at noon UTC.**

Live on testnet: **https://noon-auction.vercel.app/**

**Watch the demo:** https://www.youtube.com/watch?v=aRhGskN_C5k

![The Noon home page: selling 100,000 euros on Stellar mainnet loses 8.55%, with the testnet daily auction below](docs/home-1440.png)

Noon is a daily auction. It opens with euros and dollars, and the same contract takes any two Stellar tokens. Traders send their orders until 10:30 UTC, open or sealed. Sealed orders open until 11:00. Market makers then see the leftover size and compete to fill it until noon. Everyone who trades gets the same price.

## What no bid can change

- **Nobody is filled worse than their own limit.** The seller's limit is inside the sealed order, and the contract fills it at that price or better, or not at all.
- **One price for everyone.** Every order that trades in a round trades at the same price.
- **Size stays hidden until ordering closes.** A sealed order puts a hash and a bond on chain, and its side, size and limit open after the cutoff.

## Selling 100,000 euros: 0.15% or 8.55%

[A round, replayed](https://noon-auction.vercel.app/replay) plays this round on the order book, stage by stage, each with its transaction.

| Selling 100,000 euros | USDC received | Below the mainnet rate | Read at |
|---|---|---|---|
| One Noon round, on testnet | 106,363.28 | **0.15%** | auction [CCL6LQBF…](https://stellar.expert/explorer/testnet/contract/CCL6LQBF425APA4NKAFZBI3FOUVBRLRIMDVQJ3AJOBKRUHNCZHLFK2ZK) |
| Best split of EURC across mainnet venues | 97,420.28 | **8.55%** | mainnet ledger 66232793, 2026-12-28 10:57 UTC |

Both are measured from 1.0652306 USDC per euro, the mainnet rate for 100 EURC at that ledger. The venues are the Stellar order book and classic pools, Aquarius, Soroswap and Phoenix. The raw responses are in [deployments/depth/depth-100000-66232793.json](deployments/depth/depth-100000-66232793.json).

**Every account in the Noon round is ours, the seller and all three makers, and we chose the bids.** It shows how the price forms at this size, not that makers will come.

Size is what hurts, and the depth changes within days. The same reading on two dates:

| EURC sold at once | Lost on 2026-12-28 | Lost on 2026-12-31 |
|---|---|---|
| 10,000 | 0.03% (ledger 66232209) | 0.09% ([ledger 66285986](deployments/depth/depth-10000-66285986.json)) |
| 50,000 | 0.17% (ledger 66232212) | 6.86% ([ledger 66285990](deployments/depth/depth-50000-66285990.json)) |
| 100,000 | 8.55% to 9.23% (ledgers 66232793, 66232215) | 21.23% ([ledger 66284143](deployments/depth/depth-100000-66284143.json)) |

Each figure is the best split over all venues against the rate for 100 EURC. The lowest saved reading at 100,000 is 5.97%. At 10,000 the order book does the job. Noon is for the size above that.

## How to run

```
run/demo.sh
```

This builds the contracts, deploys your own auction on testnet and plays one full round from fresh accounts: a sealed sale, open orders, two makers, one price, every claim. It prints each transaction hash and the clearing price, and takes about eight minutes. You need Rust through rustup, Stellar CLI 30, Node 22 or newer, `jq`, `curl`, `openssl` and GNU `timeout`.

- **In the browser, no setup:** open [Try it](https://noon-auction.vercel.app/try) and press **Run a round**. Your browser plays five people with throwaway accounts through one short round, with a sealed sale and a trader who never opens theirs. It takes four to ten minutes.
- **Make an agent misbehave:** open [Agent](https://noon-auction.vercel.app/agent). You give an agent 100 euros to sell, ask it to break the terms, and read the refusals of the contract.
- **Check every recorded round against the chain, without keys:** `stellar contract build && node run/verify.mjs`. The deployed wasm is in [deployments/wasm](deployments/wasm): a macOS arm64 build that CI rebuilds from source on every push and matches with the chain. [![wasm](https://github.com/passionate-dev7/noon/actions/workflows/wasm.yml/badge.svg)](https://github.com/passionate-dev7/noon/actions/workflows/wasm.yml)
- **The 100,000 sale at today's mainnet rate:** `cd web && npm ci && cd .. && run/demo.sh size`. It rewrites `size_run` in your copy of the record.
- **Today's mainnet loss for any size:** `cd web && npm ci && cd .. && node run/depth.mjs 100000`
- **Keep the daily round alive:** [a workflow](.github/workflows/daily.yml) runs `node run/daily.mjs keep` on GitHub. It clears the round before, then a new faucet account of ours sells and buys 1,000 test euros at the reference, so the price window and every bond stay at 1%. No key is stored. By hand it takes a minute, any time before 10:30 UTC.
- **Tests:** `cargo test`, and `run/mutate.sh` to see them fail when a guard is removed
- **Web app:** `cd web && npm ci && npm run dev`

## Verify on testnet

| Contract | Address |
|---|---|
| Daily auction, price at 12:00 UTC | [CAW55LZLFYJ37DXAZZWIYGMKX5IONW6WUDC7TN5LAT3K3RDZ7Z6Y3P33](https://stellar.expert/explorer/testnet/contract/CAW55LZLFYJ37DXAZZWIYGMKX5IONW6WUDC7TN5LAT3K3RDZ7Z6Y3P33) |
| Short rounds of 3 minutes, for visitors | [CDFLG55R5MU4XAAT6TYMDYEY7TPSQIODJSXCTLLYRED6L2LNYVURUNOI](https://stellar.expert/explorer/testnet/contract/CDFLG55R5MU4XAAT6TYMDYEY7TPSQIODJSXCTLLYRED6L2LNYVURUNOI) |
| Mandate, the account an agent may only sell from | [CBOQ37I7KQJOGTA46IB6HJ7BTVQ52DOFV56EGBD4ORSY2D2GQMS3YHOE](https://stellar.expert/explorer/testnet/contract/CBOQ37I7KQJOGTA46IB6HJ7BTVQ52DOFV56EGBD4ORSY2D2GQMS3YHOE) |
| The 100,000 sale | [CCL6LQBF425APA4NKAFZBI3FOUVBRLRIMDVQJ3AJOBKRUHNCZHLFK2ZK](https://stellar.expert/explorer/testnet/contract/CCL6LQBF425APA4NKAFZBI3FOUVBRLRIMDVQJ3AJOBKRUHNCZHLFK2ZK) |

The daily auction's round of 2026-12-29, played by our own accounts. An agent sealed a sale of 1,000 euros [48934a1d…](https://stellar.expert/explorer/testnet/tx/48934a1d6218709cbaf31e49d71c8f10fa32864f59b502dd5a97db2ca03f0dbe) and opened it after the 10:30 cutoff [3c30651a…](https://stellar.expert/explorer/testnet/tx/3c30651a06f2eec73af30756f5fcceaff16889ef2d590cd79abc02c08cb4cb84). Two makers bid during the last hour [51265b62…](https://stellar.expert/explorer/testnet/tx/51265b62007086eca2b2e52fd9cc643b7c720f86fe9e9c8c6bd68f00908409f1) [d19378e1…](https://stellar.expert/explorer/testnet/tx/d19378e1765a73e0d71d0d9ad930b4d47a5d22cc9714a85459e1b953eb950bed). One transaction at 12:00:06 UTC set **1.0641612** USDC per euro for everyone [5f6e9340…](https://stellar.expert/explorer/testnet/tx/5f6e934083c92fde910082fec473cf69a82e9ebd67d7d5545c360ab96cd140d0).

The 100,000 sale, step by step:

1. The seller seals the order. Only a hash and a bond of 1,065.23 USDC are public: [bec2a6f9…](https://stellar.expert/explorer/testnet/tx/bec2a6f92b7b36246b05e5d5f3495021897c4b256a3b5a2834a6e33a2a36b144)
2. After the cutoff the seller reveals 100,000 euros with a limit 20 bp under the reference. The bond comes back in the same transaction: [3cfa8846…](https://stellar.expert/explorer/testnet/tx/3cfa884643bff56ead2bcda28fab4e3752a53febb3bb755658fab1511a355214)
3. Makers bid 30,000 at 5 bp under, 40,000 at 10 bp under and 45,000 at 15 bp under: [70595478…](https://stellar.expert/explorer/testnet/tx/7059547836686075d50e61567909bebfd37dee82a26dbe4cd9e9415749fa5089), [f39316e8…](https://stellar.expert/explorer/testnet/tx/f39316e879e89b483bbbd1213ad4f263ca8c5a0d053f1c3e02160e8bf70040a4), [c5663033…](https://stellar.expert/explorer/testnet/tx/c56630335c2103be7a75d248eabd724b2f74a2cc83e8f14f2efbd90614814ca7)
4. One transaction clears the round at **1.0636328** for everyone. The third bid completes the size, so it sets the price: [c954ceb9…](https://stellar.expert/explorer/testnet/tx/c954ceb9bd4be5e5696b63b941e4237baee15dd7e4cd7008be94df9c3ed69d83)
5. The seller claims 106,363.28 USDC: [1a949206…](https://stellar.expert/explorer/testnet/tx/1a949206cca468e8c2f0fe8126c1076a7cc1a0399b8a5d560796076e39fa1d7e)

A smaller round has a trader who seals an order ([4659ea4e…](https://stellar.expert/explorer/testnet/tx/4659ea4e165d2b6e41939875f0ceae41a0ce273ab5e8ef27e72b34e0b262055c)) and never opens it. Its bond is still in the contract. That round also records the refused calls: a new order during the reveal, a reveal with another size, a late reveal, a late order. Everything is in [deployments/testnet.json](deployments/testnet.json), and `run/verify.mjs` recomputes each price, fill, seal and bond from chain data. The contracts from before sealed orders stay checkable in [deployments/testnet-v1.json](deployments/testnet-v1.json).

## A round, start to finish

1. **Orders.** Until the cutoff, anyone can buy or sell with a limit price. An open order locks its funds and can be cancelled. A sealed order shows only a hash and a bond.
2. **Reveal.** Sealed orders open. No new order comes in and none is cancelled, so nobody can answer a reveal before the makers' phase.
3. **Imbalance.** The contract shows the leftover size and side. Makers compete to fill it.
4. **Clear.** Anyone can trigger it. The contract picks the price that trades the most volume, and everyone gets that price.
5. **Claim.** Each owner collects their fill and any refund.

Clearing costs the same however many orders there are: 2,162,190 instructions with 2 orders and 2,164,112 with 500, of which 100 were sealed, measured on testnet ([deployments/measure.json](deployments/measure.json)).

There is no price oracle, no admin key, no upgrade path and no fee. Rounds follow the clock, so nobody has to open one. The interface is in [contracts/CALLS.md](contracts/CALLS.md).

### Why a sealed order needs a bond

A hidden order that nobody has to open is a free option: seal it, watch the others reveal, and walk away if the price looks better elsewhere. In Noon the bond equals the whole width of the price window on the order's size: 1% in a normal round, and up to 16% after twelve rounds without a trade of 1,000 euros, because the window widens then. No price inside the window makes walking away from that order better than opening it. The bond of an order that never opens stays in the contract, because any rule that paid it out could pay the walker.

## Let an agent sell for you

A sealed order needs somebody who comes back to open it. A treasurer can hand that to an agent without handing over the money. The treasurer puts the euros, and dollars for the bond, into a **mandate**, an account of their own on Stellar, and names the agent's key. The contract holds the agent to four terms:

- it sells euros for dollars, only in this auction
- up to a cap per round, which is a cap per day in the daily auction
- never with a limit under the owner's lowest price
- with a capped amount at risk as bonds

The agent signs with its own key and never holds the euros or the dollars. Fills are paid to the mandate. Only the owner can withdraw, and the owner can change the agent and the terms at any time.

One such sale is on testnet, in mandate [CBOQ37I7…](https://stellar.expert/explorer/testnet/contract/CBOQ37I7KQJOGTA46IB6HJ7BTVQ52DOFV56EGBD4ORSY2D2GQMS3YHOE) with a cap of 100 euros a round:

1. The agent signs a sale one unit above the cap and sends it. The mandate refuses, so the transaction fails on the ledger: [38177031…](https://stellar.expert/explorer/testnet/tx/38177031612ff00452b7c5911e3b337ac3b241f1c42d44b193f53ae4af7187e3)
2. The agent seals the sale of 100 euros: [a3a3f418…](https://stellar.expert/explorer/testnet/tx/a3a3f418e825070ae85b843aa4a081f926373ae6fefbf512edf3a01c90be1687)
3. It opens the order in the reveal window, without a signature from the owner: [3ab7a363…](https://stellar.expert/explorer/testnet/tx/3ab7a3633a838d8531bac340080e342cb5e245eee1771b2e73b87eb1024ab790)
4. The 106.24 USDC land in the mandate: [1da302ba…](https://stellar.expert/explorer/testnet/tx/1da302ba278cbd54e480734e1ca4deb3eb3b140c8e827fb59b4ccde1599d20ea)
5. The owner takes the dollars out: [1741ad14…](https://stellar.expert/explorer/testnet/tx/1741ad14037e6ea819bdd6aaf307d731d56f5a913ff303e653801655ddb969b7)

Play it yourself with fresh accounts in about five minutes, with Node only: `cd web && npm ci && cd .. && node run/mandate.mjs`. The maker in it is ours. The agent signs as a delegate of the account (CAP-71), so it can be a key, a multisig account or another contract.

If the agent's key is stolen, the thief can sell up to the cap at the lowest price, each round, and lose the bonds. So keep the lowest price near the market, and set the caps to 0 to stop new orders. Open a waiting sealed order before that, or its bond is lost. The full terms are in [contracts/CALLS.md](contracts/CALLS.md#mandate-an-agent-that-may-only-sell).

## Two sides of the table

- **The trader:** the treasurer of a payment company or a fund holder with euros on Stellar who owes dollars.
- **The maker:** a firm that would rather quote one known size once a day than keep money in a pool all day.

## What to know before you trade

- **Who sees your order.** An open order is public at once. A sealed order is public from the reveal on. Everyone sees the imbalance before the price is set, because makers need it to quote. Your limit protects you from a bad price, not from being seen.
- **What the bond shows.** Its size is a ceiling on the size of your order, and your account's balances are public. You can lock a larger bond than you need.
- **Come back for the reveal.** A sealed order that is not opened in the reveal window loses its bond. The daily auction gives 30 minutes. The browser that sealed the order keeps it. **Save a backup** on the Trade page, and any browser with the same account can restore the file and open the order. The restored order is checked against the hash on chain. Before you seal, check that the limit is inside the window and that the account will hold the funds.
- **Trading with oneself.** Volumes within 1% of the largest count as equal, so a small trade with oneself cannot pick the price. Above 1% it can, for the cost of network fees: in our audit a self-trade of 2% of the volume moved the result by 164 USDC per 100,000, and repeated ones shift the next starting point. A second maker with enough size defeats it. We chose this limit because accounts are free to make, so a minimum number of traders would stop nobody, and a fee would charge every honest order.
- **A match away from the reference is not final until the round clears.** A seller matched 20 bp under it can buy from themself at the reference after the cutoff, and the matched buyer then gets nothing. This holds for a revealed order too. A bid at the reference or better is safe from it.
- **You never trade beyond your own limit**, so set the worst price you accept.

Each of these has a test. Details are in [notes/FINDINGS.md](notes/FINDINGS.md).

## TESTEUR and mainnet quotes

- The mainnet figures are live, read-only mainnet readings.
- The euro in the auction is `TESTEUR`, **our own test token, not Circle's EURC.** The dollar is Circle's testnet USDC.
- No market maker or treasurer has used Noon or agreed to.
- Noon runs on testnet. The review in `notes/` is our own work, not a third-party audit.
