# Noon contract interface

Source of truth for the web and script lanes. Soroban, soroban-sdk 30.0.0. Amounts are i128 in 7-decimal units (10_000_000 = 1 coin). Times are unix seconds (u64). An order is named by its owner and an `id: u64` the owner picks.

A **price** is quote units per one base coin, scaled by `SCALE = 10_000_000`. 11_700_000 means 1.17 USDC per euro. **base** is the euro, **quote** is USDC.

## Differences from BOOK.md

1. `order` takes an absolute `limit_price`, not `limit_tick`. A tick is relative to the round's reference, which changes between rounds, so a signed tick landing one round late would mean a different price. The contract snaps the price to the tick grid in the trader's favour.
2. The caller picks the order id, stored under (owner, id). With a shared counter, two orders simulated at the same time named the same storage key and the second failed outside its footprint.
3. IMBALANCE orders are maker orders on either side, each at most the whole ORDER phase size of the other side. A cap of the net leftover let a last second order, or a small pair placed far from the price, shut every maker out.
4. A maker order ranks behind resting orders that accept the reference, so it cannot take their fill. This holds for a side whose resting orders are at least a tenth of the unfilled size on the other side; below that, one coin could keep every maker away from a large order.
5. Price ties go to the price nearest the reference, not the smallest leftover. A leftover order that never trades is refunded, so it could move the price at no cost. Volumes within 1% of the largest count as equal, so a small trade with oneself cannot pick the price.
6. Only a round that matches at least 1,000 base moves the reference, sets `last_price` and resets the tick size, so a dust trade cannot walk the price or keep the window narrow.
7. Orders can be sealed: a REVEAL phase sits between ORDER and IMBALANCE. See "Sealed orders".
8. The base asset on testnet is our own test euro `TESTEUR`, not Circle's EURC. The contract takes any token pair.

## Rounds and phases

```text
round = (now - genesis) / period_secs          genesis = deploy time
|<------ ORDER ------>|<-- REVEAL -->|<-- IMBALANCE -->|<-- CLEAR (rest of the period) -->|
      order_secs         reveal_secs     imbalance_secs
```

- `Phase`: 0 Order, 3 Reveal, 1 Imbalance, 2 Clear, in this order in time. `reveal_secs = 0` leaves REVEAL out and turns sealed orders off.
- `clear(round)` is allowed from the end of the round's IMBALANCE phase, for ever.
- The first order of a new round clears the previous uncleared round first. `claim` clears its round if nobody has. So at most one round with orders is ever uncleared.

## Price grid

- A round's window is 101 ticks around its reference: `price(k) = reference + reference * k * tick_bps / 10_000`, k from -50 to 50 (integer division toward zero).
- `reference` is the clearing price of the last round that matched at least 1,000 base (`start_price` before that), never below 10_000.
- `tick_bps` is the constructor value, doubled for every 3 rounds in a row without a match of at least 1,000 base (empty rounds count), at most 16 times the constructor value. Both are fixed for a round by its first order.

## Constructor

```rust
fn __constructor(base: Address, quote: Address, period_secs: u64, order_secs: u64,
                 reveal_secs: u64, imbalance_secs: u64, start_price: i128, tick_bps: u32)
```

`order_secs > 0`, `imbalance_secs > 0`, `reveal_secs` is 0 or at least 30, `order_secs + reveal_secs + imbalance_secs <= period_secs`, `10_000 <= start_price <= 10^12`, `1 <= tick_bps <= 10`, `base != quote`.

## Functions

```rust
fn order(who: Address, side: Side, amount: i128, limit_price: i128, id: u64) -> u64   // signed by who; returns id
fn seal(who: Address, round: u64, hash: BytesN<32>, bond: i128, id: u64)    // signed by who, ORDER phase of `round`
fn reveal(who: Address, id: u64, side: Side, amount: i128, limit_price: i128, salt: BytesN<32>) -> u64
                                                                            // signed by who, REVEAL phase of its round
fn cancel(who: Address, id: u64)                                            // signed by who, ORDER phase of its round
fn clear(round: u64) -> RoundResult                                         // anyone
fn claim(who: Address, id: u64) -> Payout                                   // anyone; pays who only
// views
fn config() -> Config
fn market() -> Market
fn imbalance(round: u64) -> Imbalance
fn get_order(who: Address, id: u64) -> Order
fn get_sealed(who: Address, id: u64) -> Sealed
fn result(round: u64) -> RoundResult
```

`Side`: 0 Buy (pays quote, gets base), 1 Sell (gives base, gets quote). `amount` is in base for both sides, `10_000_000 <= amount <= 10^16`. `0 < limit_price <= 10^13`.

**Funds locked by `order`** (a `transfer` from `who` inside the same authorization, so it depends only on the signed arguments):

- Sell: `amount` of base.
- Buy: `ceil(amount * limit_price / SCALE)` of quote. The unused part comes back at claim.

A sell limit above the window top, or a buy limit below the window bottom, is refused (`LimitOutsideWindow`). A limit beyond the other end of the window is accepted and snaps to that end.

`id` is any u64 not already in use by `who` on this contract (`DuplicateOrder`). It is free again after `cancel` or `claim`. A random u64 or a timestamp in milliseconds works. A transaction prepared in one round and included in the next fails without moving funds; prepare it again.

**In the IMBALANCE phase** `order` is for makers. A Sell is accepted if the ORDER phase had buys, up to their total size per order; a Buy likewise against the sells. A maker's tick is held behind the resting orders (see the clearing rule), so `get_order` may show a `tick` worse than `limit_price`. No `cancel`. In the REVEAL and CLEAR phases `order` is refused.

## Sealed orders

`seal` puts a hidden order into the running round. Public: the owner, the time, the hash and the bond. Hidden: side, amount, limit.

```text
hash = sha256(XDR of ScVal::Vec[ contract: Address, who: Address, round: u64, side: u32,
                                 amount: i128, limit_price: i128, salt: Bytes(32) ])
bond >= ceil(amount * reference * 100 * tick_bps / (SCALE * 10_000))        in quote; 1% of the size at tick_bps = 1
```

Take `reference` and `tick_bps` from `market()` of the same round. The first order or seal of a round fixes both. `node run/seal.mjs` prints the hash.

`reveal` checks the hash and the bond, pays the bond back, locks the funds as `order` does and adds the order to the book as an ORDER phase order. No order enters and none is cancelled in this phase, so nobody can answer a reveal before the makers.

- **An order that is not revealed in its REVEAL phase loses its bond.** The bond is the whole width of the price window on the order's size, so for one order no price in the window makes walking away better than revealing. If the market moves further than the window, walking away can be worth the bond.
- The bond stays in the contract and no function pays it out. If it went to the round's traders, a walker could trade with themself to collect it.
- An order that cannot be placed at the reveal loses its bond too: a limit outside the window, an amount out of range, a bond too small for the amount, or too little balance. Check these before sealing.
- A seal cannot be cancelled. Its id is shared with open orders, and stays taken if it is never revealed.
- The bond is a ceiling on the size that anyone can read. A trader can lock a larger bond than needed. The owner's balances are public as well.
- Sealing hides the order until the cutoff. From the reveal on it is as public as any other, and it follows the same rules, also the one on matches away from the reference under "Known limits".

## Types

```rust
struct Config { base: Address, quote: Address, genesis: u64, period_secs: u64, order_secs: u64,
                reveal_secs: u64, imbalance_secs: u64, start_price: i128, tick_bps: u32 }

struct Market {              // the round running now
    round: u64, phase: Phase,
    order_ends_at: u64, reveal_ends_at: u64, imbalance_ends_at: u64, round_ends_at: u64,
    reference: i128, tick_bps: u32,       // of this round
    min_price: i128, max_price: i128,     // window ends
    last_price: i128,                     // last clearing price, start_price if none
    last_trade_round: Option<u64>,
}

struct Imbalance { price: i128, matched: i128, buy_left: i128, sell_left: i128 }
// price: indicative (the reference when matched == 0). *_left: size on that side not matched at it.
// Frozen at the end of the ORDER phase once the first maker order arrives.

struct Order { round: u64, owner: Address, side: Side, amount: i128, limit_price: i128,
               tick: u32 /* 0..=100, k + 50 */, locked: i128 }

struct Sealed { round: u64, hash: BytesN<32>, bond: i128 }

struct RoundResult {
    price: i128, matched: i128,           // matched == 0: no trade, price == reference
    reference: i128, tick_bps: u32,
    buy_tick: u32, buy_take: i128, buy_total: i128,     // marginal tick of each side and its pro rata share
    sell_tick: u32, sell_take: i128, sell_total: i128,
}

struct Payout { filled: i128, base: i128, quote: i128 }
// filled: base bought or sold. base, quote: what claim transfers to the owner (fill plus refund).
```

`imbalance(round)` returns zeros with `price = reference of the current window` for a round with no orders. `claim` removes the order: `get_order` then fails with `NoOrder`, so keep the ids you care about (or read the events). Simulate `claim` to preview a payout.

## Errors

| Code | Name | When |
|---|---|---|
| 1 | BadConfig | constructor |
| 2 | BadAmount | amount out of range |
| 3 | BadLimit | limit_price out of range |
| 4 | LimitOutsideWindow | limit cannot be met by any price in this round's window |
| 5 | WrongPhase | order in REVEAL or CLEAR, cancel or seal outside the ORDER phase of its round, reveal outside its REVEAL phase, seal with `reveal_secs = 0` |
| 6 | NoImbalance | IMBALANCE order when the other side had no ORDER phase orders |
| 7 | AboveImbalance | IMBALANCE order larger than the other side's ORDER phase size |
| 8 | TooEarly | clear or claim before the IMBALANCE phase ended |
| 9 | AlreadyCleared | second clear |
| 10 | NoOrders | clear or result of a round without orders, or result before clearing |
| 11 | NoOrder | unknown, cancelled or already claimed id, or a seal that is unknown or already revealed |
| 12 | DuplicateOrder | `who` already has an order or a seal with this id |
| 13 | BondTooSmall | seal with less than the bond of the smallest order, reveal of an amount the bond does not cover |
| 14 | WrongReveal | the revealed order does not hash to the seal |

Token errors (missing trustline, low balance) surface from the token contract. A claim that fails for a missing trustline can be retried after adding it.

## Events

Topics are the event name in snake case, then the `#[topic]` fields. Data is a map of the rest.

| Event | Topics | Data |
|---|---|---|
| `order_placed` | owner, round | id, side, amount, limit_price, tick |
| `order_sealed` | owner, round | id, hash, bond |
| `order_cancelled` | owner, round | id |
| `cleared` | round | price, matched |
| `claimed` | owner, round | id, filled, base, quote |

## Clearing rule

1. For every tick p in the window: `D(p)` = buy size with limit tick at or above p, `S(p)` = sell size with limit tick at or below p, `matched(p) = min(D, S)`.
2. Price = the tick nearest the reference among those matching at least 99% of the largest `matched`.
3. Everyone trades at that price. On each side, better limits fill first: buys from the highest limit down, sells from the lowest limit up. At the marginal tick of a side all orders get the same share `take / total`.
4. Rounding, for a marginal order: `lo = floor(amount * take / total)`, `hi = ceil(amount * take / total)`. A buyer receives `lo` base and pays `ceil(hi * price / SCALE)`. A seller gives `hi` base and receives `floor(lo * price / SCALE)`. So the contract never owes more than it holds. The difference is a few of the smallest units per marginal order and stays in the contract (nobody can withdraw it).

Cost of `clear` depends on the 101 ticks, not on the number of orders, open or sealed.

**Maker rank.** At the end of the ORDER phase, take the resting buys that accept the reference. If their total is at least a tenth of `sell_left`, maker buys count at most one tick below the lowest of them. The sell side is the mirror image with `buy_left`: maker sells count at least one tick above the highest resting sell that accepts the reference.

## Mandate: an agent that may only sell

`contracts/mandate` is an account. It holds an owner's base and quote and lets one agent key trade for it in one auction, within terms. The auction does not know about it: the mandate is the `who` of the order.

```rust
fn __constructor(owner: Address, agent: Address, auction: Address, terms: Terms)
fn set_terms(agent: Address, terms: Terms)                 // signed by owner
fn withdraw(asset: Address, to: Address, amount: i128)     // signed by owner
fn mandate() -> Mandate                                    // owner, agent, auction, base, quote, genesis, period_secs, terms
fn used() -> Used                                          // round, sold, bonded

struct Terms { sell_cap: i128,    // base the agent may offer per round; one round is one day in the daily auction
               bond_cap: i128,    // quote it may lock as sealed order bonds per round
               min_price: i128 }  // the lowest limit an order may carry
```

- The agent signs `order`, `seal`, `reveal` and `cancel` of that auction with `who` = the mandate. It signs as a delegate of the account (CAP-71): in stellar-sdk, `buildWithDelegatesEntry` on the entry the simulation returns, then `authorizeEntry` with the agent's address as `forAddress`. `run/mandate.mjs` does it.
- Only sells, at a limit of `min_price` or better, up to `sell_cap` a round. A cancelled order still counts. The call must be the auction's own, and the only transfer inside it is what the order locks.
- A sealed order is checked when it opens, because its content is hidden before that. One that breaks the terms is refused then and loses its bond, so the agent can lose `bond_cap` a round and no more that way.
- The bond is 1% of the size in a normal round at `tick_bps = 1`, and up to 16% after twelve rounds without a trade of 1,000 base. Set `bond_cap` with that in mind.
- `claim` pays the mandate, and anyone may call it. Only the owner can withdraw.
- Worst case with a stolen agent key, per round: `sell_cap` sold at `min_price` to the thief, and `bond_cap` lost. There is no limit over many rounds, so watch the account and keep `min_price` near the market.
- To close it: `set_terms` with caps of 0, wait for open orders and claim them, then `withdraw`. An owner who names themself as agent can cancel open orders until the ORDER phase ends.
- **If a sealed order is waiting, open it before you set the caps to 0**, or its bond is lost: the caps count when it opens. An owner can do that as agent, with `sell_cap` and `min_price` that still allow the order, and only with its side, amount, limit and salt. So the agent has to hand these to the owner when it seals.
- A signed call works until its expiry ledger, for whoever sends it. Sign for about a minute, not longer.
- Check `mandate()` and the auction's address before you send money to a mandate somebody else created.

| Code | Name | When |
|---|---|---|
| 1 | BadTerms | a negative cap, or `min_price` not above 0 |
| 2 | NotAllowed | any other call, contract, recipient or amount |
| 3 | OnlySells | a buy |
| 4 | BelowMinPrice | a limit under `min_price` |
| 5 | AboveSellCap | 0 or less, or more than what is left of `sell_cap` in this round |
| 6 | AboveBondCap | 0 or less, or more than what is left of `bond_cap` in this round |

The network reports a refusal as `Error(Auth, InvalidAction)` from the contract that was called; the code above is in the diagnostic events. Event: `mandate_set`, topics owner and agent, data sell_cap, bond_cap, min_price.

## Worked example

Reference 11_700_000 (1.17), `tick_bps = 1`, one tick is 1_170 price units.

**ORDER phase**

| Who | Side | Amount (euro) | limit_price | tick k | Locked |
|---|---|---|---|---|---|
| Treasurer | Sell | 100,000 | 11_676_600 (-20 bp) | -20 | 100,000 euro |
| Importer | Buy | 30,000 | 11_711_700 (+10 bp) | +10 | 35,135.10 USDC |

Indicative: matched 30,000 at every tick from -20 to +10, so the nearest to the reference wins: price 11_700_000, `buy_left 0`, `sell_left 70,000`. Maker buys count at tick +9 at most.

**IMBALANCE phase** (maker buys are accepted up to 100,000 each, the size of the sells)

| Who | Side | Amount | limit_price | tick k |
|---|---|---|---|---|
| Maker A | Buy | 70,000 | 11_688_300 | -10 |
| Maker B | Buy | 40,000 | 11_694_150 | -5 |

**CLEAR**

| Ticks | D | S | matched |
|---|---|---|---|
| -20 to -10 | 140,000 | 100,000 | **100,000** |
| -9 to -5 | 70,000 | 100,000 | 70,000 |
| -4 to +10 | 30,000 | 100,000 | 30,000 |

Most matched is at -20 to -10; nearest the reference is k = -10: **price 11_688_300 (1.16883)**.

Buys fill by limit: importer (+10) all 30,000, maker B (-5) all 40,000, maker A (-10, marginal) 30,000 of 70,000 (`take 30,000 / total 70,000`).

| Who | filled | receives | pays |
|---|---|---|---|
| Treasurer | 100,000 sold | 116,883.00 USDC | 100,000 euro |
| Importer | 30,000 | 30,000 euro + 70.20 USDC back | 35,064.90 USDC |
| Maker B | 40,000 | 40,000 euro + 23.40 USDC back | 46,753.20 USDC |
| Maker A | 30,000 | 30,000 euro + 46,753.20 USDC back | 35,064.90 USDC |

## Known limits

- Open orders are public at once and sealed ones from the reveal on. Everyone sees the unfilled size before the price is set. A limit protects from a bad price, not from being seen.
- A self-trade of more than 1% of the matched size can set the price, inside the traders' limits, at no cost beyond network fees. With -5 bp bid by a lone maker, a 2% self-trade after the ORDER phase moves 1.169415 to 1.167777. A second maker with enough size defeats the late form.
- A trader who matches at least 1,000 base with themselves can move the reference by at most the window of that round, for the price of network fees. It cannot make anyone trade past their limit. A moved reference can put honest limits outside the window, and the window does not widen while the self-trades of 1,000 or more go on each round; other traders can trade it back the same way.
- Only a match at the reference holds against late orders. A match away from it can be undone after the ORDER phase: a seller matched at -20 bp who buys from itself at the reference leaves the matched buyer unfilled. This holds for a revealed order too, and it keeps its bond.
