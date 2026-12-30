const statusUrl = process.env.TASMOTA_STATUS_URL || 'http://192.168.0.90/cm?cmnd=Status%208';

function fetchInterval() {
    const value = process.env.DATA_FETCH_INTERVAL || '5';
    const interval = /^0*([1-9][0-9]{0,11})$/.exec(value);
    if (!interval) {
        throw new Error('DATA_FETCH_INTERVAL must be a positive whole number of seconds with at most 12 significant digits.');
    }
    return Number(interval[1]) * 1000;
}

async function fetchStatus(signal) {
    const response = await fetch(statusUrl, { signal });
    if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`Tasmota returned HTTP ${response.status}`);
    }

    const { StatusSNS: status } = await response.json();
    if (!status || typeof status !== 'object') throw new Error('Tasmota returned invalid sensor data');
    return status;
}

module.exports = { fetchInterval, fetchStatus };
