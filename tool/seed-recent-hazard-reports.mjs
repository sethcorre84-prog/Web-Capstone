// tool/seed-recent-hazard-reports.mjs
// Recent dummy hazard reports, so every Date Reported filter on the Hazard
// Reports page has data: Today, This Week (last 7 days), This Month and
// Older. Reports from the last 8 days up to now, by dummy hikers in User
// Management (on a hike they took that day when there is one). The newest
// are mostly Pending / Verified (HR- numbers), older ones partly Resolved or
// Rejected (RES- / R- numbers). Numbers continue each list in date order, so
// the Hazard Reports page has nothing to renumber; all writes go in ONE
// commit (see memory: the open page renumbers on any gap).
//
//   node tool/seed-recent-hazard-reports.mjs           dry run
//   node tool/seed-recent-hazard-reports.mjs --apply   writes

import { createRequire } from 'module';
import path from 'path';
import { execSync } from 'child_process';

const require = createRequire(import.meta.url);
const DB = 'projects/peakpath-ccd4a/databases/(default)';
const APPLY = process.argv.includes('--apply');
const SEED = 'dummy-hazard-reports-recent';

const FT = path.join(execSync('npm root -g').toString().trim(), 'firebase-tools', 'lib');
const { requireAuth } = require(path.join(FT, 'requireAuth'));
const { Client } = require(path.join(FT, 'apiv2'));
const account = require(path.join(FT, 'auth')).getGlobalDefaultAccount();
if (!account) throw new Error('Run "firebase login" first.');
await requireAuth({ user: account.user, tokens: account.tokens });
const api = new Client({ urlPrefix: 'https://firestore.googleapis.com', apiVersion: 'v1' });

const plain = (v) => v == null ? v : 'stringValue' in v ? v.stringValue : 'integerValue' in v ? Number(v.integerValue)
  : 'doubleValue' in v ? v.doubleValue : 'booleanValue' in v ? v.booleanValue : 'nullValue' in v ? null
  : 'timestampValue' in v ? new Date(v.timestampValue) : 'arrayValue' in v ? (v.arrayValue.values || []).map(plain)
  : 'mapValue' in v ? Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, plain(x)])) : null;
const encode = (v) => v === null || v === undefined ? { nullValue: null }
  : v instanceof Date ? { timestampValue: v.toISOString() }
  : typeof v === 'string' ? { stringValue: v }
  : typeof v === 'boolean' ? { booleanValue: v }
  : Number.isInteger(v) ? { integerValue: String(v) }
  : { doubleValue: v };
const list = async (collection) => {
  let docs = [], token = '';
  do {
    const { body } = await api.get(`${DB}/documents/${collection}?pageSize=300${token ? `&pageToken=${token}` : ''}`);
    docs = docs.concat(body.documents || []); token = body.nextPageToken || '';
  } while (token);
  return docs.map((d) => ({ id: d.name.split('/').pop(), ...Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, plain(v)])) }));
};

let seed = 20261202;
const rand = () => {
  seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (items) => items[Math.floor(rand() * items.length)];
const weighted = (pairs) => {
  let r = rand() * pairs.reduce((s, [, w]) => s + w, 0);
  for (const [value, w] of pairs) { r -= w; if (r <= 0) return value; }
  return pairs[pairs.length - 1][0];
};
const HOUR = 3600e3;
const appTimestamp = (date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.month} ${p.day}, ${p.year} ${p.hour}:${p.minute}`;
};
const manilaDay = (date) => date.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
// A Philippine-time moment on a given day (YYYY-MM-DD) at hour h.
const manilaAt = (day, h) => new Date(`${day}T${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}:00+08:00`);

const [users, sessions, reports] = await Promise.all([list('users'), list('hikeSessions'), list('reports')]);
if (reports.some((r) => r.seed === SEED)) throw new Error('Recent dummy reports are already in Firestore.');
const userById = new Map(users.map((u) => [u.id, u]));
const dummySessions = sessions.filter((s) => s.id.startsWith('dummy_') && s.startedAt instanceof Date && userById.get(s.uid)?.seed === 'dummy-hikers-2024-2026');
const recentHikers = [...new Set(dummySessions.filter((s) => manilaDay(s.startedAt) >= '2026-10-01').map((s) => s.uid))];

// Wording and places from the existing reports.
const samples = reports.filter((r) => r.seed === 'dummy-hazard-reports-2024-2026' || r.reportedById);
const resolutionNotes = [...new Set(reports.map((r) => r.resolutionNote).filter(Boolean))];
const rejectNotes = [...new Set(reports.filter((r) => r.status === 'rejected').map((r) => r.statusNote).filter(Boolean))];

const now = new Date();
const today = manilaDay(now);
const nowHour = Number(now.toLocaleTimeString('en-GB', { timeZone: 'Asia/Manila', hour12: false }).slice(0, 2)) + Number(now.toLocaleTimeString('en-GB', { timeZone: 'Asia/Manila' }).slice(3, 5)) / 60;
const dayBack = (n) => manilaDay(new Date(now.getTime() - n * 24 * HOUR));

// Days and how many reports each gets: today, then back to 8 days ago (just
// outside This Week, still This Month only if the month allows).
const plan = [[0, 6], [1, 7], [2, 4], [3, 3], [4, 4], [5, 3], [6, 3], [8, 3]];
const created = [];
plan.forEach(([back, count]) => {
  const day = dayBack(back);
  const daySessions = dummySessions.filter((s) => manilaDay(s.startedAt) === day);
  for (let i = 0; i < count; i += 1) {
    // Hiking hours, and nothing later than now for today's reports.
    const latest = back === 0 ? Math.max(5.2, nowHour - 0.2) : 17;
    let session = daySessions.length ? pick(daySessions) : null;
    let at = session
      ? new Date(session.startedAt.getTime() + (0.15 + rand() * 0.7) * Math.max(20, session.minutes || 120) * 60e3)
      : manilaAt(day, 5 + rand() * (latest - 5));
    if (at > now) { session = null; at = manilaAt(day, 5 + rand() * (latest - 5)); }
    const user = userById.get(session ? session.uid : pick(recentHikers));
    const base = pick(samples.filter((r) => r.trail && Number.isFinite(r.latitude)));
    const jitter = () => (rand() - 0.5) * 0.0003;
    const lat = Number((base.latitude + jitter()).toFixed(6));
    const lng = Number((base.longitude + jitter()).toFixed(6));
    const trail = session?.trailName || base.trail;
    const sameTrail = samples.filter((r) => r.trail === trail && Number.isFinite(r.latitude));
    const spot = sameTrail.length ? pick(sameTrail) : base;
    const report = {
      hazardType: base.hazardType,
      description: base.description,
      riskLevel: base.riskLevel || 'Medium',
      trail,
      latitude: Number((spot.latitude + jitter()).toFixed(6)),
      longitude: Number((spot.longitude + jitter()).toFixed(6)),
      reportedBy: user.fullName,
      reportedById: user.id,
      contact: user.phone || (user.phoneE164 || '').replace(/^\+63/, '0'),
      timestamp: appTimestamp(at),
      createdAt: at,
      updatedAt: at,
      seed: SEED
    };
    void lat; void lng;
    report.location = `${report.latitude.toFixed(6)}, ${report.longitude.toFixed(6)}`;
    if (session) report.hikeSessionId = session.id;
    // Newer reports are still open; older ones are partly dealt with.
    const status = back === 0 ? weighted([['pending', 4], ['verified', 2]])
      : back <= 2 ? weighted([['pending', 3], ['verified', 4], ['resolved', 1], ['rejected', 1]])
        : weighted([['pending', 1], ['verified', 4], ['resolved', 3], ['rejected', 2]]);
    report.status = status;
    const after = (hours) => new Date(Math.min(now.getTime() - 60e3, at.getTime() + hours * HOUR));
    if (status !== 'pending' && status !== 'rejected') Object.assign(report, { verifiedAt: after(1 + rand() * 8), verifiedBy: 'Admin' });
    if (status === 'resolved') {
      const resolvedAt = after(12 + rand() * 48);
      Object.assign(report, { resolvedAt, resolvedBy: 'Admin', resolutionNote: pick(resolutionNotes), updatedAt: resolvedAt });
    }
    if (status === 'rejected') {
      const rejectedAt = after(2 + rand() * 20);
      Object.assign(report, { rejectedAt, rejectedBy: 'Admin', statusNote: pick(rejectNotes), updatedAt: rejectedAt });
    }
    if (report.verifiedAt) report.updatedAt = report.resolvedAt || report.verifiedAt;
    created.push(report);
  }
});
created.sort((a, b) => a.createdAt - b.createdAt);

// Numbers: each list continues after its highest number this year.
const year = today.slice(0, 4);
const highest = (prefix) => reports.reduce((max, r) => {
  const m = new RegExp(`^${prefix}-${year}-(\\d+)$`).exec(r.reportId || '');
  return m ? Math.max(max, Number(m[1])) : max;
}, 0);
const next = { HR: highest('HR'), RES: highest('RES'), R: highest('R') };
const enteredAt = (r) => (r.resolvedAt || r.rejectedAt || r.createdAt).getTime();
// Active list by report date; closed lists by the date they were closed.
['HR', 'RES', 'R'].forEach((prefix) => {
  created
    .filter((r) => (prefix === 'HR' ? ['pending', 'verified'].includes(r.status) : prefix === 'RES' ? r.status === 'resolved' : r.status === 'rejected'))
    .sort((a, b) => (prefix === 'HR' ? a.createdAt - b.createdAt : enteredAt(a) - enteredAt(b)))
    .forEach((r) => { next[prefix] += 1; r.reportId = `${prefix}-${year}-${String(next[prefix]).padStart(4, '0')}`; });
});

const filterOf = (r) => {
  const d = manilaDay(r.createdAt);
  return [d === today && 'Today', r.createdAt >= new Date(now.getTime() - 7 * 24 * HOUR) && 'This Week', d.slice(0, 7) === today.slice(0, 7) && 'This Month'].filter(Boolean).join(' + ') || 'Older';
};
console.log(`New reports: ${created.length}`);
created.forEach((r) => console.log(`${r.reportId.padEnd(14)} ${r.timestamp.padEnd(24)} ${r.status.padEnd(9)} ${r.hazardType.padEnd(26)} ${r.trail.padEnd(28)} ${r.reportedBy}  [${filterOf(r)}]`));
if (!APPLY) { console.log('\nDry run. Add --apply to write.'); process.exit(0); }

const writes = created.map((r, i) => ({
  update: { name: `${DB}/documents/reports/dummy_hz_recent_${String(i + 1).padStart(3, '0')}`, fields: Object.fromEntries(Object.entries(r).map(([k, v]) => [k, encode(v)])) }
}));
await api.post(`${DB}/documents:commit`, { writes });
console.log(`Committed ${writes.length} reports in one write.`);
await new Promise((r) => setTimeout(r, 8000));
const after = await list('reports');
const ids = after.map((r) => r.reportId);
console.log(`Reports now: ${after.length}. Duplicate IDs: ${ids.filter((x, i) => ids.indexOf(x) !== i).join(', ') || 'none'}.`);
const ours = after.filter((r) => r.seed === SEED);
console.log(`Recent reports still numbered as written: ${ours.filter((r) => created.some((c) => c.reportId === r.reportId && c.timestamp === r.timestamp)).length} / ${ours.length}`);
