#!/usr/bin/env bash
# Breaks one money guard at a time in a scratch copy and expects the tests to go
# red, then runs the untouched copy and expects green. Exit 1 if any mutation survives.
# run/mutate.sh S runs only the ones whose name starts with S.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="/opt/homebrew/opt/rustup/bin:/opt/homebrew/bin:$PATH"
export CARGO_TARGET_DIR="$PWD/target/book-scratch" PROPTEST_MAX_SHRINK_ITERS=0
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp -R Cargo.toml Cargo.lock rust-toolchain.toml contracts "$work"/
survived=0

contract() { # auction or mandate
  crate=$1
  src="$work/contracts/$crate/src/lib.rs"
  cp "$src" "$work/orig"
}
check() { (cd "$work" && timeout 900 cargo test --release -p "$crate" 2>&1); }
untouched() {
  cp "$work/orig" "$src"
  if out=$(check); then
    echo "GREEN  untouched $crate"
    grep -E '^test result' <<<"$out" | head -1 | sed 's/^/         /'
  else
    echo "$out" | tail -20
    exit 1
  fi
}
contract auction

only=${1:-}
break_one() { # name, exact source text, replacement
  [[ "$1" == "$only"* ]] || return 0
  cp "$work/orig" "$src"
  FROM="$2" TO="$3" perl -0pi -e 's/\Q$ENV{FROM}\E/$ENV{TO}/' "$src"
  if cmp -s "$src" "$work/orig"; then echo "STALE  $1: source text not found"; exit 1; fi
  if out=$(check); then
    echo "SURVIVED  $1"
    survived=1
  else
    if ! grep -q '^test result: FAILED' <<<"$out"; then
      echo "$out" | tail -20
      echo "BROKEN BUILD  $1"
      exit 1
    fi
    echo "RED    $1"
    grep -E '^    test::' <<<"$out" | sed 's/^ */         /'
    grep -E '^test result' <<<"$out" | head -1 | sed 's/^/         /'
  fi
}

break_one "M1 a buy locks the rounded up cost of its limit" \
  'mul_ceil(order.amount, order.limit_price, SCALE),' \
  'order.amount * order.limit_price / SCALE,'
break_one "M2 a marginal buyer pays on the rounded up share" \
  'order.locked - mul_ceil(high, result.price, SCALE)' \
  'order.locked - mul_ceil(low, result.price, SCALE)'
break_one "M3 a marginal seller gives the rounded up share" \
  'base: order.amount - high,' \
  'base: order.amount - low,'
break_one "M4 a seller is paid on the rounded down share" \
  'quote: low * result.price / SCALE,' \
  'quote: high * result.price / SCALE,'
break_one "M5 an order is claimed once" \
  'env.storage().persistent().remove(&Key::Order(who, id));
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        let payout' \
  'let payout'
break_one "M6 only the owner cancels" \
  'order.owner.require_auth();' \
  ''
break_one "M7 no cancel after the ORDER phase" \
  'order.round != round || phase_of(&env, &cfg, round) != Phase::Order' \
  'order.round != round'
break_one "M8 no clear before the IMBALANCE phase ends" \
  'if env.ledger().timestamp() < clear_at(&cfg, round) {' \
  'if env.ledger().timestamp() < cfg.genesis {'
break_one "M9 no claim, so no clearing, before the IMBALANCE phase ends" \
  'if env.ledger().timestamp() < clear_at(&cfg, order.round) {' \
  'if env.ledger().timestamp() < cfg.genesis {'
break_one "M10 a round is cleared once" \
  'if load_result(&env, round).is_some() {
            return Err(Error::AlreadyCleared);
        }' \
  ''
break_one "M11 a maker order is at most the other side" \
  'if amount > other {' \
  'if amount > MAX_AMOUNT {'
break_one "M12 a limit is never snapped to a worse price" \
  'Side::Buy => ticks.rfind(|t| price_at(reference, tick_bps, *t) <= limit),' \
  'Side::Buy => ticks.find(|t| price_at(reference, tick_bps, *t) >= limit),'
break_one "M13 better limits fill first" \
  'margin(&buy, (0..TICKS).rev(), c.matched)' \
  'margin(&buy, 0..TICKS, c.matched)'
break_one "M14 the previous round is cleared before a new one is priced" \
  'settle(env, &mut state, previous);' \
  'let _ = previous;'
break_one "M15 a trade resets the tick" \
  'state.dry_from = round + 1;' \
  ''
break_one "M16 a maker buy ranks behind resting buyers" \
  'Side::Buy => tick.min(cutoff.buy_ceiling),' \
  'Side::Buy => tick,'
break_one "M17 a maker sell ranks behind resting sellers" \
  'Side::Sell => tick.max(cutoff.sell_floor),' \
  'Side::Sell => tick,'
break_one "M18 near equal volumes count as equal" \
  'most - most / VOLUME_BAND' \
  'most'
break_one "M19 a dust trade does not move the reference" \
  'if result.matched >= MIN_REFERENCE_VOLUME {' \
  'if result.matched > 0 {'
break_one "M20 an open order cannot be written over" \
  'return Err(Error::DuplicateOrder);' \
  ''
break_one "M21 a tiny resting order does not shut makers out" \
  'let sell_tick = sell_tick.filter(|_| firm_sell * 10 >= imbalance.buy_left);' \
  ''

# sealed orders
break_one "S1 a seal needs the ORDER phase" \
  'phase_of(&env, &cfg, round) != Phase::Order
        {' \
  'false
        {'
break_one "S2 no seal without a REVEAL phase to open it in" \
  'if cfg.reveal_secs == 0' \
  'if false'
break_one "S3 a seal opens only for the order it hides" \
  'if env.crypto().sha256(&content.to_xdr(&env)).to_bytes() != sealed.hash {' \
  'if false {'
break_one "S4 the bond must cover the revealed size" \
  'if sealed.bond < bond_for(&book, amount) {' \
  'if false {'
break_one "S5 a seal needs the bond of the smallest order" \
  'if bond < bond_for(&book, MIN_AMOUNT) {' \
  'if false {'
break_one "S6 a late reveal is refused" \
  'sealed.round != round || phase_of(&env, &cfg, round) != Phase::Reveal' \
  'sealed.round != round'
break_one "S7 a seal opens once" \
  '            .remove(&Key::Sealed(who.clone(), id));' \
  '            .has(&Key::Sealed(who.clone(), id));'
break_one "S8 nobody can answer a reveal with a new order" \
  'if phase == Phase::Clear || phase == Phase::Reveal {' \
  'if phase == Phase::Clear {'
break_one "S9 an open order cannot take the id of a sealed one" \
  '|| store.has(&Key::Sealed(who.clone(), id))' \
  ''
break_one "S10 the bond is the whole width of the window" \
  'let width_bps = 2 * HALF as i128' \
  'let width_bps = HALF as i128'
break_one "S11 the bond comes back at the reveal" \
  'pay(&env, &cfg.quote, &who, sealed.bond);' \
  ''
break_one "S12 the bond is taken when the order is sealed" \
  'lock(&env, &cfg.quote, &who, bond);' \
  ''
break_one "S13 a REVEAL phase too short to use is refused" \
  '|| (1..MIN_REVEAL_SECS).contains(&reveal_secs)' \
  ''

untouched

contract mandate
break_one "A1 nobody signs but the agent" \
  'env.custom_account().delegate_auth(&mandate.agent);' \
  ''
break_one "A2 the agent only sells" \
  'if side != SELL {' \
  'if side > SELL {'
break_one "A3 no order under the lowest price" \
  'if limit < mandate.terms.min_price {' \
  'if limit < 0 {'
break_one "A4 no more than the cap in a round" \
  'amount > mandate.terms.sell_cap - used.sold' \
  'amount > mandate.terms.sell_cap'
break_one "A5 no more bonds at risk than their cap" \
  'bond > mandate.terms.bond_cap - used.bonded' \
  'bond > mandate.terms.bond_cap'
break_one "A6 the caps are counted from call to call" \
  'env.storage().instance().set(&Key::Used, &used);' \
  ''
break_one "A7 the caps come back with the next round" \
  '.filter(|used: &Used| used.round == round)' \
  ''
break_one "A8 the transfer goes to the auction only" \
  'if to != mandate.auction || moved != amount {' \
  'if moved != amount {'
break_one "A9 the outer call is the auction, not a token" \
  'Some(Context::Contract(call)) if call.contract == mandate.auction => call,' \
  'Some(Context::Contract(call)) => call,'
break_one "A10 the transfer is what the order locks" \
  'if to != mandate.auction || moved != amount {' \
  'if to != mandate.auction {'
break_one "A11 only the known calls of the auction" \
  '} else if is(env, &call, "cancel") {' \
  '} else if !is(env, &call, "") {'
break_one "A12 the call inside is a transfer" \
  '|| !is(env, &inner, "transfer")' \
  ''
break_one "A13 a sealed order is checked when it opens" \
  '            args(env, &call)?;
        Some((
            &mandate.base,
            sale(mandate, &mut used, side, amount, limit)?,
        ))' \
  '            args(env, &call)?;
        let _ = (side, limit);
        Some((&mandate.base, amount))'
break_one "A14 only the owner sets the terms" \
  'mandate.owner.require_auth();' \
  ''
break_one "A15 only the owner withdraws" \
  'load(&env).owner.require_auth();' \
  ''
break_one "A16 a sale is above zero" \
  'if amount <= 0 || amount > mandate.terms.sell_cap' \
  'if amount > mandate.terms.sell_cap'
break_one "A17 the transfer is of the token the order locks" \
  'if inner.contract != *asset || ' \
  'if '
untouched
exit $survived
