const { join } = require('node:path');
const express = require('express');
const cors = require('cors');
const { readPower, readEnergySummary } = require('./energy-store');
const { fetchInterval } = require('./meter');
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

app.get('/sum', (req, res) => {
    const { days, total } = readEnergySummary();
    return res.json([days.at(-2).energy, days.at(-1).energy, total]);
});

app.get('/daily-energy', (req, res) => {
    return res.json(readEnergySummary());
});

const port = 8080;
app.listen(port, () => {
    console.log(`listening on ${port}`);
});
