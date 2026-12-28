#!/bin/sh
# Copies the contract under audit into this crate, unchanged, and builds its
# Wasm for the cost test. Run before "cargo test" to audit the current code.
# SRC=../versions/<name>.rs ./sync.sh tests an earlier version, where the findings are red.
# PATCH=../fixes/<name>.patch ./sync.sh applies one proposed fix to the copy.
set -eu
cd "$(dirname "$0")"
SRC="${SRC:-../../contracts/auction/src/lib.rs}"
cp "$SRC" src/lib.rs
shasum -a 256 "$SRC"
# Versions before sealed orders have no reveal_secs in the constructor. The audit runs
# without a REVEAL phase, so the newer ones get 0 there.
if grep -q reveal_secs src/lib.rs; then reveal='0u64, '; else reveal=''; fi
cat >src/test/settings.rs <<EOF
// written by sync.sh
macro_rules! settings {
    (\$base:expr, \$quote:expr, \$period:expr, \$start:expr) => {
        (\$base, \$quote, \$period, ORDER, ${reveal}IMBALANCE, \$start, 1u32)
    };
}
EOF
if [ -n "${PATCH:-}" ]; then patch -s src/lib.rs "$PATCH"; echo "applied $PATCH"; fi
CARGO_TARGET_DIR="$PWD/target/wasm" stellar contract build --locked \
  --manifest-path ../../contracts/auction/Cargo.toml --out-dir target/wasm/out >/dev/null 2>&1
shasum -a 256 target/wasm/out/auction.wasm
