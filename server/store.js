import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');

const defaultDb = () => ({
  seenEventIds: [],
  notifiedEventIds: [],
  events: {},            // id -> event snapshot
  solves: {},            // eventId -> {status, answer, createdAt, mode}
  pushSubs: [],          // web push subscriptions
  settings: {
    autoSolve: false,    // default off: user chooses to solve
    autoSyncCourseFiles: true, // download professor's Moodle files automatically
    pollMinutes: 5,
    notifyBeforeMinutes: [1440, 120, 30] // 24h, 2h, 30m
  },
  lastPollAt: null,
  lastError: null
});

export function loadDb() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_PATH)) {
    const db = defaultDb();
    fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), 'utf8');
    return db;
  }
  try {
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return { ...defaultDb(), ...parsed, settings: { ...defaultDb().settings, ...(parsed.settings || {}) } };
  } catch {
    const db = defaultDb();
    fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), 'utf8');
    return db;
  }
}

export function saveDb(db) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DB_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, DB_PATH);
}

export function markNotified(db, eventId, kind) {
  const key = `${eventId}:${kind}`;
  if (!db.notifiedEventIds.includes(key)) db.notifiedEventIds.push(key);
  if (db.notifiedEventIds.length > 5000) db.notifiedEventIds = db.notifiedEventIds.slice(-5000);
}

export function wasNotified(db, eventId, kind) {
  return db.notifiedEventIds.includes(`${eventId}:${kind}`);
}
