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
# Import réel de la sauvegarde (facultatif, fichier hors dépôt) : deux passes
# pour vérifier l'idempotence, puis contrôles dédiés.
if [ -n "${IMPORT_BACKUP:-}" ]; then
  export DATABASE_URL="postgresql://postgres@/postgres?host=$WORK&port=$PORT"
  echo "→ import de la sauvegarde (passe 1)"
  node "$ROOT/scripts/import-backup.mjs" "$IMPORT_BACKUP" --report "$WORK/report1.json" >/dev/null
  echo "→ import de la sauvegarde (passe 2 : idempotence)"
  node "$ROOT/scripts/import-backup.mjs" "$IMPORT_BACKUP" --report "$WORK/report2.json" >/dev/null
  node -e '
    const r1 = require(process.argv[1]), r2 = require(process.argv[2]);
    const ins = (r) => Object.values(r.counts).reduce((s, c) => s + c.inserted, 0);
    console.log("   passe 1 :", JSON.stringify(Object.fromEntries(Object.entries(r1.counts).map(([k, v]) => [k, v.inserted]))));
    if (ins(r2) !== 0) { console.error("ÉCHEC : la seconde passe a inséré " + ins(r2) + " éléments"); process.exit(1); }
    console.log("   ok - seconde passe : 0 insertion (idempotent)");
    console.log("   avertissements :", r1.warnings.map((w) => w.code).join(", "));
    console.log("   non mappés :", r1.unmapped.length);
  ' "$WORK/report1.json" "$WORK/report2.json"
  [ -n "${IMPORT_REPORT_OUT:-}" ] && cp "$WORK/report1.json" "$IMPORT_REPORT_OUT"
  "${PSQL[@]}" -f "$ROOT/supabase/tests/import_checks.sql" 2>&1 | sed 's/^psql:[^ ]* NOTICE:  /   /'
fi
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
