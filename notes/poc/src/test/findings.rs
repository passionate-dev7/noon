//! Each test states the safe property. Red means the finding is open.
use super::*;

/// The treasurer sells 100,000 with a limit 20 bp below the reference. A sniper takes it all
/// at that limit in the last second of ORDER, so nothing is unfilled and makers are refused.
#[test]
fn f01_a_last_second_snipe_must_not_shut_makers_out() {
    let w = World::new();
    let (treasurer, sniper, maker) = (w.trader(), w.trader(), w.trader());
    let t = w.sell(&treasurer, 100_000 * U, p(-20));
    w.at(0, ORDER - 1);
    w.buy(&sniper, 100_000 * U, p(-20));
    w.at(0, ORDER);
    let refusal = w.refusal(&maker, Side::Buy, 100_000 * U, p(-5));
    w.at(0, ORDER + IMBALANCE);
    let price = w.c().clear(&0).price;
    let got = w.claim(t).quote;
    std::println!("maker refused: {refusal:?}, price {price}, treasurer got {got}");
    assert!(price >= p(-5), "a maker offered {} and could not", p(-5));
}

/// Buyer and seller overlap from -20 to +10 bp, so the reference is the price. One coin that a
/// buyer trades with itself at -20 moves the price for the whole 100,000.
#[test]
fn f02_a_one_coin_self_trade_must_not_set_the_price() {
    let w = World::new();
    let (treasurer, importer) = (w.trader(), w.trader());
    w.sell(&treasurer, 100_000 * U, p(-20));
    w.buy(&importer, 100_000 * U, p(10));
    assert_eq!(w.c().imbalance(&0).price, START);
    w.at(0, ORDER - 1);
    w.sell(&importer, U, p(-20));
    w.buy(&importer, U, p(-20));
    w.at(0, ORDER + IMBALANCE);
    assert_eq!(w.c().clear(&0).price, START);
}

/// The same coin, placed in ORDER, beats a maker who offers 15 bp more in IMBALANCE.
#[test]
fn f02_a_one_coin_self_trade_must_not_beat_the_makers() {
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

/// Trade one coin with yourself at the bottom of the window.
fn wash_down(w: &World, who: &Address) {
    let low = w.c().market().min_price;
    w.sell(who, U, low);
    w.buy(who, U, low);
}

/// Ten rounds of one coin self-trades, then a seller at the unchanged market price.
#[test]
fn f03_one_coin_a_round_must_not_walk_the_reference_away() {
    let w = World::new();
    let (griefer, treasurer) = (w.trader(), w.trader());
    let before = w.bal(&griefer);
    for round in 0..10 {
        w.at(round, ORDER - 1);
        wash_down(&w, &griefer);
    }
    w.at(10, 0);
    let m = w.c().market();
    for id in 1..=20 {
        w.claim(id);
    }
    let after = w.bal(&griefer);
    std::println!(
        "reference {} tick {} griefer cost {:?}",
        m.reference,
        m.tick_bps,
        (before.0 - after.0, before.1 - after.1)
    );
    assert_eq!(w.refusal(&treasurer, Side::Sell, 1_000 * U, START), None);
}

/// The market moved up 2%. Without the griefer the window reaches it in round 6 (see sound.rs).
#[test]
fn f03_one_coin_a_round_must_not_keep_the_window_narrow() {
    let w = World::new();
    let (griefer, treasurer) = (w.trader(), w.trader());
    for round in 0..30 {
        w.at(round, ORDER - 1);
        w.sell(&griefer, U, START);
        w.buy(&griefer, U, START);
    }
    w.at(30, 0);
    assert_eq!(w.refusal(&treasurer, Side::Sell, 1_000 * U, p(200)), None);
}

/// Integer division makes every tick the same price once the reference is small enough.
#[test]
fn f03_the_window_must_not_collapse_to_one_price() {
    let w = World::new();
    let griefer = w.trader();
    let mut round = 0;
    while round < 6_000 {
        w.at(round, ORDER - 1);
        let m = w.c().market();
        if m.min_price == m.reference {
            assert!(m.tick_bps < 16, "one price left: {} after {round} rounds", m.reference);
        } else {
            wash_down(&w, &griefer);
        }
        round += 1;
    }
}

/// A bid at the bottom of the window is never filled, but its size opens IMBALANCE to sellers.
/// A late seller then passes the treasurer, who gets nothing.
#[test]
fn f04_a_far_bid_must_not_let_a_late_seller_pass_the_treasurer() {
    let w = World::new();
    let (treasurer, late, maker) = (w.trader(), w.trader(), w.trader());
    let t = w.sell(&treasurer, 100_000 * U, p(-10));
    let before = w.bal(&late).1;
    let bid = w.buy(&late, 100_000 * U, p(-50));
    w.at(0, ORDER);
    w.buy(&maker, 100_000 * U, p(-5));
    let refusal = w.refusal(&late, Side::Sell, 100_000 * U, p(-50));
    w.at(0, ORDER + IMBALANCE);
    let r = w.c().clear(&0);
    w.claim(bid);
    std::println!(
        "late sell refused: {refusal:?}, price {}, the bid cost {}",
        r.price,
        before - w.bal(&late).1
    );
    assert_eq!(w.claim(t).filled, 100_000 * U);
}

/// Treasurer and importer are matched at the reference when ORDER ends. A late seller with a
/// limit at the bottom moves the price one tick below the treasurer's limit and takes the match.
#[test]
fn f05_a_late_seller_must_not_take_a_match_made_in_order() {
    let w = World::new();
    let (treasurer, importer, late) = (w.trader(), w.trader(), w.trader());
    let t = w.sell(&treasurer, 100_000 * U, p(-20));
    w.buy(&importer, 100_000 * U, p(10));
    w.at(0, ORDER);
    assert_eq!(w.c().imbalance(&0).matched, 100_000 * U);
    let refusal = w.refusal(&late, Side::Sell, 100_000 * U, p(-50));
    w.at(0, ORDER + IMBALANCE);
    let price = w.c().clear(&0).price;
    std::println!("late sell refused: {refusal:?}, price {price}");
    assert_eq!(w.claim(t).filled, 100_000 * U);
}

/// The same with the importer selling to itself: the treasurer is left unfilled at no cost.
#[test]
fn f05_a_buyer_must_not_cancel_a_match_after_the_cutoff() {
    let w = World::new();
    let (treasurer, importer) = (w.trader(), w.trader());
    let before = w.bal(&importer);
    let t = w.sell(&treasurer, 100_000 * U, p(-20));
    let b = w.buy(&importer, 100_000 * U, p(10));
    w.at(0, ORDER);
    let late = w.try_order(&importer, Side::Sell, 100_000 * U, p(-50));
    w.at(0, ORDER + IMBALANCE);
    let filled = w.claim(t).filled;
    w.claim(b);
    if let Ok(id) = late {
        w.claim(id);
        std::println!("importer after: {:?} before {before:?}", w.bal(&importer));
    }
    assert_eq!(filled, 100_000 * U);
}

/// The importer buys a little more than the treasurer sells, so buyers are the long side.
#[test]
fn f05_a_match_must_hold_when_the_buyer_is_the_larger_side() {
    let w = World::new();
    let (treasurer, importer) = (w.trader(), w.trader());
    let t = w.sell(&treasurer, 100_000 * U, p(-20));
    w.buy(&importer, 100_500 * U, p(10));
    w.at(0, ORDER);
    w.refusal(&importer, Side::Sell, 100_000 * U, p(-50));
    w.at(0, ORDER + IMBALANCE);
    assert_eq!(w.claim(t).filled, 100_000 * U);
}

/// The cap is per order. A buyer with 10% too much sells it eleven times at the bottom.
#[test]
fn f05_split_orders_must_not_undercut_a_match() {
    let w = World::new();
    let (treasurer, importer) = (w.trader(), w.trader());
    let t = w.sell(&treasurer, 100_000 * U, p(-20));
    w.buy(&importer, 110_000 * U, p(10));
    w.at(0, ORDER);
    for _ in 0..11 {
        w.refusal(&importer, Side::Sell, 10_000 * U, p(-50));
    }
    w.at(0, ORDER + IMBALANCE);
    let price = w.c().clear(&0).price;
    let filled = w.claim(t).filled;
    std::println!("split: price {price}, treasurer sold {filled}");
    assert_eq!(filled, 100_000 * U);
}

/// 300 random books that match at the reference, then up to 12 random late orders. No ORDER
/// phase order may end with less than it would have had without them, but for the 1% band.
#[test]
fn f05_random_late_orders_must_not_undo_a_match() {
    let mut rng = super::sound::Rng(0xD1B5_4A32_D192_ED03);
    let (mut tried, mut late, mut worst) = (0, 0, 0);
    while tried < 300 {
        let (calm, w) = (World::new(), World::new());
        let (a, b) = (calm.trader(), w.trader());
        let count = 2 + rng.next(8);
        for _ in 0..count {
            let side = if rng.next(2) == 0 { Side::Buy } else { Side::Sell };
            let amount = (1 + rng.next(1_000) as i128) * U;
            let limit = p(rng.next(81) as i128 - 40);
            calm.try_order(&a, side, amount, limit).unwrap();
            w.try_order(&b, side, amount, limit).unwrap();
        }
        let seen = w.c().imbalance(&0);
        // a match below a tenth of the unfilled size is not protected, see measured.rs
        if seen.price != START || seen.matched * 10 < seen.buy_left.max(seen.sell_left) {
            continue;
        }
        tried += 1;
        w.at(0, ORDER);
        for _ in 0..rng.next(13) {
            let side = if rng.next(2) == 0 { Side::Buy } else { Side::Sell };
            let room = [seen.buy_left, seen.sell_left, seen.matched][rng.next(3) as usize];
            let limit = p([-50, 50, rng.next(101) as i128 - 50][rng.next(3) as usize]);
            late += w.try_order(&b, side, room.max(U), limit).is_ok() as u32;
        }
        calm.at(0, ORDER + IMBALANCE);
        w.at(0, ORDER + IMBALANCE);
        for id in 1..=count {
            let lost = calm.claim(id).filled - w.claim(id).filled;
            if lost > seen.matched / 50 + 1 {
                worst = worst.max(lost * 100 / seen.matched);
            }
        }
    }
    std::println!("books {tried}, late orders accepted {late}, worst loss {worst}% of the match");
    assert!(late > 100, "the check is empty without late orders");
    assert_eq!(worst, 0);
}

/// One coin that nobody has filled must not keep makers away from a 100,000 buyer.
#[test]
fn f06_one_coin_must_not_keep_makers_from_a_passive_buyer() {
    let w = World::new();
    let (buyer, griefer, maker) = (w.trader(), w.trader(), w.trader());
    w.buy(&buyer, 100_000 * U, p(-10));
    w.sell(&griefer, U, p(-9));
    w.at(0, ORDER);
    w.refusal(&maker, Side::Sell, 100_000 * U, p(-10));
    w.at(0, ORDER + IMBALANCE);
    assert_eq!(w.c().clear(&0).matched, 100_000 * U);
}

/// The seller adds a bid of 2% that is never filled. The leftover rule moves the price from
/// +1 to +41 bp for the whole 100,000, and the bid comes back.
#[test]
fn f07_an_order_that_does_not_trade_must_not_set_the_price() {
    let w = World::new();
    let (seller, buyer) = (w.trader(), w.trader());
    w.sell(&seller, 100_000 * U, p(1));
    w.buy(&buyer, 100_000 * U, p(50));
    let before = (w.c().imbalance(&0).price, w.bal(&seller));
    let bid = w.buy(&seller, 2_000 * U, p(40));
    w.at(0, ORDER + IMBALANCE);
    let price = w.c().clear(&0).price;
    assert_eq!(w.claim(bid).filled, 0);
    assert_eq!(w.bal(&seller), before.1);
    assert_eq!(price, before.0);
}

/// One coin sent in IMBALANCE must not move the price of a finished ORDER phase.
#[test]
fn f07_one_late_coin_must_not_move_the_price() {
    let w = World::new();
    let (seller, buyer, other) = (w.trader(), w.trader(), w.trader());
    w.sell(&seller, 100_000 * U, p(1));
    w.buy(&buyer, 100_000 * U, p(50));
    w.buy(&other, 2_000 * U, p(40));
    let seen = w.c().imbalance(&0).price;
    w.at(0, ORDER);
    w.refusal(&other, Side::Sell, U, p(50));
    w.at(0, ORDER + IMBALANCE);
    assert_eq!(w.c().clear(&0).price, seen);
}

/// Without the 1% band one coin does it.
#[test]
fn f07_a_one_coin_bid_that_does_not_trade_must_not_set_the_price() {
    let w = World::new();
    let (seller, buyer) = (w.trader(), w.trader());
    w.sell(&seller, 100_000 * U, p(1));
    w.buy(&buyer, 100_000 * U, p(50));
    let bid = w.buy(&seller, U, p(49));
    w.at(0, ORDER + IMBALANCE);
    let price = w.c().clear(&0).price;
    assert_eq!(w.claim(bid).filled, 0);
    assert_eq!(price, p(1));
}
