const { setTimeout: sleep } = require('node:timers/promises');
const { openWriter, prepareWrites, prune } = require('./energy-store');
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
    const interval = fetchInterval();
    if (['-i', '--info'].includes(process.argv[2])) {
        const { Time, ENERGY = {} } = await fetchStatus(AbortSignal.timeout(fetchTimeout));
        const { TotalStartTime, Power, Total, Yesterday, Today } = ENERGY;
        console.log(`Time: ${Time}, TotalStart: ${TotalStartTime}, Current Power: ${Power} W, Total: ${Total} kWh, Yesterday: ${Yesterday} kWh, Today: ${Today} kWh`);
        return;
    }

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
