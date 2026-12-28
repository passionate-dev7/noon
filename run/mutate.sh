#!/usr/bin/env bash
# Breaks one money guard at a time in a scratch copy and expects the tests to go
# red, then runs the untouched copy and expects green. Exit 1 if any mutation survives.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="/opt/homebrew/opt/rustup/bin:/opt/homebrew/bin:$PATH"
export CARGO_TARGET_DIR="$PWD/target/book-scratch" PROPTEST_MAX_SHRINK_ITERS=0
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp -R Cargo.toml Cargo.lock rust-toolchain.toml contracts "$work"/
src="$work/contracts/auction/src/lib.rs"
cp "$src" "$work/orig"
survived=0

check() { (cd "$work" && timeout 900 cargo test --release -p auction 2>&1); }

break_one() { # name, exact source text, replacement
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
  'mul_ceil(amount, limit_price, SCALE)),' \
  'amount * limit_price / SCALE),'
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
  'settle(&env, &mut state, previous);' \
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

cp "$work/orig" "$src"
if out=$(check); then
  echo "GREEN  untouched source"
  grep -E '^test result' <<<"$out" | head -1 | sed 's/^/         /'
else
  echo "$out" | tail -20
  exit 1
fi
exit $survived
