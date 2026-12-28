# Noon

**Once a day, every euro and dollar order on Stellar meets at one price. Large orders stay sealed until nobody can answer them.**

Live on testnet: **https://passionate-dev7.github.io/noon/**

Noon is a daily auction between euros and dollars. Traders send their orders first, open or sealed. Market makers then see the leftover size and compete to fill it. Everyone who trades gets the same price.

## Selling 100,000 euros: 0.15% or 8.55%

| Selling 100,000 euros | USDC received | Below the mainnet rate | Read at |
|---|---|---|---|
| One Noon round, on testnet | 106,363.28 | **0.15%** | auction [CCL6LQBF…](https://stellar.expert/explorer/testnet/contract/CCL6LQBF425APA4NKAFZBI3FOUVBRLRIMDVQJ3AJOBKRUHNCZHLFK2ZK) |
| Best split of EURC across mainnet venues | 97,420.28 | **8.55%** | mainnet ledger 66232793, 2026-12-28 10:57 UTC |

Both are measured from 1.0652306 USDC per euro, the mainnet rate for 100 EURC at that ledger. The venues are the Stellar order book and classic pools, Aquarius, Soroswap and Phoenix. The raw responses are in [deployments/depth/depth-100000-66232793.json](deployments/depth/depth-100000-66232793.json).

**Every account in the Noon round is ours, the seller and all three makers, and we chose the bids.** It shows how the price forms at this size, not that makers will come.

Size is what hurts. The same reading on 2026-12-28:

| EURC sold at once | Lost against the rate for 100 EURC | Mainnet ledger |
|---|---|---|
| 10,000 | 0.03% | 66232209 |
| 50,000 | 0.17% | 66232212 |
| 100,000 | 8.55% to 9.23%, two readings | 66232793, 66232215 |

Six saved readings at 100,000 over two days lost between 5.97% and 9.23%. Up to about 50,000 the order book does the job. Noon is for the size above that.

## How to run

```
run/demo.sh
```

This builds the contract, deploys your own auction on testnet and plays one full round from fresh accounts: a sealed sale, open orders, two makers, one price, every claim. It prints each transaction hash and the clearing price, and takes about eight minutes. You need Rust through rustup, Stellar CLI 30, Node 22 or newer, `jq`, `curl`, `openssl` and GNU `timeout`.

- **In the browser, no setup:** open [Try it](https://passionate-dev7.github.io/noon/#/try). You play five throwaway accounts through one three-minute round, with a sealed sale and a trader who never opens theirs.
- **Check every recorded round against the chain, without keys:** `stellar contract build && node run/verify.mjs`
- **The 100,000 sale at today's mainnet rate:** `cd web && npm ci && cd .. && run/demo.sh size`. It rewrites `size_run` in your copy of the record.
- **Today's mainnet loss for any size:** `cd web && npm ci && cd .. && node run/depth.mjs 100000`
- **Tests:** `cargo test`, and `run/mutate.sh` to see them fail when a guard is removed
- **Web app:** `cd web && npm ci && npm run dev`

## Verify on testnet

| Contract | Address |
|---|---|
| Daily auction | [CD2LC7RQRX2CLORZMHTYZUVV73D7WNBBJ3P5BVNNUKPC4CDQBUF3Q4YI](https://stellar.expert/explorer/testnet/contract/CD2LC7RQRX2CLORZMHTYZUVV73D7WNBBJ3P5BVNNUKPC4CDQBUF3Q4YI) |
| Short rounds of 3 minutes, for visitors | [CDFLG55R5MU4XAAT6TYMDYEY7TPSQIODJSXCTLLYRED6L2LNYVURUNOI](https://stellar.expert/explorer/testnet/contract/CDFLG55R5MU4XAAT6TYMDYEY7TPSQIODJSXCTLLYRED6L2LNYVURUNOI) |
| The 100,000 sale | [CCL6LQBF425APA4NKAFZBI3FOUVBRLRIMDVQJ3AJOBKRUHNCZHLFK2ZK](https://stellar.expert/explorer/testnet/contract/CCL6LQBF425APA4NKAFZBI3FOUVBRLRIMDVQJ3AJOBKRUHNCZHLFK2ZK) |

The 100,000 sale, step by step:

1. The seller seals the order. Only a hash and a bond of 1,065.23 USDC are public: [bec2a6f9…](https://stellar.expert/explorer/testnet/tx/bec2a6f92b7b36246b05e5d5f3495021897c4b256a3b5a2834a6e33a2a36b144)
2. After the cutoff the seller reveals 100,000 euros with a limit 20 bp under the reference. The bond comes back in the same transaction: [3cfa8846…](https://stellar.expert/explorer/testnet/tx/3cfa884643bff56ead2bcda28fab4e3752a53febb3bb755658fab1511a355214)
3. Makers bid 30,000 at 5 bp under, 40,000 at 10 bp under and 45,000 at 15 bp under: [70595478…](https://stellar.expert/explorer/testnet/tx/7059547836686075d50e61567909bebfd37dee82a26dbe4cd9e9415749fa5089), [f39316e8…](https://stellar.expert/explorer/testnet/tx/f39316e879e89b483bbbd1213ad4f263ca8c5a0d053f1c3e02160e8bf70040a4), [c5663033…](https://stellar.expert/explorer/testnet/tx/c56630335c2103be7a75d248eabd724b2f74a2cc83e8f14f2efbd90614814ca7)
4. One transaction clears the round at **1.0636328** for everyone. The third bid completes the size, so it sets the price: [c954ceb9…](https://stellar.expert/explorer/testnet/tx/c954ceb9bd4be5e5696b63b941e4237baee15dd7e4cd7008be94df9c3ed69d83)
5. The seller claims 106,363.28 USDC: [1a949206…](https://stellar.expert/explorer/testnet/tx/1a949206cca468e8c2f0fe8126c1076a7cc1a0399b8a5d560796076e39fa1d7e)

A smaller round has a trader who seals an order ([4659ea4e…](https://stellar.expert/explorer/testnet/tx/4659ea4e165d2b6e41939875f0ceae41a0ce273ab5e8ef27e72b34e0b262055c)) and never opens it. Its bond is still in the contract. That round also records the refused calls: a new order during the reveal, a reveal with another size, a late reveal, a late order. Everything is in [deployments/testnet.json](deployments/testnet.json), and `run/verify.mjs` recomputes each price, fill, seal and bond from chain data. The contracts from before sealed orders stay checkable in [deployments/testnet-v1.json](deployments/testnet-v1.json).

## A round, start to finish

1. **Orders.** Until the cutoff, anyone can buy or sell with a limit price. An open order locks its funds and can be cancelled. A sealed order shows only a hash and a bond.
2. **Reveal.** Sealed orders open. No new order comes in and none is cancelled, so nobody can answer a reveal.
3. **Imbalance.** The contract shows the leftover size and side. Makers compete to fill it.
4. **Clear.** Anyone can trigger it. The contract picks the price that trades the most volume, and everyone gets that price.
5. **Claim.** Each owner collects their fill and any refund.

There is no price oracle, no admin key, no upgrade path and no fee. Rounds follow the clock, so nobody has to open one. The interface is in [contracts/CALLS.md](contracts/CALLS.md).

### Why a sealed order needs a bond

A hidden order that nobody has to open is a free option: seal it, watch the others reveal, and walk away if the price looks better elsewhere. In Noon the bond equals the whole width of the price window on the order's size, 1% in a normal round. No price inside the window makes walking away from that order better than opening it. The bond of an order that never opens stays in the contract, because any rule that paid it out could pay the walker.

## Two sides of the table

- **The trader:** the treasurer of a payment company or a fund holder with euros on Stellar who owes dollars.
- **The maker:** a firm that would rather quote one known size once a day than keep money in a pool all day.

## What to know before you trade

- **Who sees your order.** An open order is public at once. A sealed order is public from the reveal on. Everyone sees the imbalance before the price is set, because makers need it to quote. Your limit protects you from a bad price, not from being seen.
- **What the bond shows.** Its size is a ceiling on the size of your order, and your account's balances are public. You can lock a larger bond than you need.
- **Come back for the reveal.** A sealed order that is not opened in the reveal window loses its bond. The daily auction gives 30 minutes. The browser that sealed the order holds the only copy of it. Before you seal, check that the limit is inside the window and that the account will hold the funds.
- **Trading with oneself.** Volumes within 1% of the largest count as equal, so a small trade with oneself cannot pick the price. Above 1% it can, for the cost of network fees: in our audit a self-trade of 2% of the volume moved the result by 164 USDC per 100,000, and repeated ones shift the next starting point. A second maker with enough size defeats it. We chose this limit because accounts are free to make, so a minimum number of traders would stop nobody, and a fee would charge every honest order.
- **A match away from the reference is not final until the round clears.** A seller matched 20 bp under it can buy from themself at the reference after the cutoff, and the matched buyer then gets nothing. This holds for a revealed order too. A bid at the reference or better is safe from it.
- **You never trade beyond your own limit**, so set the worst price you accept.

Each of these has a test. Details are in [notes/FINDINGS.md](notes/FINDINGS.md).

## TESTEUR and mainnet quotes

- The mainnet figures are live, read-only mainnet readings.
- The euro in the auction is `TESTEUR`, **our own test token, not Circle's EURC.** The dollar is Circle's testnet USDC.
- No market maker or treasurer has used Noon or agreed to.
- Noon runs on testnet. The review in `notes/` is our own work, not a third-party audit.
