const { createReadStream } = require('node:fs');
const { join } = require('node:path');
const { pipeline } = require('node:stream/promises');
const express = require('express');
const cors = require('cors');
const { parse } = require('csv-parse');

const app = express();
const dataDir = process.env.DATA_DIR || join(__dirname, 'data');
const statusUrl = process.env.TASMOTA_STATUS_URL || 'http://192.168.0.90/cm?cmnd=Status%208';

app.use(cors({ origin: ['*'] }));

app.get('/', (req, res) => {
    res.sendFile(join(__dirname, 'data-usage.html'));
});

app.get('/data', async (req, res) => {
    const { date } = req.query;
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        new Date(`${date}T00:00:00Z`).toJSON()?.slice(0, 10) !== date) {
        return res.sendStatus(400);
    }

    const file = join(dataDir, `energy_data_${date}.csv`);
    const rows = [];
    try {
        await pipeline(createReadStream(file), parse({ from_line: 2 }), async (records) => {
            for await (const row of records) {
                rows.push(row);
            }
        });
        return res.json(rows);
    } catch (error) {
        if (error.code === 'ENOENT') {
            return res.sendStatus(404);
        }
        console.error('Could not read energy readings:', error.message);
        return res.sendStatus(500);
    }
});

app.get('/sum', async (req, res) => {
    const signal = AbortSignal.timeout(5000);
    try {
        const response = await fetch(statusUrl, { signal });
        if (!response.ok) {
            await response.body?.cancel();
            throw new Error(`Tasmota returned HTTP ${response.status}`);
        }

        const status = await response.json();
        const { Yesterday, Today, Total } = status?.StatusSNS?.ENERGY ?? {};
        const totals = [Yesterday, Today, Total];
        if (!totals.every(Number.isFinite)) {
            throw new Error('Tasmota returned invalid energy totals');
        }
        return res.json(totals);
    } catch (error) {
        console.error('Could not fetch energy totals:', error.message);
        return res.sendStatus(signal.aborted ? 504 : 502);
    }
});

const port = 8080;
app.listen(port, () => {
    console.log(`listening on ${port}`);
});
