#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

docker compose exec -T -w /app tasmota-collector node - <<'NODE'
const { openWriter } = require('./energy-store');
const { localDate, dayStart, shiftDate } = require('./time-range');

const today = localDate(Date.now());
const db = openWriter();

try {
    db.exec('BEGIN IMMEDIATE');
    let readings;
    let summaries;
    try {
        readings = db.prepare(
            'DELETE FROM readings WHERE recorded_at < ? OR recorded_at >= ?'
        ).run(dayStart(today), dayStart(shiftDate(today, 1)));
        summaries = db.prepare(
            'DELETE FROM daily_energy WHERE day <> ?'
        ).run(today);
        db.exec('COMMIT');
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }

    console.log(`Kept ${today}. Deleted ${readings.changes} readings and ${summaries.changes} summaries.`);
} finally {
    db.close();
}
NODE
