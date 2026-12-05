#!/usr/bin/env bash
# Grameen Biri - on-hosting database backup (PLAN §10).
#
# Hostinger Premium runs ONE weekly automatic backup. That leaves up to 6
# days of edits unprotected, so this script dumps the DB daily and rotates
# by age: with KEEP_DAYS=7 there is always at least one dump taken after the
# most recent weekly backup, which is exactly the gap the plan asks to close.
# No cloud copy (client decision) - everything stays on the hosting account.
#
# Setup (Hostinger hPanel -> Advanced -> SSH Access):
#   1. mkdir -p ~/grameenbiri-backups
#   2. cp scripts/backup-db.sh ~/ && chmod +x ~/backup-db.sh
#   3. create ~/grameenbiri-backups/db.env  (see ENV FILE below), chmod 600
#   4. add to crontab -e:
#        30 2 * * *  ~/backup-db.sh backup   >> ~/grameenbiri-backups/backup.log 2>&1
#   5. run `~/backup-db.sh backup` once by hand and confirm the file appears
#
# ENV FILE (~/grameenbiri-backups/db.env) - never commit this:
#   DB_HOST=127.0.0.1
#   DB_PORT=3306
#   DB_NAME=grameenbiri
#   DB_USER=grameenbiri
#   DB_PASSWORD=...
#
# Restore drill (documented in docs/deployment.md, rehearse before launch):
#   CONFIRM_RESTORE=yes ~/backup-db.sh restore ~/grameenbiri-backups/grameenbiri-20261205-023000.sql.gz

set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-$HOME/grameenbiri-backups}"
ENV_FILE="${ENV_FILE:-$BACKUP_DIR/db.env}"
KEEP_DAYS="${KEEP_DAYS:-7}"
STAMP="$(date +%Y%m%d-%H%M%S)"
FILE_PREFIX="grameenbiri"

log() { printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"; }

die() { log "ERROR: $*"; exit 1; }

load_env() {
  [ -f "$ENV_FILE" ] || die "missing env file: $ENV_FILE (see header of this script)"
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
  : "${DB_HOST:?DB_HOST unset}" "${DB_NAME:?DB_NAME unset}"
  : "${DB_USER:?DB_USER unset}" "${DB_PASSWORD:?DB_PASSWORD unset}"
  DB_PORT="${DB_PORT:-3306}"
}

# mysqldump flags that matter here:
#  - single-transaction: consistent snapshot without locking InnoDB tables,
#    so the app keeps writing during the dump
#  - no-tablespaces: shared hosting users rarely have PROCESS privilege
#  --set-gtid-purged=OFF is MySQL-only; MariaDB does not accept it, so it is
#  deliberately absent.
dump() {
  MYSQL_PWD="$DB_PASSWORD" mysqldump \
    --host="$DB_HOST" --port="$DB_PORT" --user="$DB_USER" \
    --single-transaction --quick --routines --triggers \
    --no-tablespaces --skip-lock-tables \
    "$DB_NAME"
}

do_backup() {
  load_env
  mkdir -p "$BACKUP_DIR"
  local out="$BACKUP_DIR/$FILE_PREFIX-$STAMP.sql.gz"

  log "dumping $DB_NAME@$DB_HOST -> $out"
  if dump | gzip -9 > "$out.tmp"; then
    mv "$out.tmp" "$out"
  else
    rm -f "$out.tmp"
    die "mysqldump failed (credentials? reachability?)"
  fi

  # Sanity check: an empty/truncated gzip is worse than no backup at all.
  local bytes
  bytes=$(wc -c < "$out")
  if [ "$bytes" -lt 100 ]; then
    rm -f "$out"
    die "dump is only ${bytes}B - treating as failure and removing"
  fi
  gzip -t "$out" || { rm -f "$out"; die "dump failed gzip integrity test"; }
  log "ok: $out (${bytes}B)"

  # Age-based rotation: keep the last KEEP_DAYS days of dumps.
  local removed=0
  while IFS= read -r old; do
    [ -n "$old" ] || continue
    rm -f "$old" && removed=$((removed + 1))
  done < <(find "$BACKUP_DIR" -maxdepth 1 -name "$FILE_PREFIX-*.sql.gz" -mtime +"$KEEP_DAYS")
  log "rotated out $removed dump(s) older than ${KEEP_DAYS}d"

  # Keep the log from growing forever too.
  [ -f "$BACKUP_DIR/backup.log" ] && tail -n 500 "$BACKUP_DIR/backup.log" > "$BACKUP_DIR/backup.log.tmp" \
    && mv "$BACKUP_DIR/backup.log.tmp" "$BACKUP_DIR/backup.log"
}

do_list() {
  log "dumps in $BACKUP_DIR:"
  ls -lh "$BACKUP_DIR"/$FILE_PREFIX-*.sql.gz 2>/dev/null || log "  (none)"
}

do_restore() {
  local file="${1:-}"
  [ -n "$file" ] || die "usage: $0 restore <dump.sql.gz>"
  [ -f "$file" ] || die "no such file: $file"
  gzip -t "$file" || die "file is not a valid gzip: $file"
  [ "${CONFIRM_RESTORE:-}" = "yes" ] || die "refusing to restore without CONFIRM_RESTORE=yes (this OVERWRITES $DB_NAME)"

  load_env
  log "RESTORING $file into $DB_NAME@$DB_HOST - the app will see inconsistent data during this"
  gunzip -c "$file" | MYSQL_PWD="$DB_PASSWORD" mysql \
    --host="$DB_HOST" --port="$DB_PORT" --user="$DB_USER" "$DB_NAME"
  log "restore finished - verify row counts, then restart/redeploy the app"
}

case "${1:-backup}" in
  backup) do_backup ;;
  list) do_list ;;
  restore) shift; do_restore "$@" ;;
  *) die "unknown command: $1 (use backup | list | restore <file>)" ;;
esac
