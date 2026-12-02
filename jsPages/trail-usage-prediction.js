import { portalTimeZone } from './datetime-prefs.js';
import { escapeHtml, normalizeText } from './utils.js';
import { datedHikesOnTrails } from './hike-events.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const YEAR_MS = 364 * DAY_MS; // 52 weeks: the same weekdays a year earlier
const nameKey = value => normalizeText(value).replace(/\s+/g, ' ').toLowerCase();
const numberText = value => value.toLocaleString('en-US');
const dateText = value => new Date(value).toLocaleDateString('en-US', {
    timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric'
});
const estimateText = value => value === null ? 'Awaiting data'
    : value > 0 && value < 0.1 ? '<0.1'
    : value.toLocaleString('en-US', { maximumFractionDigits: 1 });

/* Every hike of every hiker, app and imported dummy session data alike
   (hike-events.js datedHikesOnTrails, the list the Dashboard, the rest of
   Analytics and User Management count from): the app's per-hike records,
   its monthly Start Hike counters, and the profile totals -- the dummy
   hikers' first and last hikes on their own dates, their other hikes on
   the last hike's date. Hikes on deleted trails are already left out.
   Hazard submissions are not hiking visits. */
/* now   the moment the prediction stands at (Analytics' period filter: now,
         or the last moment of a past month or year).
   past  true for a past period: the 7 forecast days are the days after
         `now`'s day (not from it), and each row also counts the hikes that
         actually happened on them (`actual`), the check on the estimate.
   hikes the dated hikes already worked out by the caller, if it has them. */
export function predictTrailUsage({ trails = [], users = [], sessions = [], knownTrails = null, now = new Date(), past = false, hikes = null } = {}) {
    const timeZone = portalTimeZone();
    const calendar = new Intl.DateTimeFormat('en-US', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit'
    });
    // A moment -> its calendar day in the portal time zone, at UTC midnight
    // for timezone-safe arithmetic.
    const dayOf = date => {
        const parts = {};
        calendar.formatToParts(date).forEach(({ type, value }) => { parts[type] = value; });
        return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
    };
    const today = dayOf(now);
    const todayDate = new Date(today);
    const windowStart = Date.UTC(todayDate.getUTCFullYear(), todayDate.getUTCMonth() - 2, 1);
    const rows = new Map();
    const byId = new Map();
    const byName = new Map();
    trails.forEach((trail, index) => {
        const id = normalizeText(trail.id) || `trail:${index}`;
        const name = normalizeText(trail.Trail || trail.name || trail.trailName) || 'Unnamed trail';
        rows.set(id, { id, name, starts: 0, firstMonth: null, hikers: new Set(), recentHikers: new Set(), actual: 0, lastYear: 0 });
        byId.set(id, id);
        [trail.Trail, trail.name, trail.trailName].forEach(alias => {
            const key = nameKey(alias);
            if (key) byName.set(key, byName.has(key) && byName.get(key) !== id ? null : id);
        });
    });
    const resolve = value => typeof value === 'string'
        ? rows.get(byId.get(value.trim()) || byName.get(nameKey(value)))
        : null;
    // The forecast days: from today now, from the next day for a past period.
    const horizonStart = past ? today + DAY_MS : today;
    const horizonEnd = horizonStart + 6 * DAY_MS;
    /* Seasonal estimate: the forecast week and the one after it a year
       earlier (52 weeks back, so weekdays line up), and the overall change
       in hiking since then (last 90 days against the same 90 days a year
       before). Hiking on Makiling swings by season -- busy months, quiet
       ones -- which a plain recent average cannot see coming. Tested week by
       week on the 2024–2026 records: about 39% average error, against 65%
       for the recent average alone. */
    const lastYearFrom = horizonStart - YEAR_MS;
    const lastYearTo = horizonStart - YEAR_MS + 14 * DAY_MS; // exclusive
    const LAST_YEAR_DAYS = 14;
    let firstDay = null;
    let recent90 = 0;
    let lastYear90 = 0;
    const withIds = hikes ? null : users.map((user, index) => ({ ...user, id: normalizeText(user.id || user.uid || user.userId) || `user:${index}` }));
    (hikes || datedHikesOnTrails(withIds, sessions, knownTrails || trails, timeZone)).forEach(hike => {
        const day = dayOf(hike.date);
        if (past && day >= horizonStart && day <= horizonEnd) {
            new Set(hike.trailIds.map(resolve).filter(Boolean)).forEach(row => { row.actual += 1; });
        }
        if (day > today) return;
        firstDay = firstDay === null ? day : Math.min(firstDay, day);
        if (day > today - 90 * DAY_MS) recent90 += 1;
        else if (day <= today - YEAR_MS && day > today - YEAR_MS - 90 * DAY_MS) lastYear90 += 1;
        if (day >= lastYearFrom && day < lastYearTo) {
            new Set(hike.trailIds.map(resolve).filter(Boolean)).forEach(row => { row.lastYear += 1; });
        }
        // The month the hike was in: a trail's history starts on its first one.
        const dayDate = new Date(day);
        const month = Date.UTC(dayDate.getUTCFullYear(), dayDate.getUTCMonth(), 1);
        new Set(hike.trailIds.map(resolve).filter(Boolean)).forEach(row => {
            row.hikers.add(hike.uid);
            row.firstMonth = row.firstMonth === null ? month : Math.min(row.firstMonth, month);
            if (day >= windowStart) {
                row.starts += 1;
                row.recentHikers.add(hike.uid);
            }
        });
    });
    // A year and 90 days of history make the seasonal estimate possible.
    const seasonal = firstDay !== null && firstDay <= today - YEAR_MS - 90 * DAY_MS && lastYear90 > 0;
    const growth = seasonal ? Math.min(4, Math.max(0.25, recent90 / lastYear90)) : null;
    const predictions = [...rows.values()].map(row => {
        const baselineStart = row.firstMonth === null ? null : Math.max(windowStart, row.firstMonth);
        const baselineDays = baselineStart === null ? null : Math.max(7, Math.round((today - baselineStart) / DAY_MS) + 1);
        // Unknown history stays unknown, while a previously tracked but quiet
        // trail genuinely has zero starts in the recent window.
        const recentRate = baselineDays === null ? null : row.starts / baselineDays * 7;
        const seasonalRate = seasonal && row.firstMonth !== null && row.firstMonth <= lastYearFrom
            ? row.lastYear / LAST_YEAR_DAYS * 7 * growth
            : null;
        return {
            id: row.id, name: row.name, starts: row.starts,
            hikers: row.hikers.size, recentHikers: row.recentHikers.size,
            baselineStart, baselineDays,
            recentRate, seasonalRate, lastYear: row.lastYear,
            method: seasonalRate === null ? 'recent' : 'seasonal',
            estimate: seasonalRate ?? recentRate,
            actual: past ? row.actual : null
        };
    }).sort((a, b) => (b.estimate ?? -1) - (a.estimate ?? -1) || a.name.localeCompare(b.name));
    // How far the forecast days have actually happened (a past period's
    // 7 days can reach past today).
    const realToday = dayOf(new Date());
    return {
        rows: predictions, windowStart, today, past,
        horizonStart, nextWeekEnd: horizonEnd, growth, lastYearFrom, lastYearTo,
        happenedDays: past ? Math.max(0, Math.min(7, Math.round((realToday - horizonStart) / DAY_MS) + 1)) : 0
    };
}

export function renderTrailUsagePrediction({ root, trails, users, sessions = [], knownTrails = null, errors = {}, now = new Date(), past = false, hikes = null }) {
    const chart = root?.querySelector('#trailUsageChart');
    const note = root?.querySelector('#trailUsageNote');
    const period = root?.querySelector('#trailUsageWindow');
    if (!chart || !note || !period) return;
    chart.setAttribute('aria-busy', String((trails === null || users === null) && !errors.trails && !errors.users));
    if (errors.trails || errors.users) {
        chart.innerHTML = '<div class="empty-state" role="status">Trail usage could not be loaded. Check your connection and admin permissions.</div>';
        note.textContent = '';
        period.textContent = 'Estimated hikes · Next 7 days';
        return;
    }
    if (trails === null || users === null) {
        chart.innerHTML = '<div class="empty-state" role="status">Loading trails and hiking activity...</div>';
        note.textContent = '';
        return;
    }
    const data = predictTrailUsage({ trails, users, sessions, knownTrails, now, past, hikes });
    period.textContent = `Estimated hikes · ${dateText(data.horizonStart)} – ${dateText(data.nextWeekEnd)}${past ? ` · as of ${dateText(data.today)}` : ''}`;
    // Past period: "Actual 41" beside each estimate, so it can be checked.
    const actualText = row => row.actual === null ? ''
        : `Actual: ${numberText(row.actual)} ${row.actual === 1 ? 'hike' : 'hikes'}${data.happenedDays < 7 ? ` (${data.happenedDays} of 7 days so far)` : ''}`;
    if (!data.rows.length) {
        chart.innerHTML = '<div class="empty-state">No registered trails available yet. New trails appear here as they become available in the app.</div>';
        note.textContent = '';
        return;
    }
    const maxEstimate = Math.max(...data.rows.map(row => row.estimate ?? 0), 0);
    chart.innerHTML = data.rows.map(row => {
        const width = row.estimate > 0 && maxEstimate > 0 ? Math.max(2, row.estimate / maxEstimate * 100) : 0;
        const isPeak = maxEstimate > 0 && row.estimate === maxEstimate;
        const history = row.estimate === null
            ? `${numberText(row.hikers)} hikers in saved history · no hikes in the observation period`
            : `${numberText(row.starts)} ${row.starts === 1 ? 'hike' : 'hikes'} · ${numberText(row.recentHikers)} hikers in the observation period`;
        const tip = [
            row.estimate === null ? 'No dated hikes on this trail yet, so there is no forecast.' : `${estimateText(row.estimate)} estimated hikes over ${past ? `${dateText(data.horizonStart)} – ${dateText(data.nextWeekEnd)}` : 'the next 7 days'}`,
            history,
            row.method === 'seasonal'
                ? `Seasonal: ${numberText(row.lastYear)} hikes in the same 2 weeks a year earlier (${dateText(data.lastYearFrom)} – ${dateText(data.lastYearTo - DAY_MS)}) ÷ 2, × ${data.growth.toFixed(2)} for the change in hiking since then`
                : '',
            row.method === 'seasonal' && row.recentRate !== null ? `For comparison, the recent average alone gives ${estimateText(row.recentRate)}` : '',
            row.method !== 'seasonal' && row.baselineStart !== null ? `Observed from ${dateText(row.baselineStart)} to ${dateText(data.today)}` : '',
            row.method !== 'seasonal' && row.baselineDays !== null ? `Rate = hikes / ${row.baselineDays} baseline days × 7; minimum 7 days (under a year of history, so no seasonal estimate yet)` : '',
            actualText(row),
            isPeak ? 'Highest estimated usage among the current trails' : ''
        ].filter(Boolean).join('\n');
        return `<div class="trail-usage-row" data-tip-title="${escapeHtml(row.name)}" data-tip="${escapeHtml(tip)}">
            <div class="trail-usage-head"><strong>${escapeHtml(row.name)}</strong><span class="trail-usage-value${row.estimate === null ? ' is-pending' : ''}">${escapeHtml(estimateText(row.estimate))}</span></div>
            <div class="trail-usage-track" aria-hidden="true"><span class="${isPeak ? 'is-peak' : ''}" style="width:${width}%"></span></div>
            <div class="trail-usage-meta">${escapeHtml(history)}${row.actual === null ? '' : ` · <strong>${escapeHtml(actualText(row))}</strong>`}</div>
            ${row.starts > 0 && row.starts < 5 ? '<span class="low-data">Limited history · fewer than 5 hikes</span>' : ''}
        </div>`;
    }).join('');
    const ready = data.rows.filter(row => row.estimate !== null).length;
    const pending = data.rows.length - ready;
    // Past period: how close the estimates came, all trails together.
    let check = '';
    if (past && data.happenedDays > 0) {
        const estimated = data.rows.reduce((sum, row) => sum + (row.estimate || 0), 0) * data.happenedDays / 7;
        const actual = data.rows.reduce((sum, row) => sum + (row.actual || 0), 0);
        const off = actual ? Math.round(Math.abs(estimated - actual) / actual * 100) : null;
        check = ` Check: ${numberText(Math.round(estimated))} hikes estimated, ${numberText(actual)} actually took place${data.happenedDays < 7 ? ` in the ${data.happenedDays} day${data.happenedDays === 1 ? '' : 's'} so far` : ''}${off === null ? '' : ` (${off}% off)`}.`;
    }
    note.textContent = `${numberText(ready)} ${ready === 1 ? 'trail' : 'trails'} with forecasts${pending ? ` · ${numberText(pending)} with no dated hikes yet` : ''}. `
        + (data.growth !== null
            ? `Each estimate follows the season: the trail’s hikes in the same weeks a year earlier, adjusted by how much hiking has changed since (×${data.growth.toFixed(2)}). Trails with under a year of history use their rate over the last three months.`
            : `Each estimate uses that trail’s hike rate over ${past ? 'that' : 'the current'} month and the previous two, with a minimum seven-day baseline (a seasonal estimate needs a year of history).`)
        + check;
}
