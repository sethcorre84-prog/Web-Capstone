// tool/replace-dummy-hikers.mjs
// Replaces every dummy hiker with the 4,000 hikers of
// PeakPath_Hikers_2024-2026.csv and their hikes in
// PeakPath_Hiker_Sessions_2024-2026.csv (Jan 2024 - Nov 2026).
//
// Removed (backed up first):
//   - the earlier dummy hikers (users with sessionDataSource; real app
//     accounts such as "Seth" are kept), their Firebase sign-in accounts,
//     usernames/, checkIns/, hikeSummaries/ and the notifications they sent;
//   - every hikeSessions/dummy_* record.
// Created:
//   - users/dummy_h0001 ... dummy_h4000: profile only (no sign-in account),
//     seed "dummy-hikers-2024-2026", generated: true. The CSV has only the
//     name, username and registration date, so gender (from the first name),
//     nationality (from the surname of names without a middle initial),
//     birthdate, phone, address and emergency contact are generated,
//     the same for every run. No email: advisories go to every profile with
//     an email, so fake addresses would be mailed.
//   - usernames/{username}, so nobody can sign up with a taken username;
//   - hikeSessions/dummy_<session_id>, shaped like the app's records, with
//     the profile totals rebuilt from them.
//
//   node tool/replace-dummy-hikers.mjs           dry run
//   node tool/replace-dummy-hikers.mjs --apply   writes
//
// Uses the Firebase CLI's signed-in account (firebase login).

import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execSync } from 'child_process';

const require = createRequire(import.meta.url);
const PROJECT = 'peakpath-ccd4a';
const DB = `projects/${PROJECT}/databases/(default)`;
const APPLY = process.argv.includes('--apply');
const DIR = path.join(os.homedir(), 'Downloads');
const HIKERS_CSV = path.join(DIR, 'PeakPath_Hikers_2024-2026.csv');
const SESSIONS_CSV = path.join(DIR, 'PeakPath_Hiker_Sessions_2024-2026.csv');
const SEED = 'dummy-hikers-2024-2026';
const KEEP_LIVE = new Set(['Seth']); // real app accounts
const TRAIL_ORDER = ['Flat Rocks Trail', 'Mud Spring Trail', 'Sipit Trail', 'Mariang Makiling Trail', 'Makiling Traverse (MakTrav)'];

const FT = path.join(execSync('npm root -g').toString().trim(), 'firebase-tools', 'lib');
const { requireAuth } = require(path.join(FT, 'requireAuth'));
const { Client } = require(path.join(FT, 'apiv2'));
const account = require(path.join(FT, 'auth')).getGlobalDefaultAccount();
if (!account) throw new Error('Run "firebase login" first.');
await requireAuth({ user: account.user, tokens: account.tokens });
const api = new Client({ urlPrefix: 'https://firestore.googleapis.com', apiVersion: 'v1' });
const idt = new Client({ urlPrefix: 'https://identitytoolkit.googleapis.com', apiVersion: 'v1' });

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
const round2 = (n) => Math.round(n * 100) / 100;
const pad = (n, w) => String(n).padStart(w, '0');

// ---- CSVs --------------------------------------------------------------
const readCsv = (file) => {
  const lines = fs.readFileSync(file, 'utf8').replace(/^﻿/, '').trim().split(/\r?\n/);
  const header = lines.shift().split(',');
  return lines.map((line) => {
    const cells = line.split(',');
    if (cells.length !== header.length) throw new Error(`Bad line in ${path.basename(file)}: ${line}`);
    return Object.fromEntries(header.map((h, i) => [h, cells[i].trim()]));
  });
};
const hikers = readCsv(HIKERS_CSV);
const rows = readCsv(SESSIONS_CSV);
const STATUS = { Completed: 'completed', Partial: 'partial', 'Ended early': 'ended' };
const byNo = new Map(hikers.map((h) => [h.hiker_no, h]));
if (byNo.size !== hikers.length) throw new Error('Duplicate hiker_no in hikers CSV');
if (new Set(hikers.map((h) => h.username)).size !== hikers.length) throw new Error('Duplicate username in hikers CSV');
if (new Set(rows.map((r) => r.session_id)).size !== rows.length) throw new Error('Duplicate session_id in sessions CSV');
rows.forEach((r) => {
  const h = byNo.get(r.hiker_no);
  if (!h) throw new Error(`${r.session_id}: hiker ${r.hiker_no} not in hikers CSV`);
  if (h.username !== r.username || h.full_name !== r.full_name) throw new Error(`${r.session_id}: name/username differs from hikers CSV`);
  if (!STATUS[r.result]) throw new Error(`Unknown result ${r.result} in ${r.session_id}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) || !/^\d{2}:\d{2}$/.test(r.start_time)) throw new Error(`Bad date in ${r.session_id}`);
  if (r.date < h.registered_date) throw new Error(`${r.session_id} is before ${h.username} registered`);
});

// ---- Generated details (seeded per hiker, so every run gives the same) ---
const rng = (seed) => () => {
  seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (r, list) => list[Math.floor(r() * list.length)];
const FEMALE = new Set(['Abigail', 'Alyssa', 'Ana', 'Andrea', 'Angelica', 'Bea', 'Bianca', 'Camille', 'Carmela', 'Clarisse', 'Czarina',
  'Daniela', 'Denise', 'Emily', 'Erika', 'Faith', 'Grace', 'Hannah', 'Ivy', 'Janelle', 'Jasmine', 'Joanna', 'Kimberly', 'Kristine',
  'Liza', 'Lovely', 'Ma.', 'Mae', 'Maria', 'Mary', 'Nicole', 'Olivia', 'Patricia', 'Pia', 'Princess', 'Rhea', 'Sarah', 'Shiela',
  'Sofia', 'Trisha', 'Yumi', 'Ji-woo', 'Li']);
const NATIONALITY = { Tanaka: 'Japanese', Suzuki: 'Japanese', Zhang: 'Chinese', Liu: 'Chinese', Wang: 'Chinese', Kim: 'Korean',
  Park: 'Korean', Nguyen: 'Vietnamese', Brown: 'British', Wilson: 'British', Johnson: 'American', Smith: 'American',
  Martin: 'French', Tremblay: 'Canadian' };
const PLACES = [
  ['Calamba', 'Laguna', ['Real', 'Parian', 'Lecheria', 'Canlubang', 'Bucal', 'Pansol', 'Mayapa', 'Halang']],
  ['Los Baños', 'Laguna', ['Batong Malake', 'Anos', 'Bambang', 'Mayondon', 'Timugan', 'Maahas', 'San Antonio']],
  ['Bay', 'Laguna', ['Tagumpay', 'Calo', 'Dila', 'Maitim']],
  ['Santa Rosa', 'Laguna', ['Balibago', 'Tagapo', 'Dita', 'Pooc']],
  ['Biñan', 'Laguna', ['San Antonio', 'Canlalay', 'Platero', 'Santo Tomas']],
  ['San Pablo', 'Laguna', ['San Rafael', 'Del Remedio', 'San Jose', 'San Gabriel']],
  ['Santo Tomas', 'Batangas', ['Poblacion', 'San Bartolome', 'Santa Anastacia', 'San Roque']],
  ['Tanauan', 'Batangas', ['Darasa', 'Sambat', 'Pantay Bata']],
  ['Lipa', 'Batangas', ['Marawoy', 'Sabang', 'Tambo']],
  ['Quezon City', 'Metro Manila', ['Diliman', 'Commonwealth', 'Teachers Village']],
  ['Manila', 'Metro Manila', ['Sampaloc', 'Malate', 'Ermita']]
];
const STREETS = ['Rizal St.', 'Mabini St.', 'Luna St.', 'Bonifacio St.', 'Del Pilar St.', 'Burgos St.', 'Lopez Ave.', 'National Hwy.', 'Quezon Ave.', 'Aguinaldo St.'];
const SUBDS = ['', '', '', 'Villa Rosa Subd.', 'Grand Riviera Subd.', 'Southville', 'Carmel Homes', 'Juliana Subd.'];
const STAYS = [
  ['Host: 22 Rizal St., Brgy. Real', 'Real', 'Calamba', 'Laguna'],
  ['Unit 4B, Grove Residences, Lopez Ave.', 'Batong Malake', 'Los Baños', 'Laguna'],
  ['Trees Lodge, Lopez Ave.', 'Batong Malake', 'Los Baños', 'Laguna'],
  ['Host: 8 Mabini St., Brgy. Bucal', 'Bucal', 'Calamba', 'Laguna'],
  ['Hotel Marciano, National Hwy.', 'Pansol', 'Calamba', 'Laguna']
];
const PREFIXES = ['0917', '0918', '0919', '0927', '0928', '0956', '0961', '0977', '0991', '0995', '0998', '0999', '0905', '0906', '0915', '0916'];
const FIRSTS = [...new Set(hikers.map((h) => h.full_name.split(' ')[0]))].filter((n) => !/-/.test(n) && n !== 'Ma.');
const SURNAMES = [...new Set(hikers.filter((h) => / [A-Z]\. /.test(h.full_name)).map((h) => h.full_name.replace(/ (Jr\.|II|III)$/, '').split(' ').at(-1)))];
const phoneFor = (r) => pick(r, PREFIXES) + pad(Math.floor(r() * 1e7), 7);

function generated(h) {
  const r = rng(Number(h.hiker_no) * 7919 + 17);
  const first = h.full_name.split(' ')[0];
  const filipino = / [A-Z]\. /.test(h.full_name);
  const nationality = filipino ? 'Filipino' : NATIONALITY[h.full_name.split(' ').at(-1)];
  if (!nationality) throw new Error(`No nationality rule for ${h.full_name}`);
  const reg = new Date(`${h.registered_date}T00:00:00+08:00`);
  const age = 18 + Math.floor(Math.pow(r(), 1.6) * 45); // most hikers 20-40
  const birth = new Date(Date.UTC(reg.getUTCFullYear() - age - 1, 0, 1) + Math.floor(r() * 365) * 86400000);
  birth.setUTCHours(0, 0, 0, 0);
  let addressParts;
  if (filipino) {
    const [city, province, brgys] = pick(r, PLACES);
    const subd = pick(r, SUBDS);
    addressParts = { street: `${1 + Math.floor(r() * 300)} ${pick(r, STREETS)}${subd ? `, ${subd}` : ''}`, barangay: pick(r, brgys), city, province };
  } else {
    const [street, barangay, city, province] = pick(r, STAYS);
    addressParts = { street, barangay, city, province };
  }
  const phone = phoneFor(r);
  const ecName = `${pick(r, FIRSTS)} ${String.fromCharCode(65 + Math.floor(r() * 26))}. ${pick(r, SURNAMES)}`;
  const ecPhone = phoneFor(r);
  return {
    gender: FEMALE.has(first) ? 'Female' : 'Male',
    nationality,
    birthdate: birth,
    phone, phoneE164: `+63${phone.slice(1)}`,
    address: `${addressParts.street}, ${addressParts.barangay}, ${addressParts.city}, ${addressParts.province}`,
    addressParts,
    emergencyContactName: ecName, emergencyContactPhone: ecPhone, emergencyContact: `${ecName} · ${ecPhone}`,
    signupMinute: 6 * 60 + Math.floor(r() * 15 * 60) // registered between 06:00 and 21:00
  };
}

// ---- Firestore now ------------------------------------------------------
const [users, trails, sessions, summaries, checkIns, usernames, notifs] = await Promise.all(
  ['users', 'trails', 'hikeSessions', 'hikeSummaries', 'checkIns', 'usernames', 'communityNotifications'].map(list));
const trailId = new Map(trails.map((t) => [String(t.Trail || t.name || '').trim().toLowerCase(), t.id]));
const badTrails = [...new Set(rows.map((r) => r.trail))].filter((t) => !trailId.has(t.toLowerCase()));
if (badTrails.length) throw new Error(`Trails not in Trail Management: ${badTrails.join(', ')}`);

const isRole = (u, role) => String(u.role || '').trim().toLowerCase() === role;
const oldDummies = users.filter((u) => isRole(u, 'hiker') && !KEEP_LIVE.has(u.username) && (u.sessionDataSource || u.seed === SEED));
const oldIds = new Set(oldDummies.map((u) => u.id));
const oldAuthIds = oldDummies.filter((u) => u.seed !== SEED).map((u) => u.id);

// Usernames already taken by anyone who stays.
const taken = new Set(users.filter((u) => !oldIds.has(u.id)).map((u) => String(u.username || '').toLowerCase()));
usernames.filter((d) => !oldIds.has(d.uid)).forEach((d) => taken.add(d.id.toLowerCase()));
const renamed = [];

const userWrites = [], sessionDocs = [], profiles = [];
const sideCounter = new Map();
const byHiker = new Map();
rows.forEach((r) => { if (!byHiker.has(r.hiker_no)) byHiker.set(r.hiker_no, []); byHiker.get(r.hiker_no).push(r); });

hikers.forEach((h) => {
  const id = `dummy_h${pad(h.hiker_no, 4)}`;
  let username = h.username;
  if (taken.has(username.toLowerCase())) {
    username = `${h.username}${h.hiker_no}`;
    renamed.push(`${h.username} -> ${username} (taken by an account that stays)`);
  }
  const g = generated(h);
  const mine = (byHiker.get(h.hiker_no) || []).sort((a, b) => `${a.date}T${a.start_time}`.localeCompare(`${b.date}T${b.start_time}`));
  mine.forEach((r) => {
    const startedAt = new Date(`${r.date}T${r.start_time}:00+08:00`);
    const minutes = Number(r.duration_min);
    const doc = {
      uid: id, trailName: r.trail, trailID: trailId.get(r.trail.toLowerCase()),
      startedAt, endedAt: new Date(startedAt.getTime() + minutes * 60000),
      minutes, km: Number(r.distance_km), status: STATUS[r.result],
      source: 'dummy-import', sessionId: r.session_id, sourceFile: path.basename(SESSIONS_CSV)
    };
    if (/maktrav|traverse/i.test(r.trail)) { // alternate the starting side per hiker, Sipit first
      const n = sideCounter.get(id) || 0;
      doc.startSide = n % 2 === 0 ? 'Sipit' : 'Mariang Makiling';
      sideCounter.set(id, n + 1);
    }
    sessionDocs.push({ id: `dummy_${r.session_id}`, doc });
  });
  const first = mine[0], last = mine[mine.length - 1];
  const firstAt = first ? new Date(`${first.date}T${first.start_time}:00+08:00`) : null;
  const lastAt = last ? new Date(new Date(`${last.date}T${last.start_time}:00+08:00`).getTime() + Number(last.duration_min) * 60000) : null;
  let createdAt = new Date(new Date(`${h.registered_date}T00:00:00+08:00`).getTime() + g.signupMinute * 60000);
  if (firstAt && createdAt > firstAt) createdAt = new Date(firstAt.getTime() - 30 * 60000); // signed up before the first hike
  const { signupMinute, ...details } = g;
  const profile = {
    id, uid: id, username, fullName: h.full_name, role: 'hiker', status: 'Active',
    email: null, emailVerified: false, phoneLinked: false, checkIns: false, avatarUrl: null,
    ...details, createdAt,
    hikeCount: mine.length,
    completedHikes: mine.filter((r) => r.result === 'Completed').length,
    partialHikes: mine.filter((r) => r.result === 'Partial').length,
    hikeTotalKm: round2(mine.reduce((s, r) => s + Number(r.distance_km), 0)),
    hikeTotalMinutes: mine.reduce((s, r) => s + Number(r.duration_min), 0),
    hikedTrails: TRAIL_ORDER.filter((t) => mine.some((r) => r.trail === t)),
    hikerType: mine.length === 0 ? null : mine.length === 1 ? 'First-time hiker' : 'Repeat hiker',
    firstHikeAt: firstAt, firstHikeTrail: first?.trail ?? null, firstHikeResult: first?.result ?? null,
    lastHikeAt: lastAt, lastHikeTrail: last?.trail ?? null, lastHikeResult: last?.result ?? null,
    seed: SEED, generated: true,
    sessionDataSource: {
      file: path.basename(HIKERS_CSV), sessionsFile: path.basename(SESSIONS_CSV), hikerNo: Number(h.hiker_no),
      registeredDate: h.registered_date, sessions: mine.length, firstHikeDate: first?.date ?? null,
      lastHikeDate: last?.date ?? null, datePrecision: 'time',
      generatedFields: ['gender', 'nationality', 'birthdate', 'phone', 'address', 'emergencyContact']
    }
  };
  profiles.push(profile);
  userWrites.push({ update: { name: `${DB}/documents/users/${id}`, fields: fieldsOf(profile) } });
  userWrites.push({ update: { name: `${DB}/documents/usernames/${username}`,
    fields: fieldsOf({ uid: id, email: null, phoneE164: profile.phoneE164, phoneLinked: false, seed: SEED }) } });
});

// Removals. A record rewritten below is not deleted first (one write per document per commit).
const newSessionIds = new Set(sessionDocs.map((s) => s.id));
const newUsernames = new Set(profiles.map((p) => p.username));
const newIds = new Set(profiles.map((p) => p.id));
const gone = {
  users: oldDummies.filter((u) => !newIds.has(u.id)),
  sessions: sessions.filter((s) => s.id.startsWith('dummy_') && !newSessionIds.has(s.id)),
  summaries: summaries.filter((s) => oldIds.has(s.id)),
  checkIns: checkIns.filter((c) => oldIds.has(c.id) || oldIds.has(c.uid)),
  usernames: usernames.filter((d) => oldIds.has(d.uid) && !newUsernames.has(d.id)),
  notifications: notifs.filter((n) => oldIds.has(n.actorId) || oldIds.has(n.recipientId))
};
const COLL = { users: 'users', sessions: 'hikeSessions', summaries: 'hikeSummaries', checkIns: 'checkIns', usernames: 'usernames', notifications: 'communityNotifications' };
const deleteWrites = Object.entries(gone).flatMap(([k, docs]) => docs.map((d) => ({ delete: `${DB}/documents/${COLL[k]}/${d.id}` })));
const sessionWrites = sessionDocs.map(({ id, doc }) => ({ update: { name: `${DB}/documents/hikeSessions/${id}`, fields: fieldsOf(doc) } }));

// ---- Report ------------------------------------------------------------
const yearly = {};
rows.forEach((r) => {
  const t = yearly[r.date.slice(0, 4)] ||= { hikes: 0, completed: 0, partial: 0, ended: 0, hikers: new Set(), km: 0 };
  t.hikes += 1; t[STATUS[r.result]] += 1; t.hikers.add(r.hiker_no); t.km += Number(r.distance_km);
});
const tally = (key) => profiles.reduce((m, p) => ((m[p[key]] = (m[p[key]] || 0) + 1), m), {});
console.log(`Hikers CSV: ${hikers.length} hikers (${profiles.filter((p) => p.hikeCount).length} with hikes). Sessions CSV: ${rows.length} hikes.`);
Object.entries(yearly).forEach(([y, t]) => console.log(`  ${y}: ${t.hikes} hikes (${t.completed} completed, ${t.partial} partial, ${t.ended} ended early), ${t.hikers.size} hikers, ${round2(t.km)} km`));
console.log('Gender:', JSON.stringify(tally('gender')), ' Nationality:', JSON.stringify(tally('nationality')));
const ages = profiles.map((p) => new Date('2026-12-01').getFullYear() - p.birthdate.getUTCFullYear());
console.log(`Ages today: ${Math.min(...ages)}-${Math.max(...ages)}, median ${ages.sort((a, b) => a - b)[ages.length >> 1]}`);
console.log(`Renamed: ${renamed.length ? renamed.join('; ') : 'none'}`);
console.log(`Remove: ${Object.entries(gone).map(([k, d]) => `${d.length} ${k}`).join(', ')}, ${oldAuthIds.length} sign-in accounts.`);
console.log(`Write: ${profiles.length} profiles + usernames, ${sessionDocs.length} hike records.`);
console.log('Sample:', JSON.stringify({ ...profiles[229], sessionDataSource: undefined }));
if (!APPLY) { console.log('Dry run: nothing written. Add --apply to write.'); process.exit(0); }

// ---- Backup -------------------------------------------------------------
const backupDir = path.join(os.homedir(), 'OneDrive', 'Documents', 'PeakPath-backups');
fs.mkdirSync(backupDir, { recursive: true });
const backupFile = path.join(backupDir, `dummy-before-4000-hikers-${new Date().toISOString().slice(0, 10)}.json`);
const authInfo = [];
for (let i = 0; i < oldAuthIds.length; i += 100) {
  const { body } = await idt.post(`projects/${PROJECT}/accounts:lookup`, { localId: oldAuthIds.slice(i, i + 100) });
  (body.users || []).forEach((u) => authInfo.push({ uid: u.localId, email: u.email, phoneNumber: u.phoneNumber, createdAt: u.createdAt }));
}
fs.writeFileSync(backupFile, JSON.stringify({
  users: oldDummies.map(({ id, raw }) => ({ id, fields: raw })),
  ...Object.fromEntries(Object.entries(gone).filter(([k]) => k !== 'users').map(([k, docs]) => [k, docs.map(({ id, raw }) => ({ id, fields: raw }))])),
  overwrittenSessions: sessions.filter((s) => s.id.startsWith('dummy_') && newSessionIds.has(s.id)).map(({ id, raw }) => ({ id, fields: raw })),
  overwrittenUsernames: usernames.filter((d) => oldIds.has(d.uid) && newUsernames.has(d.id)).map(({ id, raw }) => ({ id, fields: raw })),
  authAccounts: authInfo
}));
console.log(`Backup: ${backupFile}`);

// ---- Commit: removals, then hikes, then profiles ---------------------------
// Hikes go in before profiles, so each new hiker's summary is built once,
// when the profile arrives.
const commitAll = async (label, writes) => {
  for (let i = 0; i < writes.length; i += 400) await api.post(`${DB}/documents:commit`, { writes: writes.slice(i, i + 400) });
  console.log(`${label}: ${writes.length} writes committed.`);
};
await commitAll('Removed', deleteWrites);
await commitAll('Hike records', sessionWrites);
await commitAll('Profiles + usernames', userWrites);
for (let i = 0; i < oldAuthIds.length; i += 1000) {
  await idt.post(`projects/${PROJECT}/accounts:batchDelete`, { localIds: oldAuthIds.slice(i, i + 1000), force: true });
}
console.log(`Sign-in accounts deleted: ${oldAuthIds.length}.`);

// ---- Read back ------------------------------------------------------------
const [after, afterSessions] = await Promise.all([list('users'), list('hikeSessions')]);
const saved = after.filter((u) => u.seed === SEED);
const savedSessions = afterSessions.filter((s) => s.source === 'dummy-import');
const leftover = after.filter((u) => oldIds.has(u.id) && !newIds.has(u.id));
if (saved.length !== profiles.length) throw new Error(`Read-back: ${saved.length} profiles, expected ${profiles.length}`);
if (savedSessions.length !== sessionDocs.length) throw new Error(`Read-back: ${savedSessions.length} hike records, expected ${sessionDocs.length}`);
if (leftover.length) throw new Error(`Read-back: ${leftover.length} old dummy profiles still there`);
const own = new Map();
savedSessions.forEach((s) => own.set(s.uid, (own.get(s.uid) || 0) + 1));
profiles.forEach((p) => {
  const s = saved.find((u) => u.id === p.id);
  if (s.hikeCount !== p.hikeCount || (own.get(p.id) || 0) !== p.hikeCount) throw new Error(`Read-back ${p.username}: counts differ`);
});
console.log(`Read-back passed: ${saved.length} profiles, ${savedSessions.length} hike records, old dummies gone.`);
