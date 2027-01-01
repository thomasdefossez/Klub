#!/usr/bin/env bash
# Lance les tests RLS sur un Postgres local jetable. Usage : supabase/tests/run.sh
set -euo pipefail
DB=${KLUBO_TEST_DB:-klubo_test}
PSQL="psql -v ON_ERROR_STOP=1 -X -q ${PGURL:-}"
$PSQL -d postgres -c "drop database if exists $DB" -c "create database $DB"
for r in anon authenticated; do $PSQL -d postgres -c "do \$\$ begin if not exists (select 1 from pg_roles where rolname='$r') then execute 'create role $r nologin'; end if; end \$\$"; done
DIR=$(cd "$(dirname "$0")" && pwd)
sed '/^create role/d' "$DIR/supabase_shim.sql" | $PSQL -d $DB
for f in "$DIR"/../migrations/*.sql; do $PSQL -d $DB -f "$f"; done
$PSQL -d $DB -f "$DIR/rls_test.sql"
$PSQL -d $DB -f "$DIR/brand_test.sql"
$PSQL -d $DB -f "$DIR/domain_test.sql"
$PSQL -d $DB -f "$DIR/paywall_test.sql"
$PSQL -d $DB -f "$DIR/payment_reminders_test.sql"
$PSQL -d $DB -f "$DIR/editor_test.sql"
$PSQL -d $DB -f "$DIR/address_test.sql"
$PSQL -d $DB -f "$DIR/activity_test.sql"
$PSQL -d $DB -f "$DIR/anonymize_test.sql"
$PSQL -d $DB -f "$DIR/options_test.sql"
$PSQL -d $DB -f "$DIR/assistant_test.sql"
$PSQL -d $DB -f "$DIR/requests_test.sql"
$PSQL -d $DB -f "$DIR/paywall_settings_test.sql"
$PSQL -d $DB -f "$DIR/mailings_test.sql"
$PSQL -d $DB -f "$DIR/delivery_test.sql"
$PSQL -d $DB -f "$DIR/institutions_test.sql"
$PSQL -d $DB -f "$DIR/payers_test.sql"
$PSQL -d $DB -f "$DIR/free_access_test.sql"
$PSQL -d $DB -f "$DIR/stripe_go_live_test.sql"
$PSQL -d $DB -f "$DIR/vat_test.sql"
$PSQL -d $DB -f "$DIR/einvoices_test.sql"
$PSQL -d $DB -f "$DIR/dashboard_test.sql"
$PSQL -d $DB -f "$DIR/mcp_test.sql"
$PSQL -d $DB -f "$DIR/lists_test.sql"
$PSQL -d $DB -f "$DIR/offers_test.sql"
$PSQL -d $DB -f "$DIR/paypal_test.sql"
$PSQL -d $DB -f "$DIR/stancer_test.sql"
$PSQL -d $DB -f "$DIR/demos_test.sql"
$PSQL -d $DB -f "$DIR/pass_test.sql"
$PSQL -d $DB -f "$DIR/import_test.sql"
$PSQL -d $DB -f "$DIR/retention_test.sql"
$PSQL -d $DB -f "$DIR/advice_test.sql"
$PSQL -d $DB -f "$DIR/gifts_test.sql"
$PSQL -d $DB -f "$DIR/donations_test.sql"
