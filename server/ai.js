/**
 * AI "solver" / explainer.
 * - If AI_API_KEY is set: calls an OpenAI-compatible chat completions endpoint,
 *   automatically attaching relevant excerpts from course-files/.
 * - If not set: uses an offline "course-library" study helper (retrieval + structured guidance).
 */
import fs from 'fs';
import path from 'path';
import { search as searchLibrary } from './library.js';

function getConfig() {
  return {
    apiKey: process.env.AI_API_KEY || process.env.OPENAI_API_KEY || '',
    baseUrl: (process.env.AI_BASE_URL || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
    model: process.env.AI_MODEL || process.env.OPENAI_MODEL || 'gpt-4o-mini'
  };
}

export function aiConfigured() { return !!getConfig().apiKey; }

function readTextFileIfAny(filePath) {
  try {
    const ext = path.extname(filePath).toLowerCase();
    if (!['.txt', '.md', '.csv', '.json', '.html', '.htm'].includes(ext)) {
      return { name: path.basename(filePath), text: `[ملف ${path.basename(filePath)}: استُخرج نصه عبر مكتبة الملفات أو الصق النص يدوياً.]` };
    }
    return { name: path.basename(filePath), text: fs.readFileSync(filePath, 'utf8').slice(0, 20000) };
  } catch (e) {
    return { name: path.basename(filePath), text: `[تعذر قراءة الملف: ${e.message}]` };
  }
}

export async function solveWithAI({ question, context = '', files = [], mode = 'solve', useLibrary = true }) {
  const cfg = getConfig();
  const system = mode === 'solve'
    ? 'أنت مساعد دراسي جامعي. أجب بالعربية (إلا إذا السؤال بلغة أخرى) بدقة ووضوح. إذا وُجدت مقاطع من ملفات المنهج، اعتمد عليها واستشهد باسم الملف عند الاقتباس. اذكر الخطوات المختصرة ثم الجواب النهائي. إن نُقصت المعلومات، اذكر النقص بوضوح ولا تخترع إجابات. لا تكتب إجابات لامتحان نشط مباشرة إن لم تتوفر معطيات كافية؛ قدّم بدلاً منها مراجعة مركزة وأسئلة تدريبية.'
    : 'أنت مساعد دراسي جامعي. لخّص واشرح المحتوى المرفق للطالب بشكل واضح ومفيد، واستخرج أسئلة متوقعة مع إجابات نموذجية مختصرة.';

  const hits = useLibrary ? searchLibrary(`${question} ${context}`, 4) : [];
  const userParts = [];
  if (context) userParts.push(`السياق/المساق:\n${context}`);
  if (question) userParts.push(`السؤال/المطلوب:\n${question}`);
  for (const f of files) userParts.push(`ملف (${f.name}):\n${String(f.text || '').slice(0, 12000)}`);
  if (hits.length) {
    userParts.push('مقاطع من ملفات المنهج (من مجلد course-files):\n' + hits.map(h => `--- ${h.rel} ---\n${h.text}`).join('\n\n'));
  }
  const user = userParts.join('\n\n') || 'لا يوجد محتوى.';

  if (!cfg.apiKey) {
    const offline = buildOfflineAnswer({ question, context, files, hits });
    return { ok: true, configured: false, offline: true, sources: hits.map(h => h.rel), answer: offline };
  }

  const body = {
    model: cfg.model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user }
    ],
    temperature: 0.2
  };
  const res = await fetch(cfg.baseUrl + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${cfg.apiKey}` },
    body: JSON.stringify(body)
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('AI response not JSON: ' + text.slice(0, 300)); }
  if (!res.ok) throw new Error('AI error: ' + (data.error?.message || text.slice(0, 300)));
  const answer = data.choices?.[0]?.message?.content?.trim() || '(لا يوجد رد)';
  return { ok: true, configured: true, offline: false, sources: hits.map(h => h.rel), model: cfg.model, answer };
}

function buildOfflineAnswer({ question, context, files, hits }) {
  const lines = [];
  lines.push('📚 **وضع المراجعة المحلي (بدون مفتاح AI)**');
  lines.push('هذا الرد مبني على ملفات المنهج التي أضفتها في مجلد `course-files/` + معلومات الحدث. لكي يجيب الذكاء الاصطناعي بصياغة حرة وحل تفصيلي، ضع مفتاحك في `moodle-assistant/.env` تحت `AI_API_KEY` (شرح الحصول على مفتاح مجاني في README).');
  lines.push('');
  if (files.length) {
    lines.push('📎 الملفات المرفقة في الطلب:');
    for (const f of files) lines.push(`- ${f.name} (${(f.text||'').length} حرف)`);
    lines.push('');
  }
  if (hits.length) {
    lines.push('🔎 المقاطع الأقرب من ملفات المنهج:');
    for (const h of hits) {
      lines.push(`\n--- من: ${h.rel} ---\n${h.text.slice(0, 900)}`);
    }
    lines.push('');
  } else {
    lines.push('⚠️ لم أجد مقاطع مطابقة في ملفات المنهج حالياً. أضف ملفات المساق من تبويب «ملفات المنهج» أو الصق نص السؤال/المنهج.');
    lines.push('');
  }
  lines.push('✅ خطوات مقترحة:');
  lines.push('1) ارفع ملفات المحاضرات/الشرائح للسنة الحالية من تبويب «ملفات المنهج».');
  lines.push('2) اسأل سؤالاً محدداً أو اطلب «لخّص» / «استخرج أسئلة متوقعة» وسيستند إلى الملفات.');
  lines.push('3) أضف `AI_API_KEY` في `.env` وأعد التشغيل للحل الصريح والشرح الحر.');
  return lines.join('\n');
}

export { readTextFileIfAny };
