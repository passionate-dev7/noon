//! Noon: a two phase call auction between a base and a quote token.
//! The interface, the clearing rule and the rounding rule are in contracts/INTERFACE.md.
#![no_std]
// The constructor takes the seven settings the spec names.
#![allow(clippy::too_many_arguments)]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env, Vec,
};

/// Price scale: quote units per base coin, times SCALE.
pub const SCALE: i128 = 10_000_000;
/// Ticks on each side of the reference price.
pub const HALF: u32 = 50;
pub const TICKS: usize = 2 * HALF as usize + 1;
pub const MIN_AMOUNT: i128 = SCALE;
pub const MAX_AMOUNT: i128 = 10_000_000_000_000_000;
pub const MAX_PRICE: i128 = 10_000_000_000_000;
pub const DRY_ROUNDS_PER_DOUBLING: u64 = 3;
pub const MAX_DOUBLINGS: u64 = 4;
const TTL_THRESHOLD: u32 = 120_960;
const TTL_EXTEND: u32 = 518_400;

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    BadConfig = 1,
    BadAmount = 2,
    BadLimit = 3,
    LimitOutsideWindow = 4,
    WrongPhase = 5,
    NoImbalance = 6,
    AboveImbalance = 7,
    TooEarly = 8,
    AlreadyCleared = 9,
    NoOrders = 10,
    NoOrder = 11,
    DuplicateOrder = 12,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Side {
    Buy = 0,
    Sell = 1,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Phase {
    Order = 0,
    Imbalance = 1,
    Clear = 2,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Config {
    pub base: Address,
    pub quote: Address,
    pub genesis: u64,
    pub period_secs: u64,
    pub order_secs: u64,
    pub imbalance_secs: u64,
    pub start_price: i128,
    pub tick_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Market {
    pub round: u64,
    pub phase: Phase,
    pub order_ends_at: u64,
    pub imbalance_ends_at: u64,
    pub round_ends_at: u64,
    pub reference: i128,
    pub tick_bps: u32,
    pub min_price: i128,
    pub max_price: i128,
    pub last_price: i128,
    pub last_trade_round: Option<u64>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Imbalance {
    pub price: i128,
    pub matched: i128,
    pub buy_left: i128,
    pub sell_left: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Order {
    pub round: u64,
    pub owner: Address,
    pub side: Side,
    pub amount: i128,
    pub limit_price: i128,
    pub tick: u32,
    pub locked: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RoundResult {
    pub price: i128,
    pub matched: i128,
    pub reference: i128,
    pub tick_bps: u32,
    pub buy_tick: u32,
    pub buy_take: i128,
    pub buy_total: i128,
    pub sell_tick: u32,
    pub sell_take: i128,
    pub sell_total: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Payout {
    pub filled: i128,
    pub base: i128,
    pub quote: i128,
}

#[contracttype]
#[derive(Clone)]
struct State {
    price: i128,
    /// First round of the current run of rounds without a trade.
    dry_from: u64,
    last_trade_round: Option<u64>,
    /// The only round with orders that is not cleared yet.
    pending: Option<u64>,
}

/// Totals per tick for one round, so clearing never reads an order.
#[contracttype]
#[derive(Clone)]
struct Book {
    reference: i128,
    tick_bps: u32,
    buy: Vec<i128>,
    sell: Vec<i128>,
    /// Empty until the first maker order, then the one imbalance at the end of
    /// the ORDER phase. A Vec because contracttype has no Option of a struct.
    cutoff: Vec<Imbalance>,
}

#[contracttype]
enum Key {
    Config,
    State,
    Book(u64),
    Result(u64),
    /// Owner and the id the owner picked. Nothing another order does can change
    /// this key, so two orders prepared at the same time both land.
    Order(Address, u64),
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct OrderPlaced {
    #[topic]
    pub owner: Address,
    #[topic]
    pub round: u64,
    pub id: u64,
    pub side: Side,
    pub amount: i128,
    pub limit_price: i128,
    pub tick: u32,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct OrderCancelled {
    #[topic]
    pub owner: Address,
    #[topic]
    pub round: u64,
    pub id: u64,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct Cleared {
    #[topic]
    pub round: u64,
    pub price: i128,
    pub matched: i128,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct Claimed {
    #[topic]
    pub owner: Address,
    #[topic]
    pub round: u64,
    pub id: u64,
    pub filled: i128,
    pub base: i128,
    pub quote: i128,
}

#[contract]
pub struct Auction;

#[contractimpl]
impl Auction {
    pub fn __constructor(
        env: Env,
        base: Address,
        quote: Address,
        period_secs: u64,
        order_secs: u64,
        imbalance_secs: u64,
        start_price: i128,
        tick_bps: u32,
    ) -> Result<(), Error> {
        let phases_fit = order_secs
            .checked_add(imbalance_secs)
            .is_some_and(|used| used <= period_secs);
        if base == quote
            || order_secs == 0
            || imbalance_secs == 0
            || !phases_fit
            || !(10_000..=1_000_000_000_000).contains(&start_price)
            || !(1..=10).contains(&tick_bps)
        {
            return Err(Error::BadConfig);
        }
        let cfg = Config {
            base,
            quote,
            genesis: env.ledger().timestamp(),
            period_secs,
            order_secs,
            imbalance_secs,
            start_price,
            tick_bps,
        };
        env.storage().instance().set(&Key::Config, &cfg);
        save_state(
            &env,
            &State {
                price: start_price,
                dry_from: 0,
                last_trade_round: None,
                pending: None,
            },
        );
        Ok(())
    }

    /// Place an order in the running round and lock its funds. `id` is any
    /// number `who` has no open order under.
    pub fn order(
        env: Env,
        who: Address,
        side: Side,
        amount: i128,
        limit_price: i128,
        id: u64,
    ) -> Result<u64, Error> {
        who.require_auth();
        if !(MIN_AMOUNT..=MAX_AMOUNT).contains(&amount) {
            return Err(Error::BadAmount);
        }
        if !(1..=MAX_PRICE).contains(&limit_price) {
            return Err(Error::BadLimit);
        }
        let cfg = config(&env);
        let mut state = state(&env);
        let round = current_round(&env, &cfg);
        let phase = phase_of(&env, &cfg, round);
        if phase == Phase::Clear {
            return Err(Error::WrongPhase);
        }
        let key = Key::Order(who.clone(), id);
        if env.storage().persistent().has(&key) {
            return Err(Error::DuplicateOrder);
        }
        // Clear the previous round first, so this round's reference price is final.
        if let Some(previous) = state.pending.filter(|p| *p < round) {
            settle(&env, &mut state, previous);
        }
        let mut book = match load_book(&env, round) {
            Some(book) => book,
            None => {
                let (reference, tick_bps) = window(&cfg, &state, round);
                let empty = Vec::from_array(&env, [0i128; TICKS]);
                Book {
                    reference,
                    tick_bps,
                    buy: empty.clone(),
                    sell: empty,
                    cutoff: Vec::new(&env),
                }
            }
        };
        let tick = snap(book.reference, book.tick_bps, side, limit_price)?;

        if phase == Phase::Imbalance {
            let cutoff = book.cutoff.get(0).unwrap_or_else(|| indicative(&book));
            let left = match side {
                Side::Sell => cutoff.buy_left,
                Side::Buy => cutoff.sell_left,
            };
            if left == 0 {
                return Err(Error::NoImbalance);
            }
            if amount > left {
                return Err(Error::AboveImbalance);
            }
            book.cutoff = Vec::from_array(&env, [cutoff]);
        }

        let levels = match side {
            Side::Buy => &mut book.buy,
            Side::Sell => &mut book.sell,
        };
        levels.set(tick, levels.get_unchecked(tick) + amount);
        save(&env, &Key::Book(round), &book);

        let (asset, locked) = match side {
            Side::Sell => (&cfg.base, amount),
            Side::Buy => (&cfg.quote, mul_ceil(amount, limit_price, SCALE)),
        };
        state.pending = Some(round);
        save_state(&env, &state);
        save(
            &env,
            &key,
            &Order {
                round,
                owner: who.clone(),
                side,
                amount,
                limit_price,
                tick,
                locked,
            },
        );
        token::TokenClient::new(&env, asset).transfer(
            &who,
            env.current_contract_address(),
            &locked,
        );
        OrderPlaced {
            owner: who,
            round,
            id,
            side,
            amount,
            limit_price,
            tick,
        }
        .publish(&env);
        Ok(id)
    }

    /// Take an order back while its round is still in the ORDER phase.
    pub fn cancel(env: Env, who: Address, id: u64) -> Result<(), Error> {
        let order = load_order(&env, &who, id)?;
        order.owner.require_auth();
        let cfg = config(&env);
        let round = current_round(&env, &cfg);
        if order.round != round || phase_of(&env, &cfg, round) != Phase::Order {
            return Err(Error::WrongPhase);
        }
        let mut book = load_book(&env, round).ok_or(Error::NoOrder)?;
        let levels = match order.side {
            Side::Buy => &mut book.buy,
            Side::Sell => &mut book.sell,
        };
        levels.set(order.tick, levels.get_unchecked(order.tick) - order.amount);
        save(&env, &Key::Book(round), &book);
        env.storage().persistent().remove(&Key::Order(who, id));
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        let asset = match order.side {
            Side::Sell => &cfg.base,
            Side::Buy => &cfg.quote,
        };
        pay(&env, asset, &order.owner, order.locked);
        OrderCancelled {
            owner: order.owner,
            round,
            id,
        }
        .publish(&env);
        Ok(())
    }

    /// Set the one price of a round. Anyone may call once its IMBALANCE phase is over.
    pub fn clear(env: Env, round: u64) -> Result<RoundResult, Error> {
        if load_result(&env, round).is_some() {
            return Err(Error::AlreadyCleared);
        }
        if load_book(&env, round).is_none() {
            return Err(Error::NoOrders);
        }
        let cfg = config(&env);
        if env.ledger().timestamp() < clear_at(&cfg, round) {
            return Err(Error::TooEarly);
        }
        let mut state = state(&env);
        let result = settle(&env, &mut state, round);
        save_state(&env, &state);
        Ok(result)
    }

    /// Pay an order's fill and refund to its owner. Anyone may call.
    pub fn claim(env: Env, who: Address, id: u64) -> Result<Payout, Error> {
        let order = load_order(&env, &who, id)?;
        let cfg = config(&env);
        let result = match load_result(&env, order.round) {
            Some(result) => result,
            None => {
                if env.ledger().timestamp() < clear_at(&cfg, order.round) {
                    return Err(Error::TooEarly);
                }
                let mut state = state(&env);
                let result = settle(&env, &mut state, order.round);
                save_state(&env, &state);
                result
            }
        };
        env.storage().persistent().remove(&Key::Order(who, id));
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        let payout = payout(&result, &order);
        pay(&env, &cfg.base, &order.owner, payout.base);
        pay(&env, &cfg.quote, &order.owner, payout.quote);
        Claimed {
            owner: order.owner,
            round: order.round,
            id,
            filled: payout.filled,
            base: payout.base,
            quote: payout.quote,
        }
        .publish(&env);
        Ok(payout)
    }

    pub fn config(env: Env) -> Config {
        config(&env)
    }

    /// The running round, with the price window its orders use.
    pub fn market(env: Env) -> Market {
        market(&env)
    }

    pub fn imbalance(env: Env, round: u64) -> Imbalance {
        match load_book(&env, round) {
            Some(book) => book.cutoff.get(0).unwrap_or_else(|| indicative(&book)),
            None => Imbalance {
                price: market(&env).reference,
                matched: 0,
                buy_left: 0,
                sell_left: 0,
            },
        }
    }

    pub fn get_order(env: Env, who: Address, id: u64) -> Result<Order, Error> {
        load_order(&env, &who, id)
    }

    pub fn result(env: Env, round: u64) -> Result<RoundResult, Error> {
        load_result(&env, round).ok_or(Error::NoOrders)
    }
}

fn config(env: &Env) -> Config {
    env.storage().instance().get(&Key::Config).unwrap()
}

fn state(env: &Env) -> State {
    env.storage().instance().get(&Key::State).unwrap()
}

fn save_state(env: &Env, state: &State) {
    env.storage().instance().set(&Key::State, state);
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

fn save<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key, value: &V) {
    env.storage().persistent().set(key, value);
    env.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND);
}

fn load_book(env: &Env, round: u64) -> Option<Book> {
    env.storage().persistent().get(&Key::Book(round))
}

fn load_result(env: &Env, round: u64) -> Option<RoundResult> {
    env.storage().persistent().get(&Key::Result(round))
}

fn load_order(env: &Env, who: &Address, id: u64) -> Result<Order, Error> {
    env.storage()
        .persistent()
        .get(&Key::Order(who.clone(), id))
        .ok_or(Error::NoOrder)
}

fn current_round(env: &Env, cfg: &Config) -> u64 {
    (env.ledger().timestamp() - cfg.genesis) / cfg.period_secs
}

fn round_start(cfg: &Config, round: u64) -> u64 {
    cfg.genesis
        .saturating_add(round.saturating_mul(cfg.period_secs))
}

fn clear_at(cfg: &Config, round: u64) -> u64 {
    round_start(cfg, round).saturating_add(cfg.order_secs + cfg.imbalance_secs)
}

fn phase_of(env: &Env, cfg: &Config, round: u64) -> Phase {
    let elapsed = env.ledger().timestamp() - round_start(cfg, round);
    if elapsed < cfg.order_secs {
        Phase::Order
    } else if elapsed < cfg.order_secs + cfg.imbalance_secs {
        Phase::Imbalance
    } else {
        Phase::Clear
    }
}

/// Reference price and tick size a round gets if its first order arrives now.
fn window(cfg: &Config, state: &State, round: u64) -> (i128, u32) {
    let dry = round.saturating_sub(state.dry_from);
    let doublings = (dry / DRY_ROUNDS_PER_DOUBLING).min(MAX_DOUBLINGS);
    (state.price, cfg.tick_bps << doublings)
}

/// Price of tick 0..=100; HALF is the reference.
fn price_at(reference: i128, tick_bps: u32, tick: u32) -> i128 {
    reference + reference * (tick as i128 - HALF as i128) * tick_bps as i128 / 10_000
}

/// The tick an order sits on: the nearest price that is not worse than its limit.
fn snap(reference: i128, tick_bps: u32, side: Side, limit: i128) -> Result<u32, Error> {
    let mut ticks = 0..TICKS as u32;
    match side {
        Side::Sell => ticks.find(|t| price_at(reference, tick_bps, *t) >= limit),
        Side::Buy => ticks.rfind(|t| price_at(reference, tick_bps, *t) <= limit),
    }
    .ok_or(Error::LimitOutsideWindow)
}

fn levels(values: &Vec<i128>) -> [i128; TICKS] {
    let mut out = [0i128; TICKS];
    for (slot, value) in out.iter_mut().zip(values.iter()) {
        *slot = value;
    }
    out
}

struct Cross {
    tick: u32,
    matched: i128,
    buys: i128,
    sells: i128,
}

/// Most matched, then smallest leftover, then nearest the reference, then lower.
fn cross(buy: &[i128; TICKS], sell: &[i128; TICKS]) -> Cross {
    let mut demand = [0i128; TICKS];
    let mut buys = 0;
    for tick in (0..TICKS).rev() {
        buys += buy[tick];
        demand[tick] = buys;
    }
    let mut sells = 0;
    let mut best = (0i128, 0i128, 0u32, HALF);
    for tick in 0..TICKS {
        sells += sell[tick];
        let matched = demand[tick].min(sells);
        let left = (demand[tick] - sells).abs();
        let distance = (tick as u32).abs_diff(HALF);
        let better = matched > best.0 || (matched == best.0 && (left, distance) < (best.1, best.2));
        if matched > 0 && better {
            best = (matched, left, distance, tick as u32);
        }
    }
    Cross {
        tick: best.3,
        matched: best.0,
        buys,
        sells,
    }
}

fn indicative(book: &Book) -> Imbalance {
    let c = cross(&levels(&book.buy), &levels(&book.sell));
    Imbalance {
        price: price_at(book.reference, book.tick_bps, c.tick),
        matched: c.matched,
        buy_left: c.buys - c.matched,
        sell_left: c.sells - c.matched,
    }
}

/// Walk one side from its best limit until `matched` is used up.
/// Returns (marginal tick, amount taken there, amount resting there).
fn margin(
    level: &[i128; TICKS],
    ticks: impl Iterator<Item = usize>,
    matched: i128,
) -> (u32, i128, i128) {
    let mut before = 0;
    for tick in ticks {
        if matched > 0 && before + level[tick] >= matched {
            return (tick as u32, matched - before, level[tick]);
        }
        before += level[tick];
    }
    (HALF, 0, 0)
}

fn outcome(book: &Book) -> RoundResult {
    let buy = levels(&book.buy);
    let sell = levels(&book.sell);
    let c = cross(&buy, &sell);
    let (buy_tick, buy_take, buy_total) = margin(&buy, (0..TICKS).rev(), c.matched);
    let (sell_tick, sell_take, sell_total) = margin(&sell, 0..TICKS, c.matched);
    RoundResult {
        price: price_at(book.reference, book.tick_bps, c.tick),
        matched: c.matched,
        reference: book.reference,
        tick_bps: book.tick_bps,
        buy_tick,
        buy_take,
        buy_total,
        sell_tick,
        sell_take,
        sell_total,
    }
}

/// Store a round's result and move the reference if it traded. The caller saves `state`.
fn settle(env: &Env, state: &mut State, round: u64) -> RoundResult {
    let book = load_book(env, round).unwrap();
    let result = outcome(&book);
    save(env, &Key::Result(round), &result);
    apply(state, round, &result);
    Cleared {
        round,
        price: result.price,
        matched: result.matched,
    }
    .publish(env);
    result
}

fn apply(state: &mut State, round: u64, result: &RoundResult) {
    state.pending = None;
    if result.matched > 0 {
        state.price = result.price;
        state.last_trade_round = Some(round);
        state.dry_from = round + 1;
    }
}

fn market(env: &Env) -> Market {
    let cfg = config(env);
    let mut state = state(env);
    let round = current_round(env, &cfg);
    // What the next order would see: an older round is cleared before it.
    if let Some(previous) = state.pending.filter(|p| *p < round) {
        apply(
            &mut state,
            previous,
            &outcome(&load_book(env, previous).unwrap()),
        );
    }
    let (reference, tick_bps) = match load_book(env, round) {
        Some(book) => (book.reference, book.tick_bps),
        None => window(&cfg, &state, round),
    };
    let start = round_start(&cfg, round);
    Market {
        round,
        phase: phase_of(env, &cfg, round),
        order_ends_at: start + cfg.order_secs,
        imbalance_ends_at: start + cfg.order_secs + cfg.imbalance_secs,
        round_ends_at: start + cfg.period_secs,
        reference,
        tick_bps,
        min_price: price_at(reference, tick_bps, 0),
        max_price: price_at(reference, tick_bps, 2 * HALF),
        last_price: state.price,
        last_trade_round: state.last_trade_round,
    }
}

fn mul_ceil(a: i128, b: i128, den: i128) -> i128 {
    (a * b + den - 1) / den
}

/// What an order gets. A marginal order is paid on the rounded down share and
/// pays on the rounded up share, so the contract never owes more than it holds.
fn payout(result: &RoundResult, order: &Order) -> Payout {
    let (margin_tick, take, total) = match order.side {
        Side::Buy => (result.buy_tick, result.buy_take, result.buy_total),
        Side::Sell => (result.sell_tick, result.sell_take, result.sell_total),
    };
    let better = match order.side {
        Side::Buy => order.tick > margin_tick,
        Side::Sell => order.tick < margin_tick,
    };
    let (low, high) = if result.matched == 0 {
        (0, 0)
    } else if better {
        (order.amount, order.amount)
    } else if order.tick == margin_tick {
        (
            order.amount * take / total,
            mul_ceil(order.amount, take, total),
        )
    } else {
        (0, 0)
    };
    match order.side {
        Side::Buy => Payout {
            filled: low,
            base: low,
            quote: order.locked - mul_ceil(high, result.price, SCALE),
        },
        Side::Sell => Payout {
            filled: high,
            base: order.amount - high,
            quote: low * result.price / SCALE,
        },
    }
}

fn pay(env: &Env, asset: &Address, to: &Address, amount: i128) {
    if amount > 0 {
        token::TokenClient::new(env, asset).transfer(&env.current_contract_address(), to, &amount);
    }
}

#[cfg(test)]
mod test;
