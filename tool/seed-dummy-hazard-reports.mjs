// tool/seed-dummy-hazard-reports.mjs
// Dummy hazard reports for January 2024 – August 2026, made by the dummy
// hikers in User Management, on hikes they really took (hikeSessions/dummy_*):
// each report is filed during one of the hiker's hikes, on that trail, at a
// point along the trail. About one report per 11 hikes, so busy months have
// more reports; rainy-season months (June–November) lean to mud, landslides,
// floods and weather.
//
// Also relinks the existing reports whose reporter is no longer in User
// Management (names of the old, deleted dummy hikers) to a dummy hiker who
// hiked that trail closest to the report's date. Reports by real app accounts
// (reportedBy = their username, e.g. "Seth") are left alone.
//
// Every generated report is closed (resolved, rejected or archived), and the
// RES-, R-, AR- and A- numbers are recounted per year in date order, as the
// Hazard Reports page numbers them. Active HR- reports are not touched.
//
//   node tool/seed-dummy-hazard-reports.mjs           dry run
//   node tool/seed-dummy-hazard-reports.mjs --apply   writes (backup first)

import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execSync } from 'child_process';

const require = createRequire(import.meta.url);
const PROJECT = 'peakpath-ccd4a';
const DB = `projects/${PROJECT}/databases/(default)`;
const APPLY = process.argv.includes('--apply');
const SEED = 'dummy-hazard-reports-2024-2026';
const FROM = '2024-01';
const TO = '2026-08'; // September 2026 onward already has reports
const HIKES_PER_REPORT = 11;
const ADMIN_UID = 'Ioz8T7YiZPRfXIgab5jnVaohdXl1'; // archivedBy on the existing archived reports
const BACKUP_DIR = path.join(os.homedir(), 'OneDrive', 'Documents', 'PeakPath-backups');

const FT = path.join(execSync('npm root -g').toString().trim(), 'firebase-tools', 'lib');
const { requireAuth } = require(path.join(FT, 'requireAuth'));
const { Client } = require(path.join(FT, 'apiv2'));
const account = require(path.join(FT, 'auth')).getGlobalDefaultAccount();
if (!account) throw new Error('Run "firebase login" first.');
await requireAuth({ user: account.user, tokens: account.tokens });
const api = new Client({ urlPrefix: 'https://firestore.googleapis.com', apiVersion: 'v1' });

const plain = (v) => v == null ? v : 'stringValue' in v ? v.stringValue : 'integerValue' in v ? Number(v.integerValue)
  : 'doubleValue' in v ? v.doubleValue : 'booleanValue' in v ? v.booleanValue : 'nullValue' in v ? null
  : 'timestampValue' in v ? new Date(v.timestampValue) : 'geoPointValue' in v ? { lat: v.geoPointValue.latitude, lng: v.geoPointValue.longitude }
  : 'arrayValue' in v ? (v.arrayValue.values || []).map(plain)
  : 'mapValue' in v ? Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, plain(x)])) : null;
const encode = (v) => v === null || v === undefined ? { nullValue: null }
  : v instanceof Date ? { timestampValue: v.toISOString() }
  : Array.isArray(v) ? { arrayValue: { values: v.map(encode) } }
  : typeof v === 'string' ? { stringValue: v }
  : typeof v === 'boolean' ? { booleanValue: v }
  : Number.isInteger(v) ? { integerValue: String(v) }
  : typeof v === 'number' ? { doubleValue: v }
  : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x)])) } };
const fieldsOf = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, encode(v)]));
const list = async (collection) => {
  let docs = [], token = '';
  do {
    const { body } = await api.get(`${DB}/documents/${collection}?pageSize=300${token ? `&pageToken=${token}` : ''}`);
    docs = docs.concat(body.documents || []); token = body.nextPageToken || '';
  } while (token);
  return docs.map((d) => ({ id: d.name.split('/').pop(), raw: d.fields || {},
    ...Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, plain(v)])) }));
};

// Seeded random numbers, so every dry run and the real run agree.
let seed = 20240101;
const rand = () => {
  seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (items) => items[Math.floor(rand() * items.length)];
const weighted = (pairs) => {
  const total = pairs.reduce((s, [, w]) => s + w, 0);
  let r = rand() * total;
  for (const [value, w] of pairs) { r -= w; if (r <= 0) return value; }
  return pairs[pairs.length - 1][0];
};
const HOUR = 3600e3;
const DAY = 24 * HOUR;

// "October 28, 2026 05:06" in Philippine time, as the app writes it.
const appTimestamp = (date) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(date).map((p) => [p.type, p.value]));
  return `${parts.month} ${parts.day}, ${parts.year} ${parts.hour}:${parts.minute}`;
};
const manilaMonth = (date) => date.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }).slice(0, 7);

// ---- Read ----------------------------------------------------------------
console.log('Reading users, hike sessions, trails and reports…');
const [users, sessions, trails, reports] = await Promise.all([list('users'), list('hikeSessions'), list('trails'), list('reports')]);
const userById = new Map(users.map((u) => [u.id, u]));
const dummyHikers = users.filter((u) => u.seed === 'dummy-hikers-2024-2026');
const dummySessions = sessions
  .filter((s) => s.id.startsWith('dummy_') && userById.get(s.uid)?.seed === 'dummy-hikers-2024-2026' && s.startedAt instanceof Date && s.trailName)
  .sort((a, b) => a.startedAt - b.startedAt);
console.log(`${users.length} users (${dummyHikers.length} dummy hikers), ${dummySessions.length} dummy hikes, ${trails.length} trails, ${reports.length} reports`);
if (reports.some((r) => r.seed === SEED)) throw new Error('Dummy hazard reports are already in Firestore; nothing to add.');

// Points along each trail, to place a report on it: its drawn route, else its
// checkpoints, else where earlier reports on that trail were.
const toPoint = (p) => {
  if (!p || typeof p !== 'object') return null;
  const lat = Number(p.lat ?? p.latitude ?? p[0]);
  const lng = Number(p.lng ?? p.longitude ?? p[1]);
  return Number.isFinite(lat) && Number.isFinite(lng) && lat > 13 && lat < 15 && lng > 120 && lng < 122 ? { lat, lng } : null;
};
const pointsByTrail = new Map();
trails.forEach((t) => {
  const name = t.Trail;
  let points = (Array.isArray(t.route) ? t.route : []).map(toPoint).filter(Boolean);
  if (points.length < 2) points = (Array.isArray(t.checkpoints) ? t.checkpoints : []).map(toPoint).filter(Boolean);
  if (name && points.length) pointsByTrail.set(name, points);
});
reports.forEach((r) => {
  if (pointsByTrail.has(r.trail) && pointsByTrail.get(r.trail).length > 4) return;
  const p = toPoint({ lat: r.latitude, lng: r.longitude });
  if (!p || !r.trail) return;
  if (!pointsByTrail.has(r.trail)) pointsByTrail.set(r.trail, []);
  pointsByTrail.get(r.trail).push(p);
});
const trailNames = [...new Set(dummySessions.map((s) => s.trailName))];
const missing = trailNames.filter((n) => !pointsByTrail.get(n)?.length);
if (missing.length) throw new Error(`No coordinates for: ${missing.join(', ')}`);
const spotOn = (trail) => {
  const p = pick(pointsByTrail.get(trail));
  const jitter = () => (rand() - 0.5) * 0.0003; // within ~15 m
  return { lat: Number((p.lat + jitter()).toFixed(6)), lng: Number((p.lng + jitter()).toFixed(6)) };
};

// Wording from the reports already in Firestore, per hazard type.
const byType = new Map();
reports.forEach((r) => {
  if (!r.hazardType) return;
  const entry = byType.get(r.hazardType) || { descriptions: new Set(), risks: [] };
  if (r.description) entry.descriptions.add(r.description);
  if (r.riskLevel) entry.risks.push(r.riskLevel);
  byType.set(r.hazardType, entry);
});
const DEFAULT_TEXT = {
  'Slippery Path': 'The path is slippery after the rain. Watch your step.',
  'Mud Path / Slippery Area': 'Deep mud on this stretch. Use trekking poles.',
  Landslide: 'Part of the slope has slid onto the trail. Stay on the inner side.',
  'Fallen Tree': 'A fallen tree is blocking part of the trail. Climb over carefully.',
  Rockfall: 'Loose rocks have fallen on the trail. Pass quickly and watch above.',
  'Weather Issue': 'Heavy rain and strong wind on this part of the trail.',
  Wildlife: 'Monkeys near the trail. Keep food out of sight.',
  'Damaged Signage': 'The trail marker here is broken and hard to read.',
  'Flooded Area': 'Water is pooling across the trail. Cross slowly.',
  Littering: 'Trash left along the trail at this spot.',
  'Steep Climb': 'Very steep and eroded section. Use the ropes.'
};
const RISK = {
  Landslide: [['High', 5], ['Medium', 3], ['Low', 1]], Rockfall: [['High', 4], ['Medium', 4], ['Low', 1]],
  'Fallen Tree': [['Medium', 5], ['High', 2], ['Low', 2]], 'Flooded Area': [['Medium', 4], ['High', 3], ['Low', 2]],
  'Weather Issue': [['Medium', 4], ['High', 3], ['Low', 2]], 'Slippery Path': [['Medium', 5], ['Low', 3], ['High', 1]],
  'Mud Path / Slippery Area': [['Medium', 5], ['Low', 3], ['High', 1]], Wildlife: [['Low', 4], ['Medium', 4], ['High', 1]],
  'Damaged Signage': [['Low', 6], ['Medium', 3]], Littering: [['Low', 8], ['Medium', 1]], 'Steep Climb': [['Medium', 4], ['High', 2], ['Low', 2]]
};
const RAINY = new Set([6, 7, 8, 9, 10, 11]);
const typeWeights = (month) => RAINY.has(month)
  ? [['Slippery Path', 14], ['Mud Path / Slippery Area', 13], ['Landslide', 9], ['Flooded Area', 9], ['Weather Issue', 11], ['Fallen Tree', 7],
     ['Rockfall', 7], ['Wildlife', 6], ['Damaged Signage', 4], ['Littering', 2], ['Steep Climb', 2]]
  : [['Slippery Path', 8], ['Mud Path / Slippery Area', 5], ['Landslide', 3], ['Flooded Area', 2], ['Weather Issue', 5], ['Fallen Tree', 7],
     ['Rockfall', 7], ['Wildlife', 12], ['Damaged Signage', 11], ['Littering', 7], ['Steep Climb', 4]];
const describe = (type) => {
  const known = [...(byType.get(type)?.descriptions || [])];
  return known.length ? pick(known) : DEFAULT_TEXT[type] || 'Hazard on the trail. Take care.';
};
const resolutionNotes = [...new Set(reports.map((r) => r.resolutionNote).filter(Boolean))];
const rejectNotes = [...new Set(reports.filter((r) => r.status !== 'resolved').map((r) => r.statusNote).filter(Boolean))];
if (!resolutionNotes.length) resolutionNotes.push('Conditions have returned to normal on this section.');
if (!rejectNotes.length) rejectNotes.push('Could not be confirmed on the trail.');

const phoneOf = (user) => user.phone || (user.phoneE164 ? user.phoneE164.replace(/^\+63/, '0') : '');

// ---- New reports -----------------------------------------------------------
const sessionsByMonth = new Map();
dummySessions.forEach((s) => {
  const key = manilaMonth(s.startedAt);
  if (key < FROM || key > TO) return;
  if (!sessionsByMonth.has(key)) sessionsByMonth.set(key, []);
  sessionsByMonth.get(key).push(s);
});

const created = [];
[...sessionsByMonth.keys()].sort().forEach((key) => {
  const pool = [...sessionsByMonth.get(key)];
  const count = Math.max(1, Math.round(pool.length / HIKES_PER_REPORT));
  const month = Number(key.slice(5));
  for (let i = 0; i < count && pool.length; i += 1) {
    const session = pool.splice(Math.floor(rand() * pool.length), 1)[0];
    const user = userById.get(session.uid);
    const minutes = Math.max(20, Number(session.minutes) || 120);
    const at = new Date(session.startedAt.getTime() + (0.15 + rand() * 0.7) * minutes * 60e3);
    const type = weighted(typeWeights(month));
    const spot = spotOn(session.trailName);
    const report = {
      reportId: '',
      hazardType: type,
      description: describe(type),
      riskLevel: weighted(RISK[type] || [['Medium', 1]]),
      trail: session.trailName,
      latitude: spot.lat,
      longitude: spot.lng,
      location: `${spot.lat.toFixed(6)}, ${spot.lng.toFixed(6)}`,
      reportedBy: user.fullName,
      reportedById: user.id,
      contact: phoneOf(user),
      timestamp: appTimestamp(at),
      createdAt: at,
      seed: SEED,
      hikeSessionId: session.id
    };
    // Closed, as anything this old would be.
    const outcome = weighted([['resolved', 64], ['resolvedArchived', 8], ['rejected', 22], ['archived', 6]]);
    if (outcome === 'resolved' || outcome === 'resolvedArchived') {
      const verifiedAt = new Date(at.getTime() + (1 + rand() * 20) * HOUR);
      const resolvedAt = new Date(verifiedAt.getTime() + (0.5 + rand() * 6) * DAY);
      Object.assign(report, {
        status: 'resolved', verifiedAt, verifiedBy: 'Admin', resolvedAt, resolvedBy: 'Admin',
        resolutionNote: pick(resolutionNotes), updatedAt: resolvedAt
      });
      if (outcome === 'resolvedArchived') {
        const archivedAt = new Date(resolvedAt.getTime() + (20 + rand() * 60) * DAY);
        Object.assign(report, { archived: true, archivedAt, archivedBy: ADMIN_UID, updatedAt: archivedAt });
      }
    } else {
      const rejectedAt = new Date(at.getTime() + (2 + rand() * 30) * HOUR);
      Object.assign(report, { status: 'rejected', rejectedAt, rejectedBy: 'Admin', statusNote: pick(rejectNotes), updatedAt: rejectedAt });
      if (outcome === 'archived') {
        const archivedAt = new Date(rejectedAt.getTime() + (20 + rand() * 60) * DAY);
        Object.assign(report, { status: 'archived', archivedAt, archivedBy: ADMIN_UID, updatedAt: archivedAt });
      }
    }
    created.push({ id: `dummy_hz_${String(created.length + 1).padStart(4, '0')}`, ...report });
  }
});

// ---- Existing reports by people no longer in User Management ------------
const knownReporters = new Set();
users.forEach((u) => { [u.fullName, u.username].filter(Boolean).forEach((n) => knownReporters.add(n)); });
const orphans = reports.filter((r) => r.reportedBy && r.reportedBy !== 'Anonymous' && !knownReporters.has(r.reportedBy));
const sessionsByTrail = new Map();
dummySessions.forEach((s) => {
  if (!sessionsByTrail.has(s.trailName)) sessionsByTrail.set(s.trailName, []);
  sessionsByTrail.get(s.trailName).push(s);
});
const relinks = orphans.map((r) => {
  const when = r.createdAt instanceof Date ? r.createdAt.getTime() : Date.now();
  const pool = sessionsByTrail.get(r.trail) || dummySessions;
  // The hikers whose hike on that trail was closest to the report, one picked.
  const nearest = [...pool].sort((a, b) => Math.abs(a.startedAt - when) - Math.abs(b.startedAt - when)).slice(0, 8);
  const session = pick(nearest);
  const user = userById.get(session.uid);
  return { id: r.id, from: r.reportedBy, reportedBy: user.fullName, reportedById: user.id, contact: phoneOf(user) };
});

// ---- Report numbers -------------------------------------------------------
// RES / R / AR / A per year, in date order (the date each report entered its
// list), counting the existing reports and the new ones together.
const relinkById = new Map(relinks.map((r) => [r.id, r]));
const all = [...reports.map((r) => ({ ...r, ...(relinkById.get(r.id) || {}), existing: true })), ...created];
const prefixOf = (r) => r.status === 'resolved' ? (r.archived === true ? 'AR' : 'RES') : r.status === 'rejected' ? 'R' : r.status === 'archived' ? 'A' : null;
const yearOf = (r) => (r.createdAt instanceof Date ? r.createdAt : new Date(r.timestamp)).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }).slice(0, 4);
const enteredAt = (r) => (r.archivedAt || r.resolvedAt || r.rejectedAt || r.createdAt || new Date(0)).getTime();
const buckets = new Map();
all.forEach((r) => {
  const prefix = prefixOf(r);
  if (!prefix) return;
  const key = `${prefix}-${yearOf(r)}`;
  if (!buckets.has(key)) buckets.set(key, []);
  buckets.get(key).push(r);
});
const idChanges = new Map(); // existing report id -> new reportId
buckets.forEach((items, key) => {
  items.sort((a, b) => enteredAt(a) - enteredAt(b)).forEach((r, i) => {
    const wanted = `${key}-${String(i + 1).padStart(4, '0')}`;
    if (r.existing) { if (r.reportId !== wanted) idChanges.set(r.id, wanted); } else r.reportId = wanted;
  });
});

// ---- Summary ----------------------------------------------------------------
const tally = (items, fn) => items.reduce((m, x) => { const k = fn(x); m[k] = (m[k] || 0) + 1; return m; }, {});
console.log(`\nNew reports: ${created.length} (${FROM} to ${TO})`);
console.log(' per year:', tally(created, (r) => yearOf(r)));
console.log(' status:', tally(created, (r) => r.archived ? 'resolved (archived)' : r.status));
console.log(' type:', tally(created, (r) => r.hazardType));
console.log(' trail:', tally(created, (r) => r.trail));
console.log(' distinct reporters:', new Set(created.map((r) => r.reportedById)).size);
console.log(' sample:', created.slice(0, 3).map((r) => `${r.reportId} ${r.timestamp} ${r.hazardType} @ ${r.trail} by ${r.reportedBy} (${r.reportedById})`));
console.log(`\nExisting reports relinked to a User Management hiker: ${relinks.length}`);
console.log(' from:', tally(relinks, (r) => r.from));
console.log(`Existing reports renumbered: ${idChanges.size}`);
const unmatchedAfter = all.filter((r) => r.reportedBy && r.reportedBy !== 'Anonymous' && !knownReporters.has(r.reportedBy)).length;
console.log(`Reporters not in User Management afterwards: ${unmatchedAfter}`);

if (!APPLY) { console.log('\nDry run. Add --apply to write.'); process.exit(0); }

// ---- Write ------------------------------------------------------------------
fs.mkdirSync(BACKUP_DIR, { recursive: true });
const backup = path.join(BACKUP_DIR, 'reports-before-dummy-hazards-2026-12-02.json');
fs.writeFileSync(backup, JSON.stringify(reports.map(({ raw, ...r }) => ({ id: r.id, fields: raw })), null, 1));
console.log(`\nBackup: ${backup}`);

const writes = [];
created.forEach(({ id, ...data }) => writes.push({ update: { name: `${DB}/documents/reports/${id}`, fields: fieldsOf(data) } }));
reports.forEach((r) => {
  const link = relinkById.get(r.id);
  const newId = idChanges.get(r.id);
  if (!link && !newId) return;
  const patch = {};
  if (link) Object.assign(patch, { reportedBy: link.reportedBy, reportedById: link.reportedById, contact: link.contact });
  if (newId) patch.reportId = newId;
  writes.push({ update: { name: `${DB}/documents/reports/${r.id}`, fields: fieldsOf(patch) }, updateMask: { fieldPaths: Object.keys(patch) } });
});
for (let i = 0; i < writes.length; i += 400) {
  await api.post(`${DB}/documents:commit`, { writes: writes.slice(i, i + 400) });
  console.log(`Committed ${Math.min(i + 400, writes.length)} / ${writes.length}`);
}

// Read back.
const after = await list('reports');
const ids = after.map((r) => r.reportId);
const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
console.log(`Reports now: ${after.length} (${after.filter((r) => r.seed === SEED).length} dummy). Duplicate IDs: ${dupes.length ? dupes.join(', ') : 'none'}.`);
const knownAfter = after.filter((r) => r.reportedBy && r.reportedBy !== 'Anonymous' && !knownReporters.has(r.reportedBy)).length;
console.log(`Reporters not in User Management: ${knownAfter}`);
