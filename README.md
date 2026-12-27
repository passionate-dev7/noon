# Noon

**Once a day, every euro and dollar order on Stellar meets at one price.**

Noon is a daily auction between euros and dollars. Traders send their orders first. Market makers then see the leftover size and compete to fill it. Everyone who trades gets the same price.

## Who it is for

- **The trader:** the treasurer of a payment company or a fund holder with euros on Stellar who owes dollars.
- **The maker:** a firm that would rather quote one known size once a day than keep money in a pool all day.

## The problem

Selling 100,000 EURC for USDC on Stellar mainnet lost between 6.50% and 7.22% in our readings on 2026-12-27, using the best split we found across the Stellar order book and Aquarius. The raw responses are in `web/evidence/`. Rerun the reading with `cd web && npm run depth -- 100000`. Other venues were not measured.

## How it works

1. **Orders.** Until the cutoff, anyone can buy or sell with a limit price. Funds are locked and can be cancelled.
2. **Imbalance.** The contract shows the leftover size and side. Only orders that reduce it are accepted.
3. **Clear.** Anyone can trigger it. The contract picks the price that trades the most volume, and everyone gets that price.
4. **Claim.** Each owner collects their fill and any refund.

There is no price oracle, no admin key, no upgrade path and no fee. Rounds follow the clock, so nobody has to open one.

## Live on Stellar testnet

| Contract | Address |
|---|---|
| Daily auction | [CCFNQJDBQTSSIG6CQKMDYZMVETIG5GFWJELFGMRNCGVQDER3JPNZ4HWK](https://stellar.expert/explorer/testnet/contract/CCFNQJDBQTSSIG6CQKMDYZMVETIG5GFWJELFGMRNCGVQDER3JPNZ4HWK) |
| Short rounds of 3 minutes, for visitors | [CDXTBOOWB3KLYPQUZRA3CABMKMOKQLHDEQDXRPAHDNQ2WFYA3ZWFRRJW](https://stellar.expert/explorer/testnet/contract/CDXTBOOWB3KLYPQUZRA3CABMKMOKQLHDEQDXRPAHDNQ2WFYA3ZWFRRJW) |

All steps are in [deployments/testnet.json](deployments/testnet.json).

## How to run

You need Rust through rustup, Stellar CLI 30, Node 22 or newer, `jq`, `curl` and GNU `timeout`.

- **Whole round on testnet with fresh accounts:** `scripts/demo.sh`
- **Check the recorded deployment, without keys:** `stellar contract build && node scripts/verify.mjs`
- **Tests:** `cargo test`
- **Web app:** `cd web && npm ci && npm run dev`, then open **Try it**. You play two traders and two makers with throwaway accounts.

## What to know before you trade

- Orders are public, so others can see the imbalance before the price is set.
- Someone can trade with themselves to nudge the price or the next day's starting point. In our audit a self-trade of 2% of the volume moved the result by 164 USDC per 100,000, and repeated self-trades can shift the starting point further. You never trade beyond your own limit, so set one. Details are in [audit/FINDINGS.md](audit/FINDINGS.md).

## What is real and what is a test asset

- The mainnet loss figures are live mainnet readings.
- The euro in the auction is `TESTEUR`, **our own test token, not Circle's EURC.** The dollar is Circle's testnet USDC.
- No market maker or treasurer has used Noon or agreed to.
- Noon runs on testnet. The review in `audit/` is our own work, not a third-party audit.
