extern crate std;

use super::*;
use soroban_sdk::testutils::{Address as _, Ledger as _, MockAuth, MockAuthInvoke};
use soroban_sdk::IntoVal;

const U: i128 = SCALE;
const PERIOD: u64 = 200;
const ORDER: u64 = 100;
const IMBALANCE: u64 = 60;
const START: i128 = 11_700_000;
const T0: u64 = 1_000_000;

struct World {
    reveal: u64,
    next: core::cell::Cell<u64>,
    env: Env,
    id: Address,
    base: Address,
    quote: Address,
}

impl World {
    fn new() -> World {
        World::with_reveal(0)
    }

    fn with_reveal(reveal: u64) -> World {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(T0);
        let issuer = Address::generate(&env);
        let base = env
            .register_stellar_asset_contract_v2(issuer.clone())
            .address();
        let quote = env.register_stellar_asset_contract_v2(issuer).address();
        let id = env.register(
            Auction,
            (&base, &quote, PERIOD, ORDER, reveal, IMBALANCE, START, 1u32),
        );
        World {
            reveal,
            next: core::cell::Cell::new(0),
            env,
            id,
            base,
            quote,
        }
    }

    fn c(&self) -> AuctionClient<'_> {
        AuctionClient::new(&self.env, &self.id)
    }

    fn trader(&self) -> Address {
        let who = Address::generate(&self.env);
        for asset in [&self.base, &self.quote] {
            token::StellarAssetClient::new(&self.env, asset).mint(&who, &(100_000_000 * U));
        }
        who
    }

    fn bal(&self, asset: &Address, who: &Address) -> i128 {
        token::TokenClient::new(&self.env, asset).balance(who)
    }

    /// Seconds into round `round`.
    fn at(&self, round: u64, secs: u64) {
        self.env.ledger().set_timestamp(T0 + round * PERIOD + secs);
    }

    fn id(&self) -> u64 {
        self.next.set(self.next.get() + 1);
        self.next.get()
    }

    fn buy(&self, who: &Address, amount: i128, limit: i128) -> u64 {
        self.c().order(who, &Side::Buy, &amount, &limit, &self.id())
    }

    fn sell(&self, who: &Address, amount: i128, limit: i128) -> u64 {
        self.c()
            .order(who, &Side::Sell, &amount, &limit, &self.id())
    }

    fn refuse(&self, who: &Address, side: Side, amount: i128, limit: i128, error: Error) {
        assert_eq!(
            self.c().try_order(who, &side, &amount, &limit, &self.id()),
            Err(Ok(error))
        );
    }
}

/// price of k ticks of 1 bp around START
fn p(k: i128) -> i128 {
    START + START * k / 10_000
}

#[test]
fn worked_example_from_the_interface() {
    let w = World::new();
    let (treasurer, importer, a, b) = (w.trader(), w.trader(), w.trader(), w.trader());
    let t = w.sell(&treasurer, 100_000 * U, p(-20));
    let i = w.buy(&importer, 30_000 * U, p(10));
    assert_eq!(
        w.c().imbalance(&0),
        Imbalance {
            price: START,
            matched: 30_000 * U,
            buy_left: 0,
            sell_left: 70_000 * U
        }
    );
    w.at(0, ORDER);
    let ma = w.buy(&a, 70_000 * U, p(-10));
    let mb = w.buy(&b, 40_000 * U, p(-5));
    // the figures makers saw stay frozen
    assert_eq!(w.c().imbalance(&0).sell_left, 70_000 * U);
    w.at(0, ORDER + IMBALANCE);
    let r = w.c().clear(&0);
    assert_eq!((r.price, r.matched), (11_688_300, 100_000 * U));
    assert_eq!((r.buy_take, r.buy_total), (30_000 * U, 70_000 * U));

    let got = |who, id| {
        let x = w.c().claim(who, &id);
        (x.filled, x.base, x.quote)
    };
    assert_eq!(got(&treasurer, t), (100_000 * U, 0, 116_883 * U));
    assert_eq!(got(&importer, i), (30_000 * U, 30_000 * U, 702_000_000));
    assert_eq!(got(&b, mb), (40_000 * U, 40_000 * U, 234_000_000));
    assert_eq!(got(&a, ma), (30_000 * U, 30_000 * U, 467_532 * U / 10));
    assert_eq!(w.bal(&w.base, &w.id), 0);
    assert_eq!(w.bal(&w.quote, &w.id), 0);
}

#[test]
fn refusals() {
    let w = World::new();
    let (x, y) = (w.trader(), w.trader());
    w.refuse(&x, Side::Buy, U - 1, START, Error::BadAmount);
    w.refuse(&x, Side::Buy, MAX_AMOUNT + 1, START, Error::BadAmount);
    w.refuse(&x, Side::Buy, U, 0, Error::BadLimit);
    // a limit no price of the window can meet
    w.refuse(&x, Side::Sell, U, p(50) + 1, Error::LimitOutsideWindow);
    w.refuse(&x, Side::Buy, U, p(-50) - 1, Error::LimitOutsideWindow);
    assert_eq!(w.c().try_clear(&0), Err(Ok(Error::NoOrders)));

    let id = w.sell(&x, 10 * U, p(0));
    assert_eq!(w.c().try_clear(&0), Err(Ok(Error::TooEarly)));
    assert_eq!(w.c().try_claim(&x, &id), Err(Ok(Error::TooEarly)));

    w.at(0, ORDER);
    // a maker sell when nobody bought, and a maker buy larger than all that is sold
    w.refuse(&y, Side::Sell, U, p(0), Error::NoImbalance);
    w.refuse(&y, Side::Buy, 10 * U + 1, p(0), Error::AboveImbalance);
    assert_eq!(w.c().try_cancel(&x, &id), Err(Ok(Error::WrongPhase)));

    w.at(0, ORDER + IMBALANCE);
    w.refuse(&y, Side::Buy, U, p(0), Error::WrongPhase);
    w.c().clear(&0);
    assert_eq!(w.c().try_clear(&0), Err(Ok(Error::AlreadyCleared)));
    w.c().claim(&x, &id);
    assert_eq!(w.c().try_claim(&x, &id), Err(Ok(Error::NoOrder)));
    assert_eq!(w.c().try_cancel(&x, &id), Err(Ok(Error::NoOrder)));
}

#[test]
fn a_round_without_a_trade_refunds_everything() {
    let w = World::new();
    let (x, y) = (w.trader(), w.trader());
    let s = w.sell(&x, 10 * U, p(10));
    let b = w.buy(&y, 10 * U, p(-10));
    // nobody clears; claim does it, long after
    w.at(40, 0);
    assert_eq!(
        w.c().claim(&x, &s),
        Payout {
            filled: 0,
            base: 10 * U,
            quote: 0
        }
    );
    let paid = w.c().claim(&y, &b).quote;
    assert_eq!(paid, mul_ceil(10 * U, p(-10), SCALE));
    assert_eq!(w.c().result(&0).matched, 0);
    assert_eq!(w.c().market().last_trade_round, None);
    assert_eq!(w.bal(&w.base, &w.id) + w.bal(&w.quote, &w.id), 0);
}

#[test]
fn equal_volume_goes_to_the_price_nearest_the_reference() {
    // ticks 10..=30 all match 10, whatever is left over
    let w = World::new();
    let x = w.trader();
    w.buy(&x, 10 * U, p(30));
    w.sell(&x, 10 * U, p(10));
    w.buy(&x, 5 * U, p(12));
    assert_eq!(w.c().imbalance(&0).price, p(10));

    let w = World::new();
    let x = w.trader();
    w.buy(&x, 10 * U, p(20));
    w.sell(&x, 10 * U, p(5));
    assert_eq!(w.c().imbalance(&0).price, p(5));
    let w = World::new();
    let x = w.trader();
    w.buy(&x, 10 * U, p(-5));
    w.sell(&x, 10 * U, p(-20));
    assert_eq!(w.c().imbalance(&0).price, p(-5));

    // the reference itself wins when it matches as much as any other price
    let w = World::new();
    let x = w.trader();
    w.buy(&x, 10 * U, p(5));
    w.buy(&x, 5 * U, p(-5));
    w.sell(&x, 10 * U, p(-5));
    w.sell(&x, 5 * U, p(5));
    assert_eq!(w.c().imbalance(&0).price, START);
    assert_eq!(w.c().imbalance(&0).matched, 10 * U);
}

#[test]
fn a_dust_pair_cannot_hide_the_size_from_makers() {
    let w = World::new();
    let (treasurer, griefer, maker) = (w.trader(), w.trader(), w.trader());
    w.sell(&treasurer, 100_000 * U, p(-10));
    w.buy(&griefer, U, p(0));
    w.sell(&griefer, U, p(-50));
    let seen = w.c().imbalance(&0);
    assert_eq!(seen.price, START);
    assert_eq!((seen.matched, seen.buy_left), (U, 0));
    assert_eq!(seen.sell_left, 100_000 * U);
    w.at(0, ORDER);
    w.buy(&maker, 100_000 * U, p(-10));
    w.at(0, ORDER + IMBALANCE);
    let r = w.c().clear(&0);
    assert_eq!((r.price, r.matched), (p(-10), 100_001 * U));
}

#[test]
fn one_coin_cannot_keep_makers_from_a_resting_buyer() {
    let w = World::new();
    let (buyer, griefer, maker) = (w.trader(), w.trader(), w.trader());
    w.buy(&buyer, 100_000 * U, p(-10));
    w.sell(&griefer, U, p(-9));
    w.at(0, ORDER);
    w.sell(&maker, 100_000 * U, p(-10));
    w.at(0, ORDER + IMBALANCE);
    assert_eq!(w.c().clear(&0).matched, 100_000 * U);
}

/// A bid that never fills costs nothing to show, so it must not move the price.
#[test]
fn an_order_that_does_not_trade_cannot_set_the_price() {
    let w = World::new();
    let (seller, buyer) = (w.trader(), w.trader());
    w.sell(&seller, 100_000 * U, p(1));
    w.buy(&buyer, 100_000 * U, p(50));
    let bid = w.buy(&seller, 2_000 * U, p(40));
    w.at(0, ORDER + IMBALANCE);
    assert_eq!(w.c().clear(&0).price, p(1));
    assert_eq!(w.c().claim(&seller, &bid).filled, 0);
}

#[test]
fn a_maker_who_never_fills_does_not_block_others() {
    let w = World::new();
    let (treasurer, blocker, maker) = (w.trader(), w.trader(), w.trader());
    let t = w.sell(&treasurer, 1_000 * U, p(-10));
    w.at(0, ORDER);
    w.buy(&blocker, 1_000 * U, p(-50));
    w.buy(&maker, 1_000 * U, p(-2));
    w.at(0, ORDER + IMBALANCE);
    w.c().clear(&0);
    assert_eq!(w.c().claim(&treasurer, &t).filled, 1_000 * U);
}

#[test]
fn tick_doubles_after_three_dry_rounds_and_resets_after_a_trade() {
    let w = World::new();
    let x = w.trader();
    for (round, tick) in [
        (0, 1),
        (2, 1),
        (3, 2),
        (5, 2),
        (6, 4),
        (9, 8),
        (12, 16),
        (900, 16),
    ] {
        w.at(round, 0);
        assert_eq!(w.c().market().tick_bps, tick, "round {round}");
    }
    w.at(12, 0);
    w.buy(&x, 1_000 * U, p(0) * 2);
    w.sell(&x, 1_000 * U, 1);
    w.at(13, 0);
    // the trade in round 12 is seen before anyone calls clear
    let m = w.c().market();
    assert_eq!((m.tick_bps, m.last_trade_round), (1, Some(12)));
    w.at(15, 0);
    assert_eq!(w.c().market().tick_bps, 1);
    w.at(16, 0);
    assert_eq!(w.c().market().tick_bps, 2);
}

#[test]
fn the_next_round_uses_the_last_price_even_if_nobody_cleared() {
    let w = World::new();
    let x = w.trader();
    w.buy(&x, 1_000 * U, p(30));
    w.sell(&x, 1_000 * U, p(30));
    w.at(1, 0);
    assert_eq!(w.c().market().reference, p(30));
    w.sell(&x, U, p(30));
    assert_eq!(w.c().result(&0).price, p(30));
    assert_eq!(w.c().market().reference, p(30));
    assert_eq!(w.c().try_clear(&0), Err(Ok(Error::AlreadyCleared)));
}

/// The same signed limit keeps its meaning when the reference moved. A tick index would not.
#[test]
fn a_limit_is_a_price_not_a_tick() {
    let w = World::new();
    let x = w.trader();
    w.buy(&x, 1_000 * U, p(-40));
    w.sell(&x, 1_000 * U, p(-40));
    w.at(1, 0);
    let id = w.sell(&x, U, p(-10));
    let o = w.c().get_order(&x, &id);
    let r = w.c().market().reference;
    assert_eq!(r, p(-40));
    assert!(price_at(r, 1, o.tick) >= p(-10));
}

#[test]
fn cancel_refunds_and_needs_the_owner() {
    let w = World::new();
    let x = w.trader();
    let before = (w.bal(&w.base, &x), w.bal(&w.quote, &x));
    let id = w.buy(&x, 7 * U, p(3));
    let thief = Address::generate(&w.env);
    w.env.mock_auths(&[MockAuth {
        address: &thief,
        invoke: &MockAuthInvoke {
            contract: &w.id,
            fn_name: "cancel",
            args: (x.clone(), id).into_val(&w.env),
            sub_invokes: &[],
        },
    }]);
    assert!(w.c().try_cancel(&x, &id).is_err());
    w.env.mock_all_auths();
    w.c().cancel(&x, &id);
    assert_eq!((w.bal(&w.base, &x), w.bal(&w.quote, &x)), before);
    assert_eq!(w.c().imbalance(&0).buy_left, 0);
}

#[test]
fn order_needs_the_trader_and_claim_pays_only_the_owner() {
    let w = World::new();
    let x = w.trader();
    w.env.mock_auths(&[]);
    assert!(w.c().try_order(&x, &Side::Sell, &U, &p(0), &1).is_err());
    w.env.mock_all_auths();
    let id = w.sell(&x, 5 * U, p(0));
    let held = w.bal(&w.base, &x);
    w.at(0, ORDER + IMBALANCE);
    // no authorization at all
    w.env.mock_auths(&[]);
    w.c().claim(&x, &id);
    assert_eq!(w.bal(&w.base, &x), held + 5 * U);
}

#[test]
fn the_caller_picks_the_id() {
    let w = World::new();
    let (x, y) = (w.trader(), w.trader());
    let order = |who: &Address, id: u64| w.c().try_order(who, &Side::Sell, &U, &p(0), &id);
    // two people may use one number, and neither blocks the other
    assert_eq!(order(&x, 7), Ok(Ok(7)));
    assert_eq!(order(&y, 7), Ok(Ok(7)));
    assert_eq!(order(&x, 7), Err(Ok(Error::DuplicateOrder)));
    assert_eq!(w.c().get_order(&y, &7).owner, y);
    assert_eq!(w.bal(&w.base, &w.id), 2 * U);
    w.c().cancel(&x, &7);
    assert_eq!(order(&x, 7), Ok(Ok(7)));
}

/// The treasurer's whole size is taken at their limit in the last second of ORDER.
/// A maker with a better price still gets in and sets it.
#[test]
fn a_last_second_snipe_cannot_shut_makers_out() {
    let w = World::new();
    let (treasurer, sniper, maker) = (w.trader(), w.trader(), w.trader());
    let t = w.sell(&treasurer, 100_000 * U, p(-20));
    w.at(0, ORDER - 1);
    let s = w.buy(&sniper, 100_000 * U, p(-20));
    w.at(0, ORDER);
    w.buy(&maker, 100_000 * U, p(-5));
    w.at(0, ORDER + IMBALANCE);
    assert_eq!(w.c().clear(&0).price, p(-5));
    assert_eq!(w.c().claim(&treasurer, &t).filled, 100_000 * U);
    assert_eq!(w.c().claim(&sniper, &s).filled, 0);
}

#[test]
fn a_one_coin_self_trade_cannot_set_the_price() {
    let w = World::new();
    let (treasurer, importer) = (w.trader(), w.trader());
    w.sell(&treasurer, 100_000 * U, p(-20));
    w.buy(&importer, 100_000 * U, p(10));
    w.at(0, ORDER - 1);
    w.sell(&importer, U, p(-20));
    w.buy(&importer, U, p(-20));
    w.at(0, ORDER + IMBALANCE);
    assert_eq!(w.c().clear(&0).price, START);

    // nor beat a maker who quotes exactly what is left
    let w = World::new();
    let (treasurer, importer, maker) = (w.trader(), w.trader(), w.trader());
    w.sell(&treasurer, 100_000 * U, p(-20));
    w.buy(&importer, 30_000 * U, p(10));
    w.sell(&importer, U, p(-20));
    w.buy(&importer, U, p(-20));
    w.at(0, ORDER);
    w.buy(&maker, 70_000 * U, p(-5));
    w.at(0, ORDER + IMBALANCE);
    assert_eq!(w.c().clear(&0).price, p(-5));
}

/// A bid far below draws in a late seller, who would otherwise pass the
/// treasurer on price. The late order counts as one tick behind the treasurer.
#[test]
fn a_late_order_cannot_pass_a_resting_one() {
    let w = World::new();
    let (treasurer, late, maker) = (w.trader(), w.trader(), w.trader());
    let t = w.sell(&treasurer, 100_000 * U, p(-10));
    w.buy(&late, 100_000 * U, p(-50));
    w.at(0, ORDER);
    w.buy(&maker, 100_000 * U, p(-5));
    let s = w.sell(&late, 100_000 * U, p(-50));
    assert_eq!(w.c().get_order(&late, &s).tick, HALF - 9);
    w.at(0, ORDER + IMBALANCE);
    assert_eq!(w.c().clear(&0).price, p(-5));
    assert_eq!(w.c().claim(&treasurer, &t).filled, 100_000 * U);
    assert_eq!(w.c().claim(&late, &s).filled, 0);
}

/// Both sides matched at the reference. Neither a late sell far below nor any
/// number of late bids far above takes the fill from the other side.
#[test]
fn late_orders_cannot_cancel_a_matched_trade() {
    let w = World::new();
    let (treasurer, importer) = (w.trader(), w.trader());
    let t = w.sell(&treasurer, 100_000 * U, p(-20));
    let i = w.buy(&importer, 100_000 * U, p(10));
    w.at(0, ORDER);
    w.sell(&importer, 100_000 * U, p(-50));
    w.at(0, ORDER + IMBALANCE);
    assert_eq!(w.c().clear(&0).price, START);
    assert_eq!(w.c().claim(&treasurer, &t).filled, 100_000 * U);
    assert_eq!(w.c().claim(&importer, &i).filled, 100_000 * U);

    let w = World::new();
    let (treasurer, importer) = (w.trader(), w.trader());
    w.sell(&treasurer, 130_000 * U, p(-20));
    let i = w.buy(&importer, 30_000 * U, p(10));
    w.at(0, ORDER);
    w.buy(&treasurer, 130_000 * U, p(50));
    w.buy(&treasurer, 130_000 * U, p(50));
    w.at(0, ORDER + IMBALANCE);
    w.c().clear(&0);
    assert_eq!(w.c().claim(&importer, &i).filled, 30_000 * U);
}

#[test]
fn small_trades_do_not_move_the_reference_or_hold_the_window_narrow() {
    let w = World::new();
    let x = w.trader();
    for round in 0..12 {
        w.at(round, 0);
        let low = w.c().market().min_price;
        w.sell(&x, 999 * U, low);
        w.buy(&x, 999 * U, low);
    }
    w.at(12, 0);
    let m = w.c().market();
    assert_eq!(
        (m.reference, m.tick_bps, m.last_trade_round),
        (START, 16, None)
    );
    assert_eq!(w.c().result(&0).matched, 999 * U);
}

#[test]
fn bad_config_is_refused() {
    let w = World::new();
    let make = |base: &Address, order: u64, imbalance: u64, price: i128, tick: u32| {
        let env = w.env.clone();
        let args = (
            base.clone(),
            w.quote.clone(),
            PERIOD,
            order,
            0u64,
            imbalance,
            price,
            tick,
        );
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || {
            env.register(Auction, args);
        }))
        .is_ok()
    };
    assert!(make(&w.base, ORDER, IMBALANCE, START, 1));
    assert!(!make(&w.quote, ORDER, IMBALANCE, START, 1));
    assert!(!make(&w.base, 0, IMBALANCE, START, 1));
    assert!(!make(&w.base, ORDER, 0, START, 1));
    assert!(!make(&w.base, PERIOD, 1, START, 1));
    assert!(!make(&w.base, ORDER, IMBALANCE, 9_999, 1));
    assert!(!make(&w.base, ORDER, IMBALANCE, START, 0));
    assert!(!make(&w.base, ORDER, IMBALANCE, START, 11));
}

mod model;
mod sealed;
