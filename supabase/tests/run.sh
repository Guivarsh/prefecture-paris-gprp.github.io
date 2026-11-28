#!/usr/bin/env bash
# Exécute toutes les migrations puis les tests SQL sur un PostgreSQL local
# jetable. Usage : bash supabase/tests/run.sh [fichier_test.sql ...]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
WORK="$(mktemp -d)"
PORT="${PGPORT_TEST:-54329}"
RUNAS=()
if [ "$(id -u)" = "0" ]; then chown postgres "$WORK"; RUNAS=(runuser -u postgres --); fi
cleanup() { "${RUNAS[@]}" "$PGBIN/pg_ctl" -D "$WORK/db" stop -m fast >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT
"${RUNAS[@]}" "$PGBIN/initdb" -D "$WORK/db" -U postgres --locale=C.UTF-8 -E UTF8 >/dev/null
"${RUNAS[@]}" "$PGBIN/pg_ctl" -D "$WORK/db" -o "-p $PORT -k $WORK -c listen_addresses='' -c wal_level=logical" -l "$WORK/log" start >/dev/null
PSQL=("${RUNAS[@]}" psql -h "$WORK" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -q -X -t -A)
"${PSQL[@]}" -c "set timezone='UTC'" -f "$ROOT/supabase/tests/supabase_shim.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do
  echo "→ migration $(basename "$f")"
  "${PSQL[@]}" -f "$f"
done
"${PSQL[@]}" -f "$ROOT/supabase/tests/helpers.sql"
TESTS=("$@")
if [ ${#TESTS[@]} -eq 0 ]; then TESTS=("$ROOT"/supabase/tests/test_*.sql); fi
FAIL=0
for t in "${TESTS[@]}"; do
  echo "→ test $(basename "$t")"
  # Chaque fichier de test s'exécute dans une transaction annulée à la fin.
  if ! "${PSQL[@]}" -c "begin" -f "$t" -c "rollback" 2>&1 | sed 's/^psql:[^ ]* NOTICE:  /   /'; then FAIL=1; fi
  if [ "${PIPESTATUS[0]}" != "0" ]; then FAIL=1; fi
done
[ $FAIL -eq 0 ] && echo "Tous les tests SQL sont passés." || { echo "Des tests SQL ont échoué."; exit 1; }
