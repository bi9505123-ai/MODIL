/**
 * Local course-files library (Arabic-friendly RAG-lite).
 * User drops yearly course materials into moodle-assistant/course-files/
 * (or uploads them from the app). Text is extracted & cached so the AI can
 * answer "from the curriculum" using these files.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mammoth from 'mammoth';
import JSZip from 'jszip';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const LIB_DIR = path.join(__dirname, '..', 'course-files');
const INDEX_FILE = path.join(__dirname, '..', 'data', 'library-index.json');
const DATA_DIR = path.join(__dirname, '..', 'data');

const TEXT_EXTS = new Set(['.txt', '.md', '.csv', '.json', '.html', '.htm', '.xml', '.rtf']);

function ensureDirs() {
  if (!fs.existsSync(LIB_DIR)) fs.mkdirSync(LIB_DIR, { recursive: true });
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function loadIndex() {
  ensureDirs();
  try {
    return JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
  } catch { return {}; }
}
function saveIndex(idx) {
  ensureDirs();
  const tmp = INDEX_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(idx), 'utf8');
  fs.renameSync(tmp, INDEX_FILE);
}

function walk(dir, base = '') {
  ensureDirs();
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name.startsWith('.') || ent.name === 'README.txt') continue;
    const rel = base ? `${base}/${ent.name}` : ent.name;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(full, rel));
    else out.push(rel);
  }
  return out;
}

function safeRel(name) {
  const clean = String(name || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = clean.split('/').filter(p => p && p !== '.' && p !== '..');
  return parts.join('/');
}

function stripXml(s) {
  return String(s || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

async function extractText(full, ext) {
  if (TEXT_EXTS.has(ext)) return fs.readFileSync(full, 'utf8').slice(0, 400000);
  if (ext === '.docx') {
    const res = await mammoth.extractRawText({ path: full });
    return (res.value || '').slice(0, 400000);
  }
  if (ext === '.pdf') {
    const { extractText: pdfExtract } = await import('unpdf');
    const buf = new Uint8Array(fs.readFileSync(full));
    const res = await pdfExtract(buf, { mergePages: true });
    const text = Array.isArray(res.text) ? res.text.join('\n') : (res.text || '');
    return String(text).slice(0, 400000);
  }
  if (ext === '.pptx') {
    const zip = await JSZip.loadAsync(fs.readFileSync(full));
    const slides = Object.keys(zip.files).filter(n => /^ppt\/slides\/slide\d+\.xml$/i.test(n))
      .sort((a,b) => Number((a.match(/slide(\d+)/)||[])[1]) - Number((b.match(/slide(\d+)/)||[])[1]));
    const parts = [];
    for (const s of slides) {
      const xml = await zip.file(s).async('string');
      parts.push(stripXml(xml));
    }
    return parts.join('\n').slice(0, 400000);
  }
  return '';
}

export async function reindex() {
  ensureDirs();
  const idx = loadIndex();
  const files = walk(LIB_DIR);
  const next = {};
  let updated = 0;
  for (const rel of files) {
    const full = path.join(LIB_DIR, rel);
    const st = fs.statSync(full);
    const prev = idx[rel];
    if (prev && prev.size === st.size && Math.abs(new Date(prev.updatedAt).getTime() - st.mtimeMs) < 2000) {
      next[rel] = prev; continue;
    }
    const ext = path.extname(rel).toLowerCase();
    let text = '';
    try { text = await extractText(full, ext); } catch (e) { text = `[تعذر استخراج النص: ${e.message}]`; }
    next[rel] = { rel, name: path.basename(rel), size: st.size, updatedAt: st.mtime.toISOString(), ext, text };
    updated++;
  }
  saveIndex(next);
  return { count: Object.keys(next).length, updated };
}

export function listFiles() {
  const idx = loadIndex();
  return Object.values(idx).map(f => ({ rel: f.rel, name: f.name, size: f.size, updatedAt: f.updatedAt, ext: f.ext, chars: (f.text||'').length }))
    .sort((a,b) => a.rel.localeCompare(b.rel, 'ar'));
}

export async function addFile(relName, buffer) {
  const rel = safeRel(relName);
  if (!rel) throw new Error('Invalid file name');
  const full = path.join(LIB_DIR, rel);
  ensureDirs();
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, buffer);
  await reindex();
  return listFiles().find(f => f.rel === rel);
}

export function removeFile(relName) {
  const rel = safeRel(relName);
  const full = path.join(LIB_DIR, rel);
  if (!full.startsWith(LIB_DIR)) throw new Error('Invalid path');
  if (fs.existsSync(full)) fs.unlinkSync(full);
  const idx = loadIndex();
  delete idx[rel];
  saveIndex(idx);
  return { ok: true, removed: rel };
}

const STOP = new Set(['في','من','على','إلى','الى','عن','مع','هذا','هذه','ذلك','التي','الذي','أن','ان','أو','او','و','أي','اي','هو','هي','هم','كان','كانت','يكون','تكون','لكل','كل','ما','لا','لم','لن','قد','بين','بعد','قبل','عند','حول','كيف','ماذا','لماذا','من','هل','متى','أين','اين']);
function tokens(s) {
  return String(s || '').toLowerCase()
    .replace(/[ً-ٟ]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(t => t.length > 1 && !STOP.has(t));
}

export function search(query, topK = 4, chunkSize = 1400) {
  const idx = loadIndex();
  const q = new Set(tokens(query));
  if (!q.size) return [];
  const hits = [];
  for (const f of Object.values(idx)) {
    const text = f.text || '';
    if (!text || text.startsWith('[تعذر')) continue;
    // split into overlapping chunks
    const chunks = [];
    for (let i = 0; i < text.length; i += Math.max(400, chunkSize - 250)) {
      chunks.push(text.slice(i, i + chunkSize));
    }
    for (const ch of chunks) {
      const words = tokens(ch);
      const counts = new Map();
      for (const w of words) counts.set(w, (counts.get(w) || 0) + 1);
      let score = 0;
      for (const qt of q) {
        if (counts.has(qt)) score += 2 + Math.min(counts.get(qt), 3);
        else {
          // partial stem match (>=4 chars prefix)
          if (qt.length >= 4) {
            for (const w of counts.keys()) { if (w.startsWith(qt.slice(0,4)) || qt.startsWith(w.slice(0,4))) { score += 1; break; } }
          }
        }
      }
      if (score > 0) hits.push({ rel: f.rel, name: f.name, score, text: ch });
    }
  }
  hits.sort((a,b) => b.score - a.score);
  // keep at most 2 chunks per file
  const used = new Map();
  const out = [];
  for (const h of hits) {
    const c = used.get(h.rel) || 0;
    if (c >= 2) continue;
    used.set(h.rel, c + 1);
    out.push(h);
    if (out.length >= topK) break;
  }
  return out;
}
