//! Sealed orders: hidden until the REVEAL phase, and never free to walk away from.
extern crate std;

use super::*;

const REVEAL: u64 = 30;
/// Start of the IMBALANCE phase, and the first second a round can clear.
const MAKERS: u64 = ORDER + REVEAL;
const DONE: u64 = MAKERS + IMBALANCE;

#[derive(Clone)]
struct Hidden {
    round: u64,
    side: Side,
    amount: i128,
    limit: i128,
    salt: BytesN<32>,
}

impl World {
    fn hidden(&self, round: u64, side: Side, amount: i128, limit: i128) -> Hidden {
        Hidden {
            round,
            side,
            amount,
            limit,
            salt: BytesN::from_array(&self.env, &[7; 32]),
        }
    }

    fn hash(&self, who: &Address, h: &Hidden) -> BytesN<32> {
        let content = (
            self.id.clone(),
            who.clone(),
            h.round,
            h.side,
            h.amount,
            h.limit,
            h.salt.clone(),
        );
        let xdr = content.to_xdr(&self.env);
        self.env.crypto().sha256(&xdr).to_bytes()
    }

    fn seal(&self, who: &Address, h: &Hidden, bond: i128) -> u64 {
        let id = self.id();
        self.c().seal(who, &h.round, &self.hash(who, h), &bond, &id);
        id
    }

    fn open(&self, who: &Address, id: u64, h: &Hidden) -> Result<u64, Error> {
        match self
            .c()
            .try_reveal(who, &id, &h.side, &h.amount, &h.limit, &h.salt)
        {
            Ok(done) => Ok(done.unwrap()),
            Err(refused) => Err(refused.unwrap()),
        }
    }
}

/// 1% of the size at the reference: the window is 100 ticks of 1 bp.
fn bond(amount: i128) -> i128 {
    mul_ceil(amount, START, SCALE * 100)
}

#[test]
fn a_sealed_order_trades_like_an_open_one() {
    let w = World::with_reveal(REVEAL);
    let (treasurer, importer, a, b) = (w.trader(), w.trader(), w.trader(), w.trader());
    let sale = w.hidden(0, Side::Sell, 100_000 * U, p(-20));
    let before = (w.bal(&w.base, &treasurer), w.bal(&w.quote, &treasurer));
    let t = w.seal(&treasurer, &sale, bond(100_000 * U));
    let i = w.buy(&importer, 30_000 * U, p(10));

    // until the cutoff the book shows no seller, and no euro has moved
    assert_eq!(w.c().imbalance(&0).sell_left, 0);
    assert_eq!(w.c().imbalance(&0).buy_left, 30_000 * U);
    assert_eq!(w.bal(&w.base, &treasurer), before.0);
    let sealed = w.c().get_sealed(&treasurer, &t);
    assert_eq!((sealed.round, sealed.bond), (0, 1_170 * U));

    w.at(0, ORDER);
    assert_eq!(w.open(&treasurer, t, &sale), Ok(t));
    assert_eq!(w.bal(&w.quote, &treasurer), before.1);
    assert_eq!(w.c().imbalance(&0).sell_left, 70_000 * U);

    w.at(0, MAKERS);
    let ma = w.buy(&a, 70_000 * U, p(-10));
    let mb = w.buy(&b, 40_000 * U, p(-5));
    w.at(0, DONE);
    // the same figures as the worked example without sealing
    let r = w.c().clear(&0);
    assert_eq!((r.price, r.matched), (11_688_300, 100_000 * U));
    assert_eq!(w.c().claim(&treasurer, &t).quote, 116_883 * U);
    assert_eq!(w.c().claim(&importer, &i).filled, 30_000 * U);
    assert_eq!(w.c().claim(&a, &ma).filled, 30_000 * U);
    assert_eq!(w.c().claim(&b, &mb).filled, 40_000 * U);
    assert_eq!(w.bal(&w.base, &w.id) + w.bal(&w.quote, &w.id), 0);
}

#[test]
fn walking_away_costs_the_bond_for_good() {
    let w = World::with_reveal(REVEAL);
    let (walker, seller, buyer) = (w.trader(), w.trader(), w.trader());
    let hidden = w.hidden(0, Side::Buy, 5_000 * U, p(0));
    let held = w.bal(&w.quote, &walker);
    let id = w.seal(&walker, &hidden, bond(5_000 * U));
    let s = w.sell(&seller, 1_000 * U, p(0));
    let b = w.buy(&buyer, 1_000 * U, p(0));

    w.at(0, MAKERS);
    assert_eq!(w.open(&walker, id, &hidden), Err(Error::WrongPhase));
    w.at(0, DONE);
    assert_eq!(w.c().clear(&0).matched, 1_000 * U);
    w.c().claim(&seller, &s);
    w.c().claim(&buyer, &b);
    // no function pays it out, in this round, in the next one, or much later
    for (round, secs) in [(0, DONE), (1, 0), (1, ORDER), (50, ORDER)] {
        w.at(round, secs);
        assert_eq!(w.open(&walker, id, &hidden), Err(Error::WrongPhase));
        assert_eq!(w.c().try_claim(&walker, &id), Err(Ok(Error::NoOrder)));
        assert_eq!(w.c().try_cancel(&walker, &id), Err(Ok(Error::NoOrder)));
    }
    assert_eq!(held - w.bal(&w.quote, &walker), bond(5_000 * U));
    assert_eq!(w.bal(&w.quote, &w.id), bond(5_000 * U));
    assert_eq!(w.bal(&w.base, &w.id), 0);
}

/// Whatever the window's tick, the bond is worth at least the distance between its two
/// ends, so revealing beats walking away at every price the round can clear at.
#[test]
fn the_bond_covers_every_price_in_the_window() {
    for (round, tick) in [(0, 1), (3, 2), (6, 4), (9, 8), (12, 16)] {
        let w = World::with_reveal(REVEAL);
        let x = w.trader();
        for amount in [U, 7 * U + 3, 100_000 * U] {
            w.at(round, 0);
            let m = w.c().market();
            assert_eq!(m.tick_bps, tick);
            let need = mul_ceil(amount * START, 100 * tick as i128, SCALE * 10_000);
            assert!(need * SCALE >= amount * (m.max_price - m.min_price));
            let hidden = w.hidden(round, Side::Sell, amount, START);
            let enough = w.seal(&x, &hidden, need);
            let id = w.id();
            let short = w
                .c()
                .try_seal(&x, &round, &w.hash(&x, &hidden), &(need - 1), &id);
            w.at(round, ORDER);
            if amount == U {
                // too little even for the smallest order
                assert_eq!(short, Err(Ok(Error::BondTooSmall)));
            } else {
                assert_eq!(short, Ok(Ok(())));
                assert_eq!(w.open(&x, id, &hidden), Err(Error::BondTooSmall));
            }
            assert_eq!(w.open(&x, enough, &hidden), Ok(enough));
        }
    }
}

/// A phase no ledger may land in would keep every bond.
#[test]
fn a_reveal_phase_too_short_to_use_is_refused() {
    let works = |reveal: u64| {
        std::panic::catch_unwind(|| {
            World::with_reveal(reveal);
        })
        .is_ok()
    };
    assert!(works(0) && works(MIN_REVEAL_SECS));
    assert!(!works(1) && !works(MIN_REVEAL_SECS - 1));
    // the phases still have to fit the period
    assert!(works(PERIOD - ORDER - IMBALANCE) && !works(PERIOD - ORDER - IMBALANCE + 1));
}

/// Sealing does not close F-05: a match away from the reference is not final, so a
/// seller matched below it can buy from themself as a maker and keep the bond too.
/// A buyer who bids at the reference is safe from it.
#[test]
fn measured_a_revealed_sale_below_the_reference_can_still_be_bought_back() {
    for (bid, buyer_gets) in [(-10, 0), (0, 100_000 * U)] {
        let w = World::with_reveal(REVEAL);
        let (seller, buyer) = (w.trader(), w.trader());
        let sale = w.hidden(0, Side::Sell, 100_000 * U, p(-20));
        let s = w.seal(&seller, &sale, bond(100_000 * U));
        let b = w.buy(&buyer, 100_000 * U, p(bid));
        w.at(0, ORDER);
        assert_eq!(w.open(&seller, s, &sale), Ok(s));
        w.at(0, MAKERS);
        w.buy(&seller, 100_000 * U, p(0));
        w.at(0, DONE);
        w.c().clear(&0);
        assert_eq!(w.c().claim(&buyer, &b).filled, buyer_gets);
    }
}

#[test]
fn each_phase_takes_only_its_own_calls() {
    let w = World::with_reveal(REVEAL);
    let (x, y) = (w.trader(), w.trader());
    let hidden = w.hidden(0, Side::Sell, 10 * U, p(0));
    let hash = w.hash(&x, &hidden);
    let seal = |round: u64| w.c().try_seal(&x, &round, &hash, &U, &500);
    assert_eq!(seal(1), Err(Ok(Error::WrongPhase)));
    let resting = w.buy(&y, 10 * U, p(0));
    w.at(0, ORDER - 1);
    let (first, last) = (w.seal(&x, &hidden, U), w.seal(&x, &hidden, U));
    assert_eq!(w.open(&x, first, &hidden), Err(Error::WrongPhase));

    w.at(0, ORDER);
    assert_eq!(w.c().market().phase, Phase::Reveal);
    assert_eq!(seal(0), Err(Ok(Error::WrongPhase)));
    // nobody can answer a reveal before the makers' phase, or take an order back
    w.refuse(&y, Side::Buy, U, p(0), Error::WrongPhase);
    assert_eq!(w.c().try_cancel(&y, &resting), Err(Ok(Error::WrongPhase)));
    assert_eq!(w.open(&x, first, &hidden), Ok(first));
    assert_eq!(w.open(&x, first, &hidden), Err(Error::NoOrder));
    assert_eq!(w.c().try_cancel(&x, &first), Err(Ok(Error::WrongPhase)));
    w.at(0, MAKERS - 1);
    assert_eq!(w.open(&x, last, &hidden), Ok(last));

    w.at(0, MAKERS);
    assert_eq!(w.c().market().phase, Phase::Imbalance);
    assert_eq!(seal(0), Err(Ok(Error::WrongPhase)));
    w.at(0, DONE - 1);
    assert_eq!(w.c().try_clear(&0), Err(Ok(Error::TooEarly)));
    w.at(0, DONE);
    assert_eq!(w.c().market().phase, Phase::Clear);
    assert_eq!(seal(0), Err(Ok(Error::WrongPhase)));
    let m = w.c().market();
    assert_eq!(
        (m.order_ends_at, m.reveal_ends_at, m.imbalance_ends_at),
        (T0 + ORDER, T0 + MAKERS, T0 + DONE)
    );
    w.c().clear(&0);
}

#[test]
fn only_the_sealed_order_itself_opens_the_seal() {
    let w = World::with_reveal(REVEAL);
    let (x, copycat) = (w.trader(), w.trader());
    let hidden = w.hidden(0, Side::Sell, 10 * U, p(0));
    let id = w.seal(&x, &hidden, U);
    // the same hash under another name
    w.c().seal(&copycat, &0, &w.hash(&x, &hidden), &U, &id);
    w.at(0, ORDER);
    let changed = [
        Hidden {
            side: Side::Buy,
            ..hidden.clone()
        },
        Hidden {
            amount: 10 * U + 1,
            ..hidden.clone()
        },
        Hidden {
            limit: p(0) + 1,
            ..hidden.clone()
        },
        Hidden {
            salt: BytesN::from_array(&w.env, &[8; 32]),
            ..hidden.clone()
        },
    ];
    for other in &changed {
        assert_eq!(w.open(&x, id, other), Err(Error::WrongReveal));
    }
    assert_eq!(w.open(&copycat, id, &hidden), Err(Error::WrongReveal));

    w.env.mock_auths(&[]);
    assert!(w
        .c()
        .try_reveal(
            &x,
            &id,
            &hidden.side,
            &hidden.amount,
            &hidden.limit,
            &hidden.salt
        )
        .is_err());
    assert!(w
        .c()
        .try_seal(&x, &0, &w.hash(&x, &hidden), &U, &501)
        .is_err());
    w.env.mock_all_auths();
    assert_eq!(w.open(&x, id, &hidden), Ok(id));
}

/// Were the round left out of the hash, a seal could be opened in a round it was not
/// made for. The order's own round is part of what is hashed and of what is stored.
#[test]
fn a_seal_for_another_round_does_not_open() {
    let w = World::with_reveal(REVEAL);
    let x = w.trader();
    let next = w.hidden(1, Side::Sell, 10 * U, p(0));
    let id = w.id();
    w.c().seal(&x, &0, &w.hash(&x, &next), &U, &id);
    w.at(0, ORDER);
    assert_eq!(w.open(&x, id, &next), Err(Error::WrongReveal));
    w.at(1, ORDER);
    assert_eq!(w.open(&x, id, &next), Err(Error::WrongPhase));
}

#[test]
fn sealed_and_open_orders_share_their_ids() {
    let w = World::with_reveal(REVEAL);
    let x = w.trader();
    let hidden = w.hidden(0, Side::Sell, 10 * U, p(0));
    let hash = w.hash(&x, &hidden);
    let order = |id: u64| w.c().try_order(&x, &Side::Sell, &U, &p(0), &id);
    let seal = |id: u64| w.c().try_seal(&x, &0, &hash, &U, &id);
    assert_eq!(order(1), Ok(Ok(1)));
    assert_eq!(seal(1), Err(Ok(Error::DuplicateOrder)));
    assert_eq!(seal(2), Ok(Ok(())));
    assert_eq!(seal(2), Err(Ok(Error::DuplicateOrder)));
    assert_eq!(order(2), Err(Ok(Error::DuplicateOrder)));
    w.at(0, ORDER);
    assert_eq!(w.open(&x, 2, &hidden), Ok(2));
    assert_eq!(w.c().get_order(&x, &1).amount, U);
    assert_eq!(w.c().get_order(&x, &2).amount, 10 * U);
}

/// A bond is refused where it could never come back.
#[test]
fn an_auction_without_a_reveal_phase_takes_no_seals() {
    let w = World::new();
    let x = w.trader();
    let hidden = w.hidden(0, Side::Sell, 10 * U, p(0));
    let refused = w.c().try_seal(&x, &0, &w.hash(&x, &hidden), &U, &1);
    assert_eq!(refused, Err(Ok(Error::WrongPhase)));
}

/// The contract cannot check a hidden order, so an order that cannot be placed at the
/// reveal costs its bond too.
#[test]
fn an_order_that_cannot_open_costs_its_bond() {
    let w = World::with_reveal(REVEAL);
    let x = w.trader();
    let held = w.bal(&w.base, &x);
    let cases = [
        (
            w.hidden(0, Side::Sell, 10 * U, p(50) + 1),
            Error::LimitOutsideWindow,
        ),
        (
            w.hidden(0, Side::Buy, 10 * U, p(-50) - 1),
            Error::LimitOutsideWindow,
        ),
        (w.hidden(0, Side::Sell, U - 1, p(0)), Error::BadAmount),
        (w.hidden(0, Side::Sell, 10 * U, 0), Error::BadLimit),
    ];
    let ids: std::vec::Vec<u64> = cases.iter().map(|(h, _)| w.seal(&x, h, U)).collect();
    let broke = w.hidden(0, Side::Sell, held + 1, p(0));
    let id = w.seal(&x, &broke, bond(held + 1));
    w.at(0, ORDER);
    for ((hidden, error), id) in cases.iter().zip(ids) {
        assert_eq!(w.open(&x, id, hidden), Err(*error));
    }
    let failed = w.c().try_reveal(
        &x,
        &id,
        &broke.side,
        &broke.amount,
        &broke.limit,
        &broke.salt,
    );
    assert!(failed.is_err());
    assert_eq!(w.bal(&w.quote, &w.id), 4 * U + bond(held + 1));
    assert_eq!(w.c().imbalance(&0).sell_left, 0);
}

#[test]
fn a_seal_opens_a_round_like_an_order_does() {
    let w = World::with_reveal(REVEAL);
    let x = w.trader();
    w.buy(&x, 1_000 * U, p(30));
    w.sell(&x, 1_000 * U, p(30));
    w.at(1, 0);
    let hidden = w.hidden(1, Side::Sell, U, p(30));
    let id = w.seal(&x, &hidden, U);
    // the round before it is cleared, so the window the seal was made for is final
    assert_eq!(w.c().result(&0).price, p(30));
    assert_eq!(w.c().market().reference, p(30));
    w.at(1, ORDER);
    assert_eq!(w.open(&x, id, &hidden), Ok(id));
    // a round of nothing but an unopened seal clears without a trade
    w.at(2, 0);
    w.seal(&x, &w.hidden(2, Side::Sell, U, p(30)), U);
    w.at(2, DONE);
    assert_eq!(w.c().clear(&2).matched, 0);
    assert_eq!(w.c().market().reference, p(30));
}

/// The hash was made by web/test/seal.test.ts with the JavaScript SDK. If either side
/// encodes the order differently, traders lose their bonds.
#[test]
fn the_browser_and_the_contract_agree_on_the_hash() {
    let mut w = World::with_reveal(REVEAL);
    let fixed = |s: &str| Address::from_str(&w.env, s);
    let (id, who) = (
        fixed("CCFNQJDBQTSSIG6CQKMDYZMVETIG5GFWJELFGMRNCGVQDER3JPNZ4HWK"),
        fixed("CDXTBOOWB3KLYPQUZRA3CABMKMOKQLHDEQDXRPAHDNQ2WFYA3ZWFRRJW"),
    );
    let args = (
        &w.base, &w.quote, PERIOD, ORDER, REVEAL, IMBALANCE, START, 1u32,
    );
    w.env.register_at(&id, Auction, args);
    w.id = id;
    for asset in [&w.base, &w.quote] {
        token::StellarAssetClient::new(&w.env, asset).mint(&who, &(200_000 * U));
    }
    let hash = BytesN::from_array(&w.env, &hex(include_str!("seal.hash").trim()));
    w.c().seal(&who, &0, &hash, &bond(100_000 * U), &1);
    w.at(0, ORDER);
    let sale = w.hidden(0, Side::Sell, 100_000 * U, 11_676_600);
    assert_eq!(w.open(&who, 1, &sale), Ok(1));
}

fn hex(s: &str) -> [u8; 32] {
    core::array::from_fn(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap())
}
