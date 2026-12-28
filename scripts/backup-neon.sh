#!/usr/bin/env bash
# Triage encrypted offline Postgres backup (Neon Free has only a 6-hour restore window!)
#
# Prerequisites:
# 1. Install matching PostgreSQL client major version (`pg_dump --version` must match Neon PG version).
# 2. Create a dedicated READ-ONLY Neon database role for backups (`triage_backup_ro`).
# 3. Generate an age keypair once: `age-keygen -o ~/.config/triage/backup.agekey`
#    and store the public key in AGE_RECIPIENT (back up the private key offline!).
# 4. Run monthly restore drills into a clean Neon branch to verify recoverability.

set -euo pipefail

: "${NEON_RO_DATABASE_URL:?Set NEON_RO_DATABASE_URL to your read-only Neon connection string}"
: "${AGE_RECIPIENT:?Set AGE_RECIPIENT to your age public key (age1...)}"

BACKUP_DIR="${BACKUP_DIR:-$HOME/Backups/triage}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/triage-${TIMESTAMP}.sql.gz.age"
TMP_FILE="${OUT_FILE}.tmp.$$"

mkdir -p "${BACKUP_DIR}"
umask 077
trap 'rm -f "${TMP_FILE}"' EXIT

echo "[triage-backup] Starting pg_dump | gzip | age -> ${OUT_FILE}"
pg_dump --no-owner --no-privileges --format=plain "${NEON_RO_DATABASE_URL}" \
  | gzip -9 \
  | age -r "${AGE_RECIPIENT}" -o "${TMP_FILE}"

SIZE_BYTES="$(wc -c < "${TMP_FILE}")"
if [ "${SIZE_BYTES}" -lt 64 ]; then
  echo "[triage-backup] ERROR: Backup file unexpectedly tiny (${SIZE_BYTES} bytes)" >&2
  exit 1
fi

mv -f "${TMP_FILE}" "${OUT_FILE}"
trap - EXIT

echo "[triage-backup] Done (${SIZE_BYTES} bytes): ${OUT_FILE}"
echo "[triage-backup] Next step: copy ${OUT_FILE} to offline USB drive (and optional encrypted Drive folder)."
echo "[triage-backup] Restore drill command: age -d -i ~/.config/triage/backup.agekey '${OUT_FILE}' | gunzip | psql \"\$NEON_TEST_BRANCH_URL\""
