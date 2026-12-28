//! Attacks that failed. All must stay green.
use super::*;

/// Small deterministic generator, so a failure repeats.
pub struct Rng(pub u64);

impl Rng {
    pub fn next(&mut self, n: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % n
    }
}

struct Placed {
    id: u64,
    buy: bool,
    amount: i128,
    limit: i128,
}

/// Best price by trying all 101 against the raw limits. Knows nothing of the contract's book.
/// Rule: volumes within 1% of the most count as equal, then nearest the reference, then the
/// lower price.
fn brute(book: &[Placed]) -> (i128, i128, i128, i128) {
    let size = |buy: bool, price: i128| -> i128 {
        book.iter()
            .filter(|o| o.buy == buy && if buy { o.limit >= price } else { o.limit <= price })
            .map(|o| o.amount)
            .sum()
    };
    let all: V<(i128, i128)> = (-50..=50)
        .map(|k| {
            let (d, s) = (size(true, p(k)), size(false, p(k)));
            (k, d.min(s))
        })
        .collect();
    let total = |buy| -> i128 { book.iter().filter(|o| o.buy == buy).map(|o| o.amount).sum() };
    let most = all.iter().map(|x| x.1).max().unwrap();
    if most == 0 {
        return (START, 0, total(true), total(false));
    }
    let band = most / 100;
    let (k, matched) = all
        .into_iter()
        .filter(|x| x.1 >= most - band)
        .min_by_key(|x| (x.0.abs(), x.0))
        .unwrap();
    (p(k), matched, total(true) - matched, total(false) - matched)
}

/// Random books with ties, dust and sizes up to the maximum order, against the brute force
/// price. Maker orders are accepted exactly up to the size of the other side.
#[test]
fn sound_price_and_maker_rule_against_brute_force() {
    fuzz(true);
}

/// The same books without judging the rule: one price, nobody beyond the limit, and claims in
/// random order never find the contract short, on both tokens. Must hold with every patch.
#[test]
fn sound_solvency() {
    fuzz(false);
}

fn fuzz(rule: bool) {
    let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
    let (mut trades, mut dry, mut makers, mut rationed) = (0, 0, 0, 0);
    for _ in 0..400 {
        let w = World::new();
        let who = w.rich(4_000_000_000_000_000_000);
        let mut book: V<Placed> = V::new();
        let sizes = [U, U + 1, 3 * U + 7, 999_999_937, MAX_AMOUNT / 7, MAX_AMOUNT];
        let width = [3, 20, 101][rng.next(3) as usize];
        for _ in 0..rng.next(14) {
            let buy = rng.next(2) == 0;
            let k = rng.next(width) as i128 - width as i128 / 2;
            let amount = sizes[rng.next(6) as usize];
            let limit = p(k) + rng.next(3) as i128 - 1;
            let side = if buy { Side::Buy } else { Side::Sell };
            if w.refusal(&who, side, amount, limit).is_none() {
                let id = 1 + book.len() as u64;
                book.push(Placed { id, buy, amount, limit });
            }
        }
        if book.is_empty() {
            continue;
        }
        w.at(0, ORDER);
        let (price, matched, buy_left, sell_left) = brute(&book);
        let seen = w.c().imbalance(&0);
        assert!(
            !rule
                || (seen.price, seen.matched, seen.buy_left, seen.sell_left)
                    == (price, matched, buy_left, sell_left)
        );
        for _ in 0..rng.next(4) {
            let buy = rng.next(2) == 0;
            let room = if buy { matched + sell_left } else { matched + buy_left };
            let amount = sizes[rng.next(6) as usize];
            let limit = p(rng.next(101) as i128 - 50);
            let side = if buy { Side::Buy } else { Side::Sell };
            let refusal = w.refusal(&who, side, amount, limit);
            assert!(!rule || refusal.is_none() == (amount <= room), "{refusal:?}");
            if refusal.is_none() {
                let id = 1 + book.len() as u64;
                // the contract may hold a late order back from its limit, never beyond it
                let tick = w.c().get_order(&who, &id).tick;
                let held = p(tick as i128 - 50);
                assert!(if buy { held <= limit } else { held >= limit });
                book.push(Placed { id, buy, amount, limit: held });
                makers += 1;
            }
        }
        w.at(0, ORDER + IMBALANCE);
        let r = w.c().clear(&0);
        let (price, matched) = (r.price, r.matched);
        assert!(!rule || (price, matched) == (brute(&book).0, brute(&book).1));
        if matched > 0 {
            trades += 1;
        } else {
            dry += 1;
        }
        let orders = book.len() as i128;
        let (mut bought, mut sold) = (0, 0);
        while !book.is_empty() {
            let o = book.swap_remove(rng.next(book.len() as u64) as usize);
            // a short contract makes this panic in the token
            let got = w.claim(o.id);
            assert!(got.filled <= o.amount && got.base >= 0 && got.quote >= 0);
            if got.filled > 0 {
                assert!(if o.buy { price <= o.limit } else { price >= o.limit });
                if got.filled < o.amount {
                    rationed += 1;
                }
            }
            if o.buy {
                bought += got.filled;
                let paid = mul_ceil(o.amount, o.limit, SCALE) - got.quote;
                assert!(paid <= mul_ceil(got.filled + 1, price, SCALE));
            } else {
                sold += got.filled;
                assert_eq!(got.base, o.amount - got.filled);
                assert!(got.quote >= (got.filled - 1) * price / SCALE);
            }
        }
        let dust = w.bal(&w.id);
        assert_eq!(dust.0, sold - bought);
        assert!((0..=orders).contains(&dust.0), "base dust {dust:?}");
        assert!((0..=4 * orders).contains(&dust.1), "quote dust {dust:?}");
    }
    std::println!("trades {trades} dry {dry} makers {makers} rationed {rationed}");
    // the check is empty if the books never reach these cases
    assert!(trades > 100 && dry > 20 && makers > 50 && rationed > 50);
}

#[test]
fn sound_phase_boundaries_to_the_second() {
    let w = World::new();
    let x = w.trader();
    let a = w.sell(&x, 10 * U, START);
    let b = w.sell(&x, 10 * U, START);
    w.at(0, ORDER - 1);
    w.cancel(a);
    assert_eq!(w.refusal(&x, Side::Sell, U, START), None);
    w.at(0, ORDER);
    assert_eq!(w.cancel_error(b), Some(Error::WrongPhase));
    assert_eq!(w.refusal(&x, Side::Sell, U, START), Some(Error::NoImbalance));
    assert_eq!(w.refusal(&x, Side::Buy, 11 * U + 1, START), Some(Error::AboveImbalance));
    w.at(0, ORDER + IMBALANCE - 1);
    assert_eq!(w.refusal(&x, Side::Buy, 11 * U, START), None);
    assert_eq!(w.c().try_clear(&0), Err(Ok(Error::TooEarly)));
    assert_eq!(w.claim_error(b), Some(Error::TooEarly));
    w.at(0, ORDER + IMBALANCE);
    assert_eq!(w.refusal(&x, Side::Buy, U, START), Some(Error::WrongPhase));
    assert_eq!(w.cancel_error(b), Some(Error::WrongPhase));
    w.at(0, PERIOD - 1);
    assert_eq!(w.refusal(&x, Side::Buy, U, START), Some(Error::WrongPhase));
    w.at(1, 0);
    // ORDER again, but an order of the last round stays closed to cancel
    assert_eq!(w.cancel_error(b), Some(Error::WrongPhase));
    assert_eq!(w.refusal(&x, Side::Buy, U, START), None);
    assert_eq!(w.c().result(&0).matched, 11 * U);
    assert_eq!(w.c().try_clear(&0), Err(Ok(Error::AlreadyCleared)));
    assert_eq!(w.c().try_clear(&1), Err(Ok(Error::TooEarly)));
    assert_eq!(w.c().try_clear(&2), Err(Ok(Error::NoOrders)));
}

/// No gap between IMBALANCE and the next ORDER phase.
#[test]
fn sound_rounds_back_to_back() {
    let w = World::with(ORDER + IMBALANCE, START);
    let x = w.trader();
    let s = w.sell(&x, 10 * U, START);
    let b = w.buy(&x, 10 * U, START);
    w.env.ledger().set_timestamp(T0 + ORDER + IMBALANCE - 1);
    assert_eq!(w.claim_error(s), Some(Error::TooEarly));
    w.env.ledger().set_timestamp(T0 + ORDER + IMBALANCE);
    w.sell(&x, U, START);
    assert_eq!(w.claim(s).filled, 10 * U);
    assert_eq!(w.claim(b).filled, 10 * U);
}

#[test]
fn sound_claim_pays_the_owner_once() {
    let w = World::new();
    let (x, y) = (w.trader(), w.trader());
    let start = (w.bal(&x), w.bal(&y));
    let s = w.sell(&x, 10 * U, START);
    let b = w.buy(&y, 10 * U, START);
    w.at(0, ORDER + IMBALANCE);
    // nobody signs anything: a third party sends the claims
    w.env.mock_auths(&[]);
    w.claim(s);
    w.claim(b);
    for id in [s, b] {
        assert_eq!(w.claim_error(id), Some(Error::NoOrder));
    }
    // an id says nothing without its owner
    assert_eq!(w.c().try_claim(&y, &s), Err(Ok(Error::NoOrder)));
    let cost = 10 * START;
    assert_eq!(w.bal(&x), (start.0 .0 - 10 * U, start.0 .1 + cost));
    assert_eq!(w.bal(&y), (start.1 .0 + 10 * U, start.1 .1 - cost));
    assert_eq!(w.bal(&w.id), (0, 0));
}

/// Nobody clears for 1,000 rounds and every entry is past its time to live.
#[test]
fn sound_claim_long_after_the_entries_were_archived() {
    let w = World::new();
    let x = w.trader();
    let s = w.sell(&x, 10 * U, START);
    let b = w.buy(&x, 4 * U, START);
    w.at(1_000, 0);
    let seq = w.env.ledger().sequence();
    w.env.ledger().set_sequence_number(seq + 4 * TTL_EXTEND);
    assert_eq!(w.claim(s).filled, 4 * U);
    assert_eq!(w.claim(b).filled, 4 * U);
}

/// A frozen owner blocks only their own claim, and it works after the freeze.
#[test]
fn sound_a_frozen_owner_blocks_only_themselves() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0);
    let issuer = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(issuer.clone());
    sac.issuer()
        .set_flag(soroban_sdk::testutils::IssuerFlags::RevocableFlag);
    let base = sac.address();
    let quote = env.register_stellar_asset_contract_v2(issuer).address();
    let id = env.register(Auction, (&base, &quote, PERIOD, ORDER, IMBALANCE, START, 1u32));
    let w = World { env, id, base, quote, owners: RefCell::default() };
    let (x, y) = (w.trader(), w.trader());
    let s = w.sell(&x, 10 * U, START);
    let b = w.buy(&y, 5 * U, START);
    w.at(0, ORDER + IMBALANCE);
    let base = token::StellarAssetClient::new(&w.env, &w.base);
    base.set_authorized(&x, &false);
    assert!(w.c().try_claim(&x, &s).is_err());
    assert_eq!(w.claim(b).filled, 5 * U);
    base.set_authorized(&x, &true);
    let got = w.claim(s);
    assert_eq!((got.filled, got.base, got.quote), (5 * U, 5 * U, 5 * START));
}

/// A large order shown all day and withdrawn in the last second leaves no trace in the price.
#[test]
fn sound_a_cancelled_order_leaves_no_trace() {
    let w = World::new();
    let (x, y, z) = (w.trader(), w.trader(), w.trader());
    w.sell(&x, 100 * U, p(-20));
    w.buy(&y, 100 * U, p(10));
    let before = (w.c().imbalance(&0), w.bal(&z));
    let ids = [w.sell(&z, 1_000_000 * U, p(-30)), w.buy(&z, 5_000_000 * U, p(40))];
    assert_ne!(w.c().imbalance(&0), before.0);
    w.at(0, ORDER - 1);
    for id in ids {
        w.cancel(id);
    }
    assert_eq!((w.c().imbalance(&0), w.bal(&z)), before);
}

/// Controls for findings.rs: the same rounds without the attacker.
#[test]
fn sound_controls_without_the_attacker() {
    // f01
    let w = World::new();
    let (t, m) = (w.trader(), w.trader());
    w.sell(&t, 100_000 * U, p(-20));
    w.at(0, ORDER);
    w.buy(&m, 100_000 * U, p(-5));
    w.at(0, ORDER + IMBALANCE);
    assert_eq!(w.c().clear(&0).price, p(-5));
    // f03: the window reaches a 2% move in round 6
    let w = World::new();
    let t = w.trader();
    w.at(5, 0);
    assert_eq!(w.refusal(&t, Side::Sell, U, p(200)), Some(Error::LimitOutsideWindow));
    w.at(6, 0);
    assert_eq!(w.refusal(&t, Side::Sell, U, p(200)), None);
    // f04
    let w = World::new();
    let (t, late) = (w.trader(), w.trader());
    w.sell(&t, 100_000 * U, p(-10));
    w.at(0, ORDER);
    assert_eq!(w.refusal(&late, Side::Sell, U, p(-50)), Some(Error::NoImbalance));
}

/// Real Wasm. Each case fills more of the 101 ticks or puts more orders on the same ticks.
#[test]
fn sound_clear_cost_is_bounded_by_ticks_not_orders() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/target/wasm/out/auction.wasm"
    );
    let wasm = std::fs::read(path).expect("run sync.sh first");
    let mut seen = V::new();
    for orders in [2u64, 202, 2_020] {
        let mut w = World::new();
        let code = soroban_sdk::Bytes::from_slice(&w.env, &wasm);
        w.id = w.env.register(
            code.to_buffer::<65536>().as_slice(),
            (&w.base, &w.quote, PERIOD, ORDER, IMBALANCE, START, 1u32),
        );
        let x = w.trader();
        for i in 0..orders / 2 {
            w.sell(&x, 10 * U + i as i128, p(i as i128 % 101 - 50));
            w.buy(&x, 10 * U + i as i128, p(i as i128 % 101 - 50));
        }
        let place = w.env.cost_estimate().resources().instructions;
        w.at(0, ORDER + IMBALANCE);
        // The test host charges for every entry it touched before. A fresh host on the same
        // ledger charges only for what clear itself loads, as the network does.
        let env = Env::from_ledger_snapshot(w.env.to_ledger_snapshot());
        let id = Address::from_str(&env, &std::string::ToString::to_string(&w.id.to_string()));
        AuctionClient::new(&env, &id).clear(&0);
        let r = env.cost_estimate().resources();
        std::println!("{orders} orders: last order {place} instructions, clear {r:?}");
        seen.push(r);
    }
    let (few, many) = (&seen[1], &seen[2]);
    assert_eq!(few.write_entries, many.write_entries);
    assert!(many.write_bytes.abs_diff(few.write_bytes) < 64);
    let growth = (many.instructions - few.instructions).abs() as f64 / few.instructions as f64;
    assert!(growth < 0.05, "clear grew by {growth}");
}

/// Ids belong to their owner: nobody can take, block or touch another owner's id, and an open
/// id cannot be written over.
#[test]
fn sound_order_ids_belong_to_their_owner() {
    let w = World::new();
    let (x, y) = (w.trader(), w.trader());
    w.c().order(&y, &Side::Sell, &(5 * U), &START, &7);
    w.c().order(&x, &Side::Sell, &(3 * U), &START, &7);
    let again = w.c().try_order(&x, &Side::Buy, &U, &START, &7);
    assert_eq!(again, Err(Ok(Error::DuplicateOrder)));
    w.c().cancel(&x, &7);
    w.c().order(&x, &Side::Sell, &(4 * U), &START, &7);
    assert_eq!(w.c().get_order(&y, &7).amount, 5 * U);
    assert_eq!(w.c().imbalance(&0).sell_left, 9 * U);
    w.at(0, ORDER + IMBALANCE);
    w.c().clear(&0);
    // still unclaimed, so the id stays taken in the next round
    w.at(1, 0);
    let again = w.c().try_order(&x, &Side::Buy, &U, &START, &7);
    assert_eq!(again, Err(Ok(Error::DuplicateOrder)));
    assert_eq!(w.c().claim(&x, &7).base, 4 * U);
    assert_eq!(w.c().claim(&y, &7).base, 5 * U);
    assert_eq!(w.bal(&w.id), (0, 0));
}
