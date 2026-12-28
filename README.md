# Noon

**Once a day, every euro and dollar order on Stellar meets at one price.**

Noon is a daily auction between euros and dollars. Traders send their orders first. Market makers then see the leftover size and compete to fill it. Everyone who trades gets the same price.

## One sale of 100,000 euros, one price

A seller offered 100,000 TESTEUR on Stellar testnet. Three makers bid for it. All 100,000 sold at **1.0649852 USDC each**, on the auction contract [CBRFAD3W…](https://stellar.expert/explorer/testnet/contract/CBRFAD3WFWTIPPAW5CJQWK7S7BEZWCVTY6UBOUAJNYKGIUPM34CDWSZT).

| Who | Order | Filled | USDC | Transactions |
|---|---|---|---|---|
| Seller | sells 100,000, limit 20 bp under the reference | 100,000 | receives 106,498.52 | [2e8dc467…](https://stellar.expert/explorer/testnet/tx/2e8dc467b14d099bd17ed0286cded02e999421a7a011eb45ecf7222df358e5b2), [d09b53dc…](https://stellar.expert/explorer/testnet/tx/d09b53dc73ac91033e432736e86e924e2e1a2b971d2df5049724cce01800725c) |
| Maker A | buys up to 30,000, bid 5 bp under | 30,000 | pays 31,949.556 | [7aae0591…](https://stellar.expert/explorer/testnet/tx/7aae05911dfc7bf7c03871e68475af7ea1cb774fa2ee5ff14efa5fb6d13ddfa9), [2e94bd5f…](https://stellar.expert/explorer/testnet/tx/2e94bd5fcc37cfa3d4f5c7ea8174951b574fc833bae33847d2f278e2c0bdf770) |
| Maker B | buys up to 40,000, bid 10 bp under | 40,000 | pays 42,599.408 | [f1223b19…](https://stellar.expert/explorer/testnet/tx/f1223b19f813a4de3115cd3ae891a72a3a092554c7658cf3ba23a5cb91680147), [ed5f315f…](https://stellar.expert/explorer/testnet/tx/ed5f315f1b1baf153e22735548a170d107c0b6991220b2f044a8f1fdcce8b828) |
| Maker C | buys up to 45,000, bid 15 bp under | 30,000 | pays 31,949.556 | [86545bad…](https://stellar.expert/explorer/testnet/tx/86545bad95245df45ec30703495804d16fba10d1f98ed3c474fef0855e00d71c), [af30695b…](https://stellar.expert/explorer/testnet/tx/af30695b24d856cd86fdfb0dae0ace9cb482cb454db9db508a6cf7297d731be2) |

Maker C's bid completes the 100,000, so it sets the price: A and B bid higher and pay the same as C. One clear transaction settles it: [55c9952b…](https://stellar.expert/explorer/testnet/tx/55c9952bbe704aceeb50b83dc44bed39e9d26430d273e76e6f7b016e8bbbbaf2).

The auction started at the mainnet rate read minutes before, 1.0665850 USDC per euro. Here is the same size at that minute:

| Selling 100,000 euros | USDC received | Below the mainnet rate | Ledgers |
|---|---|---|---|
| Noon round, testnet | 106,498.52 | 0.15% | testnet 6478343 to 6478387 |
| Best split of EURC across mainnet venues | 100,259.38 | 6.00% | mainnet 66224772 to 66224773 |

**Every account in this round is ours, the seller and all three makers, and we chose the bids.** It shows the mechanism at this size, not that makers will come.

The mainnet quotes are in [deployments/depth/depth-100000-66224773.json](deployments/depth/depth-100000-66224773.json), and `node scripts/verify.mjs` recomputes the price and each fill from the chain.

## Why size hurts today

Selling 100,000 EURC for USDC on Stellar mainnet lost between 5.97% and 7.22% in our readings on 2026-12-27, using the best split we found across the Stellar order book and Aquarius. Soroswap and Phoenix, read in the later runs, did not improve it. Selling 1,000 lost almost nothing, so size is the problem. The raw responses are in `deployments/depth/` and `web/evidence/`. Rerun the reading with `cd web && npm ci && cd .. && node scripts/depth.mjs 100000`.

## A round, start to finish

1. **Orders.** Until the cutoff, anyone can buy or sell with a limit price. Funds are locked and can be cancelled.
2. **Imbalance.** The contract shows the leftover size and side. Only orders that reduce it are accepted.
3. **Clear.** Anyone can trigger it. The contract picks the price that trades the most volume, and everyone gets that price.
4. **Claim.** Each owner collects their fill and any refund.

There is no price oracle, no admin key, no upgrade path and no fee. Rounds follow the clock, so nobody has to open one.

## Two sides of the table

- **The trader:** the treasurer of a payment company or a fund holder with euros on Stellar who owes dollars.
- **The maker:** a firm that would rather quote one known size once a day than keep money in a pool all day.

## Live on Stellar testnet

| Contract | Address |
|---|---|
| Daily auction | [CCFNQJDBQTSSIG6CQKMDYZMVETIG5GFWJELFGMRNCGVQDER3JPNZ4HWK](https://stellar.expert/explorer/testnet/contract/CCFNQJDBQTSSIG6CQKMDYZMVETIG5GFWJELFGMRNCGVQDER3JPNZ4HWK) |
| Short rounds of 3 minutes, for visitors | [CDXTBOOWB3KLYPQUZRA3CABMKMOKQLHDEQDXRPAHDNQ2WFYA3ZWFRRJW](https://stellar.expert/explorer/testnet/contract/CDXTBOOWB3KLYPQUZRA3CABMKMOKQLHDEQDXRPAHDNQ2WFYA3ZWFRRJW) |

A smaller round with the refused orders (a late order, a reused id, a limit outside the window) is recorded under `demo_run` in [deployments/testnet.json](deployments/testnet.json).

## Run it yourself

You need Rust through rustup, Stellar CLI 30, Node 22 or newer, `jq`, `curl` and GNU `timeout`.

- **Whole round on testnet with fresh accounts:** `scripts/demo.sh`
- **The 100,000 sale at today's mainnet rate:** `cd web && npm ci && cd .. && scripts/demo.sh size`. It rewrites `size_run` in your copy of the record.
- **Check the recorded deployment, without keys:** `stellar contract build && node scripts/verify.mjs`
- **Tests:** `cargo test`
- **Web app:** `cd web && npm ci && npm run dev`, then open **Try it**. You play two traders and two makers with throwaway accounts.

## What to know before you trade

- Orders are public, so others can see the imbalance before the price is set.
- A match away from the reference price is not final. A seller matched 20 bp under it can buy from themself at the reference after the cutoff, and the matched buyer then gets nothing.
- Someone can trade with themselves to nudge the price or the next day's starting point. In our audit a self-trade of 2% of the volume moved the result by 164 USDC per 100,000, and repeated self-trades can shift the starting point further. You never trade beyond your own limit, so set one. Details are in [audit/FINDINGS.md](audit/FINDINGS.md).

## What is real and what is a test asset

- The mainnet loss figures are live mainnet readings.
- The euro in the auction is `TESTEUR`, **our own test token, not Circle's EURC.** The dollar is Circle's testnet USDC.
- No market maker or treasurer has used Noon or agreed to.
- Noon runs on testnet. The review in `audit/` is our own work, not a third-party audit.
