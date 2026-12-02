// tool/seed-dummy-emergencies.mjs
// Dummy Emergency Monitoring alerts, January 2024 to today: SOS alerts and
// Lost / Missing reports by the dummy hikers in User Management, each raised
// during a hike that hiker really took (hikeSessions/dummy_*), on that trail.
// About one alert per 60 hikes, so busy months have more. Shaped like the
// app's alerts (sos_service.dart) and the portal's respond / resolve writes,
// so the table, map, trends and Recent Emergency Activities (raised,
// response started, resolved, cancelled) all read them.
//
// Statuses: resolved (with response and resolution times, who handled it,
// people assisted) or cancelled by the hiker (a false alarm). Recent days get
// a few too, one still "responding". None is left "active": an active alert
// sounds the SOS alarm on every open portal page.
//
//   node tool/seed-dummy-emergencies.mjs           dry run
//   node tool/seed-dummy-emergencies.mjs --apply   writes

import { createRequire } from 'module';
import path from 'path';
import { execSync } from 'child_process';

const require = createRequire(import.meta.url);
const DB = 'projects/peakpath-ccd4a/databases/(default)';
const APPLY = process.argv.includes('--apply');
const SEED = 'dummy-emergencies-2024-2026';
const HIKES_PER_ALERT = 60;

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

let seed = 20240315;
const rand = () => {
  seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (items) => items[Math.floor(rand() * items.length)];
const between = (a, b) => a + rand() * (b - a);
const MIN = 60e3;
const manilaDay = (date) => date.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
const manilaMonth = (date) => manilaDay(date).slice(0, 7);

console.log('Reading users, hike sessions, trails, reports and alerts…');
const [users, sessions, trails, reports, alerts] = await Promise.all([list('users'), list('hikeSessions'), list('trails'), list('reports'), list('emergency')]);
if (alerts.some((a) => a.seed === SEED)) throw new Error('Dummy emergency alerts are already in Firestore.');
const userById = new Map(users.map((u) => [u.id, u]));
const isDummy = (uid) => userById.get(uid)?.seed === 'dummy-hikers-2024-2026';
const dummySessions = sessions.filter((s) => s.id.startsWith('dummy_') && isDummy(s.uid) && s.startedAt instanceof Date && s.trailName)
  .sort((a, b) => a.startedAt - b.startedAt);
const trailIdByName = new Map(trails.map((t) => [t.Trail, t.id]));

// Points on each trail, from the hazard reports filed there.
const pointsByTrail = new Map();
reports.forEach((r) => {
  if (!r.trail || !Number.isFinite(r.latitude) || !Number.isFinite(r.longitude)) return;
  if (!pointsByTrail.has(r.trail)) pointsByTrail.set(r.trail, []);
  pointsByTrail.get(r.trail).push([r.latitude, r.longitude]);
});
const spotOn = (trail) => {
  const [lat, lng] = pick(pointsByTrail.get(trail) || [[14.136, 121.197]]);
  return { latitude: lat + (rand() - 0.5) * 0.0008, longitude: lng + (rand() - 0.5) * 0.0008 };
};

const phoneOf = (user) => user.phone || (user.phoneE164 || '').replace(/^\+63/, '0');
const RESPONDERS = ['CITY ENRO', 'MCME Rangers', 'Los Baños MDRRMO', 'Calamba CDRRMO', 'Sto. Tomas CDRRMO'];
const SOS_NOTES = [
  'Hiker had a sprained ankle; rangers assisted them down to the jump-off.',
  'Dehydration and exhaustion; given water and escorted back safely.',
  'Hiker slipped on a muddy section; minor scrapes treated on site.',
  'Leg cramps on the ascent; rested with rangers, then walked down.',
  'Hiker felt dizzy from the heat; monitored and escorted back.',
  'Bee sting with swelling; first aid given, no allergic reaction.',
  'Group got caught by heavy rain; rangers guided them to shelter and down.',
  'Knee injury on the descent; carried out on a stretcher and turned over to the rescue unit.',
  'Hiker was escorted back safely.'
];
const LOST_NOTES = [
  'Found off the marked trail near a junction; escorted back to the group.',
  'Hiker had taken a wrong turn; located by rangers and reunited with the team.',
  'Phone battery ran out; hiker reached the jump-off on their own and checked in.',
  'Separated from the team in fog; found waiting at the next station.',
  'Located at the summit area and walked down with rangers.'
];
const CANCEL_MESSAGES = ['SOS sent from the PeakPath app.'];

/* One alert from a hike: an SOS by the hiker, or a Lost / Missing report by a
   teammate on the same trail that day (else filed from the hiker's account). */
const makeAlert = (session, { status, at = null }) => {
  const user = userById.get(session.uid);
  const minutes = Math.max(30, Number(session.minutes) || 150);
  const created = at || new Date(session.startedAt.getTime() + between(0.2, 0.85) * minutes * MIN);
  const lost = rand() < 0.3;
  const spot = spotOn(session.trailName);
  const alert = {
    type: lost ? 'Lost' : 'SOS',
    status,
    userId: user.id,
    hikerName: user.fullName,
    phone: phoneOf(user),
    trailID: trailIdByName.get(session.trailName) || '',
    trailName: session.trailName,
    latitude: Number(spot.latitude.toFixed(7)),
    longitude: Number(spot.longitude.toFixed(7)),
    accuracy: Number(between(3, 25).toFixed(1)),
    createdAt: created,
    updatedAt: created,
    groupSize: rand() < 0.35 ? 2 + Math.floor(rand() * 3) : 1,
    seed: SEED,
    hikeSessionId: session.id.startsWith('dummy_') ? session.id : undefined
  };
  if (lost) {
    // A teammate on the same trail the same day reports the hiker missing.
    const mates = dummySessions.filter((s) => s.uid !== user.id && s.trailName === session.trailName && manilaDay(s.startedAt) === manilaDay(session.startedAt));
    const reporter = mates.length ? userById.get(pick(mates).uid) : null;
    Object.assign(alert, {
      missingUserId: user.id,
      reportSource: reporter ? 'team' : 'app',
      lastSeenAt: new Date(created.getTime() - between(15, 90) * MIN),
      message: reporter
        ? `${reporter.fullName} reported ${user.fullName} missing on ${session.trailName}.`
        : `${user.fullName} was reported missing on ${session.trailName}.`
    });
    if (reporter) Object.assign(alert, { userId: reporter.id, reportedById: reporter.id, reportedByName: reporter.fullName });
  } else {
    alert.message = 'SOS sent from the PeakPath app.';
  }
  if (status === 'cancelled') {
    const cancelledAt = new Date(created.getTime() + between(0.3, 4) * MIN);
    Object.assign(alert, { type: 'SOS', cancelledAt, updatedAt: cancelledAt, message: pick(CANCEL_MESSAGES) });
    delete alert.missingUserId; delete alert.reportSource; delete alert.lastSeenAt;
    delete alert.reportedById; delete alert.reportedByName;
    alert.userId = user.id;
    return alert;
  }
  const respondedAt = new Date(created.getTime() + between(2, 25) * MIN);
  const responder = pick(RESPONDERS);
  Object.assign(alert, { respondedAt, respondedBy: responder, updatedAt: respondedAt });
  if (status === 'resolved') {
    const resolvedAt = new Date(respondedAt.getTime() + (lost ? between(60, 480) : between(20, 240)) * MIN);
    Object.assign(alert, {
      resolvedAt, resolvedBy: responder, updatedAt: resolvedAt,
      peopleAssisted: alert.groupSize,
      resolutionNote: pick(lost ? LOST_NOTES : SOS_NOTES)
    });
  }
  return alert;
};

// ---- History: one alert per ~60 hikes each month --------------------------
const byMonth = new Map();
dummySessions.forEach((s) => {
  const key = manilaMonth(s.startedAt);
  if (!byMonth.has(key)) byMonth.set(key, []);
  byMonth.get(key).push(s);
});
const created = [];
const now = new Date();
const recentFrom = now.getTime() - 7 * 24 * 3600e3;
[...byMonth.keys()].sort().forEach((key) => {
  const pool = byMonth.get(key).filter((s) => s.startedAt.getTime() < recentFrom);
  const count = Math.round(byMonth.get(key).length / HIKES_PER_ALERT);
  for (let i = 0; i < count && pool.length; i += 1) {
    const session = pool.splice(Math.floor(rand() * pool.length), 1)[0];
    created.push(makeAlert(session, { status: rand() < 0.18 ? 'cancelled' : 'resolved' }));
  }
});

// ---- The last 7 days and today ----------------------------------------------
const today = manilaDay(now);
const recentSessions = dummySessions.filter((s) => s.startedAt.getTime() >= recentFrom);
const recentHikers = [...new Set(dummySessions.filter((s) => manilaMonth(s.startedAt) >= '2026-10').map((s) => s.uid))];
const manilaAt = (day, hour) => new Date(`${day}T${String(Math.floor(hour)).padStart(2, '0')}:${String(Math.floor((hour % 1) * 60)).padStart(2, '0')}:00+08:00`);
const nowHour = Number(now.toLocaleTimeString('en-GB', { timeZone: 'Asia/Manila', hour12: false }).slice(0, 2));
const fakeSession = (day, hour) => {
  const uid = pick(recentHikers);
  const last = dummySessions.filter((s) => s.uid === uid).pop();
  return { id: 'recent', uid, trailName: last.trailName, startedAt: manilaAt(day, hour), minutes: 180 };
};
for (let i = 0; i < 4 && recentSessions.length; i += 1) {
  created.push(makeAlert(recentSessions.splice(Math.floor(rand() * recentSessions.length), 1)[0], { status: i === 0 ? 'cancelled' : 'resolved' }));
}
const yesterday = manilaDay(new Date(now.getTime() - 24 * 3600e3));
created.push(makeAlert(fakeSession(yesterday, 7.5), { status: 'resolved' }));
created.push(makeAlert(fakeSession(yesterday, 13), { status: 'resolved' }));
// Today: one handled and closed, one still being responded to.
const latest = Math.max(6.5, nowHour - 1.5);
created.push(makeAlert(fakeSession(today, Math.max(5.5, latest - 4)), { status: 'resolved', at: manilaAt(today, Math.max(6, latest - 3)) }));
created.push(makeAlert(fakeSession(today, Math.max(5.5, latest - 1)), { status: 'responding', at: manilaAt(today, latest) }));
// Nothing may be dated after now.
created.forEach((a) => {
  ['respondedAt', 'resolvedAt', 'updatedAt'].forEach((k) => { if (a[k] && a[k] > now) a[k] = new Date(now.getTime() - 60e3); });
  if (a.createdAt > now) a.createdAt = new Date(now.getTime() - 30 * MIN);
});
created.sort((a, b) => a.createdAt - b.createdAt);

// ---- Summary ----------------------------------------------------------------
const tally = (items, fn) => items.reduce((m, x) => { const k = fn(x); m[k] = (m[k] || 0) + 1; return m; }, {});
console.log(`New alerts: ${created.length}`);
console.log(' per year:', tally(created, (a) => manilaDay(a.createdAt).slice(0, 4)));
console.log(' type:', tally(created, (a) => a.type), ' status:', tally(created, (a) => a.status));
console.log(' trail:', tally(created, (a) => a.trailName));
console.log(' activity events (raised + responded + resolved + cancelled):',
  created.length + created.filter((a) => a.respondedAt).length + created.filter((a) => a.resolvedAt).length + created.filter((a) => a.cancelledAt).length);
console.log(' every named hiker in User Management:', created.every((a) => userById.has(a.missingUserId || a.userId)));
created.slice(-6).forEach((a) => console.log(`  ${a.createdAt.toISOString()} ${a.type.padEnd(4)} ${a.status.padEnd(10)} ${a.hikerName} @ ${a.trailName}${a.reportedByName ? ` (reported by ${a.reportedByName})` : ''}`));
if (!APPLY) { console.log('\nDry run. Add --apply to write.'); process.exit(0); }

const writes = created.map((a, i) => ({
  update: {
    name: `${DB}/documents/emergency/dummy_em_${String(i + 1).padStart(4, '0')}`,
    fields: Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined).map(([k, v]) => [k, encode(v)]))
  }
}));
for (let i = 0; i < writes.length; i += 400) {
  await api.post(`${DB}/documents:commit`, { writes: writes.slice(i, i + 400) });
  console.log(`Committed ${Math.min(i + 400, writes.length)} / ${writes.length}`);
}
const after = await list('emergency');
console.log(`Alerts now: ${after.length} (${after.filter((a) => a.seed === SEED).length} dummy).`);
