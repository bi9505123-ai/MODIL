/**
 * AI "solver" / explainer.
 * - Supports Gemini + any OpenAI-compatible API (OpenAI, Groq, custom),
 *   configured in the app's Settings tab (saved locally in data/ai-config.json)
 *   or via .env.
 * - If no key is set: offline "course-library" study helper using course-files/.
 */
import fs from 'fs';
import path from 'path';
import { search as searchLibrary } from './library.js';
import { effectiveConfig } from './ai-config.js';

export function aiConfigured() { return !!effectiveConfig().apiKey; }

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

async function callGemini(cfg, system, user) {
  const url = `${cfg.baseUrl.replace(/\/+$/, '')}/models/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { temperature: 0.2 }
    })
  });
  const data = await res.json().catch(async () => ({ error: { message: (await res.text()).slice(0, 300) } }));
  if (!res.ok) throw new Error('AI error: ' + (data.error?.message || JSON.stringify(data).slice(0, 300)));
  const parts = data.candidates?.[0]?.content?.parts || [];
  return parts.map(p => p.text || '').join('\n').trim() || '(لا يوجد رد)';
}

async function callOpenAI(cfg, system, user) {
  const res = await fetch(cfg.baseUrl.replace(/\/+$/, '') + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({
      model: cfg.model,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      temperature: 0.2
    })
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('AI response not JSON: ' + text.slice(0, 300)); }
  if (!res.ok) throw new Error('AI error: ' + (data.error?.message || text.slice(0, 300)));
  return data.choices?.[0]?.message?.content?.trim() || '(لا يوجد رد)';
}

export async function solveWithAI({ question, context = '', files = [], mode = 'solve', useLibrary = true }) {
  const cfg = effectiveConfig();
  const system = mode === 'solve'
    ? 'أنت مساعد دراسي جامعي. أجب بالعربية (إلا إذا السؤال بلغة أخرى) بدقة ووضوح. إذا وُجدت مقاطع من ملفات المنهج، اعتمد عليها واستشهد باسم الملف عند الاقتباس. اذكر الخطوات المختصرة ثم الجواب النهائي. إن نُقصت المعلومات، اذكر النقص بوضوح ولا تخترع إجابات. قدّم مراجعة مركزة وأسئلة تدريبية عند غياب المعطيات الكافية.'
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
    return { ok: true, configured: false, offline: true, sources: hits.map(h => h.rel), answer: buildOfflineAnswer({ question, context, files, hits }) };
  }

  const answer = cfg.provider === 'gemini'
    ? await callGemini(cfg, system, user)
    : await callOpenAI(cfg, system, user);
  return { ok: true, configured: true, offline: false, sources: hits.map(h => h.rel), model: cfg.model, answer };
}

function buildOfflineAnswer({ question, context, files, hits }) {
  const lines = [];
  lines.push('📚 **وضع المراجعة المحلي (بدون مفتاح AI)**');
  lines.push('هذا الرد مبني على ملفات المنهج التي أضفتها في مجلد `course-files/` + معلومات الحدث. لتفعيل الحل بالذكاء الاصطناعي: افتح تبويب «الإعدادات والحالة» ← قسم «موديل الذكاء الاصطناعي» ← اختر Gemini أو OpenAI أو Groq والصق مفتاحك (مثل ما فعلنا في موقع ICT).');
  lines.push('');
  if (files.length) {
    lines.push('📎 الملفات المرفقة في الطلب:');
    for (const f of files) lines.push(`- ${f.name} (${(f.text||'').length} حرف)`);
    lines.push('');
  }
  if (hits.length) {
    lines.push('🔎 المقاطع الأقرب من ملفات المنهج:');
    for (const h of hits) lines.push(`\n--- من: ${h.rel} ---\n${h.text.slice(0, 900)}`);
    lines.push('');
  } else {
    lines.push('⚠️ لم أجد مقاطع مطابقة في ملفات المنهج حالياً. أضف ملفات المساق من تبويب «ملفات المنهج» أو الصق نص السؤال/المنهج.');
    lines.push('');
  }
  lines.push('✅ خطوات مقترحة:');
  lines.push('1) ارفع ملفات المحاضرات/الشرائح للسنة الحالية من تبويب «ملفات المنهج».');
  lines.push('2) اسأل سؤالاً محدداً أو اطلب «لخّص» / «استخرج أسئلة متوقعة» وسيستند إلى الملفات.');
  lines.push('3) أضف مفتاح AI من صفحة الإعدادات لتفعيل الحل الصريح والشرح الحر.');
  return lines.join('\n');
}

export { readTextFileIfAny };
