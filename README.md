# Noon

**Once a day, every euro and dollar order on Stellar meets at one price.**

Noon is a daily auction between euros and dollars. Traders send their orders first. Market makers then see the leftover size and compete to fill it. Everyone who trades gets the same price.

## Who it is for

- **The trader:** the treasurer of a payment company or a fund holder with euros on Stellar who owes dollars.
- **The maker:** a firm that would rather quote one known size once a day than keep money in a pool all day.

## The problem

Selling 100,000 EURC for USDC on Stellar mainnet lost between 5.97% and 7.22% in our readings on 2026-12-27, using the best split we found across the Stellar order book and Aquarius. Soroswap and Phoenix, read in the later runs, did not improve it. Selling 1,000 lost almost nothing, so size is the problem. The raw responses are in `deployments/depth/` and `web/evidence/`. Rerun the reading with `cd web && npm ci && cd .. && node scripts/depth.mjs 100000`.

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

One full round on testnet, on its own auction contract [CAK2CGMF…](https://stellar.expert/explorer/testnet/contract/CAK2CGMFDCC53NHOBQZXP7MAJFXPD6U26J7V43URQZNVIAQBPMTYAMHB):

| Step | Transaction |
|---|---|
| Trader sells 1,000 TESTEUR | [20a5b85c…](https://stellar.expert/explorer/testnet/tx/20a5b85c814b18ace937d82d555b70712577d7e9764c8532ef8247123df38559) |
| Importer buys 300 | [583964c3…](https://stellar.expert/explorer/testnet/tx/583964c3301bd2a13d60e66ee9b47f6494a34e92dd76d5a9990811f405cb706c) |
| Trader whose limit is too high sells 50 | [c56dae47…](https://stellar.expert/explorer/testnet/tx/c56dae4744a24a3125515637c56af31c379aaba75aab17e0969607be6df40a26) |
| Maker A bids for the leftover | [a5f88ad9…](https://stellar.expert/explorer/testnet/tx/a5f88ad9df9395a0dd33465a90138822762cf5880268fd77e15bbb9098eaa1ab) |
| Maker B bids for the leftover | [0541f479…](https://stellar.expert/explorer/testnet/tx/0541f4799dac58c84993ba6e8a57ba4ff98cd042df30bced78c80f7df4a33352) |
| Clear, one price of 1.065933 | [347c51c5…](https://stellar.expert/explorer/testnet/tx/347c51c51f8241869753b6070313c531b6726234ebae5454b24e7b551c096b47) |
| The seller claims 1,065.933 USDC | [8289a0be…](https://stellar.expert/explorer/testnet/tx/8289a0be015bb3616de22184b51f1b7a39a9a344398bbc77b65fabd0536aa5e1) |
| The trader whose limit was not met gets all 50 back | [be71822b…](https://stellar.expert/explorer/testnet/tx/be71822bfc36caa97798a7fbfc7b4af16736b684345f18c2c93d750fea276ad3) |

All steps, including the refused ones, are in [deployments/testnet.json](deployments/testnet.json).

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
