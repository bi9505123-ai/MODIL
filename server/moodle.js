/**
 * Moodle client for Al-Aqsa University (https://moodle.alaqsa.edu.ps)
 *
 * Uses curl.exe for HTTP (works through the site's Cloudflare protection on Windows;
 * Node's built-in fetch gets challenged). Supports:
 *  - MOODLE_TOKEN (Web Services token), if enabled on the server
 *  - username/password session login + Moodle AJAX calls (fallback, works on Al-Aqsa)
 */
import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const COOKIE_FILE = path.join(DATA_DIR, 'moodle-cookies.txt');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const DEFAULT_SERVICE = process.env.MOODLE_SERVICE || 'moodle_mobile_app';

export function baseUrl() {
  return (process.env.MOODLE_URL || 'https://moodle.alaqsa.edu.ps').replace(/\/+$/, '');
}

function curlBin() { return process.env.CURL_BIN || 'curl.exe'; }

function clean(s) {
  if (!s) return '';
  return String(s)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function curl(args) {
  const full = ['-s', '-L', '--max-time', '45', '-A', UA, '-b', COOKIE_FILE, '-c', COOKIE_FILE, ...args];
  const { stdout } = await execFileAsync(curlBin(), full, { maxBuffer: 20 * 1024 * 1024, windowsHide: true });
  return stdout;
}

function normalizeEvents(events) {
  return (events || []).map(ev => {
    const timesort = ev.timesort || ev.timestart || ev.timeusermidnight || 0;
    const course = ev.course || {};
    return {
      id: ev.id,
      name: clean(ev.name || ev.activityname || 'حدث'),
      description: clean(ev.description || ''),
      activityname: clean(ev.activityname || ''),
      eventtype: ev.eventtype || ev.modulename || '',
      modulename: ev.modulename || '',
      instance: ev.instance || null,
      courseid: course.id || ev.courseid || null,
      coursename: clean(course.fullname || course.shortname || ev.courseName || ''),
      timestart: ev.timestart || timesort || null,
      timeduration: ev.timeduration || 0,
      timesort: timesort,
      url: ev.url || (ev.action && ev.action.url) || ev.viewurl || null,
      actionname: clean((ev.action && ev.action.name) || ''),
      overdue: !!ev.overdue,
      formattedtime: ev.formattedtime || null
    };
  }).filter(e => e.id);
}

let sesskeyCache = { key: null, ts: 0 };

export async function ensureSession() {
  if (sesskeyCache.key && (Date.now() - sesskeyCache.ts) < 20 * 60 * 1000) {
    return sesskeyCache.key;
  }
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(COOKIE_FILE)) fs.unlinkSync(COOKIE_FILE);

  const username = process.env.MOODLE_USERNAME;
  const password = process.env.MOODLE_PASSWORD;
  if (!username || !password) throw new Error('Missing MOODLE_USERNAME/MOODLE_PASSWORD in .env');

  const loginHtml = await curl([baseUrl() + '/login/index.php']);
  if (/Just a moment|cf-mitigated/i.test(loginHtml)) {
    throw new Error('مودل أعاد صفحة تحقق Cloudflare؛ حاول مجدداً بعد قليل');
  }
  const m = loginHtml.match(/name="logintoken"\s+value="([^"]+)"/);
  const logintoken = m ? m[1] : '';

  const postArgs = [
    '--data-urlencode', `username=${username}`,
    '--data-urlencode', `password=${password}`,
  ];
  if (logintoken) postArgs.push('--data-urlencode', `logintoken=${logintoken}`);
  postArgs.push(baseUrl() + '/login/index.php');

  await curl(postArgs);

  const dash = await curl([baseUrl() + '/my/']);
  if (/Just a moment|cf-mitigated/i.test(dash)) {
    throw new Error('مودل أعاد صفحة تحقق Cloudflare بعد تسجيل الدخول');
  }
  if (!/تسجيل الخروج|Log out|logout\.php/i.test(dash)) {
    throw new Error('فشل تسجيل الدخول إلى المودل: تأكد من اسم المستخدم وكلمة المرور في .env');
  }
  const sk = dash.match(/"sesskey":"([^"]+)"/) || dash.match(/name="sesskey"\s+value="([^"]+)"/);
  if (!sk) throw new Error('تعذر استخراج sesskey بعد تسجيل الدخول');
  sesskeyCache.key = sk[1];
  sesskeyCache.ts = Date.now();
  return sk[1];
}

async function callAjax(methodname, args = {}) {
  const sesskey = await ensureSession();
  const url = `${baseUrl()}/lib/ajax/service.php?sesskey=${encodeURIComponent(sesskey)}&info=${encodeURIComponent(methodname)}`;
  const payload = JSON.stringify([{ index: 0, methodname, args }]);
  const raw = await curl(['-H', 'Content-Type: application/json', '--data', payload, url]);
  let data;
  try { data = JSON.parse(raw); } catch {
    sesskeyCache.key = null;
    throw new Error(`AJAX ${methodname} returned non-JSON: ${raw.slice(0, 200)}`);
  }
  const first = Array.isArray(data) ? data[0] : data;
  if (!first) throw new Error(`Empty AJAX response: ${methodname}`);
  if (first.error) {
    const msg = first.exception?.message || first.error;
    if (/sesskey|invalid session/i.test(msg)) sesskeyCache.key = null;
    throw new Error(`Moodle AJAX ${methodname}: ${msg}`);
  }
  return first.data;
}

async function callWS(token, wsfunction, params = {}) {
  const url = new URL(baseUrl() + '/webservice/rest/server.php');
  url.searchParams.set('wstoken', token);
  url.searchParams.set('wsfunction', wsfunction);
  url.searchParams.set('moodlewsrestformat', 'json');
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    url.searchParams.set(k, String(v));
  }
  const raw = await curl([url.toString()]);
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error(`WS ${wsfunction} non-JSON: ${raw.slice(0, 200)}`); }
  if (data && data.exception) throw new Error(`Moodle WS ${wsfunction}: ${data.message || data.errorcode}`);
  return data;
}

let wsDisabled = false;

async function withAuth(fnWs, fnAjax) {
  if (process.env.MOODLE_TOKEN) return fnWs(process.env.MOODLE_TOKEN);
  if (!wsDisabled) {
    try {
      const user = process.env.MOODLE_USERNAME;
      const pass = process.env.MOODLE_PASSWORD;
      if (!user || !pass) throw new Error('Missing MOODLE_USERNAME/MOODLE_PASSWORD in .env');
      const u = new URL(baseUrl() + '/login/token.php');
      u.searchParams.set('username', user);
      u.searchParams.set('password', pass);
      u.searchParams.set('service', DEFAULT_SERVICE);
      const raw = await curl([u.toString()]);
      let data = null;
      try { data = JSON.parse(raw); } catch {}
      if (data && data.token) return fnWs(data.token);
      // Web services disabled on Al-Aqsa -> switch permanently to AJAX session mode
      if (data && data.errorcode === 'enablewsdescription') wsDisabled = true;
    } catch {}
  }
  return fnAjax();
}

export async function fetchUpcomingEvents() {
  return withAuth(
    async (token) => {
      try {
        const data = await callWS(token, 'core_calendar_get_calendar_upcoming_view');
        return normalizeEvents((data && data.events) || []);
      } catch {
        const data = await callWS(token, 'core_calendar_get_action_events_by_timesort', { timesortfrom: Math.floor(Date.now()/1000), limitnum: 50 });
        return normalizeEvents((data && data.events) || []);
      }
    },
    async () => {
      let data;
      try {
        data = await callAjax('core_calendar_get_calendar_upcoming_view', { courseid: 0, categoryid: 0 });
      } catch (e) {
        if (/Invalid json|undefined|not found|codingerror/i.test(e.message)) {
          data = await callAjax('core_calendar_get_action_events_by_timesort', { limitnum: 50, timesortfrom: Math.floor(Date.now()/1000) });
        } else {
          throw e;
        }
      }
      const events = (data && data.events) || [];
      return normalizeEvents(events);
    }
  );
}

export async function getSiteInfo() {
  return withAuth(
    (token) => callWS(token, 'core_webservice_get_site_info'),
    async () => {
      const sesskey = await ensureSession();
      const html = await curl([baseUrl() + '/my/']);
      const nameMatch = html.match(/تم دخولك بصفة\s*<a[^>]*>([^<]+)</) || html.match(/<div class="logininfo">([^<]+)/);
      return {
        sitename: 'بوابة التعليم الإلكتروني- جامعة الأقصى',
        fullname: nameMatch ? clean(nameMatch[1]) : (process.env.MOODLE_USERNAME || 'مستخدم'),
        sesskey: sesskey ? 'ok' : null
      };
    }
  );
}

export function isExamOrQuiz(ev) {
  const hay = `${ev.name} ${ev.eventtype} ${ev.modulename} ${ev.actionname} ${ev.description}`.toLowerCase();
  return /(quiz|exam|test|اختبار|امتحان|كويز|كويس|ميد|midterm|final|فاينال|نهائي|نصفي|نصف)/.test(hay);
}

export function isAssignment(ev) {
  const hay = `${ev.name} ${ev.eventtype} ${ev.modulename} ${ev.actionname} ${ev.description}`.toLowerCase();
  return /(assign|assignment|homework|واجب|تكليف|مهمة|مشروع|project)/.test(hay);
}

export function isNewContent(ev) {
  return !isExamOrQuiz(ev) && !isAssignment(ev);
}

export async function testMoodleConnection() {
  const info = await getSiteInfo();
  return { ok: true, site: info.sitename || 'Moodle', fullname: info.fullname || 'مستخدم', userid: info.userid || null };
}
