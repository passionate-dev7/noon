#!/usr/bin/env bash
# Noon on Stellar testnet, end to end, from fresh friendbot accounts.
#
#   run/demo.sh          build, deploy your own auction, run one full round with a sealed
#                        order, print every hash and the clearing price
#   run/demo.sh size     sell 100,000 TESTEUR, sealed until the cutoff, at the live mainnet
#                        rate, record it as size_run
#   run/demo.sh deploy   issue TESTEUR, deploy the daily and short-round auctions,
#                            run one round and write deployments/testnet.json
#
# Needs stellar CLI 30, Node 22, jq, curl, openssl and timeout; size also `npm ci` in web/. No key of ours is needed for the first form.
# Keys are written only under .stellar/ (gitignored). Testnet only; mainnet is only read.
#
# TESTEUR is our own test euro, not Circle's EURC. USDC is Circle's testnet USDC.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="/opt/homebrew/opt/rustup/bin:/opt/homebrew/bin:$PATH"

NET=testnet
HORIZON=https://horizon-testnet.stellar.org
USDC_ISSUER=GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5
OUT=deployments/testnet.json
WASM=target/wasm32v1-none/release/auction.wasm
U=10000000
# seconds: period, ORDER, REVEAL, IMBALANCE
SHORT="180 75 45 50"
OWN="3600 110 60 75"

MODE=${1:-play}
case $MODE in play | size | deploy) ;; *) echo "usage: $0 [size|deploy]" >&2; exit 2 ;; esac
[ "$MODE" = deploy ] || [ -f "$OUT" ] || { echo "$OUT is missing" >&2; exit 1; }
[ "$MODE" != deploy ] || [ $((($(date +%s) % 86400 + 43200) % 86400)) -lt 72000 ] || { echo "too close to noon UTC, deploy after 12:00" >&2; exit 1; }

CFG="$PWD/.stellar/$MODE-$(date +%s)"
mkdir -p "$CFG"
chmod 700 .stellar "$CFG"
printf '[settings]\ndotenv_parent_resolution = false\n' >"$CFG/config.toml"
LOG="$CFG/last.log"
STEPS="$CFG/steps.jsonl"
: >"$STEPS"

halt() { echo "noon: $*" >&2; [ -s "$LOG" ] && tail -20 "$LOG" >&2; exit 1; }
S() { timeout 180 stellar --config-dir "$CFG" "$@"; }
# The public RPC turns calls away when it is full, before anything is sent. Ask again then, and only then.
invoke() { # contract invoke arguments
  local try
  for try in 1 2 3 4 5 6; do
    S contract invoke --network $NET "$@" 2>"$LOG" && return 0
    grep -qE 'retry later|TRY_AGAIN_LATER|TryAgainLater' "$LOG" || return 1
    sleep $((try * 2))
  done
  return 1
}
addr() { S keys address "$1" 2>/dev/null; }
signed() { grep -oE 'Signing transaction: [0-9a-f]{64}' "$LOG" | tail -1 | awk '{print $NF}'; }
step() { # label, hash
  [ -n "$2" ] || halt "no transaction hash for: $1"
  jq -nc --arg s "$1" --arg h "$2" '{step:$s, hash:$h}' >>"$STEPS"
  printf '  %-52s %s\n' "$1" "$2"
}
account() { S keys generate "$1" --network $NET --fund >"$LOG" 2>&1 || halt "friendbot $1"; }
classic() { # source, tx new subcommand and args ; sets HASH
  local src=$1
  shift
  S tx new "$@" --source "$src" --network $NET >"$LOG" 2>&1 || halt "tx $*"
  HASH=$(signed)
}
send() { # source, contract, fn args... ; sets RESULT and HASH
  local src=$1 id=$2
  shift 2
  RESULT=$(invoke --id "$id" --source "$src" --send=yes -- "$@") || halt "invoke $*"
  HASH=$(signed)
}
view() { # contract, fn args...
  local id=$1
  shift
  invoke --id "$id" --source deployer --send=no -- "$@" || halt "view $*"
}
rejected() { # label, contract error code, source, contract, fn args...
  local label=$1 code=$2 src=$3 id=$4
  shift 4
  if invoke --id "$id" --source "$src" --send=yes -- "$@" >"$CFG/accepted"; then
    halt "$label: expected a refusal"
  fi
  grep -q "Error(Contract, #$code)" "$LOG" || halt "$label: wrong error"
  jq -nc --arg s "$label" --arg e "Error(Contract, #$code)" '{step:$s, refused:$e}' >>"$STEPS"
  printf '  %-52s refused, Error(Contract, #%s)\n' "$label" "$code"
}
match() { [ "$1" = "$2" ] || halt "$3: got $1, want $2"; }
balance() { view "$1" balance --id "$2" | tr -d '"'; }
deploy_auction() { # base sac, quote sac, "period order reveal imbalance", start price ; sets ID and HASH
  local period order reveal imbalance
  read -r period order reveal imbalance <<<"$3"
  ID=$(S contract deploy --wasm "$WASM" --source deployer --network $NET -- \
    --base "$1" --quote "$2" --period_secs "$period" --order_secs "$order" \
    --reveal_secs "$reveal" --imbalance_secs "$imbalance" --start_price "$4" --tick_bps 1 2>"$LOG") || halt "deploy auction"
  HASH=$(signed)
}
trader() { # name, whole TESTEUR to buy, whole USDC to buy, spare accounts to merge in for XLM
  account "$1"
  local i
  for ((i = 0; i < ${4:-0}; i++)); do
    account "$1_$i"
    classic "$1_$i" account-merge --account "$(addr "$1")"
  done
  if [ "$2" -gt 0 ]; then
    classic "$1" change-trust --line "TESTEUR:$ISSUER"
    classic "$1" path-payment-strict-receive --send-asset native --send-max $(($2 * U)) \
      --destination "$(addr "$1")" --dest-asset "TESTEUR:$ISSUER" --dest-amount $(($2 * U))
    step "$1 buys $2 TESTEUR with XLM on the DEX" "$HASH"
  else
    classic "$1" change-trust --line "TESTEUR:$ISSUER"
  fi
  classic "$1" change-trust --line "USDC:$USDC_ISSUER"
  if [ "$3" -gt 0 ]; then
    classic "$1" path-payment-strict-receive --send-asset native --send-max $(($3 * 2 * U)) \
      --destination "$(addr "$1")" --dest-asset "USDC:$USDC_ISSUER" --dest-amount $(($3 * U))
    step "$1 buys $3 USDC with XLM on the DEX" "$HASH"
  fi
}
wait_phase() { # contract, phase (3 reveal, then 1 imbalance, then 2 clear)
  local i phase
  for i in $(seq 1 60); do
    phase=$(view "$1" market | jq -r .phase)
    [ "$phase" = "$2" ] && return 0
    sleep 5
  done
  halt "phase $2 never came"
}
price() { echo $((REF + REF * ($1) / 10000)); }
claim() { # name, order id, want filled (whole), want base gained, want quote gained
  local who base quote got_base got_quote
  who=$(addr "$1")
  base=$(balance "$BASE" "$who")
  quote=$(balance "$QUOTE" "$who")
  send deployer "$A" claim --who "$who" --id "$2"
  step "claim $1: filled $3, gets $4 TESTEUR and $5 USDC units" "$HASH"
  match "$(echo "$RESULT" | jq -r .filled)" $(($3 * U)) "$1 filled"
  got_base=$(($(balance "$BASE" "$who") - base))
  got_quote=$(($(balance "$QUOTE" "$who") - quote))
  match "$got_base" "$4" "$1 TESTEUR received"
  match "$got_quote" "$5" "$1 USDC received"
  jq -nc --arg n "$1" --arg w "$who" --arg f "$(($3 * U))" --arg b "$got_base" --arg q "$got_quote" --arg h "$HASH" \
    '{name:$n, address:$w, filled:$f, testeur:$b, usdc:$q, claim_tx:$h}' >>"$CFG/fills.jsonl"
}
cost() { echo $(($1 * PRICE)); } # USDC units for whole TESTEUR at the one price
refund() { echo $(($1 * $(price "$2") - $(cost "$3"))); } # amount, limit ticks, filled
ceil() { echo $((($1 + U - 1) / U)); }
order() { # name, side (0 buy, 1 sell), whole TESTEUR, price ticks from the reference
  # --id is the trader's own number for the order; each places one per auction here
  send "$1" "$A" order --who "$(addr "$1")" --side "$2" --amount $(($3 * U)) --limit_price "$(price "$4")" --id 1
}
# A sealed order: its hash and bond go on chain now, the order itself at the reveal.
salt() { cat "$CFG/$1.salt"; }
bond() { echo $((($1 * REF + 99) / 100)); } # USDC units: 1% of whole TESTEUR at the reference, rounded up
sealed() { # name, side, whole TESTEUR, price ticks ; prints the seal's hash
  [ -f "$CFG/$1.salt" ] || openssl rand -hex 32 >"$CFG/$1.salt"
  node run/seal.mjs "$A" "$(addr "$1")" 0 "$2" $(($3 * U)) "$(price "$4")" "$(salt "$1")" || halt "seal hash $1"
}
reveal() { # name, side, whole TESTEUR, price ticks
  send "$1" "$A" reveal --who "$(addr "$1")" --id 1 --side "$2" --amount $(($3 * U)) \
    --limit_price "$(price "$4")" --salt "$(salt "$1")"
}
run_record() { # auction, price
  jq -n --arg id "$1" --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg price "$2" --slurpfile steps "$STEPS" \
    '{auction:$id, run_at:$at, clearing_price:$price, steps:$steps}'
}
EURC_ISSUER=GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2
MAIN=https://horizon.stellar.org
RATE_URL="$MAIN/paths/strict-send?source_asset_type=credit_alphanum4&source_asset_code=EURC&source_asset_issuer=$EURC_ISSUER&source_amount=100&destination_assets=USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN"
# mainnet, read only: USDC for 100 EURC, rounded to 0.0001 USDC per euro
mainnet_rate() {
  local rate
  rate=$(curl -sS -m 30 "$RATE_URL" | jq -r '[._embedded.records[].destination_amount | tonumber] | max | (. * 100 | round) * 1000')
  [ "$rate" -gt 5000000 ] && [ "$rate" -lt 20000000 ] || halt "implausible rate $rate"
  echo "$rate"
}

for tool in jq node openssl curl timeout stellar; do command -v "$tool" >/dev/null || halt "$tool is needed"; done
echo "== build"
timeout 900 stellar contract build >"$LOG" 2>&1 || halt "build"
WASM_HASH=$(shasum -a 256 $WASM | cut -d' ' -f1)
echo "  auction.wasm sha256 $WASM_HASH"
account deployer
QUOTE=$(S contract id asset --asset "USDC:$USDC_ISSUER" --network $NET 2>"$LOG")

if [ "$MODE" = size ]; then
  BASE=$(jq -r .base.sac "$OUT")
  ISSUER=$(jq -r .base.issuer "$OUT")
  MAKERS="maker_a maker_b maker_c"
  # test USDC is scarce on the testnet DEX: whatever these accounts hold goes back, also after a failure
  sell_back() {
    local name who held
    for name in seller $MAKERS; do
      who=$(addr "$name") && held=$(balance "$QUOTE" "$who" 2>/dev/null) && [ "$held" -gt 0 ] || continue
      classic "$name" path-payment-strict-send --send-asset "USDC:$USDC_ISSUER" --send-amount "$held" \
        --destination "$who" --dest-asset native --dest-min 1
      step "$name sells leftover USDC back for XLM" "$HASH"
    done
  }
  trap sell_back EXIT

  echo "== accounts: friendbot gives 10,000 XLM, so spare accounts are merged in"
  RATE=$(mainnet_rate)
  usdc() { echo $(($1 * RATE / U * 101 / 100)); } # a little more than the bid locks
  trader seller 100000 "$((RATE * 102 / U * 10))" 1 # the USDC is for the 1% bond
  trader maker_a 0 "$(usdc 30000)" 2
  trader maker_b 0 "$(usdc 40000)" 3
  trader maker_c 0 "$(usdc 45000)" 3

  echo "== mainnet: what selling 100,000 EURC costs right now (read only)"
  node run/depth.mjs 100000 | tee "$CFG/depth.txt"
  DEPTH=$(sed -n "s|^raw responses: $PWD/||p" "$CFG/depth.txt")
  [ -f "$DEPTH" ] || halt "no depth report"
  # the reference of that reading, USDC per euro with 7 decimals, is the start price
  REF=$(jq -r '(.probeOut | tonumber) / 100 | floor' "$DEPTH")
  [ "$REF" -gt 5000000 ] && [ "$REF" -lt 20000000 ] || halt "implausible reference $REF"

  echo "== auction at the mainnet reference $REF: ORDER 60s, REVEAL 60s, IMBALANCE 90s"
  deploy_auction "$BASE" "$QUOTE" "3600 60 60 90" "$REF"
  A=$ID DEPLOY_TX=$HASH
  step "deploy auction $A" "$HASH"
  send seller "$A" seal --who "$(addr seller)" --round 0 --hash "$(sealed seller 1 100000 -20)" --bond "$(bond 100000)" --id 1
  step "seller seals an order, bond $(bond 100000) USDC units" "$HASH"
  match "$(view "$A" imbalance --round 0 | jq -r .sell_left)" 0 "size the public can see before the cutoff"

  echo "== REVEAL: the order opens once nobody can send a new one"
  wait_phase "$A" 3
  reveal seller 1 100000 -20
  step "seller reveals: sells 100000, limit $(price -20)" "$HASH"
  match "$(view "$A" imbalance --round 0 | jq -r .sell_left)" $((100000 * U)) "size the makers see"

  echo "== makers compete for the 100000"
  wait_phase "$A" 1
  order maker_a 0 30000 -5
  step "maker_a buys up to 30000, limit $(price -5)" "$HASH"
  order maker_b 0 40000 -10
  step "maker_b buys up to 40000, limit $(price -10)" "$HASH"
  order maker_c 0 45000 -15
  step "maker_c buys up to 45000, limit $(price -15)" "$HASH"

  wait_phase "$A" 2
  send deployer "$A" clear --round 0
  step "clear round 0 (anyone may call)" "$HASH"
  PRICE=$(price -15)
  match "$(echo "$RESULT" | jq -r .price)" "$PRICE" "clearing price"
  match "$(echo "$RESULT" | jq -r .matched)" $((100000 * U)) "matched"
  echo "  one price for everyone: $PRICE, 100000 matched"

  echo "== claims"
  claim seller 1 100000 0 "$(cost 100000)"
  claim maker_a 1 30000 $((30000 * U)) "$(refund 30000 -5 30000)"
  claim maker_b 1 40000 $((40000 * U)) "$(refund 40000 -10 40000)"
  claim maker_c 1 30000 $((30000 * U)) "$(refund 45000 -15 30000)"
  match "$(balance "$BASE" "$A")" 0 "TESTEUR left in the auction"
  match "$(balance "$QUOTE" "$A")" 0 "USDC left in the auction"

  echo "== leftover test USDC back to XLM"
  sell_back
  trap - EXIT

  echo "== ledger numbers"
  while read -r line; do
    tx=$(curl -sSf -m 30 --retry 5 --retry-all-errors "$HORIZON/transactions/$(echo "$line" | jq -r .hash)") || halt "horizon"
    echo "$line" | jq -c --argjson l "$(echo "$tx" | jq .ledger)" '. + {ledger:$l}'
  done <"$STEPS" >"$CFG/ledgers.jsonl"
  cp "$CFG/ledgers.jsonl" "$STEPS"
  RUN=$(run_record "$A" "$PRICE")
  jq --argjson run "$RUN" --arg tx "$DEPLOY_TX" --arg ref "$REF" --arg file "$DEPTH" \
    --slurpfile depth "$DEPTH" --slurpfile fills "$CFG/fills.jsonl" \
    '.size_run = ($run + {deploy_tx:$tx, sold:"1000000000000",
      reference:{start_price:$ref, depth_file:$file, mainnet_ledgers:[$depth[0].fromLedger, $depth[0].toLedger],
                 read_at:$depth[0].readAt, mainnet_usdc:$depth[0].best.out, mainnet_loss:$depth[0].best.loss},
      fills:$fills})' "$OUT" >"$CFG/out.json"
  cp "$CFG/out.json" "$OUT"
  echo "== PASS, recorded as size_run in $OUT"
  exit 0
fi

if [ "$MODE" = deploy ]; then
  echo "== today's mainnet rate (read only) sets the first reference price"
  LEDGER=$(curl -sS -m 30 "$MAIN/" | jq -r .history_latest_ledger)
  START=$(mainnet_rate)
  echo "  start_price $START at ledger $LEDGER"

  echo "== TESTEUR, our own test euro, sold for XLM on the testnet DEX"
  account issuer
  ISSUER=$(addr issuer)
  BASE=$(S contract asset deploy --asset "TESTEUR:$ISSUER" --source issuer --network $NET 2>"$LOG") || halt "asset deploy"
  step "deploy the TESTEUR asset contract" "$(signed)"
  classic issuer manage-sell-offer --selling "TESTEUR:$ISSUER" --buying native \
    --amount $((1000000000 * U)) --price 1:10
  step "issuer offers TESTEUR at 0.1 XLM" "$HASH"

  echo "== auctions"
  # the daily price is set at 12:00 UTC: ORDER lasts until 90 minutes before that
  DAILY="86400 $(((43200 - $(date +%s) % 86400 + 86400) % 86400 - 5400)) 1800 3600"
  deploy_auction "$BASE" "$QUOTE" "$DAILY" "$START"
  DAILY_ID=$ID DAILY_TX=$HASH
  step "deploy the daily auction" "$HASH"
  deploy_auction "$BASE" "$QUOTE" "$SHORT" "$START"
  SHORT_ID=$ID SHORT_TX=$HASH
  step "deploy the short-round auction" "$HASH"
  instance() { # id, deploy tx, "period order reveal imbalance"
    local period order reveal imbalance
    read -r period order reveal imbalance <<<"$3"
    jq -nc --arg id "$1" --arg tx "$2" --argjson p "$period" --argjson o "$order" --argjson r "$reveal" --argjson i "$imbalance" \
      --arg s "$START" '{id:$id, deploy_tx:$tx, period_secs:$p, order_secs:$o, reveal_secs:$r, imbalance_secs:$i, start_price:$s, tick_bps:1}'
  }
  mkdir -p deployments
  jq -n --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg wasm "$WASM_HASH" --arg base "$BASE" \
    --arg issuer "$ISSUER" --arg quote "$QUOTE" --arg qi "$USDC_ISSUER" --arg url "$RATE_URL" --argjson ledger "$LEDGER" \
    --argjson daily "$(instance "$DAILY_ID" "$DAILY_TX" "$DAILY")" \
    --argjson short "$(instance "$SHORT_ID" "$SHORT_TX" "$SHORT")" \
    --slurpfile steps "$STEPS" \
    '{network:"testnet", passphrase:"Test SDF Network ; September 2015",
      rpc:"https://soroban-testnet.stellar.org", horizon:"https://horizon-testnet.stellar.org",
      deployed_at:$at, wasm_hash:$wasm,
      base:{code:"TESTEUR", issuer:$issuer, sac:$base, test_asset:true,
            note:"our own test euro, not Circle EURC", offer_xlm_per_unit:"0.1"},
      quote:{code:"USDC", issuer:$qi, sac:$quote},
      daily:$daily, short:$short,
      start_price_source:{request:$url, ledger:$ledger, network:"mainnet, read only"},
      steps:$steps}' >"$OUT"
  : >"$STEPS"
else
  BASE=$(jq -r .base.sac "$OUT")
  ISSUER=$(jq -r .base.issuer "$OUT")
  START=$(jq -r .short.start_price "$OUT")
fi

echo "== accounts (friendbot), trustlines, coins"
trader treasurer 1000 12 # the USDC is for the 1% bond
trader walker 0 2
trader importer 0 400
trader holdout 50 0
trader maker_a 0 800
trader maker_b 0 500

echo "== your own auction: ORDER 110s, REVEAL 60s, IMBALANCE 75s"
deploy_auction "$BASE" "$QUOTE" "$OWN" "$START"
A=$ID
step "deploy auction $A" "$HASH"
REF=$START

prepare() { # name, fn args... ; writes a signed transaction, simulated against the book as it is now
  local who=$1
  shift
  S contract invoke --id "$A" --source "$who" --network $NET --build-only -- "$@" 2>"$LOG" |
    S tx simulate --source-account "$who" --network $NET 2>"$LOG" |
    S tx sign --sign-with-key "$who" --network $NET >"$CFG/$who.xdr" 2>"$LOG" || halt "prepare $who"
}
submit() { # name ; sends the prepared transaction, sets HASH
  local out
  out=$(S tx send --network $NET <"$CFG/$1.xdr" 2>"$LOG") || halt "send $1"
  [ "$(echo "$out" | jq -r .status)" = SUCCESS ] || halt "$1: prepared order did not land"
  HASH=$(S tx hash --network $NET <"$CFG/$1.xdr" 2>"$LOG")
}

echo "== ORDER phase: a sealed and an open order prepared before either is sent, both must land"
prepare treasurer seal --who "$(addr treasurer)" --round 0 --hash "$(sealed treasurer 1 1000 -20)" --bond "$(bond 1000)" --id 1
prepare importer order --who "$(addr importer)" --side 0 --amount $((300 * U)) --limit_price "$(price 10)" --id 1
submit treasurer
step "treasurer seals an order, bond $(bond 1000) USDC units" "$HASH"
submit importer
step "importer buys 300, limit $(price 10)" "$HASH"
T=1 I=1 H=1 MA=1 MB=1
order holdout 1 50 20
step "holdout sells 50, limit $(price 20)" "$HASH"
send walker "$A" seal --who "$(addr walker)" --round 0 --hash "$(sealed walker 0 100 0)" --bond "$(bond 100)" --id 1
step "walker seals an order, bond $(bond 100) USDC units" "$HASH"
rejected "an id used twice by one trader" 12 holdout "$A" \
  order --who "$(addr holdout)" --side 1 --amount $U --limit_price "$(price 0)" --id 1
rejected "a limit no price in the window can meet" 4 holdout "$A" \
  order --who "$(addr holdout)" --side 1 --amount $U --limit_price "$(price 51)" --id 2
rejected "clear before the imbalance phase has ended" 8 deployer "$A" clear --round 0
match "$(view "$A" imbalance --round 0 | jq -r .sell_left)" $((50 * U)) "sell size the public can see"
echo "  the public book shows 50 for sale, the treasurer's 1000 are not in it"

echo "== REVEAL phase: sealed orders open, no new order can answer them"
wait_phase "$A" 3
rejected "a new order after the cutoff" 5 holdout "$A" \
  order --who "$(addr holdout)" --side 1 --amount $U --limit_price "$(price 0)" --id 2
rejected "a reveal with another size" 14 treasurer "$A" reveal --who "$(addr treasurer)" --id 1 --side 1 \
  --amount $((999 * U)) --limit_price "$(price -20)" --salt "$(salt treasurer)"
reveal treasurer 1 1000 -20
step "treasurer reveals: sells 1000, limit $(price -20)" "$HASH"
view "$A" imbalance --round 0 | jq -c '{price, matched, buy_left, sell_left}'
match "$(view "$A" imbalance --round 0 | jq -r .sell_left)" $((750 * U)) "unfilled sell size"

echo "== IMBALANCE phase: makers compete to buy the unfilled 750"
wait_phase "$A" 1
rejected "a reveal after the reveal phase" 5 walker "$A" reveal --who "$(addr walker)" --id 1 --side 0 \
  --amount $((100 * U)) --limit_price "$(price 0)" --salt "$(salt walker)"
rejected "a maker above the whole other side" 7 maker_a "$A" \
  order --who "$(addr maker_a)" --side 0 --amount $((1051 * U)) --limit_price "$(price 0)" --id 1
order maker_a 0 700 -10
step "maker_a buys up to 700, limit $(price -10)" "$HASH"
order maker_b 0 400 -5
step "maker_b buys up to 400, limit $(price -5)" "$HASH"

echo "== CLEAR"
wait_phase "$A" 2
rejected "a late order" 5 holdout "$A" \
  order --who "$(addr holdout)" --side 1 --amount $U --limit_price "$(price 0)" --id 3
send deployer "$A" clear --round 0
step "clear round 0 (anyone may call)" "$HASH"
PRICE=$(price -10)
match "$(echo "$RESULT" | jq -r .price)" "$PRICE" "clearing price"
match "$(echo "$RESULT" | jq -r .matched)" $((1000 * U)) "matched"
echo "  one price for everyone: $PRICE (USDC per TESTEUR, 7 decimals), 1000 matched"
rejected "a second clear" 9 deployer "$A" clear --round 0

echo "== claims, sent by a third party, paid to the owners"
claim treasurer "$T" 1000 0 "$(cost 1000)"
claim importer "$I" 300 $((300 * U)) "$(refund 300 10 300)"
claim holdout "$H" 0 $((50 * U)) 0
claim maker_b "$MB" 400 $((400 * U)) "$(refund 400 -5 400)"
claim maker_a "$MA" 300 $((300 * U)) "$(refund 700 -10 300)"
match "$(balance "$BASE" "$A")" 0 "TESTEUR left in the auction"
match "$(balance "$QUOTE" "$A")" "$(bond 100)" "USDC left in the auction"
echo "  the auction keeps $(bond 100) USDC units, the bond of the walker who never revealed, and nothing else"

RUN=$(run_record "$A" "$PRICE")
echo "$RUN" >"$CFG/run.json"

if [ "$MODE" = deploy ]; then
  jq --argjson run "$RUN" '.demo_run = $run' "$OUT" >"$CFG/out.json"
  cp "$CFG/out.json" "$OUT"
  echo "== one round on the shared short auction, so it shows a last price"
  : >"$STEPS"
  A=$SHORT_ID
  for _ in $(seq 1 60); do
    M=$(view "$A" market)
    [ "$(echo "$M" | jq -r .phase)" = 0 ] && [ $(($(echo "$M" | jq -r .order_ends_at) - $(date +%s))) -gt 45 ] && break
    sleep 5
  done
  ROUND=$(echo "$M" | jq -r .round)
  ENDS=$(echo "$M" | jq -r .imbalance_ends_at)
  REF=$(echo "$M" | jq -r .reference)
  # 1000 or more matched is what moves the reference and sets last_price
  order maker_a 1 300 0
  step "short auction: sell 300, limit $(price 0)" "$HASH"
  order maker_b 1 400 0
  step "short auction: sell 400, limit $(price 0)" "$HASH"
  order importer 1 300 0
  step "short auction: sell 300, limit $(price 0)" "$HASH"
  order treasurer 0 1000 0
  step "short auction: buy 1000, limit $(price 0)" "$HASH"
  sleep $((ENDS - $(date +%s) + 8))
  # anyone may trade and clear here, so claim (which clears if nobody has) and read the result
  for name in maker_a maker_b importer treasurer; do
    send deployer "$A" claim --who "$(addr "$name")" --id 1
    step "short auction: claim for $name" "$HASH"
  done
  RESULT=$(view "$A" result --round "$ROUND")
  [ "$(echo "$RESULT" | jq -r .matched)" -gt 0 ] || halt "no trade on the short auction"
  SHORT_RUN=$(run_record "$A" "$(echo "$RESULT" | jq -r .price)")
  jq --argjson short "$SHORT_RUN" '.short_run = $short' "$OUT" >"$CFG/out.json"
  cp "$CFG/out.json" "$OUT"
  echo "== wrote $OUT"
fi
echo "== PASS. Check any hash at https://stellar.expert/explorer/testnet/tx/<hash>"
