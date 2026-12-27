# Noon contract interface

Source of truth for the web and script lanes. Soroban, soroban-sdk 30.0.0. Amounts are i128 in 7-decimal units (10_000_000 = 1 coin). Times are unix seconds (u64). Order ids start at 1.

A **price** is quote units per one base coin, scaled by `SCALE = 10_000_000`. 11_700_000 means 1.17 USDC per euro. **base** is the euro, **quote** is USDC.

## Differences from SPEC.md

1. `order` takes an absolute `limit_price`, not `limit_tick`. A tick is relative to the round's reference price, and the reference changes between rounds. A signed `limit_tick` that lands one round late would mean a different price, so a trader could trade beyond the limit they saw. The contract snaps the price to the tick grid in the trader's favour (a sell never below the limit, a buy never above it).
2. The IMBALANCE phase rule works on the **unfilled size per side**, not on one net leftover. A sell is accepted while buys are unfilled (`buy_left > 0`), up to `buy_left`; a buy while sells are unfilled. With one net figure taken at the indicative price, a minimum size buy and sell pair placed far from the reference makes the leftover read 0 while a large order stays unfilled, and every maker is shut out. When only one side has orders, this is the SPEC rule.
3. The cap "up to the leftover" applies **per maker order**, not to the sum. With a summed cap, the first maker can post the whole size at a price that never fills and nobody else can quote. With a per order cap, makers compete on price.
4. The base asset on testnet is our own test euro `TESTEUR`, not Circle's EURC (the Circle faucet transfer did not arrive). The contract takes any token pair.

## Rounds and phases

```text
round = (now - genesis) / period_secs          genesis = deploy time
|<------ ORDER ------>|<-- IMBALANCE -->|<-- CLEAR (rest of the period) -->|
      order_secs          imbalance_secs
```

- `Phase`: 0 Order, 1 Imbalance, 2 Clear.
- `clear(round)` is allowed from the end of the round's IMBALANCE phase, for ever.
- The first order of a new round clears the previous uncleared round first. `claim` clears its round if nobody has. So at most one round with orders is ever uncleared.

## Price grid

- A round's window is 101 ticks around its reference: `price(k) = reference + reference * k * tick_bps / 10_000`, k from -50 to 50 (integer division toward zero).
- `reference` is the last clearing price (`start_price` before the first trade).
- `tick_bps` is the constructor value, doubled for every 3 rounds in a row without a trade (empty rounds count), at most 16 times the constructor value. A trade resets it. Both are fixed for a round by its first order.

## Constructor

```rust
fn __constructor(base: Address, quote: Address, period_secs: u64, order_secs: u64,
                 imbalance_secs: u64, start_price: i128, tick_bps: u32)
```

`order_secs > 0`, `imbalance_secs > 0`, `order_secs + imbalance_secs <= period_secs`, `10_000 <= start_price <= 10^12`, `1 <= tick_bps <= 10`, `base != quote`.

## Functions

```rust
fn order(who: Address, side: Side, amount: i128, limit_price: i128) -> u64   // signed by who
fn cancel(id: u64)                                                          // signed by the owner, ORDER phase of its round
fn clear(round: u64) -> RoundResult                                         // anyone
fn claim(id: u64) -> Payout                                                 // anyone; pays the order's owner only
// views
fn config() -> Config
fn market() -> Market
fn imbalance(round: u64) -> Imbalance
fn get_order(id: u64) -> Order
fn result(round: u64) -> RoundResult
```

`Side`: 0 Buy (pays quote, gets base), 1 Sell (gives base, gets quote). `amount` is in base for both sides, `10_000_000 <= amount <= 10^16`. `0 < limit_price <= 10^13`.

**Funds locked by `order`** (a `transfer` from `who` inside the same authorization, so it depends only on the signed arguments):

- Sell: `amount` of base.
- Buy: `ceil(amount * limit_price / SCALE)` of quote. The unused part comes back at claim.

A sell limit above the window top, or a buy limit below the window bottom, is refused (`LimitOutsideWindow`). A limit beyond the other end of the window is accepted and snaps to that end.

**In the IMBALANCE phase** `order` is for makers: a Sell needs `buy_left > 0` and `amount <= buy_left`; a Buy needs `sell_left > 0` and `amount <= sell_left`. The figures are frozen at the end of the ORDER phase. No `cancel`. In the CLEAR phase `order` is refused.

## Types

```rust
struct Config { base: Address, quote: Address, genesis: u64, period_secs: u64, order_secs: u64,
                imbalance_secs: u64, start_price: i128, tick_bps: u32 }

struct Market {              // the round running now
    round: u64, phase: Phase,
    order_ends_at: u64, imbalance_ends_at: u64, round_ends_at: u64,
    reference: i128, tick_bps: u32,       // of this round
    min_price: i128, max_price: i128,     // window ends
    last_price: i128,                     // last clearing price, start_price if none
    last_trade_round: Option<u64>,
}

struct Imbalance { price: i128, matched: i128, buy_left: i128, sell_left: i128 }
// price: indicative (the reference when matched == 0). *_left: size on that side not matched at it.

struct Order { round: u64, owner: Address, side: Side, amount: i128, limit_price: i128,
               tick: u32 /* 0..=100, k + 50 */, locked: i128 }

struct RoundResult {
    price: i128, matched: i128,           // matched == 0: no trade, price == reference
    reference: i128, tick_bps: u32,
    buy_tick: u32, buy_take: i128, buy_total: i128,     // marginal tick of each side and its pro rata share
    sell_tick: u32, sell_take: i128, sell_total: i128,
}

struct Payout { filled: i128, base: i128, quote: i128 }
// filled: base bought or sold. base, quote: what claim transfers to the owner (fill plus refund).
```

`imbalance(round)` returns zeros with `price = reference of the current window` for a round with no orders. `claim` removes the order: `get_order` then fails with `NoOrder`, so keep the ids you care about. Simulate `claim` to preview a payout.

## Errors

| Code | Name | When |
|---|---|---|
| 1 | BadConfig | constructor |
| 2 | BadAmount | amount out of range |
| 3 | BadLimit | limit_price out of range |
| 4 | LimitOutsideWindow | limit cannot be met by any price in this round's window |
| 5 | WrongPhase | order in CLEAR, cancel outside the ORDER phase of its round |
| 6 | NoImbalance | IMBALANCE order on a side with nothing to fill |
| 7 | AboveImbalance | IMBALANCE order larger than the unfilled size |
| 8 | TooEarly | clear or claim before the IMBALANCE phase ended |
| 9 | AlreadyCleared | second clear |
| 10 | NoOrders | clear or result of a round without orders, or result before clearing |
| 11 | NoOrder | unknown, cancelled or already claimed id |

Token errors (missing trustline, low balance) surface from the token contract. A claim that fails for a missing trustline can be retried after adding it.

## Events

Topics are the event name in snake case, then the `#[topic]` fields. Data is a map of the rest.

| Event | Topics | Data |
|---|---|---|
| `order_placed` | owner, round | id, side, amount, limit_price, tick |
| `order_cancelled` | owner, round | id |
| `cleared` | round | price, matched |
| `claimed` | owner, round | id, filled, base, quote |

## Clearing rule

1. For every tick p in the window: `D(p)` = buy size with limit tick at or above p, `S(p)` = sell size with limit tick at or below p, `matched(p) = min(D, S)`.
2. Price = the tick with the most matched; then the smallest `|D - S|`; then the tick nearest the reference; then the lower tick.
3. Everyone trades at that price. On each side, better limits fill first: buys from the highest limit down, sells from the lowest limit up. At the marginal tick of a side all orders get the same share `take / total`.
4. Rounding, for a marginal order: `lo = floor(amount * take / total)`, `hi = ceil(amount * take / total)`. A buyer receives `lo` base and pays `ceil(hi * price / SCALE)`. A seller gives `hi` base and receives `floor(lo * price / SCALE)`. So the contract never owes more than it holds. The difference is a few of the smallest units per marginal order and stays in the contract (nobody can withdraw it).

Cost of `clear` depends on the 101 ticks, not on the number of orders.

## Worked example

Reference 11_700_000 (1.17), `tick_bps = 1`, one tick is 1_170 price units.

**ORDER phase**

| Who | Side | Amount (euro) | limit_price | tick k | Locked |
|---|---|---|---|---|---|
| Treasurer | Sell | 100,000 | 11_676_600 (-20 bp) | -20 | 100,000 euro |
| Importer | Buy | 30,000 | 11_711_700 (+10 bp) | +10 | 35,135.10 USDC |

Indicative: matched 30,000 at every tick from -20 to +10, so the nearest to the reference wins: price 11_700_000, `buy_left 0`, `sell_left 70,000`.

**IMBALANCE phase** (only buys are accepted, each at most 70,000)

| Who | Side | Amount | limit_price | tick k |
|---|---|---|---|---|
| Maker A | Buy | 70,000 | 11_688_300 | -10 |
| Maker B | Buy | 40,000 | 11_694_150 | -5 |

**CLEAR**

| Ticks | D | S | matched | \|D - S\| |
|---|---|---|---|---|
| -20 to -10 | 140,000 | 100,000 | **100,000** | 40,000 |
| -9 to -5 | 70,000 | 100,000 | 70,000 | 30,000 |
| -4 to +10 | 30,000 | 100,000 | 30,000 | 70,000 |

Most matched is at -20 to -10; all have the same leftover; nearest the reference is k = -10: **price 11_688_300 (1.16883)**.

Buys fill by limit: importer (+10) all 30,000, maker B (-5) all 40,000, maker A (-10, marginal) 30,000 of 70,000 (`take 30,000 / total 70,000`).

| Who | filled | receives | pays |
|---|---|---|---|
| Treasurer | 100,000 sold | 116,883.00 USDC | 100,000 euro |
| Importer | 30,000 | 30,000 euro + 70.20 USDC back | 35,064.90 USDC |
| Maker B | 40,000 | 40,000 euro + 23.40 USDC back | 46,753.20 USDC |
| Maker A | 30,000 | 30,000 euro + 46,753.20 USDC back | 35,064.90 USDC |

## Known limits

- Orders are public. Others see the unfilled size before the price is set. A limit protects from a bad price, not from being seen.
- A trader who is alone in a round can move the reference by trading with themselves, by at most the window of that round, for the price of network fees. It cannot make anyone trade past their limit; a moved reference can make honest limits fall outside the window until the window widens again.
