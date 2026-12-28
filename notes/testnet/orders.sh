#!/bin/bash
# Testnet only, with accounts and test assets made here.
#   1  two traders prepare an order at the same time, then both send it. Do both land?
#   2  a buyer without a trustline for the base token is filled. Is the claim lost?
# Usage: notes/testnet/orders.sh WASM [noid]    noid: order() has no id argument (commit 3905452)
# Keys go to the gitignored notes/testnet/.stellar folder.
set -euo pipefail
WASM=$1
OLD=${2:-}
HERE="$(cd "$(dirname "$0")" && pwd)"
DIR="$HERE/.stellar"
mkdir -p "$DIR" && chmod 700 "$DIR"
N=(--network testnet)
s() { perl -e 'alarm shift; exec @ARGV or die' 120 stellar --config-dir "$DIR" "$@"; }
q() { s "$@" 2>"$DIR/last.log" || { tail -5 "$DIR/last.log" >&2; exit 1; }; }
for k in issuer ann ben cid; do
  s keys address $k >/dev/null 2>&1 || s keys generate $k "${N[@]}" --fund >/dev/null 2>&1
done
I=$(q keys address issuer)
BASE_A="E$((RANDOM % 900 + 100)):$I"
QUOTE_A="D$((RANDOM % 900 + 100)):$I"
for who in ann ben cid; do
  q tx new change-trust --source $who "${N[@]}" --line "$QUOTE_A" >/dev/null
  [ $who = cid ] || q tx new change-trust --source $who "${N[@]}" --line "$BASE_A" >/dev/null
  q tx new payment --source issuer "${N[@]}" --destination "$(q keys address $who)" --asset "$QUOTE_A" --amount 10000000000 >/dev/null
  [ $who = cid ] || q tx new payment --source issuer "${N[@]}" --destination "$(q keys address $who)" --asset "$BASE_A" --amount 10000000000 >/dev/null
done
BASE=$(q contract asset deploy --source issuer "${N[@]}" --asset "$BASE_A")
QUOTE=$(q contract asset deploy --source issuer "${N[@]}" --asset "$QUOTE_A")
A=$(q contract deploy --source issuer "${N[@]}" --wasm "$WASM" -- --base "$BASE" --quote "$QUOTE" \
  --period_secs 3600 --order_secs 150 --reveal_secs 0 --imbalance_secs 10 --start_price 11700000 --tick_bps 1)
echo "auction $A wasm $(shasum -a 256 "$WASM" | cut -c1-16)"
order_args() { # who side amount id
  echo "order --who $(q keys address "$1") --side $2 --amount $3 --limit_price 11700000 $([ -n "$OLD" ] || echo "--id $4")"
}
prepare() { # who side amount id file
  q contract invoke --source "$1" "${N[@]}" --id "$A" --build-only -- $(order_args "$1" "$2" "$3" "$4") >"$DIR/build"
  q tx simulate --source "$1" "${N[@]}" <"$DIR/build" >"$DIR/sim"
  q tx sign --sign-with-key "$1" "${N[@]}" <"$DIR/sim" >"$DIR/$5"
}
send() { # file label
  echo "$2 hash $(q tx hash "${N[@]}" <"$DIR/$1")"
  if s tx send "${N[@]}" <"$DIR/$1" >"$DIR/$1.out" 2>&1; then echo "$2: landed"; else
    echo "$2: FAILED $(grep -oiE 'trapped|resource_?limit_?exceeded|Error\([^)]*\)|TxBadSeq|tx_[a-z_]+' "$DIR/$1.out" | sort -u | tr '\n' ' ')"; fi
}
echo "== 1 two orders prepared at the same time"
prepare ann 1 1000000000 1 ann.tx
prepare ben 0 400000000 1 ben.tx
send ann.tx "ann sells 100"
send ben.tx "ben buys 40"
echo "book: $(q contract invoke --source issuer "${N[@]}" --id "$A" --send=no -- imbalance --round 0)"
[ -z "$OLD" ] || exit 0

echo "== 2 a filled buyer without a trustline for the base token"
CID=$(q keys address cid)
q contract invoke --source cid "${N[@]}" --id "$A" --send=yes -- $(order_args cid 0 600000000 1) >/dev/null
until [ "$(q contract invoke --source issuer "${N[@]}" --id "$A" --send=no -- market | jq -r .phase)" = 2 ]; do sleep 5; done
q contract invoke --source issuer "${N[@]}" --id "$A" --send=yes -- clear --round 0
claim() { s contract invoke --source issuer "${N[@]}" --id "$A" --send=yes -- claim --who "$1" --id 1 2>&1 | grep -oE 'trustline entry is missing[^"]*|Error\(Contract, #[0-9]+\)|\{"base.*|\{"filled.*' | sort -u | head -2; }
echo "claim without a trustline: $(claim "$CID")"
echo "ann: $(claim "$(q keys address ann)")"
echo "ben: $(claim "$(q keys address ben)")"
q tx new change-trust --source cid "${N[@]}" --line "$BASE_A" >/dev/null
echo "claim after adding it: $(claim "$CID")"
echo "claim again: $(claim "$CID")"
echo "left in the auction: base $(q contract invoke --source issuer "${N[@]}" --id "$BASE" --send=no -- balance --id "$A") quote $(q contract invoke --source issuer "${N[@]}" --id "$QUOTE" --send=no -- balance --id "$A")"
