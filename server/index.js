import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { loadDb, saveDb } from './store.js';
import { startScheduler, pollOnce, testConnection } from './scheduler.js';
import { addSubscription, getPublicKey, vapidConfigured, ensureVapid } from './push.js';
import { solveWithAI, aiConfigured, readTextFileIfAny } from './ai.js';
import { getAiSettings, saveAiSettings } from './ai-config.js';
import { isExamOrQuiz, isAssignment } from './moodle.js';
import { listFiles, addFile, removeFile, reindex, search as searchLibrary } from './library.js';
import { syncCourseFiles, getSyncStatus } from './moodle-sync.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const APP_DIR = path.join(ROOT, 'app');
const DATA_DIR = path.join(ROOT, 'data');

const app = express();
app.use(express.json({ limit: '40mb' }));
// Allow a hosted copy of the frontend (e.g. GitHub Pages / Firebase) to call this server
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-app-pin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// --- simple auth (single-user personal app) ---
const APP_PIN = process.env.APP_PIN || ''; // optional
function requirePin(req, res, next) {
  if (!APP_PIN) return next();
  const pin = req.header('x-app-pin') || req.query.pin;
  if (pin === APP_PIN) return next();
  return res.status(401).json({ ok: false, error: 'PIN required' });
}

app.get('/api/health', (req, res) => res.json({ ok: true, time: new Date().toISOString() }));

app.get('/api/status', requirePin, async (req, res) => {
  const db = loadDb();
  res.json({
    ok: true,
    moodleUrl: process.env.MOODLE_URL || 'https://moodle.alaqsa.edu.ps',
    moodleUser: process.env.MOODLE_USERNAME ? mask(process.env.MOODLE_USERNAME) : null,
    hasMoodlePassword: !!process.env.MOODLE_PASSWORD,
    hasMoodleToken: !!process.env.MOODLE_TOKEN,
    aiConfigured: aiConfigured(),
    aiProvider: getAiSettings().provider,
    aiModel: getAiSettings().model,
    aiKeyMasked: getAiSettings().apiKey ? mask(getAiSettings().apiKey) : '',
    vapidConfigured: vapidConfigured(),
    vapidPublicKey: getPublicKey(),
    lastPollAt: db.lastPollAt,
    lastError: db.lastError,
    settings: db.settings,
    counts: { events: Object.keys(db.events).length, subs: (db.pushSubs||[]).length, solves: Object.keys(db.solves||{}).length, libraryFiles: listFiles().length }
  });
});

// --- AI model settings (saved locally, like the ICT site) ---
app.get('/api/ai-config', requirePin, (req, res) => {
  const s = getAiSettings();
  res.json({ ok: true, settings: { ...s, apiKey: s.apiKey ? mask(s.apiKey) : '' }, hasKey: !!s.apiKey || aiConfigured() });
});
app.post('/api/ai-config', requirePin, (req, res) => {
  try {
    const { provider, apiKey, model, baseUrl } = req.body || {};
    const patch = {};
    if (provider) patch.provider = provider;
    if (typeof apiKey === 'string' && apiKey.trim() && !/^\*+$/.test(apiKey.trim())) patch.apiKey = apiKey.trim();
    if (apiKey === '') patch.apiKey = '';
    if (model) patch.model = model.trim();
    if (typeof baseUrl === 'string') patch.baseUrl = baseUrl.trim();
    const saved = saveAiSettings(patch);
    res.json({ ok: true, settings: { ...saved, apiKey: saved.apiKey ? mask(saved.apiKey) : '' }, aiConfigured: aiConfigured() });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// --- course files library ---
app.get('/api/library', requirePin, (req, res) => {
  res.json({ ok: true, files: listFiles(), dir: path.join(ROOT, 'course-files') });
});
app.post('/api/library/reindex', requirePin, async (req, res) => {
  try { res.json({ ok: true, result: await reindex(), files: listFiles() }); }
  catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});
app.post('/api/library/upload', requirePin, async (req, res) => {
  try {
    const { name, contentBase64 } = req.body || {};
    if (!name || !contentBase64) return res.status(400).json({ ok: false, error: 'name and contentBase64 required' });
    const buf = Buffer.from(contentBase64, 'base64');
    const file = await addFile(name, buf);
    res.json({ ok: true, file });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});
app.delete('/api/library', requirePin, (req, res) => {
  try {
    const rel = req.body?.rel || req.query?.rel;
    if (!rel) return res.status(400).json({ ok: false, error: 'rel required' });
    res.json(removeFile(rel));
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});
app.post('/api/library/search', requirePin, (req, res) => {
  const q = req.body?.q || '';
  res.json({ ok: true, hits: searchLibrary(q, 5) });
});
app.get('/api/sync-status', requirePin, (req, res) => {
  res.json({ ok: true, sync: getSyncStatus() });
});
app.post('/api/sync-course', requirePin, async (req, res) => {
  try {
    const { courseid, force } = req.body || {};
    if (!courseid) return res.status(400).json({ ok: false, error: 'courseid required' });
    const result = await syncCourseFiles(courseid, { force: !!force });
    res.json({ ok: true, result });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

function mask(s) { if (!s) return s; return s.length <= 3 ? '***' : s.slice(0,2) + '***' + s.slice(-1); }

app.post('/api/test-moodle', requirePin, async (req, res) => {
  try {
    const info = await testConnection();
    res.json(info);
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message });
  }
});

app.get('/api/events', requirePin, (req, res) => {
  const db = loadDb();
  const events = Object.values(db.events)
    .sort((a,b) => (a.timestart||a.timesort||0) - (b.timestart||b.timesort||0));
  const now = Math.floor(Date.now()/1000);
  const annotated = events.map(ev => ({
    ...ev,
    type: isExamOrQuiz(ev) ? 'exam' : isAssignment(ev) ? 'assignment' : 'content',
    isPast: ev.timestart ? ev.timestart < now - 3600 : false,
    solve: db.solves[String(ev.id)] || null
  }));
  res.json({ ok: true, events: annotated });
});

app.post('/api/poll', requirePin, async (req, res) => {
  const r = await pollOnce();
  res.status(r.ok ? 200 : 400).json(r);
});

app.post('/api/solve', requirePin, async (req, res) => {
  try {
    const { eventId, question, context, mode } = req.body || {};
    const db = loadDb();
    let q = question || '';
    let ctx = context || '';
    let syncInfo = null;
    if (eventId && db.events[String(eventId)]) {
      const ev = db.events[String(eventId)];
      ctx = ctx || ev.coursename || '';
      // Auto-pull professor's lecture materials from Moodle for this course (cached)
      if (ev.courseid && db.settings?.autoSyncCourseFiles !== false) {
        try {
          syncInfo = await syncCourseFiles(ev.courseid);
          console.log('[sync] course', ev.courseid, 'downloaded', syncInfo.downloaded, 'skipped', syncInfo.skipped);
        } catch (e) { console.error('[sync] failed:', e.message); }
      }
      if (!q) {
        q = `المطلوب: ساعدني في حل/التحضير لهذا العنصر.\nالعنوان: ${ev.name}\nالنوع: ${ev.modulename || ev.eventtype}\nالمساق: ${ev.coursename || ''}\nالموعد: ${ev.timestart ? new Date(ev.timestart*1000).toLocaleString('ar-EG') : 'غير محدد'}\nالوصف: ${ev.description || 'لا يوجد وصف'}\nالرابط: ${ev.url || ''}\n\nإذا كان اختباراً: أعطني مراجعة مركزة + أسئلة متوقعة مع إجاباتها بناءً على اسم/وصف المساق. إذا كانت المعلومات ناقصة اطلب مني إرسال المنهج/الأسئلة.`;
      }
    }
    if (!q) return res.status(400).json({ ok: false, error: 'question or eventId required' });
    const result = await solveWithAI({ question: q, context: ctx, mode: mode || 'solve' });
    if (eventId) {
      db.solves[String(eventId)] = { status: result.ok ? 'done' : 'needs_config', answer: result.answer, createdAt: new Date().toISOString(), mode: 'manual' };
      saveDb(db);
    }
    res.json({ ...result, sync: syncInfo });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post('/api/solve-text', requirePin, async (req, res) => {
  try {
    const { text, context, mode } = req.body || {};
    if (!text) return res.status(400).json({ ok: false, error: 'text required' });
    const result = await solveWithAI({ question: text, context: context || '', mode: mode || 'solve' });
    res.json(result);
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post('/api/solve-file', requirePin, async (req, res) => {
  try {
    // expects { name, contentBase64 } or { path } (local path on server machine)
    const { name, contentBase64, localPath, prompt, context } = req.body || {};
    let file;
    if (localPath) {
      const safe = path.resolve(localPath);
      file = readTextFileIfAny(safe);
    } else if (contentBase64 && name) {
      const buf = Buffer.from(contentBase64, 'base64');
      const tmp = path.join(DATA_DIR, 'upload-' + Date.now() + '-' + name.replace(/[^a-zA-Z0-9._-]/g,'_'));
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(tmp, buf);
      file = readTextFileIfAny(tmp);
    } else {
      return res.status(400).json({ ok: false, error: 'provide localPath or (name + contentBase64)' });
    }
    const question = prompt || 'حل/اشرح محتوى هذا الملف بشكل مفيد للامتحان.';
    const result = await solveWithAI({ question, context: context || '', files: [file], mode: 'solve' });
    res.json({ ...result, file: { name: file.name, chars: file.text.length } });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post('/api/subscribe', requirePin, (req, res) => {
  const sub = req.body;
  if (!sub || !sub.endpoint) return res.status(400).json({ ok: false, error: 'invalid subscription' });
  const r = addSubscription(sub);
  res.json(r);
});

app.get('/api/vapid-public-key', (req, res) => {
  res.json({ ok: true, key: getPublicKey(), configured: vapidConfigured() });
});

app.post('/api/settings', requirePin, (req, res) => {
  const db = loadDb();
  const { autoSolve, autoSyncCourseFiles, pollMinutes, notifyBeforeMinutes } = req.body || {};
  if (typeof autoSolve === 'boolean') db.settings.autoSolve = autoSolve;
  if (typeof autoSyncCourseFiles === 'boolean') db.settings.autoSyncCourseFiles = autoSyncCourseFiles;
  if (pollMinutes) db.settings.pollMinutes = Math.max(1, Number(pollMinutes));
  if (Array.isArray(notifyBeforeMinutes)) db.settings.notifyBeforeMinutes = notifyBeforeMinutes.map(Number).filter(n=>n>0);
  saveDb(db);
  // restart scheduler with new interval
  startScheduler();
  res.json({ ok: true, settings: db.settings });
});

app.get('/api/solves/:eventId', requirePin, (req, res) => {
  const db = loadDb();
  res.json({ ok: true, solve: db.solves[String(req.params.eventId)] || null });
});

// Download the built Android APK (direct link for phone/PC)
app.get('/download-apk', (req, res) => {
  const apkPath = path.join(ROOT, 'apk', 'moodle-aqsa-assistant.apk');
  if (!fs.existsSync(apkPath)) return res.status(404).send('APK not built yet. Run apk\\build-apk.bat');
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', 'attachment; filename="moodle-aqsa-assistant.apk"');
  res.sendFile(apkPath);
});

// serve app
app.use(express.static(APP_DIR, { extensions: ['html'] }));
app.get('*', (req, res) => {
  res.sendFile(path.join(APP_DIR, 'index.html'));
});

const PORT = Number(process.env.PORT || 3210);
app.listen(PORT, () => {
  console.log(`Moodle Assistant running on http://localhost:${PORT}`);
  console.log(`Moodle: ${process.env.MOODLE_URL || 'https://moodle.alaqsa.edu.ps'}`);
  console.log(`AI configured: ${aiConfigured()} | VAPID configured: ${vapidConfigured()}`);
  ensureVapid();
  startScheduler();
});
