const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const toastEl = $('#toast');
function toast(msg){ toastEl.textContent=msg; toastEl.style.display='block'; clearTimeout(toastEl._t); toastEl._t=setTimeout(()=>toastEl.style.display='none', 2600); }
function esc(s){ return String(s??'').replace(/[&<>"']/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c])); }
function fmtTime(ts){ if(!ts) return 'بدون وقت محدد'; const d=new Date(ts*1000); return d.toLocaleString('ar-EG',{weekday:'short',year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}); }
function relTime(ts){ if(!ts) return ''; const diff=Math.round((ts*1000-Date.now())/60000); if(diff<-60) return `منذ ${Math.round(-diff/60)} ساعة`; if(diff<0) return `منذ ${-diff} دقيقة`; if(diff<60) return `بعد ${diff} دقيقة`; if(diff<60*24) return `بعد ${Math.round(diff/60)} ساعة`; return `بعد ${Math.round(diff/1440)} يوم`; }

const state = { events: [], status: null };

function getPin(){ return localStorage.getItem('moodle_pin') || ''; }
function setPin(p){ localStorage.setItem('moodle_pin', p||''); }
function isNativeApp(){ return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()); }
function getApiBase(){
  const saved = localStorage.getItem('moodle_api_base');
  if(saved !== null) return saved;
  // If frontend is published on GitHub Pages, talk to the user's local server by default
  if(location.hostname.endsWith('github.io')) return 'http://localhost:3210';
  if(isNativeApp()) return 'http://10.0.2.2:3210';
  return '';
}
async function api(path, opts={}){
  const headers = { 'Content-Type': 'application/json', ...(opts.headers||{}) };
  const pin = getPin(); if(pin) headers['x-app-pin'] = pin;
  const res = await fetch(getApiBase() + path, { ...opts, headers });
  const data = await res.json().catch(()=>({ok:false,error:'bad json'}));
  if(res.status === 401){
    const p = prompt('أدخل PIN التطبيق (إن وُجد):') || '';
    setPin(p);
    headers['x-app-pin']=p;
    const res2 = await fetch(getApiBase() + path, { ...opts, headers });
    return res2.json();
  }
  return data;
}

// tabs
$$('.tab').forEach(btn=>btn.addEventListener('click', ()=>{
  $$('.tab').forEach(b=>b.classList.remove('active')); btn.classList.add('active');
  const t = btn.dataset.tab;
  ['events','solve','library','settings'].forEach(name=>$('#tab-'+name).classList.toggle('hidden', name!==t));
  if(t==='settings') loadStatus();
  if(t==='library') loadLibrary();
}));

async function loadStatus(){
  const s = await api('/api/status');
  state.status = s;
  const g = $('#statusGrid');
  if(!s.ok){ g.innerHTML = `<div class="stat"><div class="k">خطأ</div><div class="v bad">${esc(s.error||'تعذر')}</div></div>`; return; }
  const item = (k,v,ok=null) => `<div class="stat"><div class="k">${esc(k)}</div><div class="v ${ok===true?'ok':ok===false?'bad':''}">${esc(v)}</div></div>`;
  g.innerHTML = [
    item('رابط المودل', s.moodleUrl),
    item('حساب المودل', s.moodleUser || 'غير مضبوط', !!s.moodleUser),
    item('كلمة المرور', s.hasMoodlePassword ? 'مضبوطة (مخفية)' : 'غير مضبوطة', s.hasMoodlePassword),
    item('مفتاح AI', s.aiConfigured ? `جاهز (${s.aiProvider || 'AI'})` : 'غير مضبوط (وضع المراجعة المحلي)', s.aiConfigured),
    item('إشعارات Push', s.vapidConfigured ? 'مفعّلة (VAPID جاهز)' : 'غير مفعّلة (اختياري)', s.vapidConfigured),
    item('آخر فحص', s.lastPollAt ? new Date(s.lastPollAt).toLocaleString('ar-EG') : 'لم يتم بعد'),
    item('آخر خطأ', s.lastError || 'لا يوجد', s.lastError ? false : true),
    item('عدد الأحداث/الاشتراكات', `${s.counts.events} / ${s.counts.subs} اشتراك`),
  ].join('');
  $('#autoSolve').checked = !!s.settings?.autoSolve;
  $('#autoSyncCourseFiles').checked = s.settings?.autoSyncCourseFiles !== false;
  $('#pollMinutes').value = s.settings?.pollMinutes || 5;
  $('#apiBase').value = getApiBase();
  $('#apkLink').href = getApiBase() + '/download-apk';
  try {
    const ai = await api('/api/ai-config');
    if(ai.ok){
      $('#aiProvider').value = ai.settings.provider || 'gemini';
      $('#aiKey').value = ai.settings.apiKey || '';
      $('#aiKey').placeholder = ai.settings.apiKey ? ('محفوظ: ' + ai.settings.apiKey) : 'AIza... أو sk-... أو gsk_...';
      $('#aiModel').value = ai.settings.model || '';
      $('#aiBaseUrl').value = ai.settings.baseUrl || '';
      $('#aiStatus').textContent = ai.hasKey ? '✅ مفعّل' : 'بدون مفتاح (وضع مراجعة محلي)';
    }
  } catch {}
  $('#lastPoll').textContent = 'آخر فحص: ' + (s.lastPollAt ? new Date(s.lastPollAt).toLocaleString('ar-EG') : 'لم يتم بعد') + (s.lastError ? ` — خطأ: ${s.lastError}` : '');
  // banner
  const banner = $('#setupBanner');
  const missing = [];
  if(!s.hasMoodlePassword && !s.hasMoodleToken) missing.push('بيانات دخول المودل (MOODLE_USERNAME/MOODLE_PASSWORD)');
  if(missing.length){
    banner.classList.remove('hidden');
    banner.innerHTML = '⚠️ إعدادات ناقصة على الخادم: <b>' + esc(missing.join('، ')) + '</b>. عدّل ملف <code>moodle-assistant/.env</code> ثم أعد تشغيل الخادم.';
  } else if(!s.aiConfigured){
    banner.classList.remove('hidden');
    banner.classList.remove('warn');
    banner.classList.add('ok');
    banner.innerHTML = '✅ متصل بالمودل. يعمل الآن <b>وضع المراجعة المحلي</b> من ملفات المنهج؛ لتفعيل الحلّ الحر بالذكاء الاصطناعي افتح «الإعدادات والحالة» وأضف مفتاح Gemini/OpenAI/Groq.';
  } else {
    banner.classList.add('hidden');
  }
}

async function loadEvents(){
  const r = await api('/api/events');
  const box = $('#eventsList');
  if(!r.ok){ box.innerHTML = `<div class="banner warn">تعذر تحميل الأحداث: ${esc(r.error||'خطأ')}</div>`; return; }
  state.events = r.events || [];
  if(!state.events.length){
    box.innerHTML = `<div class="muted">لا توجد أحداث قادمة حالياً. جرّب "فحص الآن" بعد ضبط بيانات المودل.</div>`; return;
  }
  const typeLabel = {exam:'اختبار/كويز', assignment:'واجب', content:'محتوى/تحديث'};
  const now = Date.now()/1000;
  box.innerHTML = state.events.map(ev => {
    const pillClass = ev.type==='exam'?'exam':ev.type==='assignment'?'assignment':'content';
    const soon = ev.timestart && ev.timestart > now && (ev.timestart-now) < 48*3600;
    const solve = ev.solve;
    return `<div class="event" id="event-${esc(ev.id)}">
      <div class="row space">
        <h3>${esc(ev.name)}</h3>
        <span class="pill ${pillClass}">${esc(typeLabel[ev.type]||ev.type)}</span>
      </div>
      <div class="meta">
        <span>📘 ${esc(ev.coursename||'مساق غير معروف')}</span>
        <span>🕒 ${esc(fmtTime(ev.timestart))}</span>
        ${ev.timestart ? `<span style="color:${soon?'#b45309':'#5b7070'}">(${esc(relTime(ev.timestart))})</span>` : ''}
      </div>
      ${ev.description ? `<div class="muted" style="margin-bottom:6px">${esc(ev.description).slice(0,280)}${ev.description.length>280?'...':''}</div>` : ''}
      <div class="actions">
        ${ev.url ? `<a class="btn secondary small" href="${esc(ev.url)}" target="_blank" rel="noopener">فتح في المودل</a>` : ''}
        ${(ev.type==='exam' || ev.type==='assignment') ? `<button class="btn small" onclick="solveEvent('${esc(ev.id)}')">🤖 حل / جهّز لي</button>` : ''}
        <button class="btn secondary small" onclick="askAboutEvent('${esc(ev.id)}')">اسأل عنه</button>
      </div>
      ${solve ? `<div class="answer"><b>نتيجة المساعد (${solve.mode==='auto'?'تلقائي':'يدوي'} — ${esc(new Date(solve.createdAt).toLocaleString('ar-EG'))}):</b>\n\n${esc(solve.answer)}</div>` : `<div class="answer hidden" id="answer-${esc(ev.id)}"></div>`}
    </div>`;
  }).join('');

  if(isNativeApp() && !localStorage.getItem('moodle_api_base')){
    const b = $('#setupBanner');
    b.classList.remove('hidden');
    b.innerHTML = '📱 <b>تطبيق أندرويد:</b> افتح «الإعدادات والحالة» وأدخل <b>رابط الخادم</b> (مثال: <code>http://192.168.1.5:3210</code> لجهاز الكمبيوتر على نفس الـ Wi-Fi) ثم اضغط «حفظ الإعدادات».';
  }
  // deep link to hash
  if(location.hash.startsWith('#event-')){
    const el = document.querySelector(location.hash);
    if(el) el.scrollIntoView({behavior:'smooth', block:'center'});
  }
}

window.solveEvent = async function(eventId){
  const box = document.getElementById('answer-'+eventId);
  const btns = document.querySelectorAll(`#event-${CSS.escape(eventId)} button`);
  if(box){ box.classList.remove('hidden'); box.textContent = '⏳ جاري تجهيز الحل...'; }
  toast('جارٍ طلب الحل من المساعد...');
  const r = await api('/api/solve', { method:'POST', body: JSON.stringify({ eventId }) });
  if(r.ok){
    if(box) box.textContent = r.answer;
    else await loadEvents();
    await loadEvents();
    toast('تم تجهيز الحل');
  } else {
    const msg = r.answer || r.error || 'فشل';
    if(box) box.textContent = msg;
    toast('تعذر الحل');
  }
};

window.askAboutEvent = function(eventId){
  const ev = state.events.find(e=>String(e.id)===String(eventId));
  if(!ev) return;
  $$('.tab').forEach(b=>b.classList.toggle('active', b.dataset.tab==='solve'));
  ['events','solve','library','settings'].forEach(name=>$('#tab-'+name).classList.toggle('hidden', name!=='solve'));
  $('#solveContext').value = ev.coursename || '';
  $('#solveText').value = `أريد المساعدة بخصوص هذا العنصر من المودل:\nالعنوان: ${ev.name}\nالمساق: ${ev.coursename||''}\nالموعد: ${fmtTime(ev.timestart)}\nالوصف: ${ev.description||'لا يوجد'}\nالرابط: ${ev.url||''}\n\nالمطلوب: (اكتب طلبك هنا — مثلاً: لخص لي، اعمل أسئلة متوقعة، أو حل السؤال التالي...)`;
  $('#solveText').focus();
};

async function doSolveText(mode){
  const text = $('#solveText').value.trim();
  const context = $('#solveContext').value.trim();
  if(!text){ toast('اكتب السؤال أو النص أولاً'); return; }
  $('#solveStatus').textContent = 'جارٍ الحل...';
  $('#solveAnswer').classList.remove('hidden');
  $('#solveAnswer').textContent = '⏳ جاري التفكير...';
  const prompt = mode==='summary'
    ? `لخّص المحتوى التالي ثم استخرج أهم الأسئلة المتوقعة مع إجابات نموذجية مختصرة:\n\n${text}`
    : text;
  const r = await api('/api/solve-text', { method:'POST', body: JSON.stringify({ text: prompt, context, mode:'solve' }) });
  $('#solveStatus').textContent = r.ok ? `تم (${r.model||''})` : 'فشل';
  $('#solveAnswer').textContent = r.answer || r.error || 'لا يوجد رد';
}

$('#btnSolveText').addEventListener('click', ()=>doSolveText('solve'));
$('#btnSolveSummary').addEventListener('click', ()=>doSolveText('summary'));

$('#btnSolveFile').addEventListener('click', async ()=>{
  const f = $('#solveFile').files[0];
  if(!f){ toast('اختر ملفاً أولاً'); return; }
  $('#solveFileStatus').textContent = 'جارٍ القراءة والرفع...';
  const buf = await f.arrayBuffer();
  const b64 = btoa(String.fromCharCode(...new Uint8Array(buf)));
  const prompt = $('#solveFilePrompt').value.trim() || 'حل/اشرح محتوى هذا الملف بشكل مفيد للامتحان واستخرج أسئلة متوقعة مع إجابات.';
  $('#solveFileAnswer').classList.remove('hidden');
  $('#solveFileAnswer').textContent = '⏳ جاري الحل...';
  const r = await api('/api/solve-file', { method:'POST', body: JSON.stringify({ name: f.name, contentBase64: b64, prompt, context: $('#solveContext').value.trim() }) });
  $('#solveFileStatus').textContent = r.ok ? `تم (${r.file?.name||f.name})` : 'فشل';
  $('#solveFileAnswer').textContent = r.answer || r.error || 'لا يوجد رد';
});

$('#btnPoll').addEventListener('click', async ()=>{
  toast('جارٍ فحص المودل...');
  const r = await api('/api/poll', { method:'POST' });
  if(r.ok){ toast(`تم الفحص. جديد: ${r.fresh||0} / الإجمالي: ${r.total||0}`); await loadEvents(); await loadStatus(); }
  else toast('فشل الفحص: ' + (r.error||''));
});

$('#btnRefreshStatus').addEventListener('click', loadStatus);
$('#btnTestMoodle').addEventListener('click', async ()=>{
  $('#testMoodleResult').textContent = 'جارٍ الاختبار...';
  const r = await api('/api/test-moodle', { method:'POST' });
  $('#testMoodleResult').textContent = r.ok ? `✅ متصل: ${r.fullname} (${r.site})` : `❌ ${r.error}`;
  $('#testMoodleResult').className = r.ok ? 'muted ok' : 'muted bad';
});

$('#btnSaveAi').addEventListener('click', async ()=>{
  const body = {
    provider: $('#aiProvider').value,
    apiKey: $('#aiKey').value.trim(),
    model: $('#aiModel').value.trim(),
    baseUrl: $('#aiBaseUrl').value.trim()
  };
  $('#aiStatus').textContent = 'جارٍ الحفظ...';
  const r = await api('/api/ai-config', { method:'POST', body: JSON.stringify(body) });
  $('#aiStatus').textContent = r.ok ? (r.aiConfigured ? '✅ تم الحفظ وتفعيل AI' : 'تم الحفظ (بدون مفتاح)') : ('فشل: '+(r.error||''));
  toast(r.ok ? (r.aiConfigured ? 'تم تفعيل الذكاء الاصطناعي' : 'تم حفظ الإعدادات') : 'فشل الحفظ');
  loadStatus();
});
$('#aiProvider').addEventListener('change', ()=>{
  const p = $('#aiProvider').value;
  $('#aiModel').placeholder = p==='gemini' ? 'gemini-3.5-flash-lite' : p==='groq' ? 'llama-3.1-8b-instant' : 'gpt-4o-mini';
});

$('#btnSaveSettings').addEventListener('click', async ()=>{
  const body = {
    autoSolve: $('#autoSolve').checked,
    autoSyncCourseFiles: $('#autoSyncCourseFiles').checked,
    pollMinutes: Number($('#pollMinutes').value || 5)
  };
  const apiBase = $('#apiBase').value.trim().replace(/\/+$/, '');
  localStorage.setItem('moodle_api_base', apiBase);
  const r = await api('/api/settings', { method:'POST', body: JSON.stringify(body) });
  $('#settingsStatus').textContent = r.ok ? 'تم الحفظ' : ('فشل: '+(r.error||''));
  toast(r.ok ? 'تم حفظ الإعدادات' : 'فشل الحفظ');
});

// push notifications
async function registerPush(){
  if(!('serviceWorker' in navigator)) { toast('المتصفح لا يدعم Service Worker'); return; }
  if(!('PushManager' in window)) { toast('إشعارات Push غير مدعومة هنا (جرّب Chrome على HTTPS)'); return; }
  const perm = await Notification.requestPermission();
  if(perm !== 'granted'){ toast('لم يتم منح إذن الإشعارات'); return; }
  const reg = await navigator.serviceWorker.register('/sw.js');
  const keyRes = await fetch('/api/vapid-public-key');
  const keyData = await keyRes.json();
  if(!keyData.configured || !keyData.key){
    toast('إشعارات المتصفح مفعّلة محلياً، لكن Push من الخادم يحتاج VAPID keys في .env');
    // still allow local notifications by SW being registered
    return;
  }
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(keyData.key)
  });
  const r = await api('/api/subscribe', { method:'POST', body: JSON.stringify(sub) });
  toast(r.ok ? '✅ تم تفعيل إشعارات الهاتف/المتصفح' : 'فشل حفظ الاشتراك');
}
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64); const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
  return outputArray;
}
$('#btnNotify').addEventListener('click', registerPush);

// course-file library + Moodle auto-sync
async function populateCourseSelect(){
  const sel = $('#syncCourse');
  if(!sel) return;
  const courses = new Map();
  for(const ev of state.events){ if(ev.courseid) courses.set(String(ev.courseid), ev.coursename || ('مساق '+ev.courseid)); }
  const prev = sel.value;
  sel.innerHTML = Array.from(courses.entries()).map(([id,name])=>`<option value="${esc(id)}">${esc(name)}</option>`).join('');
  if(prev && courses.has(prev)) sel.value = prev;
}
async function doSyncCourse(cid){
  $('#syncStatus').textContent='جارٍ جلب ملفات المساق من المودل...';
  const r = await api('/api/sync-course', { method:'POST', body: JSON.stringify({courseid:cid}) });
  if(r.ok){
    const x=r.result;
    $('#syncStatus').textContent=`تم: ${x.resourcesFound} ملف بالمودل، +${x.downloaded} جديد، ${x.skipped} محفوظ`;
    toast(`تم جلب ${x.downloaded} ملف جديد`);
    loadLibrary();
  } else {
    $('#syncStatus').textContent='فشل: '+(r.error||'');
    toast('فشل جلب الملفات');
  }
}
$('#btnSyncCourse')?.addEventListener('click', ()=>{ const cid=$('#syncCourse').value; if(cid) doSyncCourse(cid); else toast('لا توجد مساقات'); });
$('#btnSyncAll')?.addEventListener('click', async ()=>{
  const ids = Array.from(new Set(state.events.map(e=>e.courseid).filter(Boolean)));
  if(!ids.length){ toast('لا توجد مساقات'); return; }
  for(const cid of ids) await doSyncCourse(cid);
});

async function loadLibrary(){
  const r = await api('/api/library');
  const box = $('#libList');
  if(!r.ok){ box.textContent = 'تعذر: '+(r.error||''); return; }
  if(!r.files.length){ box.innerHTML = '<div class="muted">لا توجد ملفات بعد. ارفع ملفات مساقك من الأعلى، أو ضعها مباشرة داخل مجلد <code>course-files</code> ثم اضغط «إعادة فهرسة».</div>'; return; }
  box.innerHTML = r.files.map(f=>`<div class="row space" style="border-bottom:1px solid var(--line);padding:8px 0">
    <div><b>${esc(f.rel)}</b><div class="muted">${(f.size/1024).toFixed(1)} KB · ${f.chars.toLocaleString('ar-EG')} حرف مفهرس</div></div>
    <button class="btn warn small" onclick="deleteLibFile('${esc(f.rel)}')">حذف</button>
  </div>`).join('');
}
window.deleteLibFile = async function(rel){
  if(!confirm('حذف '+rel+'؟')) return;
  const r = await api('/api/library', { method:'DELETE', body: JSON.stringify({rel}) });
  toast(r.ok?'تم الحذف':'فشل الحذف');
  loadLibrary();
};
$('#btnLibRefresh').addEventListener('click', loadLibrary);
$('#btnLibReindex').addEventListener('click', async ()=>{
  $('#libStatus').textContent='جارٍ الفهرسة...';
  const r = await api('/api/library/reindex', { method:'POST' });
  $('#libStatus').textContent = r.ok ? `تم فهرسة ${r.result.count} ملف` : ('فشل: '+(r.error||''));
  loadLibrary();
});
$('#btnLibUpload').addEventListener('click', async ()=>{
  const files = Array.from($('#libFiles').files||[]);
  if(!files.length){ toast('اختر ملفاً واحداً على الأقل'); return; }
  const folder = ($('#libFolder').value||'').trim().replace(/[\\/]/g,'/');
  $('#libStatus').textContent = `جارٍ رفع ${files.length} ملف...`;
  let ok=0;
  for(const f of files){
    const b64 = btoa(String.fromCharCode(...new Uint8Array(await f.arrayBuffer())));
    const name = folder ? `${folder}/${f.name}` : f.name;
    const r = await api('/api/library/upload', { method:'POST', body: JSON.stringify({name, contentBase64:b64}) });
    if(r.ok) ok++; else toast('فشل '+f.name+': '+(r.error||''));
  }
  $('#libStatus').textContent = `تمت إضافة ${ok} من ${files.length}`;
  $('#libFiles').value='';
  toast(`تمت إضافة ${ok} ملف للمنهج`);
  loadLibrary();
});

// clock
setInterval(()=>{ $('#clock').textContent = new Date().toLocaleString('ar-EG'); }, 1000);

(async function init(){
  const qp = new URLSearchParams(location.search);
  if(qp.get('api')) localStorage.setItem('moodle_api_base', qp.get('api').replace(/\/+$/, ''));
  $('#clock').textContent = new Date().toLocaleString('ar-EG');
  try { await navigator.serviceWorker?.register('./sw.js'); } catch {}
  await loadStatus();
  await loadEvents();
  populateCourseSelect();
  // auto refresh events every 2 min while open
  setInterval(loadEvents, 120000);
  // handle action from notification query
  const params = new URLSearchParams(location.search);
  if(params.get('solve')){
    setTimeout(()=>solveEvent(params.get('solve')), 800);
  }
})();
