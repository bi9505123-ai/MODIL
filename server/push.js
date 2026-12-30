import webpush from 'web-push';
import { loadDb, saveDb } from './store.js';

export function vapidConfigured() {
  return !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

export function ensureVapid() {
  const subject = process.env.VAPID_SUBJECT || 'mailto:student@example.com';
  if (!vapidConfigured()) return false;
  webpush.setVapidDetails(subject, process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  return true;
}

export function getPublicKey() {
  return process.env.VAPID_PUBLIC_KEY || '';
}

export async function sendPushToAll(payload) {
  const db = loadDb();
  if (!ensureVapid()) return { sent: 0, configured: false };
  const subs = db.pushSubs || [];
  let sent = 0;
  const keep = [];
  for (const sub of subs) {
    try {
      await webpush.sendNotification(sub, JSON.stringify(payload));
      sent++;
      keep.push(sub);
    } catch (e) {
      // drop gone subscriptions (410/404)
      const status = e?.statusCode;
      if (status !== 410 && status !== 404) keep.push(sub);
    }
  }
  if (keep.length !== subs.length) { db.pushSubs = keep; saveDb(db); }
  return { sent, configured: true };
}

export function addSubscription(sub) {
  const db = loadDb();
  db.pushSubs = db.pushSubs || [];
  const exists = db.pushSubs.some(s => s && s.endpoint === sub.endpoint);
  if (!exists) {
    db.pushSubs.push(sub);
    saveDb(db);
  }
  return { ok: true, count: db.pushSubs.length };
}
