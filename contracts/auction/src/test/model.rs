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

#[derive(Clone, Debug)]
struct Op {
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
    let amount = prop_oneof![(1i128..=20).prop_map(|n| n * U), U..=500 * U, Just(U + 1),];
    let tick = prop_oneof![-3i64..=3, -55i64..=55];
    let jitter = prop_oneof![Just(0i64), -99i64..=99];
    (0..TRADERS, any::<bool>(), amount, tick, jitter).prop_map(|(who, buy, amount, k, j)| Op {
        who,
        buy,
        amount,
        offset: k * 100 + j,
    })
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

    /// (price, matched)
    fn clearing(&self, book: &[Open]) -> (i128, i128) {
        let sum = |buy: bool, price: i128| -> i128 {
            book.iter()
                .filter(|o| o.buy == buy)
                .filter(|o| {
                    if buy {
                        o.limit >= price
                    } else {
                        o.limit <= price
                    }
                })
                .map(|o| o.amount)
                .sum()
        };
        let best = (-50i64..=50)
            .map(|k| {
                let (d, s) = (sum(true, self.price(k)), sum(false, self.price(k)));
                (-d.min(s), (d - s).abs(), k.abs(), k)
            })
            .min()
            .unwrap();
        if best.0 == 0 {
            (self.reference, 0)
        } else {
            (self.price(best.3), -best.0)
        }
    }

    /// (share rounded down, share rounded up)
    fn share(&self, book: &[Open], o: &Open, matched: i128) -> (i128, i128) {
        let rank = |x: &Open| {
            let k = self.level(x.buy, x.limit).unwrap();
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
}

fn run(plan: &[RoundPlan], seen: &mut Seen) -> Result<(), TestCaseError> {
    let w = World::new();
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
    let mut next_id = 1;
    let mut unclaimed: V<(Open, Payout)> = V::new();
    let mut dust_bound = (0i128, 0i128);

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

        let place = |w: &World, o: &Op, limit: i128| {
            let side = if o.buy { Side::Buy } else { Side::Sell };
            w.c().try_order(&traders[o.who], &side, &o.amount, &limit)
        };
        macro_rules! accept {
            ($o:expr, $limit:expr, $id:expr) => {{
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
                    locked,
                });
                next_id += 1;
            }};
        }

        for o in &step.orders {
            let limit = limit_of(o);
            match win.level(o.buy, limit) {
                None => {
                    prop_assert_eq!(place(&w, o, limit), Err(Ok(Error::LimitOutsideWindow)));
                    seen.refused_window += 1;
                }
                Some(_) => {
                    prop_assert_eq!(place(&w, o, limit), Ok(Ok(next_id)));
                    accept!(o, limit, next_id);
                }
            }
        }
        for pick in &step.cancels {
            if book.is_empty() {
                break;
            }
            let o = book.remove(pick.index(book.len()));
            w.c().cancel(&o.id);
            if o.buy {
                wallet[o.who].1 += o.locked;
            } else {
                wallet[o.who].0 += o.locked;
            }
        }
        if !book.is_empty() {
            prop_assert_eq!(w.c().market().tick_bps as i128, win.tick_bps);
            if win.tick_bps > 1 {
                seen.wide_ticks += 1;
            }
        }

        // makers
        w.at(round, ORDER);
        let (cut_price, cut_matched) = win.clearing(&book);
        let total =
            |buy: bool| -> i128 { book.iter().filter(|o| o.buy == buy).map(|o| o.amount).sum() };
        let (buy_left, sell_left) = (total(true) - cut_matched, total(false) - cut_matched);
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
            let left = if o.buy { sell_left } else { buy_left };
            if win.level(o.buy, limit).is_none() {
                prop_assert_eq!(place(&w, o, limit), Err(Ok(Error::LimitOutsideWindow)));
                seen.refused_window += 1;
            } else if left == 0 {
                prop_assert_eq!(place(&w, o, limit), Err(Ok(Error::NoImbalance)));
                seen.refused_imbalance += 1;
            } else if o.amount > left {
                prop_assert_eq!(place(&w, o, limit), Err(Ok(Error::AboveImbalance)));
                seen.refused_above += 1;
            } else {
                prop_assert_eq!(place(&w, o, limit), Ok(Ok(next_id)));
                accept!(o, limit, next_id);
                seen.maker_orders += 1;
            }
        }

        // clearing
        w.at(round, ORDER + IMBALANCE);
        let (price, matched) = win.clearing(&book);
        let mut payouts = V::new();
        let (mut base_out, mut base_in, mut quote_out, mut quote_in) = (0, 0, 0, 0);
        for o in &book {
            let (low, high) = if matched == 0 {
                (0, 0)
            } else {
                win.share(&book, o, matched)
            };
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
        if matched > 0 {
            seen.trades += 1;
            reference = price;
            dry_from = round + 1;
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
                prop_assert_eq!(w.c().claim(&o.id), want.clone());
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
            held.0 >= owed_base && held.1 >= owed_quote,
            "{uncleared_needs_claim}"
        );
        round += 1;
    }

    w.at(round + 100, 0);
    for (o, want) in unclaimed.drain(..).rev() {
        prop_assert_eq!(w.c().claim(&o.id), want.clone());
        wallet[o.who].0 += want.base;
        wallet[o.who].1 += want.quote;
    }
    for (i, t) in traders.iter().enumerate() {
        prop_assert_eq!(w.bal(&w.base, t) - start[i].0, wallet[i].0);
        prop_assert_eq!(w.bal(&w.quote, t) - start[i].1, wallet[i].1);
    }
    let left = (w.bal(&w.base, &w.id), w.bal(&w.quote, &w.id));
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

#[test]
fn random_sessions_match_the_model() {
    let mut runner = TestRunner::new_with_rng(
        PropConfig {
            cases: 300,
            failure_persistence: None,
            ..PropConfig::default()
        },
        TestRng::from_seed(RngAlgorithm::ChaCha, &SEED),
    );
    let seen = RefCell::new(Seen::default());
    runner
        .run(&plan(), |p| run(&p, &mut seen.borrow_mut()))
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
    ] {
        assert!(count > 50, "{s:?}");
    }
}
