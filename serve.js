const { join } = require('node:path');
const express = require('express');
const cors = require('cors');
const { readPower, readDailyEnergy } = require('./energy-store');
const { fetchInterval, fetchStatus } = require('./meter');
const { isCalendarDate, localDate, shiftDate, dayStart, powerWindow } = require('./time-range');

const app = express();
const gapThreshold = Math.max(30_000, fetchInterval() * 3);
const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;

app.use(cors({ origin: ['*'] }));

app.get('/', (req, res) => {
    res.sendFile(join(__dirname, 'data-usage.html'));
});

app.get('/data', (req, res) => {
    const { date, range, start, end, anchor } = req.query;
    const now = Date.now();
    if (range === undefined && start === undefined && end === undefined) {
        if (!isCalendarDate(date)) return res.sendStatus(400);
        const rows = readPower(dayStart(date), dayStart(shiftDate(date, 1)), now, gapThreshold, true);
        if (!rows.length) return res.sendStatus(404);
        return res.json(rows.map(([time, power]) => {
            const clock = new Date(time).toTimeString().slice(0, 8);
            return [`${localDate(time)}T${clock}`, String(power)];
        }));
    }

    const window = powerWindow({ date, range, start, end, anchor }, now);
    if (!window) return res.sendStatus(400);
    const readings = readPower(window.start, window.end, now, gapThreshold);
    return res.json({ ...window, timeZone, readings });
});

async function fetchEnergyTotals(signal) {
    const { ENERGY = {}, Time } = await fetchStatus(signal);
    const { Yesterday, Today, Total } = ENERGY;
    const totals = [Yesterday, Today, Total];
    if (!totals.every(Number.isFinite)) throw new Error('Tasmota returned invalid energy totals');
    return { totals, date: typeof Time === 'string' ? Time.slice(0, 10) : undefined };
}

app.get('/sum', async (req, res) => {
    const signal = AbortSignal.timeout(5000);
    try {
        const { totals } = await fetchEnergyTotals(signal);
        return res.json(totals);
    } catch (error) {
        console.error('Could not fetch energy totals:', error.message);
        return res.sendStatus(signal.aborted ? 504 : 502);
    }
});

app.get('/daily-energy', async (req, res) => {
    const live = await fetchEnergyTotals(AbortSignal.timeout(5000)).catch(error => {
        console.error('Could not fetch energy totals:', error.message);
        return null;
    });
    const today = localDate(Date.now());
    const history = readDailyEnergy(shiftDate(today, -4), today);
    const currentMeter = live && (!isCalendarDate(live.date) || live.date === today) ? live.totals : null;
    const days = [];
    for (let offset = -4; offset <= 0; offset += 1) {
        const date = shiftDate(today, offset);
        const saved = history.get(date);
        const liveEnergy = currentMeter?.[offset === 0 ? 1 : offset === -1 ? 0 : -1];
        days.push({
            date,
            energy: liveEnergy ?? saved?.energy ?? null,
            partial: liveEnergy !== undefined ? offset === 0 : saved?.complete === 0
        });
    }
    return res.json({ days, total: live?.totals[2] ?? null });
});

const port = 8080;
app.listen(port, () => {
    console.log(`listening on ${port}`);
});
