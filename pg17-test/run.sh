#!/usr/bin/env bash
set -uo pipefail
cd "$(dirname "$0")/.."

MAJOR=${EXPECT_MAJOR:-17}
TARGET=20261227063000_credit_tx_related_account_set_null.sql
STUB_LIMITS="080_add_subscription_limit_overrides.sql
109_copilot_qa_cache.sql
236_copilot_unmet_requests.sql
244_support_tickets.sql
20261006033422_internal_definer_functions_service_role_only.sql
20261014075037_admin_account_last_active.sql
20261213130416_admin_account_activation.sql"

BIN=${PGBIN:?PGBIN is not set}
TMP_ROOT=${RUNNER_TEMP:-/tmp}
if command -v cygpath > /dev/null; then
  export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'
  BIN=$(cygpath -u "$BIN")
  WORK=$(cygpath -m "$(mktemp -d "$(cygpath -u "$TMP_ROOT")/pg17-referral.XXXXXX")")
  icacls "$WORK" /grant "$USERNAME:(OI)(CI)F" > /dev/null
else
  WORK=$(mktemp -d "$TMP_ROOT/pg17-referral.XXXXXX")
fi
unset PGDATA PGROOT PGUSER PGPASSWORD PGDATABASE PGSERVICE PGOPTIONS
export LC_ALL=C PGHOST=127.0.0.1 PGPORT=${TEST_PORT:-54329} PGCLIENTENCODING=UTF8 PGCONNECT_TIMEOUT=10

failed=0
passed=0
check() {
  local name=$1 want=$2 got=$3
  if [ "$want" = "$got" ]; then
    passed=$((passed + 1))
    echo "PASS  $name"
  else
    failed=$((failed + 1))
    echo "FAIL  $name"
    echo "        expected: $want"
    echo "        got:      $got"
  fi
}

join() { grep -vE '^$' | tr '\n' '|' | sed 's/|$//'; }
run_psql() {
  local user=$1 db=$2
  shift 2
  "$BIN/psql" -X -Atq -v VERBOSITY=sqlstate -U "$user" -d "$db" "$@" 2>&1 | tr -d '\r'
  return "${PIPESTATUS[0]}"
}
admin() { run_psql supabase_admin "$@"; }
q() { local db=$1 sql=$2; run_psql postgres "$db" -c "$sql"; }
app() { local db=$1 sql=$2; run_psql postgres "$db" -c 'SET ROLE service_role' -c "$sql"; }
clone() { admin template1 -c "CREATE DATABASE $1 TEMPLATE $2 OWNER postgres"; }
delete_ws() { app "$1" "WITH d AS (DELETE FROM public.accounts WHERE id = t.a($2) RETURNING 1) SELECT 'deleted ' || count(*) FROM d"; }
wallet() { q "$1" "SELECT t.w($2)"; }

rows_hash() {
  q "$1" "SELECT md5(string_agg(x.xmin::text || x.ctid::text || x::text, '' ORDER BY x.ctid)) FROM credit_transactions x"
  q "$1" "SELECT md5(string_agg(x.xmin::text || x.ctid::text || x::text, '' ORDER BY x.ctid)) FROM credit_wallets x"
  q "$1" "SELECT md5(string_agg(x.xmin::text || x.ctid::text || x::text, '' ORDER BY x.ctid)) FROM accounts x"
}

race() {
  local db=$1 pay=$2
  cat > "$WORK/pay.sql" <<SQL
BEGIN;
$pay
COMMIT;
SELECT 'payout committed';
SQL
  cat > "$WORK/del.sql" <<'SQL'
SELECT FROM t.wait_for('the payout', $$SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND objid = 42 AND granted)$$);
SET ROLE service_role;
WITH d AS (DELETE FROM public.accounts WHERE id = t.a(2) RETURNING 1) SELECT 'deleted ' || count(*) FROM d;
SQL
  PGAPPNAME=pay run_psql postgres "$db" -v ON_ERROR_STOP=1 -f "$WORK/pay.sql" > "$WORK/pay.out" &
  local pay_pid=$!
  PGAPPNAME=del run_psql postgres "$db" -v ON_ERROR_STOP=1 -f "$WORK/del.sql" > "$WORK/del.out" &
  wait "$pay_pid" "$!"
  WAITED=$(grep -c 'delete is waiting on the payout' "$WORK/pay.out")
  PAY=$(grep -oE 'payout committed|ERROR: .*' "$WORK/pay.out" | join)
  DEL=$(grep -oE 'deleted [0-9]+|ERROR: .*' "$WORK/del.out" | join)
}
SIGNAL="SELECT FROM (SELECT pg_advisory_lock(42)) s;
SELECT FROM t.wait_for('the delete to block', \$\$SELECT EXISTS (SELECT 1 FROM t.waits WHERE waiter = 'del' AND blocker = 'pay')\$\$);
SELECT 'delete is waiting on the payout';"
PAYOUT="SET LOCAL ROLE service_role;
SELECT FROM promote_pending_referral_tx(t.a(1), 200, t.a(2));
RESET ROLE;"
HOLD="SELECT FROM credit_wallets WHERE account_id = t.a(1) FOR UPDATE;"

main() {
  local version errors unexpected before after out state

  "$BIN/initdb" -D "$WORK/data" -U supabase_admin -A trust -E UTF8 --locale=C > "$WORK/initdb.log" 2>&1 ||
    { echo "initdb failed"; tail -5 "$WORK/initdb.log"; return 1; }
  "$BIN/pg_ctl" -D "$WORK/data" -l "$WORK/server.log" -w -t 60 \
    -o "-p $PGPORT -c listen_addresses=127.0.0.1 -c unix_socket_directories= -c fsync=off -c log_min_messages=fatal -c log_min_error_statement=panic" \
    start > "$WORK/start.log" 2>&1 || { echo "server did not start"; tail -5 "$WORK/server.log"; return 1; }
  trap '"$BIN/pg_ctl" -D "$WORK/data" -m immediate stop > "$WORK/stop.log" 2>&1' EXIT

  version=$(admin template1 -c 'SHOW server_version')
  echo "PostgreSQL $version"
  check "server major version" "$MAJOR" "${version%%.*}"

  echo; echo "== Load the schema as a non-superuser =="
  out=$(admin template1 -v ON_ERROR_STOP=1 -f pg17-test/stubs.sql) || { echo "stand-ins failed: $out"; return 1; }
  check "migrations run as a non-superuser" "false" "$(q base 'SELECT rolsuper::text FROM pg_roles WHERE rolname = current_user')"
  { ls supabase/migrations | grep -E '^[0-9]{3}_'; ls supabase/migrations | grep -E '^[0-9]{14}_' | grep -vx "$TARGET"; } |
    grep '\.sql$' | sed "s#.*#\\\\i 'supabase/migrations/&'#" > "$WORK/all.sql"
  echo "migration files before this one: $(wc -l < "$WORK/all.sql" | tr -d ' ')"
  run_psql postgres base -f "$WORK/all.sql" > "$WORK/load.log"
  errors=$(grep -oE '[0-9A-Za-z_]+\.sql:[0-9]+: (ERROR|FATAL): +[0-9A-Z]{5}' "$WORK/load.log" | sed -E 's/:[0-9]+: [A-Z]+: +/ /' | sort -u)
  echo "files with a failing statement on the stand-ins (code only):"
  echo "$errors" | awk 'NF { c[$1] = c[$1] " " $2 } END { for (f in c) print "        " f ":" c[f] }' | sort
  unexpected=$(echo "$errors" | awk 'NF { print $1 }' | sort -u | grep -vxF "$STUB_LIMITS" | join)
  check "no other migration fails" "" "$unexpected"
  out=$(admin base -v ON_ERROR_STOP=1 -f pg17-test/seed.sql) || { echo "seed failed: $out"; return 1; }
  check "referrer starts with two pending rewards" "pending=400 spendable=0 paid=0 voided=0" "$(wallet base 1)"

  echo; echo "== Without the migration =="
  clone old base
  check "deleting the referred workspace is refused" "ERROR:  23503" "$(delete_ws old 2)"
  check "deleting the referrer is refused once a bonus names it" "ERROR:  23503" "$(delete_ws old 1)"

  echo; echo "== Apply the migration =="
  before=$(rows_hash base)
  check "applies in one transaction" "" "$(run_psql postgres base -1 -v ON_ERROR_STOP=1 -f "supabase/migrations/$TARGET")"
  check "applies a second time" "" "$(run_psql postgres base -1 -v ON_ERROR_STOP=1 -f "supabase/migrations/$TARGET" | grep -v NOTICE)"
  after=$(rows_hash base)
  check "existing ledger, wallet and account rows untouched" "$before" "$after"
  check "both keys as intended" \
    "credit_transactions_related_account_id_fkey a true true true|credit_transactions_related_account_set_null_fkey n false false true" \
    "$(q base "SELECT conname || ' ' || confdeltype::text || ' ' || condeferrable || ' ' || condeferred || ' ' || convalidated FROM pg_constraint WHERE conrelid = 'credit_transactions'::regclass AND confrelid = 'accounts'::regclass AND conname LIKE '%related%' ORDER BY 1" | join)"
  check "delete trigger enabled" "O" \
    "$(q base "SELECT tgenabled FROM pg_trigger WHERE tgname = 'void_pending_referral_before_account_delete' AND tgrelid = 'accounts'::regclass")"
  check "trigger function closed to signed-in and anonymous users" "definer=true anon=false authenticated=false" \
    "$(q base "SELECT format('definer=%s anon=%s authenticated=%s', prosecdef::text, has_function_privilege('anon', oid, 'execute')::text, has_function_privilege('authenticated', oid, 'execute')::text) FROM pg_proc WHERE proname = 'void_pending_referral_of_deleted_account'")"
  check "a ledger row naming a missing workspace is refused at once" "ERROR:  23503" \
    "$(q base "INSERT INTO credit_transactions (account_id, type, bucket, amount, balance_after, related_account_id) VALUES (t.a(1), 'referral_signup', 'referral', 1, 1, t.a(999))")"

  echo; echo "== Delete either side =="
  clone referee base
  check "referred workspace deletes" "deleted 1" "$(delete_ws referee 2)"
  check "its pending 200 is cancelled once, the other kept" "pending=200 spendable=0 paid=0 voided=1" "$(wallet referee 1)"
  check "no ledger row still names it" "0" "$(q referee "SELECT count(*) FROM credit_transactions WHERE related_account_id = t.a(2)")"
  clone referrer base
  check "referrer deletes" "deleted 1" "$(delete_ws referrer 1)"
  check "referred workspace keeps its bonus" "pending=0 spendable=200 paid=200 voided=0" "$(wallet referrer 2)"
  clone paid base
  app paid "SELECT FROM promote_pending_referral_tx(t.a(1), 200, t.a(2))" > /dev/null
  check "delete after a finished payout" "deleted 1" "$(delete_ws paid 2)"
  check "the paid 200 is kept" "pending=200 spendable=200 paid=200 voided=0" "$(wallet paid 1)"

  echo; echo "== Payout written but not committed, then delete =="
  clone written base
  race written "$PAYOUT $SIGNAL"
  check "PostgreSQL shows the delete waiting on the payout" "1 payout committed" "$WAITED $PAY"
  check "the delete then succeeds" "deleted 1" "$DEL"
  check "200 paid, nothing cancelled" "pending=200 spendable=200 paid=200 voided=0" "$(wallet written 1)"

  for pause in 0 2; do
    echo; echo "== Payout halfway (wallet held, ledger row not written), ${pause}s pause, then delete =="
    clone "half$pause" base
    race "half$pause" "$HOLD $SIGNAL SELECT FROM pg_sleep($pause); $PAYOUT"
    state=$(wallet "half$pause" 1)
    check "PostgreSQL shows the delete waiting on the payout" 1 "$WAITED"
    case "$PAY / $DEL" in
      "payout committed / ERROR:  40P01")
        echo "      PostgreSQL refused the delete"
        check "200 paid, nothing cancelled" "pending=200 spendable=200 paid=200 voided=0" "$state"
        check "retrying the delete works" "deleted 1" "$(delete_ws "half$pause" 2)"
        check "balances unchanged by the retry" "$state" "$(wallet "half$pause" 1)"
        ;;
      "ERROR:  40P01 / deleted 1")
        echo "      PostgreSQL refused the payout"
        check "nothing paid, 200 cancelled once" "pending=200 spendable=0 paid=0 voided=1" "$state"
        check "no referral left to pay" "0" "$(q "half$pause" "SELECT count(*) FROM referrals WHERE referee_account_id = t.a(2)")"
        ;;
      *) check "exactly one side is refused as a deadlock" "one ERROR:  40P01" "$PAY / $DEL" ;;
    esac
  done

  echo; echo "== Control: the same race with both keys removed =="
  clone control base
  q control "ALTER TABLE credit_transactions DROP CONSTRAINT credit_transactions_related_account_id_fkey, DROP CONSTRAINT credit_transactions_related_account_set_null_fkey" > /dev/null
  race control "$PAYOUT $SIGNAL"
  check "the double deduction appears, so this test can detect it" "pending=0 spendable=200 paid=200 voided=1" "$(wallet control 1)"

  echo; echo "== Rollback steps =="
  clone undo base
  check "switch the trigger off" "" "$(q undo "ALTER TABLE accounts DISABLE TRIGGER void_pending_referral_before_account_delete")"
  check "delete still works" "deleted 1" "$(delete_ws undo 2)"
  check "and cancels nothing" "pending=400 spendable=0 paid=0 voided=0" "$(wallet undo 1)"
  check "restore the old rule" "" "$(q undo "ALTER TABLE credit_transactions ALTER CONSTRAINT credit_transactions_related_account_id_fkey NOT DEFERRABLE")"
  check "the old refusal is back" "ERROR:  23503" "$(delete_ws undo 3)"
  check "re-apply the migration" "" "$(run_psql postgres undo -1 -v ON_ERROR_STOP=1 -f "supabase/migrations/$TARGET" | grep -v NOTICE)"
  check "switch the trigger on" "" "$(q undo "ALTER TABLE accounts ENABLE TRIGGER void_pending_referral_before_account_delete")"
  check "delete works again" "deleted 1" "$(delete_ws undo 3)"
  check "and cancels that one reward" "pending=200 spendable=0 paid=0 voided=1" "$(wallet undo 1)"

  echo
  echo "$passed passed, $failed failed on PostgreSQL $version"
  [ "$failed" -eq 0 ]
}

main 2>&1 | sed -E \
  -e 's/[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}/<id>/g' \
  -e 's/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/<email>/g'
exit "${PIPESTATUS[0]}"
