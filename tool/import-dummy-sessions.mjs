// tool/import-dummy-sessions.mjs
// Replaces the imported dummy hike data with the per-hike history of
// PeakPath_Hiker_Sessions_2024-2026.csv (Jan 2024 - Nov 2026).
//
// For every dummy hiker in the CSV's hiker list (users with
// sessionDataSource, matched by username; real app accounts such as "Seth"
// are left untouched):
//   - each CSV row becomes hikeSessions/dummy_<session_id>, shaped like the
//     app's own records (uid, trailName, trailID, startedAt, endedAt,
//     minutes, km, status, startSide on MakTrav) plus source: 'dummy-import';
//   - the profile totals are rebuilt from those rows (hikeCount,
//     completedHikes, partialHikes, hikeTotalKm, hikeTotalMinutes,
//     hikedTrails, hikerType, first / last hike), and the old import's
//     leftovers (traverseStartSide, hikeStarts) are removed so no hike is
//     counted twice;
//   - earlier dummy_* session records not in the CSV are deleted.
// A backup of every profile and dummy session touched is written first.
//
//   node tool/import-dummy-sessions.mjs <csv>          dry run
//   node tool/import-dummy-sessions.mjs <csv> --apply  writes
//
// Uses the Firebase CLI's signed-in account (firebase login).

import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execSync } from 'child_process';

const require = createRequire(import.meta.url);
const DB = 'projects/peakpath-ccd4a/databases/(default)';
const APPLY = process.argv.includes('--apply');
const CSV = process.argv.slice(2).find((a) => !a.startsWith('--'))
  || path.join(os.homedir(), 'Downloads', 'PeakPath_Hiker_Sessions_2024-2026.csv');
const SOURCE_FILE = 'PeakPath_Dummy_Users_with_sessions_2024-2026.pdf';
const KEEP_LIVE = new Set(['Seth']); // real app accounts: keep their own values
const TRAIL_ORDER = ['Flat Rocks Trail', 'Mud Spring Trail', 'Sipit Trail', 'Mariang Makiling Trail', 'Makiling Traverse (MakTrav)'];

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
  : Array.isArray(v) ? { arrayValue: { values: v.map(encode) } }
  : typeof v === 'string' ? { stringValue: v }
  : typeof v === 'boolean' ? { booleanValue: v }
  : Number.isInteger(v) ? { integerValue: String(v) }
  : typeof v === 'number' ? { doubleValue: v }
  : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x)])) } };
const list = async (collection) => {
  let docs = [], token = '';
  do {
    const { body } = await api.get(`${DB}/documents/${collection}?pageSize=300${token ? `&pageToken=${token}` : ''}`);
    docs = docs.concat(body.documents || []); token = body.nextPageToken || '';
  } while (token);
  return docs.map((d) => ({ id: d.name.split('/').pop(), updateTime: d.updateTime, raw: d.fields || {},
    ...Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, plain(v)])) }));
};
const round2 = (n) => Math.round(n * 100) / 100;

// ---- CSV ---------------------------------------------------------------
const lines = fs.readFileSync(CSV, 'utf8').replace(/^﻿/, '').trim().split(/\r?\n/);
const header = lines.shift().split(',');
const rows = lines.map((line) => {
  const cells = line.split(',');
  if (cells.length !== header.length) throw new Error(`Bad CSV line: ${line}`);
  return Object.fromEntries(header.map((h, i) => [h, cells[i].trim()]));
});
const STATUS = { Completed: 'completed', Partial: 'partial', 'Ended early': 'ended' };
rows.forEach((r) => {
  if (!STATUS[r.result]) throw new Error(`Unknown result ${r.result} in ${r.session_id}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) || !/^\d{2}:\d{2}$/.test(r.start_time)) throw new Error(`Bad date in ${r.session_id}`);
});
if (new Set(rows.map((r) => r.session_id)).size !== rows.length) throw new Error('Duplicate session_id in CSV');

// ---- Firestore ---------------------------------------------------------
const [users, trails, sessions] = await Promise.all([list('users'), list('trails'), list('hikeSessions')]);
const trailId = new Map(trails.map((t) => [String(t.Trail || t.name || '').trim().toLowerCase(), t.id]));
const dummies = users.filter((u) => u.sessionDataSource && !KEEP_LIVE.has(u.username));
const byUsername = new Map(dummies.map((u) => [u.username, u]));
if (byUsername.size !== dummies.length) throw new Error('Two dummy profiles share a username');

const csvUsers = [...new Set(rows.map((r) => r.username))];
const unknown = csvUsers.filter((u) => !byUsername.has(u));
if (unknown.length) throw new Error(`CSV hikers with no dummy profile: ${unknown.join(', ')}`);
const badTrails = [...new Set(rows.map((r) => r.trail))].filter((t) => !trailId.has(t.toLowerCase()));
if (badTrails.length) throw new Error(`CSV trails not in Trail Management: ${badTrails.join(', ')}`);

const writes = [];
const profilePlans = [];
const sessionDocs = [];
const sideCounter = new Map();
dummies.forEach((user) => {
  const mine = rows.filter((r) => r.username === user.username)
    .sort((a, b) => `${a.date}T${a.start_time}`.localeCompare(`${b.date}T${b.start_time}`));
  if (mine.length && mine[0].full_name.trim() !== String(user.fullName).trim()) {
    throw new Error(`Name mismatch for ${user.username}: CSV "${mine[0].full_name}" vs profile "${user.fullName}"`);
  }
  mine.forEach((r) => {
    const startedAt = new Date(`${r.date}T${r.start_time}:00+08:00`);
    const minutes = Number(r.duration_min);
    const doc = {
      uid: user.id, trailName: r.trail, trailID: trailId.get(r.trail.toLowerCase()),
      startedAt, endedAt: new Date(startedAt.getTime() + minutes * 60000),
      minutes, km: Number(r.distance_km), status: STATUS[r.result],
      source: 'dummy-import', sessionId: r.session_id, sourceFile: path.basename(CSV)
    };
    // MakTrav: alternate the starting side per hiker (Sipit first).
    if (/maktrav|traverse/i.test(r.trail)) {
      const n = sideCounter.get(user.id) || 0;
      doc.startSide = n % 2 === 0 ? 'Sipit' : 'Mariang Makiling';
      sideCounter.set(user.id, n + 1);
    }
    sessionDocs.push({ id: `dummy_${r.session_id}`, doc });
  });

  const first = mine[0];
  const last = mine[mine.length - 1];
  const firstAt = first ? new Date(`${first.date}T${first.start_time}:00+08:00`) : null;
  const lastAt = last ? new Date(new Date(`${last.date}T${last.start_time}:00+08:00`).getTime() + Number(last.duration_min) * 60000) : null;
  const trailsHiked = TRAIL_ORDER.filter((t) => mine.some((r) => r.trail === t));
  const data = {
    hikeCount: mine.length,
    completedHikes: mine.filter((r) => r.result === 'Completed').length,
    partialHikes: mine.filter((r) => r.result === 'Partial').length,
    hikeTotalKm: round2(mine.reduce((s, r) => s + Number(r.distance_km), 0)),
    hikeTotalMinutes: mine.reduce((s, r) => s + Number(r.duration_min), 0),
    hikedTrails: trailsHiked,
    hikerType: mine.length === 0 ? null : mine.length === 1 ? 'First-time hiker' : 'Repeat hiker',
    firstHikeAt: firstAt, firstHikeTrail: first?.trail ?? null, firstHikeResult: first?.result ?? null,
    lastHikeAt: lastAt, lastHikeTrail: last?.trail ?? null, lastHikeResult: last?.result ?? null
  };
  // The account must exist before its first hike.
  const prev = user.sessionDataSource || {};
  const originalCreated = prev.originalCreatedAt || user.createdAt || null;
  const createdMoved = Boolean(firstAt && originalCreated && originalCreated > firstAt);
  data.createdAt = createdMoved ? firstAt : originalCreated;
  data.sessionDataSource = {
    file: SOURCE_FILE, sessionsFile: path.basename(CSV), sessions: mine.length,
    firstHikeDate: first?.date ?? null, lastHikeDate: last?.date ?? null, datePrecision: 'time',
    originalCreatedAt: originalCreated, ...(createdMoved ? { createdAtMovedTo: 'first hike date' } : {})
  };
  const remove = ['traverseStartSide', 'hikeStarts', 'lastHikeStartedAt', 'lastHikeStartTrail'].filter((k) => k in user.raw);
  profilePlans.push({ user, data, remove });
  const fields = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, encode(v)]));
  writes.push({
    update: { name: `${DB}/documents/users/${user.id}`, fields },
    updateMask: { fieldPaths: [...Object.keys(data), ...remove] },
    currentDocument: { updateTime: user.updateTime }
  });
});

const keepIds = new Set(sessionDocs.map((s) => s.id));
const oldDummySessions = sessions.filter((s) => s.id.startsWith('dummy_'));
oldDummySessions.filter((s) => !keepIds.has(s.id)).forEach((s) => writes.push({ delete: `${DB}/documents/hikeSessions/${s.id}` }));
sessionDocs.forEach(({ id, doc }) => writes.push({
  update: { name: `${DB}/documents/hikeSessions/${id}`, fields: Object.fromEntries(Object.entries(doc).map(([k, v]) => [k, encode(v)])) }
}));

// ---- Report ------------------------------------------------------------
const yearly = {};
rows.forEach((r) => {
  const y = r.date.slice(0, 4);
  const t = yearly[y] || (yearly[y] = { hikes: 0, completed: 0, partial: 0, ended: 0, hikers: new Set(), km: 0, minutes: 0 });
  t.hikes += 1; t[STATUS[r.result]] += 1; t.hikers.add(r.username); t.km += Number(r.distance_km); t.minutes += Number(r.duration_min);
});
console.log(`CSV: ${rows.length} sessions, ${csvUsers.length} hikers.  Dummy profiles: ${dummies.length} (${dummies.length - csvUsers.length} with 0 hikes). Kept live: ${[...KEEP_LIVE].join(', ')}`);
Object.entries(yearly).forEach(([y, t]) => console.log(`  ${y}: ${t.hikes} hikes, ${t.completed} completed, ${t.partial} partial, ${t.ended} ended early, ${t.hikers.size} hikers, ${round2(t.km)} km, ${t.minutes} min`));
console.log(`Writes: ${profilePlans.length} profiles, ${sessionDocs.length} session records, ${oldDummySessions.filter((s) => !keepIds.has(s.id)).length} old dummy sessions deleted.`);
['marvin.salazar', 'joanna.medina', 'juanlopez'].forEach((u) => {
  const p = profilePlans.find((x) => x.user.username === u);
  if (p) console.log(`  ${u}:`, JSON.stringify({ ...p.data, sessionDataSource: undefined }));
});
if (!APPLY) { console.log('Dry run: nothing written. Add --apply to write.'); process.exit(0); }

// ---- Backup, then commit in chunks --------------------------------------
const backupDir = path.join(os.homedir(), 'OneDrive', 'Documents', 'PeakPath-backups');
fs.mkdirSync(backupDir, { recursive: true });
const backupFile = path.join(backupDir, `dummy-before-2024-2026-sessions-${new Date().toISOString().slice(0, 10)}.json`);
fs.writeFileSync(backupFile, JSON.stringify({
  users: dummies.map(({ raw, id }) => ({ id, fields: raw })),
  sessions: oldDummySessions.map(({ raw, id }) => ({ id, fields: raw }))
}, null, 1));
console.log(`Backup: ${backupFile}`);
// Profiles first (they carry update-time preconditions), then sessions.
for (let i = 0; i < writes.length; i += 400) {
  const { body } = await api.post(`${DB}/documents:commit`, { writes: writes.slice(i, i + 400) });
  console.log(`Committed ${body.writeResults.length} writes (${Math.min(i + 400, writes.length)}/${writes.length}).`);
}

// ---- Read back --------------------------------------------------------
const [after, afterSessions] = await Promise.all([list('users'), list('hikeSessions')]);
const savedSessions = afterSessions.filter((s) => s.source === 'dummy-import');
if (savedSessions.length !== sessionDocs.length) throw new Error(`Read-back: ${savedSessions.length} dummy sessions, expected ${sessionDocs.length}`);
profilePlans.forEach(({ user, data }) => {
  const saved = after.find((u) => u.id === user.id);
  ['hikeCount', 'completedHikes', 'partialHikes', 'hikeTotalKm', 'hikeTotalMinutes'].forEach((k) => {
    if (saved[k] !== data[k]) throw new Error(`Read-back ${user.username}.${k}: ${saved[k]} != ${data[k]}`);
  });
  const own = savedSessions.filter((s) => s.uid === user.id).length;
  if (own !== data.hikeCount) throw new Error(`Read-back ${user.username}: ${own} sessions != ${data.hikeCount}`);
});
console.log(`Read-back passed: ${profilePlans.length} profiles and ${savedSessions.length} session records match the CSV.`);
