#!/bin/bash
# Creates the additional databases listed in POSTGRES_MULTIPLE_DATABASES.
# The integration test suite needs its own database so a test run can wipe
# every table without touching development data.
set -euo pipefail

if [ -n "${POSTGRES_MULTIPLE_DATABASES:-}" ]; then
  for db in $(echo "$POSTGRES_MULTIPLE_DATABASES" | tr ',' ' '); do
    echo "Creating database '$db'"
    psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" <<-SQL
      CREATE DATABASE "$db" OWNER "$POSTGRES_USER";
SQL
  done
fi
