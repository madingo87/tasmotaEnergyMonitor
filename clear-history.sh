#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

docker compose exec -T -w /app tasmota-collector node - <<'NODE'
const { openWriter, clearHistory } = require('./energy-store');
const db = openWriter();
try {
    const { today, readings, summaries } = clearHistory(db);
    console.log(`Kept ${today}. Deleted ${readings} readings and ${summaries} summaries.`);
} finally {
    db.close();
}
NODE
