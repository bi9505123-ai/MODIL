import { fetchUpcomingEvents, testMoodleConnection, isExamOrQuiz, isAssignment } from './moodle.js';
import { loadDb, saveDb, markNotified, wasNotified } from './store.js';
import { sendPushToAll } from './push.js';
import { solveWithAI } from './ai.js';
import { syncCourseFiles } from './moodle-sync.js';

const syncing = new Set();
function backgroundSync(courseid) {
  if (!courseid || syncing.has(courseid)) return;
  syncing.add(courseid);
  setTimeout(async () => {
    try {
      const r = await syncCourseFiles(courseid, { maxFiles: 15 });
      console.log(`[sync] course ${courseid}: +${r.downloaded} new, ${r.skipped} cached`);
    } catch (e) {
      console.error(`[sync] course ${courseid} failed:`, e.message);
    } finally { syncing.delete(courseid); }
  }, 1000);
}

let timer = null;
let running = false;

export function startScheduler() {
  const db = loadDb();
  const minutes = Math.max(1, Number(db.settings?.pollMinutes || process.env.POLL_MINUTES || 5));
  if (timer) clearInterval(timer);
  setTimeout(() => { pollOnce().catch(() => {}); }, 3000);
  timer = setInterval(() => { pollOnce().catch(() => {}); }, minutes * 60 * 1000);
  console.log(`[scheduler] polling every ${minutes} minute(s)`);
}

export async function pollOnce() {
  if (running) return { ok: true, skipped: true };
  running = true;
  const db = loadDb();
  try {
    const events = await fetchUpcomingEvents();
    const fresh = [];
    for (const ev of events) {
      const id = String(ev.id);
      if (!db.events[id]) fresh.push(ev);
      db.events[id] = { ...(db.events[id] || {}), ...ev, _updatedAt: new Date().toISOString() };
      if (!db.seenEventIds.includes(id)) db.seenEventIds.push(id);
    }

    for (const ev of fresh) {
      await notifyForEvent(db, ev, 'new');
      if (db.settings?.autoSyncCourseFiles !== false && (isExamOrQuiz(ev) || isAssignment(ev))) {
        backgroundSync(ev.courseid);
      }
    }

    const now = Math.floor(Date.now() / 1000);
    const horizons = (db.settings?.notifyBeforeMinutes || [1440, 120, 30]).map(m => Number(m)).filter(Boolean);
    for (const ev of Object.values(db.events)) {
      if (!ev.timestart) continue;
      const diffMin = Math.floor((ev.timestart - now) / 60);
      for (const h of horizons) {
        if (diffMin <= h && diffMin > h - Math.max(6, (db.settings?.pollMinutes || 5) + 1)) {
          await notifyForEvent(db, ev, `soon-${h}`);
        }
      }
    }

    db.lastPollAt = new Date().toISOString();
    db.lastError = null;
    saveDb(db);
    return { ok: true, fresh: fresh.length, total: Object.keys(db.events).length };
  } catch (e) {
    db.lastPollAt = new Date().toISOString();
    db.lastError = e.message;
    saveDb(db);
    console.error('[poll] error:', e.message);
    return { ok: false, error: e.message };
  } finally {
    running = false;
  }
}

async function notifyForEvent(db, ev, kind) {
  const id = String(ev.id);
  if (wasNotified(db, id, kind)) return;
  markNotified(db, id, kind);

  const type = isExamOrQuiz(ev) ? 'exam' : isAssignment(ev) ? 'assignment' : 'content';
  const typeAr = type === 'exam' ? 'اختبار/كويز' : type === 'assignment' ? 'واجب/تكليف' : 'محتوى/تحديث';
  const when = ev.timestart ? new Date(ev.timestart * 1000).toLocaleString('ar-EG') : 'بدون وقت محدد';
  const title = type === 'exam' ? '📢 اختبار جديد/قريب' : (type === 'assignment' ? '📝 واجب/تكليف' : '📚 تحديث جديد بالمودل');
  const body = `${typeAr}: ${ev.name}\nالمساق: ${ev.coursename || '-'}\nالموعد: ${when}`;

  const payload = {
    title,
    body,
    url: './#event-' + id,
    eventId: id,
    type,
    kind,
    actions: type === 'exam'
      ? [{ action: 'solve', title: 'حلّه الآن' }, { action: 'open', title: 'أنا بحلّه' }]
      : [{ action: 'open', title: 'فتح' }]
  };

  await sendPushToAll(payload);

  if (db.settings?.autoSolve && type === 'exam' && kind === 'new') {
    const res = await solveWithAI({
      question: `جهّز حل/مراجعة لهذا الاختبار بناءً على المعلومات المتاحة.\nاسم الحدث: ${ev.name}\nالمساق: ${ev.coursename}\nالوصف: ${ev.description || 'لا يوجد وصف'}\nالرابط: ${ev.url || ''}\nإذا المعلومات ناقصة، اكتب مراجعة مركزة وأسئلة متوقعة مع إجابات.`,
      context: ev.coursename,
      mode: 'solve'
    });
    db.solves[id] = { status: res.ok ? 'done' : 'needs_config', answer: res.answer, createdAt: new Date().toISOString(), mode: 'auto' };
    saveDb(db);
    await sendPushToAll({ title: '🤖 تم تجهيز حل للاختبار', body: `${ev.name}\nافتح التطبيق لعرض الحل.`, url: './#event-' + id, eventId: id, type: 'solution' });
  }

  saveDb(db);
}

export async function testConnection() {
  return await testMoodleConnection();
}
