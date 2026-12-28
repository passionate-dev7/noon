# Noon: build spec

One line: **once a day, every euro and dollar order on Stellar meets at one price.**

A two-phase call auction for EURC/USDC, like the closing auction of a stock exchange. Traders send orders first. Market makers then see the leftover size and compete to fill it.

- User: the treasurer of a payment company or fund holder with euros on Stellar who owes dollars.
- Other side: a market maker who wants to quote one known size, once a day.
- Evidence: ../research/next/PICKS.md (pick 3). On mainnet, EURC 100,000 to USDC lost about 6.4% at the best split found across the Stellar DEX and Aquarius. Two other venues were not measured. Recheck before publishing any figure, and store the command, ledger and raw response.
- Nobody has confirmed that makers would use it. Never imply otherwise.

## Contract `auction` (no admin, no upgrade, no fee, no oracle)

Constructor: base (EURC SAC), quote (USDC SAC), period_secs, order_secs, imbalance_secs, start_price, tick (1 bp).

- Rounds follow the clock: round = floor((now - genesis) / period). No one has to open a round. Phases: ORDER, then IMBALANCE, then CLEAR.
- Prices sit in a fixed window of ticks around a reference. The reference is the last clearing price. After 3 rounds in a row without a trade the tick doubles, up to a cap, and it resets after a trade, so a market move cannot strand the auction and nobody can move the reference for free.
- `order(who, side, amount, limit_tick) -> id`: ORDER phase: any side. IMBALANCE phase: only the side that reduces the published imbalance, and only up to it. Funds are locked in full. `cancel(id)` only in the ORDER phase.
- `seal(who, round, hash, bond, id)` in ORDER hides an order until the cutoff. `reveal(...)` opens it in a REVEAL phase between ORDER and IMBALANCE, where no other order can come in. The bond is the whole price window on the size. It comes back at the reveal and is lost without one, because a seal nobody has to open would be a free option. Optional: `reveal_secs = 0` leaves the phase out.
- `imbalance(round)` view: indicative price, matched size, leftover size and side.
- `clear(round)` anyone, after IMBALANCE. Cost must not grow with the number of orders: keep totals per tick in bounded storage. Price = the tick with the most volume; ties go to the smallest leftover, then the tick nearest the reference. State the rule and test it. Everyone gets that one price. Orders at the marginal tick are filled pro rata, rounded so that the contract never owes more than it holds.
- `claim(id)` pays the fill plus the refund to the order's owner only. Works for ever, also when the round had no trade or was never cleared by others.
- Minimum order size, so dust cannot bloat a round.

Invariants to property test: tokens held cover all unclaimed fills and refunds, on both tokens; everyone trades at one price; nobody trades beyond their limit; bought equals sold up to stated dust; clear costs the same for 2 and 500 orders (measure it).

## Known limits to state in the app

Open orders are public, and sealed ones are from the reveal on, so others see the imbalance before the price is set. Limits protect the trader from a bad price, not from being seen.

## Tokens

Circle's testnet EURC and USDC. Read the issuers from Circle's own docs and confirm on Horizon. USDC can be bought with friendbot XLM on the testnet DEX. If EURC cannot be had without a CAPTCHA, issue our own test euro and call it that everywhere.

## Demo and web

One command: short round on testnet, orders on both sides, competing makers, clear, claims, every hash printed. Refusals: late order, imbalance order on the wrong side, second clear, price beyond a limit. A visitor must be able to run a full round alone in the browser with throwaway accounts, on an instance with short rounds, within a few minutes. The live page reads today's mainnet loss for a size the visitor picks, with venue names and ledger, beside the last auction price.
