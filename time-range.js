const HOUR = 60 * 60 * 1000;
const RETENTION = 30 * 24 * HOUR;
const ranges = new Map([
    ['since-6', null],
    ['2h', 2 * HOUR],
    ['12h', 12 * HOUR],
    ['24h', 24 * HOUR],
    ['48h', 48 * HOUR],
    ['1h', HOUR],
    ['day', null]
]);

function isCalendarDate(date) {
    return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
        new Date(`${date}T00:00:00Z`).toJSON()?.slice(0, 10) === date;
}

function localDate(time) {
    const date = new Date(time);
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
        .map(part => String(part).padStart(2, '0')).join('-');
}

function shiftDate(date, days) {
    const calendar = new Date(`${date}T00:00:00Z`);
    calendar.setUTCDate(calendar.getUTCDate() + days);
    return calendar.toISOString().slice(0, 10);
}

function dayStart(date, hour = '00') {
    return Date.parse(`${date}T${hour}:00:00`);
}

function powerWindow({ date, range, start, end, anchor }, now) {
    const today = localDate(now);
    date ??= today;
    if (!isCalendarDate(date) || date > today || !ranges.has(range)) return null;

    const midnight = dayStart(date);
    const latestEnd = date === today ? now + 1 : dayStart(shiftDate(date, 1));
    const zooming = start !== undefined || end !== undefined;
    if (zooming && (typeof anchor !== 'string' || !/^-?\d+$/.test(anchor))) return null;
    const windowEnd = zooming ? Number(anchor) : latestEnd;
    if (windowEnd < midnight || windowEnd > latestEnd) return null;
    const six = dayStart(date, '06');
    let windowStart = midnight;
    if (ranges.get(range)) {
        windowStart = windowEnd - ranges.get(range);
    } else if (range === 'since-6' && six < windowEnd) {
        windowStart = six;
    }

    if (!zooming) {
        return { date, today, start: windowStart, end: windowEnd, anchor: windowEnd };
    }
    if (typeof start !== 'string' || typeof end !== 'string' ||
        !/^-?\d+$/.test(start) || !/^-?\d+$/.test(end)) return null;
    const from = Number(start);
    const to = Number(end);
    if (from < windowStart || to > windowEnd || to - from < 1000) return null;
    return { date, today, start: from, end: to, anchor: windowEnd };
}

module.exports = { HOUR, RETENTION, isCalendarDate, localDate, shiftDate, dayStart, powerWindow };
