const { mkdirSync, existsSync } = require('node:fs');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { HOUR, RETENTION, localDate, shiftDate, dayStart } = require('./time-range');

const dataDir = process.env.DATA_DIR || join(__dirname, 'data');
const databasePath = join(dataDir, 'energy.sqlite');
const pointBudget = 720;

function openWriter() {
    mkdirSync(dataDir, { recursive: true });
    const db = new DatabaseSync(databasePath, { timeout: 3000 });
    db.exec(`
        PRAGMA journal_mode = WAL;
        BEGIN;
        CREATE TABLE IF NOT EXISTS readings (
            recorded_at INTEGER PRIMARY KEY,
            power REAL NOT NULL
        );
        CREATE TABLE IF NOT EXISTS daily_energy (
            day TEXT PRIMARY KEY,
            energy REAL NOT NULL,
            complete INTEGER NOT NULL,
            observed_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS history_cutoff (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            first_day TEXT NOT NULL,
            first_recorded_at INTEGER NOT NULL
        );
        COMMIT;
    `);
    return db;
}

let reader;
function openReader() {
    if (!reader && existsSync(databasePath)) {
        const db = new DatabaseSync(databasePath, { readOnly: true, timeout: 3000 });
        if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'readings'").get()) {
            reader = db;
        } else {
            db.close();
        }
    }
    return reader;
}

function prepareWrites(db) {
    const reading = db.prepare(`
        INSERT OR IGNORE INTO readings (recorded_at, power)
        SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM history_cutoff WHERE first_recorded_at > ?)
    `);
    const summary = db.prepare(`
        INSERT INTO daily_energy (day, energy, complete, observed_at)
        SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM history_cutoff WHERE first_day > ?)
        ON CONFLICT(day) DO UPDATE SET
            energy = excluded.energy, complete = excluded.complete, observed_at = excluded.observed_at
        WHERE excluded.complete > daily_energy.complete
            OR (excluded.complete = daily_energy.complete AND excluded.observed_at >= daily_energy.observed_at)
    `);
    return {
        reading: (time, power) => reading.run(time, power, time).changes,
        summaries(day, time, yesterday, today) {
            if (Number.isFinite(yesterday)) {
                const previousDay = shiftDate(day, -1);
                summary.run(previousDay, yesterday, 1, time, previousDay);
            }
            if (Number.isFinite(today)) summary.run(day, today, 0, time, day);
        }
    };
}

function clearHistory(db, now = Date.now()) {
    const today = localDate(now);
    const start = dayStart(today);
    const end = dayStart(shiftDate(today, 1));
    db.exec('BEGIN IMMEDIATE');
    try {
        db.prepare(`
            INSERT INTO history_cutoff (id, first_day, first_recorded_at) VALUES (1, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                first_day = excluded.first_day, first_recorded_at = excluded.first_recorded_at
        `).run(today, start);
        const readings = db.prepare('DELETE FROM readings WHERE recorded_at < ? OR recorded_at >= ?')
            .run(start, end).changes;
        const summaries = db.prepare('DELETE FROM daily_energy WHERE day <> ?').run(today).changes;
        db.exec('COMMIT');
        return { today, readings, summaries };
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
}

function prune(db, now = Date.now()) {
    const cutoff = now - RETENTION;
    db.exec('BEGIN IMMEDIATE');
    try {
        db.prepare('DELETE FROM readings WHERE recorded_at < ?').run(cutoff);
        db.prepare('DELETE FROM daily_energy WHERE day < ?').run(localDate(cutoff));
        db.exec('COMMIT');
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
}

function readPower(start, end, now, gapThreshold, raw = false) {
    const db = openReader();
    if (!db) return [];
    const from = Math.max(start, now - RETENTION);
    const fullResolution = raw || (end - start <= HOUR && db.prepare(`
        SELECT COUNT(*) AS count FROM (
            SELECT 1 FROM readings WHERE recorded_at >= ? AND recorded_at < ? LIMIT ${pointBudget + 1}
        )
    `).get(from, end).count <= pointBudget);
    const bucketWidth = Math.max(1, Math.ceil(2 * (end - start) / pointBudget));
    const rows = db.prepare(fullResolution ? `
        SELECT recorded_at, power,
               recorded_at - LAG(recorded_at) OVER (ORDER BY recorded_at) > ? AS gap
        FROM readings WHERE recorded_at >= ? AND recorded_at < ?
        ORDER BY recorded_at
    ` : `
        WITH samples AS (
            SELECT recorded_at, power, CAST((recorded_at - ?) / ? AS INTEGER) AS bucket,
                   recorded_at - LAG(recorded_at) OVER (ORDER BY recorded_at) > ? AS gap
            FROM readings WHERE recorded_at >= ? AND recorded_at < ?
        ),
        ranked AS (
            SELECT recorded_at, power, SUM(COALESCE(gap, 0)) OVER (ORDER BY recorded_at) AS segment,
                   ROW_NUMBER() OVER (PARTITION BY bucket ORDER BY power, recorded_at) AS low_rank,
                   ROW_NUMBER() OVER (PARTITION BY bucket ORDER BY power DESC, recorded_at DESC) AS high_rank
            FROM samples
        )
        SELECT recorded_at, power, segment FROM ranked
        WHERE low_rank = 1 OR high_rank = 1
        ORDER BY recorded_at
    `).all(...(fullResolution ? [gapThreshold, from, end] : [start, bucketWidth, gapThreshold, from, end]));

    return rows.map(({ recorded_at, power, gap, segment }, index) => {
        const separated = index > 0 && (gap === 1 || segment > rows[index - 1].segment);
        return separated ? [recorded_at, power, true] : [recorded_at, power];
    });
}

function readEnergySummary(now = Date.now()) {
    const today = localDate(now);
    const db = openReader();
    const rows = db?.prepare('SELECT day, energy, complete FROM daily_energy WHERE day BETWEEN ? AND ?')
        .all(shiftDate(today, -4), today) ?? [];
    const saved = new Map(rows.map(row => [row.day, row]));
    const days = Array.from({ length: 5 }, (_, index) => {
        const date = shiftDate(today, index - 4);
        const row = saved.get(date);
        return { date, energy: row?.energy ?? null, partial: row?.complete === 0 };
    });
    const total = rows.length ? rows.reduce((sum, { energy }) => sum + energy, 0) : null;
    return { days, total };
}

function readLatestPower(now = Date.now()) {
    return openReader()?.prepare(`
        SELECT recorded_at, power FROM readings
        WHERE recorded_at BETWEEN ? AND ?
        ORDER BY recorded_at DESC LIMIT 1
    `).get(now - RETENTION, now);
}

module.exports = { dataDir, openWriter, prepareWrites, prune, clearHistory, readPower, readEnergySummary, readLatestPower };
