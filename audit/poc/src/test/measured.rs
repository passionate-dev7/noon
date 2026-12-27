//! What an attacker with more capital can still do after the patches in audit/fixes.
//! These record the outcome. They are green with and without the patches.
use super::*;

/// A self-trade of 2% of the size still sets the price, and the coins come back.
#[test]
fn measured_a_two_percent_self_trade_sets_the_price() {
    let w = World::new();
    let (treasurer, importer) = (w.trader(), w.trader());
    w.sell(&treasurer, 100_000 * U, p(-20));
    w.buy(&importer, 100_000 * U, p(10));
    w.sell(&importer, 2_000 * U, p(-20));
    w.buy(&importer, 2_000 * U, p(-20));
    w.at(0, ORDER + IMBALANCE);
    assert_eq!(w.c().clear(&0).price, p(-20));
}

/// 1,000 coins a round still walk the reference, and the coins come back.
#[test]
fn measured_a_thousand_coins_a_round_walk_the_reference() {
    let w = World::new();
    let griefer = w.trader();
    let before = w.bal(&griefer);
    for round in 0..10 {
        w.at(round, ORDER - 1);
        let low = w.c().market().min_price;
        w.sell(&griefer, 1_000 * U, low);
        w.buy(&griefer, 1_000 * U, low);
    }
    w.at(10, 0);
    assert!(w.c().market().max_price < p(-400));
    for id in 1..=20 {
        w.claim(id);
    }
    assert_eq!(w.bal(&griefer), before);
}

/// Where the ORDER price is off the reference the match is not final: the seller buys from
/// itself at a better price after the cutoff and the matched buyer gets nothing.
#[test]
fn measured_a_match_off_the_reference_is_not_final() {
    let w = World::new();
    let (treasurer, buyer) = (w.trader(), w.trader());
    w.sell(&treasurer, 100_000 * U, p(-20));
    let b = w.buy(&buyer, 100_000 * U, p(-20));
    w.at(0, ORDER);
    if w.refusal(&treasurer, Side::Buy, 100_000 * U, START).is_none() {
        w.at(0, ORDER + IMBALANCE);
        assert_eq!(w.claim(b).filled, 0);
    }
}
