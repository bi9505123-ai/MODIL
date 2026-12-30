/**
 * Auto-fetch professor's lecture materials posted on Moodle for a course,
 * save them into course-files/auto/<courseid>/ and index them for the AI.
 */
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import { curl, ensureSession, baseUrl } from './moodle.js';
import { reindex } from './library.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const LIB_DIR = path.join(ROOT, 'course-files');
const DATA_DIR = path.join(ROOT, 'data');
const SYNC_FILE = path.join(DATA_DIR, 'moodle-sync.json');

function loadSync() {
  try { return JSON.parse(fs.readFileSync(SYNC_FILE, 'utf8')); } catch { return {}; }
}
function saveSync(d) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SYNC_FILE, JSON.stringify(d, null, 2), 'utf8');
}
function safe(s) {
  return String(s || '').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 90);
}
function decodeEntities(s) {
  return String(s || '').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&nbsp;/g,' ').trim();
}

export function listCourseResources(courseid) {
  return null; // async version below
}

export async function getCourseResources(courseid) {
  await ensureSession();
  const html = await curl([`${baseUrl()}/course/view.php?id=${encodeURIComponent(courseid)}`]);
  if (/Just a moment|cf-mitigated/i.test(html)) throw new Error('Cloudflare challenge أثناء قراءة صفحة المساق');
  if (/<title>الدخول إلى الموقع/i.test(html)) {
    // session expired -> force re-login once
    fs.rmSync(path.join(DATA_DIR, 'moodle-cookies.txt'), { force: true });
    await ensureSession();
    const html2 = await curl([`${baseUrl()}/course/view.php?id=${encodeURIComponent(courseid)}`]);
    return parseResources(html2);
  }
  return parseResources(html);
}

function parseResources(html) {
  const out = [];
  const re = /<a\s+href="([^"]*\/mod\/resource\/view\.php\?id=(\d+)[^"]*)"[^>]*>[\s\S]{0,400}?<span class="instancename"[^>]*>([\s\S]*?)<\/span>/g;
  let m;
  while ((m = re.exec(html))) {
    const name = decodeEntities(m[3].replace(/<[^>]+>/g, ' ').replace(/<span class="accesshide[\s\S]*/i, ''));
    out.push({ id: m[2], name: name || `ملف-${m[2]}`, url: m[1] });
  }
  // unique by id
  return Array.from(new Map(out.map(r => [r.id, r])).values());
}

function extFromHeaders(headers, fallback = '.bin') {
  const cd = headers.match(/content-disposition:\s*([^\r\n]+)/i);
  if (cd) {
    const fn = cd[1].match(/filename\*?=(?:UTF-8''|\"?)([^\r\n;"]+)/i);
    if (fn) {
      try { const dec = decodeURIComponent(fn[1]); const e = path.extname(dec); if (e) return e.toLowerCase(); } catch {}
    }
  }
  const ct = headers.match(/content-type:\s*([^\r\n]+)/i);
  if (ct) {
    const t = ct[1].toLowerCase();
    if (t.includes('pdf')) return '.pdf';
    if (t.includes('wordprocessingml') || t.includes('msword')) return '.docx';
    if (t.includes('presentationml') || t.includes('powerpoint')) return '.pptx';
    if (t.includes('text/plain')) return '.txt';
    if (t.includes('html')) return '.html';
  }
  return fallback;
}

async function downloadWithCurl(url, outFile, headerFile) {
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const cookie = path.join(DATA_DIR, 'moodle-cookies.txt');
  const args = ['-s', '-L', '--max-time', '90', '-A', UA, '-b', cookie, '-c', cookie, '-D', headerFile, '-o', outFile, url];
  await execFileAsync('curl.exe', args, { maxBuffer: 1024 * 1024, windowsHide: true });
  return {
    headers: fs.existsSync(headerFile) ? fs.readFileSync(headerFile, 'utf8') : '',
    size: fs.existsSync(outFile) ? fs.statSync(outFile).size : 0
  };
}

export async function syncCourseFiles(courseid, { force = false, maxFiles = 25 } = {}) {
  const resources = await getCourseResources(courseid);
  const dir = path.join(LIB_DIR, 'auto', String(courseid));
  fs.mkdirSync(dir, { recursive: true });
  const sync = loadSync();
  const key = String(courseid);
  sync[key] = sync[key] || { done: {}, lastSync: null };
  const tmpDir = path.join(DATA_DIR, 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true });

  let downloaded = 0, skipped = 0, failed = 0;
  for (const r of resources.slice(0, maxFiles)) {
    const extGuess = path.extname(r.name) || '.pdf';
    const target = path.join(dir, `${safe(r.name)}__${r.id}${extGuess}`);
    if (!force && sync[key].done[r.id] && fs.existsSync(target)) { skipped++; continue; }
    const tmp = path.join(tmpDir, `res-${r.id}-${Date.now()}`);
    const hdr = tmp + '.hdr';
    try {
      const url = `${baseUrl()}/mod/resource/view.php?id=${r.id}&forcedownload=1`;
      const { headers, size } = await downloadWithCurl(url, tmp, hdr);
      const head = tmp.length && fs.existsSync(tmp) ? fs.readFileSync(tmp).subarray(0, 200).toString('latin1') : '';
      if (/Just a moment|cf-mitigated|<html|<!DOCTYPE html/i.test(head)) {
        // likely login redirect / challenge
        failed++;
        fs.rmSync(tmp, { force: true }); fs.rmSync(hdr, { force: true });
        continue;
      }
      if (size < 100) { failed++; fs.rmSync(tmp, { force: true }); fs.rmSync(hdr, { force: true }); continue; }
      const ext = (extGuess && extGuess.length <= 6 && !extGuess.includes('?')) ? extGuess : extFromHeaders(headers);
      const finalPath = path.join(dir, `${safe(r.name)}__${r.id}${ext}`);
      fs.copyFileSync(tmp, finalPath);
      fs.rmSync(tmp, { force: true }); fs.rmSync(hdr, { force: true });
      sync[key].done[r.id] = { name: r.name, file: path.relative(LIB_DIR, finalPath).replace(/\\/g, '/'), size };
      downloaded++;
    } catch {
      failed++;
      fs.rmSync(tmp, { force: true }); fs.rmSync(hdr, { force: true });
    }
  }
  sync[key].lastSync = new Date().toISOString();
  sync[key].totalResources = resources.length;
  saveSync(sync);
  const reindexed = await reindex();
  return {
    courseid: Number(courseid) || courseid,
    resourcesFound: resources.length,
    downloaded, skipped, failed,
    indexedFiles: reindexed.count,
    files: Object.values(sync[key].done)
  };
}

export function getSyncStatus() {
  return loadSync();
}
