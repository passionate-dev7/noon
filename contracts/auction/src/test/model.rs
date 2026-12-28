//! Random sessions checked against a plain model. The model prices from each
//! order's own limit, not from the contract's tick book, and keeps no totals.
extern crate std;

use super::*;
use proptest::prelude::*;
use proptest::test_runner::{
    Config as PropConfig, RngAlgorithm, TestCaseError, TestRng, TestRunner,
};
use std::cell::RefCell;
use std::vec::Vec as V;

const SEED: [u8; 32] = [42; 32];
const TRADERS: usize = 4;

#[derive(Clone, Copy, Debug, PartialEq)]
enum Mode {
    Open,
    Sealed,
    /// Sealed and never revealed.
    Walked,
}

#[derive(Clone, Debug)]
struct Op {
    /// Makers and sessions without a REVEAL phase always place open orders.
    mode: Mode,
    who: usize,
    buy: bool,
    amount: i128,
    /// limit, in hundredths of a tick from the reference
    offset: i64,
}

#[derive(Clone, Debug)]
struct RoundPlan {
    gap: u64,
    orders: V<Op>,
    cancels: V<prop::sample::Index>,
    makers: V<Op>,
    clear_now: bool,
    claim_now: bool,
}

fn op() -> impl Strategy<Value = Op> {
    let amount = prop_oneof![
        (1i128..=20).prop_map(|n| n * U),
        U..=500 * U,
        400 * U..=3_000 * U,
        Just(U + 1),
    ];
    let tick = prop_oneof![-3i64..=3, -55i64..=55];
    let jitter = prop_oneof![Just(0i64), -99i64..=99];
    let mode = prop_oneof![
        3 => Just(Mode::Open),
        2 => Just(Mode::Sealed),
        1 => Just(Mode::Walked)
    ];
    (0..TRADERS, any::<bool>(), amount, tick, jitter, mode).prop_map(
        |(who, buy, amount, k, j, mode)| Op {
            mode,
            who,
            buy,
            amount,
            offset: k * 100 + j,
        },
    )
}

fn plan() -> impl Strategy<Value = V<RoundPlan>> {
    let gap = prop_oneof![4 => 0u64..=1, 1 => 2u64..=14];
    prop::collection::vec(
        (
            gap,
            prop::collection::vec(op(), 0..12),
            prop::collection::vec(any::<prop::sample::Index>(), 0..3),
            prop::collection::vec(op(), 0..5),
            any::<bool>(),
            any::<bool>(),
        )
            .prop_map(
                |(gap, orders, cancels, makers, clear_now, claim_now)| RoundPlan {
                    gap,
                    orders,
                    cancels,
                    makers,
                    clear_now,
                    claim_now,
                },
            ),
        1..6,
    )
}

#[derive(Clone)]
struct Open {
    id: u64,
    who: usize,
    buy: bool,
    amount: i128,
    limit: i128,
    /// What the order counts as when clearing: a maker's limit held behind the
    /// resting orders.
    counts_as: i128,
    locked: i128,
}

struct Window {
    reference: i128,
    tick_bps: i128,
}

impl Window {
    fn price(&self, k: i64) -> i128 {
        self.reference + self.reference * k as i128 * self.tick_bps / 10_000
    }

    /// The order's level: the price nearest its limit that still honours it.
    fn level(&self, buy: bool, limit: i128) -> Option<i64> {
        if buy {
            (-50..=50).rev().find(|k| self.price(*k) <= limit)
        } else {
            (-50..=50).find(|k| self.price(*k) >= limit)
        }
    }

    /// (price, matched, whether a tick with more volume was passed over)
    fn clearing(&self, book: &[Open]) -> (i128, i128, bool) {
        let sum = |buy: bool, price: i128| -> i128 {
            book.iter()
                .filter(|o| o.buy == buy && o.accepts(price))
                .map(|o| o.amount)
                .sum()
        };
        let ticks: V<(i64, i128)> = (-50i64..=50)
            .map(|k| (k, sum(true, self.price(k)).min(sum(false, self.price(k)))))
            .collect();
        let most = ticks.iter().map(|t| t.1).max().unwrap();
        if most == 0 {
            return (self.reference, 0, false);
        }
        // volumes within 1% of the largest count as equal
        let pick = ticks
            .iter()
            .filter(|t| t.1 > 0 && t.1 >= most - most / 100)
            .min_by_key(|t| (t.0.abs(), t.0))
            .unwrap();
        (self.price(pick.0), pick.1, pick.1 < most)
    }

    /// (share rounded down, share rounded up)
    fn share(&self, book: &[Open], o: &Open, matched: i128) -> (i128, i128) {
        let rank = |x: &Open| {
            let k = self.level(x.buy, x.counts_as).unwrap();
            if x.buy {
                -k
            } else {
                k
            }
        };
        let mine = rank(o);
        let same: V<&Open> = book.iter().filter(|x| x.buy == o.buy).collect();
        let ahead: i128 = same
            .iter()
            .filter(|x| rank(x) < mine)
            .map(|x| x.amount)
            .sum();
        let level: i128 = same
            .iter()
            .filter(|x| rank(x) == mine)
            .map(|x| x.amount)
            .sum();
        let take = (matched - ahead).clamp(0, level);
        (
            o.amount * take / level,
            (o.amount * take + level - 1) / level,
        )
    }
}

impl Open {
    fn accepts(&self, price: i128) -> bool {
        if self.buy {
            self.counts_as >= price
        } else {
            self.counts_as <= price
        }
    }
}

#[derive(Default, Debug)]
struct Seen {
    trades: u32,
    empty_clears: u32,
    rationed: u32,
    maker_orders: u32,
    refused_window: u32,
    refused_imbalance: u32,
    refused_above: u32,
    wide_ticks: u32,
    band_used: u32,
    small_trades: u32,
    held_back: u32,
    revealed: u32,
    walked: u32,
    refused_reveal: u32,
    guarded: u32,
    unguarded: u32,
}

fn run(sealing: bool, plan: &[RoundPlan], seen: &mut Seen) -> Result<(), TestCaseError> {
    let w = World::with_reveal(if sealing { 30 } else { 0 });
    let makers_from = ORDER + w.reveal;
    w.env.cost_estimate().disable_resource_limits();
    let traders: V<Address> = (0..TRADERS).map(|_| w.trader()).collect();
    let start: V<(i128, i128)> = traders
        .iter()
        .map(|t| (w.bal(&w.base, t), w.bal(&w.quote, t)))
        .collect();
    // what the model says each trader has gained or lost
    let mut wallet = std::vec![(0i128, 0i128); TRADERS];
    let (mut reference, mut dry_from) = (START, 0u64);
    let mut round = 0u64;
    // numbered per trader, so different traders reuse the same ids
    let mut next_id = [1u64; TRADERS];
    let mut unclaimed: V<(Open, Payout)> = V::new();
    let mut dust_bound = (0i128, 0i128);
    // bonds of the traders who walked away
    let mut lost = 0i128;

    for step in plan {
        round += step.gap;
        w.at(round, 0);
        let doublings = ((round - dry_from) / 3).min(4) as u32;
        let win = Window {
            reference,
            tick_bps: 1 << doublings,
        };
        let limit_of = |o: &Op| {
            (win.reference + win.reference * o.offset as i128 * win.tick_bps / 1_000_000).max(1)
        };
        let mut book: V<Open> = V::new();

        let place = |w: &World, o: &Op, limit: i128, id: u64| {
            let side = if o.buy { Side::Buy } else { Side::Sell };
            w.c()
                .try_order(&traders[o.who], &side, &o.amount, &limit, &id)
        };
        macro_rules! accept {
            ($o:expr, $limit:expr, $id:expr, $counts_as:expr) => {{
                let locked = if $o.buy {
                    (($o.amount * $limit) + SCALE - 1) / SCALE
                } else {
                    $o.amount
                };
                if $o.buy {
                    wallet[$o.who].1 -= locked;
                } else {
                    wallet[$o.who].0 -= locked;
                }
                book.push(Open {
                    id: $id,
                    who: $o.who,
                    buy: $o.buy,
                    amount: $o.amount,
                    limit: $limit,
                    counts_as: $counts_as,
                    locked,
                });
                next_id[$o.who] += 1;
            }};
        }

        let mut seals: V<(&Op, i128, u64, i128)> = V::new();
        for o in &step.orders {
            let limit = limit_of(o);
            if sealing && o.mode != Mode::Open {
                // the whole width of the window on the size, rounded up
                let width = win.reference * 100 * win.tick_bps;
                let bond = (o.amount * width + 99_999_999_999) / 100_000_000_000;
                let id = next_id[o.who];
                next_id[o.who] += 1;
                let hash = seal_hash(&w, &traders[o.who], round, o, limit);
                w.c().seal(&traders[o.who], &round, &hash, &bond, &id);
                wallet[o.who].1 -= bond;
                seals.push((o, limit, id, bond));
                continue;
            }
            match win.level(o.buy, limit) {
                None => {
                    prop_assert_eq!(
                        place(&w, o, limit, next_id[o.who]),
                        Err(Ok(Error::LimitOutsideWindow))
                    );
                    seen.refused_window += 1;
                }
                Some(_) => {
                    let id = next_id[o.who];
                    prop_assert_eq!(place(&w, o, limit, id), Ok(Ok(id)));
                    accept!(o, limit, id, limit);
                }
            }
        }
        for pick in &step.cancels {
            if book.is_empty() {
                break;
            }
            let o = book.remove(pick.index(book.len()));
            w.c().cancel(&traders[o.who], &o.id);
            if o.buy {
                wallet[o.who].1 += o.locked;
            } else {
                wallet[o.who].0 += o.locked;
            }
        }
        w.at(round, ORDER);
        for (o, limit, id, bond) in seals {
            if o.mode == Mode::Walked {
                lost += bond;
                seen.walked += 1;
                continue;
            }
            let side = if o.buy { Side::Buy } else { Side::Sell };
            let salt = BytesN::from_array(&w.env, &[9; 32]);
            let opened = w
                .c()
                .try_reveal(&traders[o.who], &id, &side, &o.amount, &limit, &salt);
            if win.level(o.buy, limit).is_none() {
                prop_assert_eq!(opened, Err(Ok(Error::LimitOutsideWindow)));
                lost += bond;
                seen.refused_reveal += 1;
            } else {
                prop_assert_eq!(opened, Ok(Ok(id)));
                wallet[o.who].1 += bond;
                accept!(o, limit, id, limit);
                next_id[o.who] -= 1;
                seen.revealed += 1;
            }
        }
        if !book.is_empty() {
            prop_assert_eq!(w.c().market().tick_bps as i128, win.tick_bps);
            if win.tick_bps > 1 {
                seen.wide_ticks += 1;
            }
        }

        // makers
        w.at(round, makers_from);
        let (cut_price, cut_matched, _) = win.clearing(&book);
        let total =
            |buy: bool| -> i128 { book.iter().filter(|o| o.buy == buy).map(|o| o.amount).sum() };
        // taken before any maker order: these are the ORDER phase totals
        let (buys, sells) = (total(true), total(false));
        let (buy_left, sell_left) = (buys - cut_matched, sells - cut_matched);
        // the resting orders that accept the reference, and what they fill without makers.
        // A side of them smaller than a tenth of what makers could fill is not protected.
        let protects = |buy: bool| {
            let size: i128 = book
                .iter()
                .filter(|o| o.buy == buy && o.accepts(win.reference))
                .map(|o| o.amount)
                .sum();
            size * 10 >= if buy { sell_left } else { buy_left }
        };
        let (guard_buys, guard_sells) = (protects(true), protects(false));
        let unguarded = book
            .iter()
            .filter(|o| o.accepts(win.reference))
            .filter(|o| !if o.buy { guard_buys } else { guard_sells })
            .count() as u32;
        let firm: V<(Open, i128)> = book
            .iter()
            .filter(|o| o.accepts(win.reference))
            .filter(|o| if o.buy { guard_buys } else { guard_sells })
            .map(|o| {
                let fill = if cut_matched == 0 {
                    0
                } else {
                    win.share(&book, o, cut_matched).0
                };
                (o.clone(), fill)
            })
            .collect();
        let level_of = |o: &Open| win.level(o.buy, o.limit).unwrap();
        let ceiling = firm
            .iter()
            .filter(|x| x.0.buy)
            .map(|x| level_of(&x.0))
            .min();
        let floor = firm
            .iter()
            .filter(|x| !x.0.buy)
            .map(|x| level_of(&x.0))
            .max();
        let mut has_makers = false;
        // a cancelled round still has its book and the old window
        if !book.is_empty() {
            prop_assert_eq!(
                w.c().imbalance(&round),
                Imbalance {
                    price: cut_price,
                    matched: cut_matched,
                    buy_left,
                    sell_left
                }
            );
        }
        for o in &step.makers {
            let limit = limit_of(o);
            let max = if o.buy { sells } else { buys };
            if win.level(o.buy, limit).is_none() {
                prop_assert_eq!(
                    place(&w, o, limit, next_id[o.who]),
                    Err(Ok(Error::LimitOutsideWindow))
                );
                seen.refused_window += 1;
            } else if max == 0 {
                prop_assert_eq!(
                    place(&w, o, limit, next_id[o.who]),
                    Err(Ok(Error::NoImbalance))
                );
                seen.refused_imbalance += 1;
            } else if o.amount > max {
                prop_assert_eq!(
                    place(&w, o, limit, next_id[o.who]),
                    Err(Ok(Error::AboveImbalance))
                );
                seen.refused_above += 1;
            } else {
                let id = next_id[o.who];
                prop_assert_eq!(place(&w, o, limit, id), Ok(Ok(id)));
                let counts_as = match (o.buy, ceiling, floor) {
                    (true, Some(k), _) => limit.min(win.price(k - 1)),
                    (false, _, Some(k)) => limit.max(win.price(k + 1)),
                    _ => limit,
                };
                seen.held_back += u32::from(win.level(o.buy, counts_as) != win.level(o.buy, limit));
                accept!(o, limit, id, counts_as);
                has_makers = true;
                seen.maker_orders += 1;
            }
        }

        // clearing
        w.at(round, makers_from + IMBALANCE);
        let (price, matched, band_used) = win.clearing(&book);
        seen.unguarded += if has_makers { unguarded } else { 0 };
        seen.band_used += u32::from(band_used);
        // no maker order costs a protected resting order any fill,
        // beyond the 1% of volume that counts as equal
        if has_makers {
            for (o, before) in &firm {
                let after = if matched == 0 {
                    0
                } else {
                    win.share(&book, o, matched).0
                };
                prop_assert!(
                    after + matched / 100 + 2 >= *before,
                    "a resting order lost fill: {before} to {after} of {matched}"
                );
                seen.guarded += u32::from(*before > 0);
            }
        }
        let mut payouts = V::new();
        let (mut base_out, mut base_in, mut quote_out, mut quote_in) = (0, 0, 0, 0);
        for o in &book {
            let (low, high) = if matched == 0 {
                (0, 0)
            } else {
                win.share(&book, o, matched)
            };
            prop_assert!(high == 0 || o.accepts(price));
            let payout = if o.buy {
                let cost = (high * price + SCALE - 1) / SCALE;
                base_out += low;
                quote_in += cost;
                // nobody pays more than their limit
                prop_assert!(high == 0 || price <= o.limit);
                Payout {
                    filled: low,
                    base: low,
                    quote: o.locked - cost,
                }
            } else {
                let proceeds = low * price / SCALE;
                base_in += high;
                quote_out += proceeds;
                // nobody sells below their limit
                prop_assert!(high == 0 || price >= o.limit);
                Payout {
                    filled: high,
                    base: o.amount - high,
                    quote: proceeds,
                }
            };
            prop_assert!(payout.base >= 0 && payout.quote >= 0);
            if low != high {
                seen.rationed += 1;
                dust_bound.0 += 1;
                dust_bound.1 += 2 + price / SCALE;
            }
            if matched > 0 {
                dust_bound.1 += 1;
            }
            payouts.push((o.clone(), payout));
        }
        // bought equals sold, up to the rounding dust, and never more out than in
        prop_assert!(base_in >= base_out && base_in - base_out <= book.len() as i128);
        prop_assert!(quote_in >= quote_out);
        if matched >= 1_000 * U {
            seen.trades += 1;
            reference = price.max(10_000);
            dry_from = round + 1;
        } else if matched > 0 {
            seen.small_trades += 1;
        } else if !book.is_empty() {
            seen.empty_clears += 1;
        }

        if step.clear_now && !book.is_empty() {
            let r = w.c().clear(&round);
            prop_assert_eq!((r.price, r.matched), (price, matched));
        }
        unclaimed.extend(payouts);
        if step.claim_now {
            for (o, want) in unclaimed.drain(..) {
                prop_assert_eq!(w.c().claim(&traders[o.who], &o.id), want.clone());
                wallet[o.who].0 += want.base;
                wallet[o.who].1 += want.quote;
            }
        }
        // the contract always covers what it still owes
        let (mut owed_base, mut owed_quote) = (0, 0);
        for (_, x) in &unclaimed {
            owed_base += x.base;
            owed_quote += x.quote;
        }
        let uncleared_needs_claim = !step.claim_now;
        let held = (w.bal(&w.base, &w.id), w.bal(&w.quote, &w.id));
        prop_assert!(
            held.0 >= owed_base && held.1 >= owed_quote + lost,
            "{uncleared_needs_claim}"
        );
        round += 1;
    }

    w.at(round + 100, 0);
    for (o, want) in unclaimed.drain(..).rev() {
        prop_assert_eq!(w.c().claim(&traders[o.who], &o.id), want.clone());
        wallet[o.who].0 += want.base;
        wallet[o.who].1 += want.quote;
    }
    for (i, t) in traders.iter().enumerate() {
        prop_assert_eq!(w.bal(&w.base, t) - start[i].0, wallet[i].0);
        prop_assert_eq!(w.bal(&w.quote, t) - start[i].1, wallet[i].1);
    }
    // what stays behind is the lost bonds and the rounding dust, nothing else
    let left = (w.bal(&w.base, &w.id), w.bal(&w.quote, &w.id) - lost);
    prop_assert!(
        left.0 >= 0 && left.0 <= dust_bound.0,
        "base dust {left:?} {dust_bound:?}"
    );
    prop_assert!(
        left.1 >= 0 && left.1 <= dust_bound.1,
        "quote dust {left:?} {dust_bound:?}"
    );
    Ok(())
}

fn seal_hash(w: &World, who: &Address, round: u64, o: &Op, limit: i128) -> BytesN<32> {
    let side = if o.buy { Side::Buy } else { Side::Sell };
    let salt = BytesN::from_array(&w.env, &[9; 32]);
    let content = (
        w.id.clone(),
        who.clone(),
        round,
        side,
        o.amount,
        limit,
        salt,
    );
    let xdr = content.to_xdr(&w.env);
    w.env.crypto().sha256(&xdr).to_bytes()
}

#[test]
fn random_sessions_match_the_model() {
    let mut runner = TestRunner::new_with_rng(
        PropConfig {
            cases: 900,
            failure_persistence: None,
            ..PropConfig::default()
        },
        TestRng::from_seed(RngAlgorithm::ChaCha, &SEED),
    );
    let seen = RefCell::new(Seen::default());
    runner
        .run(&(any::<bool>(), plan()), |(sealing, p)| {
            run(sealing, &p, &mut seen.borrow_mut())
        })
        .unwrap();
    let s = seen.into_inner();
    std::println!("{s:?}");
    // the property is only worth something if the sessions reach these cases
    for count in [
        s.trades,
        s.empty_clears,
        s.rationed,
        s.maker_orders,
        s.refused_window,
        s.refused_imbalance,
        s.refused_above,
        s.wide_ticks,
        s.band_used,
        s.small_trades,
        s.held_back,
        s.revealed,
        s.walked,
        s.refused_reveal,
        s.guarded,
        s.unguarded,
    ] {
        assert!(count > 50, "{s:?}");
    }
}
