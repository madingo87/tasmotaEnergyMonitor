const { setTimeout: sleep } = require('node:timers/promises');
const { openWriter, prepareWrites, prune, readEnergySummary, readLatestPower } = require('./energy-store');
const { fetchInterval, fetchStatus } = require('./meter');
const { importHistory } = require('./import-history');
const { HOUR, isCalendarDate, localDate } = require('./time-range');

const fetchTimeout = 3000;

function saveStatus(db, writes, status, now) {
    const { Power, Yesterday, Today } = status.ENERGY ?? {};
    if (!Number.isFinite(Power)) throw new Error('Tasmota returned invalid power');
    const day = typeof status.Time === 'string' ? status.Time.slice(0, 10) : undefined;

    db.exec('BEGIN IMMEDIATE');
    try {
        writes.reading(now, Power);
        if (isCalendarDate(day) && day === localDate(now)) {
            writes.summaries(day, now, Yesterday, Today);
        }
        db.exec('COMMIT');
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
}

async function main() {
    if (['-i', '--info'].includes(process.argv[2])) {
        const now = Date.now();
        const reading = readLatestPower(now);
        const { total } = readEnergySummary(now);
        if (reading) {
            console.log(`Latest stored power: ${reading.power} W at ${new Date(reading.recorded_at).toISOString()}`);
        }
        console.log(total === null ? 'No energy recorded over the last 5 days.' :
            `Recorded energy over the last 5 days: ${total.toFixed(3)} kWh`);
        return;
    }

    const interval = fetchInterval();
    const db = openWriter();
    await importHistory(db);
    prune(db);
    const writes = prepareWrites(db);
    setInterval(() => {
        try {
            prune(db);
        } catch (error) {
            console.error('Could not prune expired data:', error.message);
        }
    }, HOUR).unref();

    console.log('Starting SQLite energy data collection...');
    while (true) {
        const nextFetch = performance.now() + interval;
        try {
            const status = await fetchStatus(AbortSignal.timeout(fetchTimeout));
            saveStatus(db, writes, status, Date.now());
        } catch (error) {
            console.error('Could not collect a Tasmota reading:', error.message);
        }

        while (performance.now() < nextFetch) {
            await sleep(Math.min(2_147_483_647, Math.ceil(nextFetch - performance.now())));
        }
    }
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
