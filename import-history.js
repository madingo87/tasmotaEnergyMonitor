const { createReadStream } = require('node:fs');
const { readdir, stat } = require('node:fs/promises');
const { join } = require('node:path');
const { pipeline } = require('node:stream/promises');
const { parse } = require('csv-parse');
const { dataDir, prepareWrites } = require('./energy-store');
const { RETENTION, isCalendarDate, localDate } = require('./time-range');

const migration = 'legacy-history-v1';

function csvTime(time) {
    if (!isCalendarDate(time?.slice(0, 10)) ||
        !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$/.test(time)) {
        return NaN;
    }
    return Date.parse(time);
}

function csvNumber(value) {
    return value?.trim() ? Number(value) : NaN;
}

async function importHistory(db, now = Date.now()) {
    const migrated = db.prepare('SELECT 1 FROM migrations WHERE name = ?');
    if (migrated.get(migration)) return;

    const cutoff = now - RETENTION;
    const firstDay = localDate(cutoff);
    const files = await readdir(dataDir);
    const readings = files.filter(name => {
        const day = /^energy_data_(\d{4}-\d{2}-\d{2})\.csv$/.exec(name)?.[1];
        return day && day >= firstDay;
    }).sort();
    const writes = prepareWrites(db);
    let importedReadings = 0;
    let importedSummaries = 0;
    let rejected = 0;
    let skippedFileBytes = 0;

    async function readRows(name, importRow) {
        const path = join(dataDir, name);
        const size = (await stat(path)).size;
        if (size === 0) return;
        await pipeline(createReadStream(path, { end: size - 1 }), parse({
            bom: true,
            skip_empty_lines: true,
            relax_column_count: true,
            skip_records_with_error: true,
            on_skip() { rejected += 1; }
        }), async records => {
            for await (const row of records) {
                if (row[0]?.toLowerCase() !== 'time') importRow(row);
            }
        });
        skippedFileBytes += Math.max(0, (await stat(path)).size - size);
    }

    db.exec('BEGIN IMMEDIATE');
    try {
        if (migrated.get(migration)) {
            db.exec('COMMIT');
            return;
        }
        for (const name of readings) {
            await readRows(name, ([time, power]) => {
                const timestamp = csvTime(time);
                const watts = csvNumber(power);
                if (!Number.isFinite(timestamp) || !Number.isFinite(watts)) {
                    rejected += 1;
                } else if (timestamp >= cutoff && timestamp <= now) {
                    importedReadings += writes.reading(timestamp, watts);
                }
            });
        }
        if (files.includes('energy_sum.csv')) {
            await readRows('energy_sum.csv', ([time, , , yesterday, today]) => {
                const timestamp = csvTime(time);
                const previousEnergy = csvNumber(yesterday);
                const currentEnergy = csvNumber(today);
                if (!Number.isFinite(timestamp) || ![previousEnergy, currentEnergy].every(Number.isFinite)) {
                    rejected += 1;
                } else if (timestamp >= cutoff && timestamp <= now) {
                    writes.summaries(time.slice(0, 10), timestamp, previousEnergy, currentEnergy);
                    importedSummaries += 1;
                }
            });
        }
        if (skippedFileBytes) throw new Error('Legacy history changed during import. Stop the CSV collector before switching to SQLite.');
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migration);
        db.exec('COMMIT');
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }

    console.log(`Legacy import finished: ${importedReadings} power readings and ${importedSummaries} summary rows; ${rejected} invalid rows skipped.`);
}

module.exports = { importHistory };
