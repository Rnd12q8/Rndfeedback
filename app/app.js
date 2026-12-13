/* واجهة المقترحات والشكاوى. تتحدث مع الخادم عبر window.APP_API فقط (api.js). */
(function () {
'use strict';
const API = window.APP_API;
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (t) => t ? new Date(t).toLocaleString('ar-KW', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
const PERSON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>';
const ic = (p) => '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + p + '</svg>';

/* ---------- الصور ---------- */
const IMGS = { emblem: 'assets/emblem.png', rnd: 'assets/rnd-logo.png' };
$$('img[data-img]').forEach((i) => { i.src = IMGS[i.dataset.img]; });

/* ---------- أصوات (مولّدة بالمتصفح) ---------- */
let actx = null, muted = localStorage.getItem('muted') === '1';
function ctx() { if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} } if (actx && actx.state === 'suspended') actx.resume(); return actx; }
function tone(f, t0, d, v, type) {
  const c = ctx(); if (!c || muted) return;
  const o = c.createOscillator(), g = c.createGain(); o.type = type || 'sine'; o.frequency.value = f;
  const t = c.currentTime + t0; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + d + 0.05);
}
const sound = {
  success() { [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * 0.11, 0.5, 0.22)); },
  notify() { tone(880, 0, 0.45, 0.25); tone(1318.5, 0.16, 0.6, 0.22); },
  urgent() { for (let i = 0; i < 3; i++) { tone(988, i * 0.22, 0.18, 0.3, 'triangle'); tone(740, i * 0.22 + 0.09, 0.14, 0.3, 'triangle'); } }
};
let toastT = null;
function toast(html) { const t = $('#toast'); t.innerHTML = html; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 3600); }
const toastErr = (m) => toast('⚠ ' + esc(m));

/* ---------- نافذة منبثقة ---------- */
function modal(html) { $('#modalBox').innerHTML = html; $('#modal').classList.add('open'); }
function closeModal() { $('#modal').classList.remove('open'); $('#modalBox').innerHTML = ''; }
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal' || e.target.closest('[data-close]')) closeModal(); });

/* ---------- الشاشات ---------- */
let prevScreen = 'cover';
function show(id) {
  const cur = ($('.screen.active') || {}).id; if (cur && cur !== 's-' + id) prevScreen = cur.slice(2);
  $$('.screen').forEach((s) => s.classList.toggle('active', s.id === 's-' + id));
  document.body.dataset.s = id;
  window.scrollTo({ top: 0 });
  if (id === 'write') { wReset(); attClear(); }
  if (id === 'home') $('#whoTxt').textContent = WHO_T[U.who];
  if (id === 'who') { $('#rvExt').classList.remove('on'); $('#wcExt').classList.remove('sel'); }
  if (id === 'track') { $('#trOut').innerHTML = ''; $('#trErr').textContent = ''; }
  if (id !== 'panel') stopPanel();
}
document.addEventListener('click', (e) => {
  const g = e.target.closest('[data-go]');
  if (g) { e.preventDefault(); const t = g.dataset.go; if (t === 'login') openAdmin(); else show(t); }
});

/* ======================================================================
   الجزء العام: كتابة الطلب
   ====================================================================== */
let DEPTS = [
  [1, 'المدير العام'], [2, 'إدارة مسرح الجريمة'], [3, 'إدارة المختبرات الجنائية'], [4, 'إدارة الاستعراف'], [5, 'إدارة مكافحة التزييف والتزوير'],
  [6, 'إدارة تحقيق الشخصية والبحث الآلي'], [7, 'إدارة الرقابة النوعية'], [8, 'إدارة الطب الشرعي'], [9, 'إدارة الخدمات المالية والإدارية والصيانة'],
  [10, 'إدارة العمليات'], [11, 'البحث والتطوير']
].map(([id, name]) => ({ id, name }));
const deptName = (id) => (DEPTS.find((d) => d.id === Number(id)) || {}).name || ('إدارة ' + id);
function paintDepts() {
  $('#dlist').innerHTML = DEPTS.map((d) => '<button type="button" class="dopt" data-dept="' + d.id + '"><i></i>' + esc(d.name) + '</button>').join('');
  $('#iDept').innerHTML = '<option value="">اختر الإدارة…</option>' + DEPTS.map((d) => '<option value="' + d.id + '">' + esc(d.name) + '</option>').join('');
}
if (API) API.depts().then((d) => { if (d && d.length) { DEPTS = d.map((x) => ({ id: Number(x.id), name: x.name })); paintDepts(); } }).catch(() => {});
paintDepts();

const W = { cat: '', scope: '', depts: [] };
let reqType = 'cmp';
const U = { who: 'emp' };
let anon = true, sending = false;
const WHO_T = { emp: 'موظف في الإدارة', mil: 'من خارج الإدارة · عسكري', civ: 'من خارج الإدارة · مدني' };
const WHO_SRV = { emp: 'employee', mil: 'military', civ: 'civilian' };
const FID = { name: '#iName', dept: '#iDept', mil: '#iMil', civ: '#iCivil', phone: '#iPhone', email: '#iEmail', work: '#iWork' };

function wRender() {
  const on = (id, v) => $(id).classList.toggle('on', !!v);
  on('#sensNote', W.cat === 'سلوك أو مخالفة');
  on('#rvScope', W.cat);
  on('#rvDept', W.cat && W.scope === 'depts');
  const ready = W.cat && (W.scope === 'general' || (W.scope === 'depts' && W.depts.length));
  on('#rvText', ready); on('#sendBtn', ready);
  $$('.seg button[data-scope]').forEach((b) => b.classList.toggle('sel', b.dataset.scope === W.scope));
  $$('.dopt').forEach((b) => b.classList.toggle('sel', W.depts.includes(Number(b.dataset.dept))));
  $('#dCount').textContent = W.depts.length ? ('تم اختيار ' + W.depts.length) : 'يمكنك اختيار أكثر من إدارة';
}
function wReset() {
  W.cat = W.scope = ''; W.depts = []; $('#cat').value = ''; $('#wText').value = ''; $('#wCount').textContent = '0 / 2000'; $('#hp').value = '';
  const sug = reqType === 'sug';
  const chip = $('#wChip'); chip.className = 'chip ' + (sug ? 'sug' : 'cmp'); chip.textContent = sug ? '💡 اقتراح' : '⚖ شكوى';
  $('#wTitle').textContent = sug ? 'اكتب اقتراحك' : 'اكتب شكواك';
  $('#wText').placeholder = sug ? 'اكتب اقتراحك بوضوح…' : 'اكتب شكواك بوضوح…';
  anon = true; Object.values(FID).forEach((s) => { $(s).value = ''; }); $('#civCount').textContent = '0 / 12'; clearErr(); idRender(); wRender();
}
function modes() {
  if (U.who === 'emp') { if (anon) return {}; const m = reqType === 'sug' ? 'req' : 'opt'; return { name: m, dept: m, email: m }; }
  const m = { name: 'req', phone: 'one', email: 'one', work: 'req' }; m[U.who] = 'req'; return m;
}
function clearErr() { $$('.fld .err').forEach((e) => { e.textContent = ''; }); $$('.fld .bad').forEach((e) => e.classList.remove('bad')); }
function idRender() {
  const m = modes(), ext = U.who !== 'emp';
  $('#anonRow').style.display = ext ? 'none' : 'flex';
  $('#swAnon').classList.toggle('off', !anon);
  $('#extNote').classList.toggle('on', ext);
  $('#anonSub').textContent = anon ? 'لن يُسجَّل اسمك ولا بيانات جهازك' : (reqType === 'sug' ? 'الاسم والإدارة والإيميل مطلوبة' : 'الاسم والإدارة والإيميل اختيارية');
  $$('.fld').forEach((f) => {
    const k = f.dataset.f, md = m[k]; f.classList.toggle('on', !!md);
    const q = f.querySelector('.rq'); if (md) { q.textContent = md === 'req' ? 'مطلوب' : md === 'opt' ? '(اختياري)' : 'أحدهما إلزامي'; q.className = 'rq' + (md === 'opt' ? '' : ' req'); }
  });
}
function badField(k, msg) { const f = $('.fld[data-f="' + k + '"]'); if (!f) return; f.querySelector('.err').textContent = msg; const i = f.querySelector('input,select'); if (i) i.classList.add('bad'); }
function validateForm() {
  clearErr(); const m = modes(); let ok = true;
  const v = (k) => $(FID[k]).value.trim();
  const bad = (k, msg) => { badField(k, msg); ok = false; };
  if (m.name) { const w = v('name').split(/\s+/).filter(Boolean).length; if (m.name === 'req' && w < 3) bad('name', 'اكتب الاسم الثلاثي (ثلاث كلمات على الأقل)'); else if (v('name') && w < 3) bad('name', 'اكتب الاسم الثلاثي أو اتركه فارغاً'); }
  if (m.dept === 'req' && !v('dept')) bad('dept', 'اختر الإدارة');
  if (m.mil && !/^\d+$/.test(v('mil'))) bad('mil', 'أدخل الرقم العسكري (أرقام فقط)');
  if (m.civ && !/^\d{12}$/.test(v('civ'))) bad('civ', 'الرقم المدني يتكون من 12 رقماً بالضبط');
  if (m.work && !v('work')) bad('work', 'أدخل جهة العمل');
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v('email')), phoneOk = /^\d{8,15}$/.test(v('phone'));
  if (m.email === 'req' && !v('email')) bad('email', 'البريد الإلكتروني مطلوب');
  if (m.email && v('email') && !emailOk) bad('email', 'صيغة البريد غير صحيحة');
  if (m.phone && v('phone') && !phoneOk) bad('phone', 'رقم التواصل غير صحيح (أرقام فقط، 8 إلى 15)');
  if (m.phone === 'one' && !v('phone') && !v('email')) bad('phone', 'أدخل رقم التواصل أو البريد (أحدهما إلزامي)');
  if (!$('#wText').value.trim()) ok = false;
  return ok;
}
$('#cat').addEventListener('change', (e) => { W.cat = e.target.value; wRender(); });
$('#wText').addEventListener('input', (e) => { $('#wCount').textContent = e.target.value.length + ' / 2000'; });
['#iMil', '#iCivil', '#iPhone'].forEach((sel) => $(sel).addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, ''); if (sel === '#iCivil') $('#civCount').textContent = e.target.value.length + ' / 12'; }));

function buildPayload() {
  const v = (k) => $(FID[k]).value.trim();
  const ext = U.who !== 'emp';
  const identity = {};
  if (ext || !anon) {
    const set = (k, val) => { if (val) identity[k] = val; };
    set('name', v('name')); set('email', v('email')); set('phone', v('phone')); set('work', v('work'));
    if (v('dept')) identity.dept_id = Number(v('dept'));
    if (U.who === 'mil') set('military_no', v('mil'));
    if (U.who === 'civ') set('civil_id', v('civ'));
  }
  return {
    type: reqType === 'sug' ? 'suggestion' : 'complaint', category: W.cat, scope: W.scope,
    dept_ids: W.scope === 'depts' ? W.depts : [], body: $('#wText').value.trim(),
    who: WHO_SRV[U.who], anonymous: ext ? false : anon, identity, website: $('#hp').value
  };
}
const SRV_FIELD = { name: 'name', dept_id: 'dept', military_no: 'mil', civil_id: 'civ', work: 'work', contact: 'phone', email: 'email', phone: 'phone' };
async function send() {
  if (sending) return;
  if (!validateForm()) { toast(!$('#wText').value.trim() && !$('.fld .bad') ? '⚠ اكتب نص الطلب أولاً' : '⚠ راجع الحقول المحدّدة بالأحمر'); return; }
  if (!API) { toastErr('النظام غير مهيّأ بعد'); return; }
  sending = true; const b = $('#sendBtn'); b.disabled = true; b.textContent = 'جارٍ الإرسال…';
  try {
    const r = await API.submit(buildPayload());
    if (r.ok && r.data.code) {
      let attFail = 0;
      if (ATT.length) {
        b.textContent = 'جارٍ رفع المرفقات…';
        for (const a of ATT.slice()) { try { const r2 = await API.attach(r.data.code, await b64(a.blob), 'image/jpeg'); if (!r2.ok) attFail++; } catch (_) { attFail++; } }
      }
      $('#doneCode').textContent = r.data.code; $('#doneRef').textContent = r.data.ref || '';
      const disclosed = U.who !== 'emp' || !anon;
      $('#doneNote').innerHTML = disclosed
        ? '<b>احتفظ بالرمز.</b> هو وسيلتك لمتابعة الطلب وإضافة معلومات. بياناتك محفوظة مشفّرة ولا يطّلع عليها إلا المخوَّلون.'
        : '<b>احتفظ بالرمز.</b> هو الوسيلة الوحيدة لمتابعة طلبك، ولا نستطيع استرجاعه لأنك أرسلت دون كشف هويتك.';
      if (attFail) $('#doneNote').innerHTML += '<br><b style="color:#b3261e">تعذّر رفع ' + attFail + ' من الصور.</b> طلبك نفسه وصل سليماً.';
      show('done'); sound.success();
    } else if (r.status === 422 && r.data.errors) {
      clearErr(); const errs = r.data.errors;
      Object.keys(errs).forEach((k) => { if (SRV_FIELD[k]) badField(SRV_FIELD[k], errs[k]); });
      toast('⚠ ' + esc(errs.body || errs.category || errs.dept_ids || errs.scope || 'راجع الحقول المحدّدة بالأحمر'));
    } else toastErr('تعذّر الإرسال، حاول مرة أخرى');
  } catch (e) { toastErr('تعذّر الاتصال، تحقق من الشبكة'); }
  finally { sending = false; b.disabled = false; b.textContent = 'إرسال الطلب'; }
}
$('#sendBtn').addEventListener('click', send);
document.addEventListener('click', (e) => {
  const c = e.target.closest('.choice'); if (c) { reqType = c.classList.contains('sug') ? 'sug' : 'cmp'; show('write'); return; }
  const sb = e.target.closest('.seg button[data-scope]'); if (sb) { W.scope = sb.dataset.scope; if (W.scope === 'general') W.depts = []; wRender(); }
  const d = e.target.closest('.dopt'); if (d) { const k = Number(d.dataset.dept), i = W.depts.indexOf(k); if (i >= 0) W.depts.splice(i, 1); else W.depts.push(k); wRender(); }
  if (e.target.closest('#swAnon')) { anon = !anon; clearErr(); idRender(); }
  const w = e.target.closest('.wcard');
  if (w) { if (w.dataset.who === 'emp') { U.who = 'emp'; show('home'); } else { $('#rvExt').classList.add('on'); w.classList.add('sel'); } }
  const k = e.target.closest('#rvExt .seg button'); if (k) { U.who = k.dataset.kind; show('home'); }
  if (e.target.closest('#copyCode')) { const t = $('#doneCode').textContent; (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast('✓ تم نسخ الرمز'), () => toast('انسخ الرمز يدوياً: ' + esc(t))); }
  if (e.target.closest('#doneTrack')) { $('#trCode').value = $('#doneCode').textContent; }
});

/* ---------- المرفقات (صور فقط) ---------- */
const ATT = [], ATT_MAX = 5;
const b64 = (blob) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(blob); });
function attClear() { ATT.forEach((a) => URL.revokeObjectURL(a.url)); ATT.length = 0; attRender(); }
function attRender() {
  $('#attList').innerHTML = ATT.map((a, i) => '<div class="athumb"><img src="' + a.url + '" alt=""><button type="button" data-attx="' + i + '" aria-label="حذف الصورة">×</button></div>').join('');
  $('#attBtn').style.display = ATT.length >= ATT_MAX ? 'none' : '';
}
// إعادة ترميز الصورة عبر canvas: يزيل بيانات EXIF (الموقع والكاميرا) ويصغّر الحجم
function reencode(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), im = new Image();
    im.onload = () => {
      const s = Math.min(1, 1600 / Math.max(im.width, im.height)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(im.width * s)); c.height = Math.max(1, Math.round(im.height * s));
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); c.toBlob((bl) => bl ? res(bl) : rej(new Error('enc')), 'image/jpeg', 0.85);
    };
    im.onerror = () => { URL.revokeObjectURL(url); rej(new Error('img')); };
    im.src = url;
  });
}
$('#attBtn').addEventListener('click', () => $('#attIn').click());
$('#attBtn').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#attIn').click(); } });
$('#attIn').addEventListener('change', async (e) => {
  const fs = Array.from(e.target.files); e.target.value = '';
  for (const f of fs) {
    if (ATT.length >= ATT_MAX) { toast('⚠ الحد الأقصى ' + ATT_MAX + ' صور'); break; }
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) { toast('⚠ الصور فقط (JPG أو PNG أو WebP)'); continue; }
    try { const bl = await reencode(f); if (bl.size > 2900000) { toast('⚠ الصورة كبيرة جداً'); continue; } ATT.push({ blob: bl, url: URL.createObjectURL(bl) }); }
    catch (_) { toast('⚠ تعذّرت قراءة الصورة'); }
  }
  attRender();
});
document.addEventListener('click', (e) => {
  const x = e.target.closest('[data-attx]'); if (x) { const i = Number(x.dataset.attx); if (ATT[i]) URL.revokeObjectURL(ATT[i].url); ATT.splice(i, 1); attRender(); }
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('#coverQr')) return; e.preventDefault();
  const m = document.createElement('div'); m.className = 'imgmodal';
  m.innerHTML = '<div style="background:#fff;border-radius:16px;padding:20px;max-width:340px;text-align:center" id="qrBox"><b style="font-size:17px">امسح الرمز لفتح الموقع</b><img src="assets/site-qr.png" alt="رمز QR للموقع" style="width:100%;margin:12px 0"><div style="direction:ltr;font-weight:800;margin-bottom:12px">rndfeedback.netlify.app</div><div style="display:grid;gap:8px"><a class="btn primary" href="assets/site-qr.png" download="rnd-feedback-qr.png" style="text-decoration:none;text-align:center">⬇ تنزيل الصورة</a><a class="btn ghost" href="qr.html" target="_blank" rel="noopener" style="text-decoration:none;text-align:center">🖨 ملصق للطباعة</a></div></div><button type="button">إغلاق</button>';
  m.addEventListener('click', (ev) => { if (!ev.target.closest('#qrBox') || ev.target.tagName === 'BUTTON') m.remove(); }); document.body.appendChild(m);
});
$('#pvBack').addEventListener('click', () => show(['privacy', 'panel', 'login', 'setpw'].includes(prevScreen) ? 'cover' : prevScreen));

/* ======================================================================
   التتبّع
   ====================================================================== */
const TR_STATUS = { received: 'تم الاستلام', in_review: 'قيد المراجعة', awaiting_info: 'بانتظار معلومات منك', resolved: 'تم الحل', rejected: 'لم يُقبل الطلب', closed: 'مغلق' };
let trCode = '';
function renderTrack(q) {
  const steps = [['received', 'تم الاستلام'], ['in_review', 'قيد المراجعة'], ['resolved', 'تم الحل']];
  let cur = q.status === 'awaiting_info' ? 1 : steps.findIndex((s) => s[0] === q.status);
  const finalOther = q.status === 'rejected' || q.status === 'closed';
  if (finalOther) { cur = 2; steps[2] = [q.status, TR_STATUS[q.status]]; }
  const msgs = (q.messages || []).map((m) => '<div class="reply"><b>' + (m.kind === 'public_reply' ? 'رد الإدارة' : 'ردك') + ' · ' + esc(fmt(m.at)) + '</b><br>' + esc(m.body).replace(/\n/g, '<br>') + '</div>').join('');
  const tl = steps.map((s, i) => '<div class="tl ' + (i < cur ? 'done' : i === cur ? 'now' : '') + '"><b>' + esc(s[1]) + '</b><small>' + (i === 0 ? esc(fmt(q.created_at)) : i === cur ? esc(fmt(q.updated_at)) : '—') + '</small>' + (i === cur && q.status === 'awaiting_info' ? '<small style="color:var(--gold-deep);font-weight:700">يحتاج الفريق معلومات منك، أضفها أدناه</small>' : '') + '</div>').join('');
  const closed = q.status === 'closed' || q.status === 'resolved' || q.status === 'rejected';
  const canRate = q.status === 'resolved' || q.status === 'closed';
  const rate = !canRate ? '' : q.rated ? '<p class="lead" style="margin-top:14px">شكراً لتقييمك. رأيك يساعدنا على التحسين.</p>'
    : '<div class="rate" id="rateBox"><b>كيف كانت تجربتك مع معالجة طلبك؟</b><div class="stars" id="stars">' + [1, 2, 3, 4, 5].map((n) => '<button type="button" data-star="' + n + '" aria-label="' + n + ' من 5">★</button>').join('') + '</div>'
      + '<textarea class="txt" id="rtC" maxlength="500" style="min-height:64px" placeholder="تعليق (اختياري)"></textarea><div class="err" id="rtErr"></div><div class="btns"><button class="btn primary small" id="rtSend">إرسال التقييم</button></div></div>';
  $('#trOut').innerHTML = '<div style="display:flex;gap:8px;align-items:center;margin-top:18px;flex-wrap:wrap"><span class="chip ' + (q.type === 'suggestion' ? 'sug' : 'cmp') + '">' + (q.type === 'suggestion' ? '💡 اقتراح' : '⚖ شكوى') + '</span><span class="id" style="font-weight:800">' + esc(q.ref) + '</span><span class="st rev">' + esc(TR_STATUS[q.status] || q.status) + '</span></div>'
    + '<div class="timeline">' + tl + '</div>' + (msgs ? '<div style="margin-top:6px">' + msgs + '</div>' : '')
    + rate + (closed ? '<p class="lead" style="margin-top:14px">أُغلق هذا الطلب ولا يمكن إضافة ردود جديدة.</p>'
      : '<label class="f">إضافة معلومات أو رد</label><textarea class="txt" id="trMsg" maxlength="2000" style="min-height:90px" placeholder="اكتب ردك هنا…"></textarea><div class="err" id="trMsgErr"></div><div class="btns"><button class="btn primary" id="trSend">إرسال الرد</button></div>');
}
async function doTrack() {
  const code = $('#trCode').value.trim(); $('#trErr').textContent = ''; $('#trOut').innerHTML = '';
  if (!code) { $('#trErr').textContent = 'أدخل رمز التتبّع'; return; }
  if (!API) { $('#trErr').textContent = 'النظام غير مهيّأ بعد'; return; }
  const b = $('#trGo'); b.disabled = true;
  try {
    const r = await API.track(code);
    if (r.status === 200 && r.data.found) { trCode = code; renderTrack(r.data.request); }
    else if (r.status === 429) $('#trErr').textContent = 'محاولات كثيرة. انتظر دقيقة ثم حاول مجدداً.';
    else if (r.status === 404) $('#trErr').textContent = 'الرمز غير صحيح. تأكد منه وحاول مرة أخرى.';
    else $('#trErr').textContent = 'تعذّر الاستعلام الآن، حاول لاحقاً.';
  } catch (e) { $('#trErr').textContent = 'تعذّر الاتصال، تحقق من الشبكة.'; }
  b.disabled = false;
}
$('#trGo').addEventListener('click', doTrack);
$('#trBack').addEventListener('click', () => show(['track', 'panel', 'login', 'setpw'].includes(prevScreen) ? 'cover' : prevScreen));
$('#trCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') doTrack(); });
let RATE = 0;
document.addEventListener('click', async (e) => {
  const sb = e.target.closest('#stars button');
  if (sb) { RATE = Number(sb.dataset.star); $$('#stars button').forEach((x) => x.classList.toggle('on', Number(x.dataset.star) <= RATE)); return; }
  if (!e.target.closest('#rtSend')) return;
  const er = $('#rtErr'); er.textContent = ''; if (!RATE) { er.textContent = 'اختر عدد النجوم أولاً'; return; }
  const btn = $('#rtSend'); btn.disabled = true;
  try {
    const r = await API.rate(trCode, RATE, $('#rtC').value.trim());
    if (r.ok || (r.status === 409 && r.data.error === 'already_rated')) { RATE = 0; $('#rateBox').outerHTML = '<p class="lead" style="margin-top:14px">شكراً لتقييمك. رأيك يساعدنا على التحسين.</p>'; sound.success(); }
    else if (r.status === 429) { er.textContent = 'محاولات كثيرة، حاول بعد دقيقة'; btn.disabled = false; }
    else { er.textContent = 'تعذّر إرسال التقييم، حاول لاحقاً'; btn.disabled = false; }
  } catch (_) { er.textContent = 'تعذّر الاتصال'; btn.disabled = false; }
});
document.addEventListener('click', async (e) => {
  if (!e.target.closest('#trSend')) return;
  const msg = $('#trMsg').value.trim(), er = $('#trMsgErr'); er.textContent = '';
  if (!msg) { er.textContent = 'اكتب ردك أولاً'; return; }
  const b = $('#trSend'); b.disabled = true;
  try {
    const r = await API.trackReply(trCode, msg);
    if (r.ok) { sound.success(); toast('✓ وصل ردك'); const q = await API.track(trCode); if (q.ok && q.data.found) renderTrack(q.data.request); }
    else er.textContent = r.status === 429 ? 'أرسلت ردوداً كثيرة. حاول بعد قليل.' : r.status === 409 ? 'الطلب مغلق ولا يقبل ردوداً.' : r.status === 422 ? 'نص الرد غير صالح.' : 'تعذّر الإرسال.';
  } catch (_) { er.textContent = 'تعذّر الاتصال.'; }
  b.disabled = false;
});

/* ======================================================================
   لوحة المسؤول وممثل الإدارة
   ====================================================================== */
const ST = { new: ['جديد', 'new'], forwarded: ['محوّل', 'wait'], in_review: ['قيد المراجعة', 'rev'], awaiting_info: ['بانتظار معلومات', 'wait'], resolved: ['تم الحل', 'ok'], rejected: ['مرفوض', 'gray'], closed: ['مغلق', 'gray'] };
const PRI = { low: ['منخفض', 'lo'], normal: ['عادي', 'lo'], high: ['عالي', 'md'], urgent: ['عاجل', 'hi'] };
const DST = { targeted: 'موجّه من مقدّم الطلب', forwarded: 'بانتظار الاستلام', received: 'استُلم', action_taken: 'اتُّخذ إجراء', delivered: 'سُلّم الرد' };
const ACT = { file_added: 'أُضيفت صورة مرفقة', file_viewed: 'شاهد صورة مرفقة', rated: 'قيّم مقدّم الطلب المعالجة', opened: 'فتح الطلب', forwarded: 'حوّل الطلب', reveal_identity: 'كشف الهوية', reveal_denied: 'محاولة كشف مرفوضة', message_internal: 'ملاحظة داخلية', message_public_reply: 'رد لمقدّم الطلب', dept_received: 'استلمت الإدارة', dept_action: 'سجّلت الإدارة إجراءً', dept_delivered: 'سلّمت الإدارة الرد', user_invited: 'دعوة مستخدم', user_updated: 'تعديل مستخدم', status_changed: 'تغيير الحالة', request_updated: 'تعديل الطلب' };
const stTag = (s) => { const x = ST[s] || [s, 'gray']; return '<span class="st ' + x[1] + '">' + esc(x[0]) + '</span>'; };
const priTag = (p) => { const x = PRI[p] || [p, 'lo']; return '<span class="pri ' + x[1] + '">● ' + esc(x[0]) + '</span>'; };
const typTag = (t) => t === 'suggestion' ? '<span class="tag sug">اقتراح</span>' : '<span class="tag cmp">شكوى</span>';

const S = { me: null, settings: {}, reqs: [], rdepts: [], notes: [], filter: 'all', q: '', unsub: null, page: 'dash', id: null };
const NAV = {
  system_admin: [
    { id: 'dash', t: 'لوحة الطلبات', i: ic('<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>') },
    { id: 'reports', t: 'التقارير والإحصاءات', i: ic('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>') },
    { grp: 'الإدارة' },
    { id: 'users', t: 'المستخدمون والأدوار', i: ic('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/>') },
    { id: 'audit', t: 'سجل التدقيق', i: ic('<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/>') },
    { id: 'set', t: 'الإعدادات والأمان', i: ic('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>') }
  ],
  dept_rep: [{ id: 'inbox', t: 'طلباتي المحوّلة', i: ic('<path d="M4 4h16v13H8l-4 4z"/>') }, { id: 'set', t: 'الأمان', i: ic('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>') }]
};
NAV.sensitive_handler = NAV.dept_rep;

function stopPanel() { if (S.unsub) { try { S.unsub(); } catch (_) {} S.unsub = null; } }
function homePage() { return S.me && S.me.role === 'dept_rep' ? 'inbox' : 'dash'; }

async function openAdmin() {
  if (!API) { show('login'); $('#lgErr').textContent = 'النظام غير مهيّأ بعد (لم تُضبط بيانات الخادم).'; return; }
  try { const me = await API.session(); if (me) { await enterPanel(me); return; } } catch (_) {}
  show('login');
}
let mfaFactor = null;
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault(); const er = $('#lgErr'); er.textContent = ''; const b = $('#lgBtn'); b.disabled = true;
  try {
    if (mfaFactor) { await API.verifyMfa(mfaFactor, $('#lgCode').value.trim()); }
    else {
      const r = await API.signIn($('#lgEmail').value.trim(), $('#lgPass').value);
      if (r.needMfa) { mfaFactor = r.factorId; $('#lgMfa').style.display = 'block'; $('#lgCode').focus(); b.disabled = false; return; }
    }
    const me = await API.session();
    if (!me) { er.textContent = 'هذا الحساب غير مفعّل لدخول اللوحة.'; mfaFactor = null; $('#lgMfa').style.display = 'none'; }
    else { $('#lgPass').value = ''; $('#lgCode').value = ''; mfaFactor = null; $('#lgMfa').style.display = 'none'; await enterPanel(me); }
  } catch (err) { er.textContent = err.message === 'bad_code' ? 'رمز التحقق غير صحيح.' : 'بيانات الدخول غير صحيحة.'; }
  b.disabled = false;
});

async function enterPanel(me) {
  S.me = me; S.filter = 'all'; S.q = '';
  show('panel'); $('#desk').innerHTML = '<div class="spin" style="grid-column:1/-1">جارٍ التحميل…</div>';
  try {
    if (me.role !== 'dept_rep') { const st = await API.settings(); S.settings = {}; st.forEach((x) => { S.settings[x.key] = x.value; }); }
    S.notes = await API.notifications();
  } catch (_) {}
  stopPanel();
  S.unsub = API.subscribeNotifications(me.user_id, (n) => {
    S.notes.unshift(n); badge();
    (n.urgent ? sound.urgent : sound.notify)();
    toast((n.urgent ? '🚨 ' : '🔔 ') + esc(n.title));
    if (S.page === 'dash' || S.page === 'inbox') route(S.page, null, true);
  });
  route(homePage());
}
function unread() { return S.notes.filter((n) => !n.read_at).length; }
function badge() { const b = $('#bellBadge'); if (b) { const c = unread(); b.textContent = c; b.style.display = c ? '' : 'none'; } const d = $('#ddList'); if (d) d.innerHTML = notesHtml(); }
function notesHtml() {
  return (S.notes.length ? S.notes.map((n) => '<div class="nt ' + (n.read_at ? 'read' : '') + '" data-note="' + n.id + '" data-req="' + esc(n.request_id || '') + '" style="cursor:pointer"><span class="d ' + (n.urgent ? 'urgent' : '') + '"></span><div><b>' + esc(n.title) + '</b><small>' + esc(fmt(n.created_at)) + '</small></div></div>').join('') : '<div class="empty">لا توجد إشعارات</div>');
}

function shell(active, title, body, extraTop) {
  const m = S.me, nav = NAV[m.role] || NAV.dept_rep;
  const deptTxt = m.role === 'dept_rep' ? deptName(m.dept_id) : 'مدير النظام';
  const side = '<aside class="side"><div class="flag"><i></i><i></i><i></i><i></i></div>'
    + '<div class="brand"><img src="assets/emblem.png" alt=""><div><b>إدارة المقترحات والشكاوى</b><small>البحث والتطوير</small></div></div>'
    + '<nav class="nav">' + nav.map((n) => n.grp ? '<div class="grp">' + n.grp + '</div>' : '<a href="#" data-route="' + n.id + '"' + (n.id === active ? ' class="on"' : '') + '>' + n.i + n.t + '</a>').join('') + '</nav>'
    + '<div class="me"><div class="avatar">' + PERSON + '</div><div><b>' + esc(m.full_name) + '</b><small>' + esc(deptTxt) + '</small></div></div>'
    + '<a href="#" id="logout" style="display:block;margin:10px 18px 18px;font-size:13px;color:#cdd8f2">تسجيل الخروج</a></aside>';
  const top = '<div class="top"><h1>' + esc(title) + '</h1><span class="sp"></span>' + (extraTop || '')
    + '<button class="bell" id="snd" aria-label="كتم أو تشغيل الصوت" title="الصوت">' + ic('<path d="M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a9 9 0 0 1 0 14"/>') + '</button>'
    + '<button class="bell" id="bell" aria-label="الإشعارات">' + ic('<path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0"/>') + '<span class="badge" id="bellBadge">' + unread() + '</span></button>'
    + '<div class="dd" id="dd"><header>الإشعارات <a href="#" id="markAll">تعليم الكل كمقروء</a></header><div id="ddList">' + notesHtml() + '</div></div>'
    + '<div class="avatar">' + PERSON + '</div></div>';
  $('#desk').innerHTML = side + '<div class="main">' + top + '<div class="content">' + body + '</div></div>';
  $('#snd').classList.toggle('muted', muted); badge();
}
document.addEventListener('click', async (e) => {
  if (e.target.closest('#bell')) { $('#dd').classList.toggle('open'); return; }
  const nt = e.target.closest('[data-note]');
  if (nt) {
    const id = Number(nt.dataset.note), n = S.notes.find((x) => x.id === id);
    if (n && !n.read_at) { n.read_at = new Date().toISOString(); API.markRead([id]).catch(() => {}); badge(); }
    $('#dd').classList.remove('open'); if (nt.dataset.req && S.me.role !== 'dept_rep') route('req', nt.dataset.req); else if (S.me.role === 'dept_rep') route('inbox'); return;
  }
  if (e.target.closest('#markAll')) { e.preventDefault(); const ids = S.notes.filter((n) => !n.read_at).map((n) => n.id); S.notes.forEach((n) => { n.read_at = n.read_at || new Date().toISOString(); }); badge(); API.markRead(ids).catch(() => {}); return; }
  if (!e.target.closest('#dd') && $('#dd')) $('#dd').classList.remove('open');
  if (e.target.closest('#snd')) { muted = !muted; localStorage.setItem('muted', muted ? '1' : '0'); $('#snd').classList.toggle('muted', muted); if (!muted) sound.notify(); toast(muted ? '🔇 الصوت <b>مكتوم</b>' : '🔊 الصوت <b>مفعّل</b>'); return; }
  const r = e.target.closest('[data-route]'); if (r) { e.preventDefault(); route(r.dataset.route); return; }
  if (e.target.closest('#logout')) { e.preventDefault(); stopPanel(); await API.signOut(); S.me = null; show('cover'); return; }
});

async function route(page, id, quiet) {
  S.page = page; S.id = id || null;
  const m = S.me; if (!m) return;
  if (!quiet) $('#desk').querySelector('.content') && ($('#desk').querySelector('.content').innerHTML = '<div class="spin">جارٍ التحميل…</div>');
  try {
    if (page === 'dash' && m.role !== 'dept_rep') await pageDash();
    else if (page === 'req' && m.role !== 'dept_rep') await pageReq(id);
    else if (page === 'reports' && m.role === 'system_admin') await pageReports();
    else if (page === 'users' && m.role === 'system_admin') await pageUsers();
    else if (page === 'audit' && m.role === 'system_admin') await pageAudit();
    else if (page === 'set') await pageSettings();
    else if (page === 'inbox' && m.role === 'dept_rep') await pageInbox();
    else await route(homePage());
  } catch (err) {
    shell(page, 'تعذّر التحميل', '<div class="panel"><div class="empty">تعذّر تحميل الصفحة. ' + esc(err.message || '') + '</div></div>');
  }
}

/* ---------- التقارير ---------- */
const csvCell = (v) => { const s = String(v == null ? '' : v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const avg = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const pct = (n, d) => d ? Math.round(n / d * 100) + '%' : '—';
const hrs = (ms) => ms == null ? '—' : ms < 36e5 ? Math.max(1, Math.round(ms / 6e4)) + ' دقيقة' : ms < 48 * 36e5 ? (ms / 36e5).toFixed(1) + ' ساعة' : (ms / 864e5).toFixed(1) + ' يوماً';
function reportData(reqs, rd, fb, ym) {
  const inM = (t) => { if (!t) return false; const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') === ym; };
  const mine = reqs.filter((r) => inM(r.created_at)), ids = new Set(mine.map((r) => r.id));
  const count = (k, f) => { const o = {}; mine.forEach((r) => { const v = f ? f(r) : r[k]; o[v] = (o[v] || 0) + 1; }); return o; };
  const opened = mine.filter((r) => r.first_opened_at).map((r) => new Date(r.first_opened_at) - new Date(r.created_at));
  const done = mine.filter((r) => r.resolved_at);
  const resMs = done.map((r) => new Date(r.resolved_at) - new Date(r.created_at));
  const ackMs = slaAck() * 36e5, resMsLimit = Number(S.settings.sla_resolve_days || 14) * 864e5;
  const myRd = rd.filter((x) => ids.has(x.request_id) && x.forwarded_at);
  const delivered = myRd.filter((x) => x.delivered_at);
  const byDept = {}; myRd.forEach((x) => { const k = deptName(x.dept_id); const o = byDept[k] = byDept[k] || { n: 0, d: 0, ms: [] }; o.n++; if (x.delivered_at) { o.d++; o.ms.push(new Date(x.delivered_at) - new Date(x.forwarded_at)); } });
  const myFb = fb.filter((x) => ids.has(x.request_id)), dist = [0, 0, 0, 0, 0]; myFb.forEach((x) => { dist[x.rating - 1]++; });
  return {
    mine, total: mine.length, sug: mine.filter((r) => r.type === 'suggestion').length, cmp: mine.filter((r) => r.type === 'complaint').length,
    byStatus: count('status'), byCat: count('category'), byDept, avgOpen: avg(opened), avgRes: avg(resMs),
    ackOk: mine.filter((r) => r.first_opened_at && (new Date(r.first_opened_at) - new Date(r.created_at)) <= ackMs).length,
    resOk: done.filter((r) => (new Date(r.resolved_at) - new Date(r.created_at)) <= resMsLimit).length, resDone: done.length,
    fwd: myRd.length, delivered: delivered.length, rating: avg(myFb.map((x) => x.rating)), ratingN: myFb.length, dist
  };
}
async function pageReports() {
  const [reqs, rd, fb] = await Promise.all([API.requests(), API.requestDepts(), API.feedback().catch(() => [])]);
  const now = new Date(), cur = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
  const ym = S.reportMonth || cur; S.reportMonth = ym;
  const R = reportData(reqs, rd, fb, ym);
  const table = (obj, labelOf) => Object.keys(obj).length ? '<table><tbody>' + Object.keys(obj).sort((a, b) => obj[b] - obj[a]).map((k) => '<tr><td>' + esc(labelOf ? labelOf(k) : k) + '</td><td style="text-align:left;font-weight:800">' + obj[k] + '</td></tr>').join('') + '</tbody></table>' : '<div class="empty">لا بيانات</div>';
  const deptRows = Object.keys(R.byDept).sort((a, b) => R.byDept[b].n - R.byDept[a].n).map((k) => { const o = R.byDept[k]; return '<tr><td>' + esc(k) + '</td><td>' + o.n + '</td><td>' + o.d + '</td><td>' + pct(o.d, o.n) + '</td><td>' + hrs(avg(o.ms)) + '</td></tr>'; }).join('');
  const maxD = Math.max(1, ...R.dist);
  const stat = (t, v, s) => '<div class="stat"><small>' + t + '</small><b>' + v + '</b><span>' + (s || '') + '</span></div>';
  shell('reports', 'التقارير والإحصاءات',
    '<div class="panel noprint" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:16px"><label for="rpM" style="font-weight:700">الشهر</label><input type="month" class="inp" id="rpM" value="' + esc(ym) + '" max="' + cur + '" style="max-width:200px">'
    + '<span style="flex:1"></span><button class="btn ghost small" id="rpCsv">⬇ تصدير CSV</button><button class="btn primary small" id="rpPrint">🖨 طباعة / PDF</button></div>'
    + '<div class="panel" style="margin-bottom:16px"><h3>تقرير شهر <span dir="ltr">' + esc(ym) + '</span></h3><div class="sub">إدارة المقترحات والشكاوى · البحث والتطوير. لا يتضمن التقرير نصوص الطلبات ولا أي هوية.</div></div>'
    + '<div class="stats" style="margin-bottom:16px">' + stat('إجمالي الطلبات', R.total, R.sug + ' اقتراح · ' + R.cmp + ' شكوى') + stat('متوسط زمن أول فتح', hrs(R.avgOpen), 'المهلة ' + slaAck() + ' ساعة') + stat('متوسط زمن الحل', hrs(R.avgRes), R.resDone + ' طلباً محلولاً') + stat('تقييم الرضا', R.rating == null ? '—' : '<span dir="ltr">' + R.rating.toFixed(1) + ' / 5</span>', R.ratingN + ' تقييماً') + '</div>'
    + '<div class="stats" style="margin-bottom:16px">' + stat('الالتزام بمهلة الفتح', pct(R.ackOk, R.total), R.ackOk + ' من ' + R.total) + stat('الالتزام بمهلة الحل', pct(R.resOk, R.resDone), R.resOk + ' من ' + R.resDone) + stat('تسليم ردود الإدارات', pct(R.delivered, R.fwd), R.delivered + ' من ' + R.fwd + ' تحويلة') + '</div>'
    + '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:16px;margin-bottom:16px">'
    + '<div class="panel"><h3>حسب الحالة</h3>' + table(R.byStatus, (k) => (ST[k] || [k])[0]) + '</div>'
    + '<div class="panel"><h3>حسب التصنيف</h3>' + table(R.byCat) + '</div>'
    + '<div class="panel"><h3>توزيع التقييم</h3>' + (R.ratingN ? R.dist.map((n, i) => '<div style="display:grid;grid-template-columns:34px 1fr 28px;gap:8px;align-items:center;margin:6px 0"><span>' + (i + 1) + ' ★</span><div class="rbar"><i style="width:' + Math.round(n / maxD * 100) + '%"></i></div><b>' + n + '</b></div>').join('') : '<div class="empty">لا تقييمات بعد</div>') + '</div></div>'
    + '<div class="panel"><h3>الإدارات</h3>' + (deptRows ? '<table><thead><tr><th>الإدارة</th><th>حُوّل إليها</th><th>سلّمت الرد</th><th>النسبة</th><th>متوسط الزمن</th></tr></thead><tbody>' + deptRows + '</tbody></table>' : '<div class="empty">لا طلبات محوّلة في هذا الشهر</div>') + '</div>');
  S._report = R; S.rdepts = rd;
}
document.addEventListener('change', (e) => { if (e.target.id === 'rpM' && e.target.value) { S.reportMonth = e.target.value; route('reports'); } });
document.addEventListener('click', (e) => {
  if (e.target.closest('#rpPrint')) { window.print(); return; }
  if (!e.target.closest('#rpCsv') || !S._report) return;
  const rd = S.rdepts || [];
  const head = ['الرقم', 'النوع', 'التصنيف', 'الحالة', 'تاريخ الإنشاء', 'أول فتح', 'تاريخ الحل', 'عدد الإدارات المحوّل إليها'];
  const rows = S._report.mine.map((r) => [r.ref, r.type === 'suggestion' ? 'اقتراح' : 'شكوى', r.category, (ST[r.status] || [r.status])[0], r.created_at || '', r.first_opened_at || '', r.resolved_at || '', rd.filter((x) => x.request_id === r.id && x.forwarded_at).length]);
  const csv = '﻿' + [head].concat(rows).map((l) => l.map(csvCell).join(',')).join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = 'تقرير-' + S.reportMonth + '.csv'; document.body.appendChild(a); a.click(); a.remove();
  toast('✓ تم تصدير التقرير (بدون نصوص الطلبات أو الهويات)');
});

/* ---------- لوحة الطلبات ---------- */
const slaAck = () => Number(S.settings.sla_ack_hours || 48);
function isLate(r) { return r.status === 'new' && (Date.now() - new Date(r.created_at)) > slaAck() * 3600e3; }
async function pageDash() {
  const [reqs, rd] = await Promise.all([API.requests(), API.requestDepts()]);
  S.reqs = reqs; S.rdepts = rd;
  const now = new Date(), monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const cNew = reqs.filter((r) => r.status === 'new').length;
  const cRev = reqs.filter((r) => ['forwarded', 'in_review', 'awaiting_info'].includes(r.status)).length;
  const cLate = reqs.filter(isLate).length;
  const cRes = reqs.filter((r) => r.status === 'resolved' && new Date(r.updated_at || r.created_at) >= monthStart).length;
  // آخر 6 أشهر
  const months = []; for (let i = 5; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); months.push({ y: d.getFullYear(), m: d.getMonth(), c: 0, s: 0 }); }
  reqs.forEach((r) => { const d = new Date(r.created_at), x = months.find((k) => k.y === d.getFullYear() && k.m === d.getMonth()); if (x) { if (r.type === 'suggestion') x.s++; else x.c++; } });
  const mx = Math.max(1, ...months.map((k) => Math.max(k.c, k.s)));
  const bars = months.map((k) => '<div class="col"><div class="c" style="height:' + Math.round(k.c / mx * 80 + (k.c ? 4 : 0)) + 'px" title="شكاوى: ' + k.c + '"></div><div class="s" style="height:' + Math.round(k.s / mx * 80 + (k.s ? 4 : 0)) + 'px" title="اقتراحات: ' + k.s + '"></div></div>').join('');
  const mnames = months.map((k) => '<span>' + new Date(k.y, k.m, 1).toLocaleString('ar-KW', { month: 'long' }) + '</span>').join('');
  shell('dash', 'لوحة الطلبات',
    '<div class="stats">'
    + '<div class="stat" style="--c:#1B4A9A"><small>طلبات جديدة</small><b>' + cNew + '</b><span>لم تُعالج بعد</span></div>'
    + '<div class="stat" style="--c:var(--amber)"><small>قيد المعالجة</small><b>' + cRev + '</b><span>محوّلة أو بانتظار معلومات</span></div>'
    + '<div class="stat" style="--c:var(--red)"><small>متأخرة عن مهلة الاستلام</small><b>' + cLate + '</b><span class="down">أكثر من ' + slaAck() + ' ساعة</span></div>'
    + '<div class="stat" style="--c:var(--green)"><small>تم حلها هذا الشهر</small><b>' + cRes + '</b><span class="up">من ' + reqs.length + ' طلب</span></div></div>'
    + '<div class="panel"><h3>الطلبات خلال آخر 6 أشهر</h3><div class="sub">اقتراحات وشكاوى</div><div class="bars">' + bars + '</div><div class="bars-l">' + mnames + '</div>'
    + '<div class="legend"><span><i style="background:var(--green)"></i>اقتراحات</span><span><i style="background:var(--gold)"></i>شكاوى</span></div></div>'
    + '<div class="panel" style="margin-top:16px"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px"><h3>الطلبات</h3>'
    + '<input class="inp" id="dq" placeholder="بحث برقم الطلب أو النص…" value="' + esc(S.q) + '" style="max-width:260px;padding:8px 12px"></div>'
    + '<div class="tools">' + [['all', 'الكل'], ['suggestion', 'اقتراحات'], ['complaint', 'شكاوى'], ['unopened', 'لم تُفتح'], ['late', 'متأخرة']].map(([k, t]) => '<button class="f' + (S.filter === k ? ' on' : '') + '" data-filter="' + k + '">' + t + '</button>').join('') + '</div>'
    + '<div style="overflow:auto"><table><thead><tr><th>الرقم</th><th>النوع</th><th>الملخص</th><th>الأولوية</th><th>الحالة</th><th>التاريخ</th></tr></thead><tbody id="dtb"></tbody></table></div></div>');
  fillTable();
}
function fillTable() {
  const q = S.q.trim().toLowerCase();
  const rows = S.reqs.filter((r) => {
    if (S.filter === 'suggestion' || S.filter === 'complaint') { if (r.type !== S.filter) return false; }
    if (S.filter === 'unopened' && r.first_opened_at) return false;
    if (S.filter === 'late' && !isLate(r)) return false;
    return !q || r.ref.toLowerCase().includes(q) || (r.body || '').toLowerCase().includes(q);
  });
  $('#dtb').innerHTML = rows.length ? rows.map((r) => '<tr class="row" data-open="' + r.id + '"><td><span class="id">' + esc(r.ref) + '</span></td><td>' + typTag(r.type) + '</td><td>' + esc((r.body || '').slice(0, 70)) + ((r.body || '').length > 70 ? '…' : '') + '</td><td>' + priTag(r.priority) + '</td><td>' + stTag(r.status) + (isLate(r) ? ' <span class="st late">متأخر</span>' : '') + (!r.first_opened_at ? ' <span class="st new">لم يُفتح</span>' : '') + '</td><td>' + esc(fmt(r.created_at)) + '</td></tr>').join('') : '<tr><td colspan="6" class="empty">لا توجد طلبات</td></tr>';
}
document.addEventListener('click', (e) => {
  const f = e.target.closest('[data-filter]'); if (f) { S.filter = f.dataset.filter; $$('[data-filter]').forEach((b) => b.classList.toggle('on', b === f)); fillTable(); return; }
  const o = e.target.closest('[data-open]'); if (o) route('req', o.dataset.open);
});
document.addEventListener('input', (e) => { if (e.target.id === 'dq') { S.q = e.target.value; fillTable(); } });

/* ---------- تفاصيل الطلب ---------- */
const lateTag = (x) => (x.status === 'forwarded' && x.forwarded_at && (Date.now() - new Date(x.forwarded_at)) > Number(S.settings.dept_reminder_days || 5) * 864e5)
  ? ' <span class="st" style="background:#FDE8E8;color:#B42318;margin-inline-start:6px">متأخرة عن الاستلام</span>' : '';
function filesPanel(files) {
  if (!files || !files.length) return '';
  return '<div class="msg"><h3 style="font-size:16px;margin-bottom:4px">المرفقات (' + files.length + ')</h3><p style="font-size:12.5px;color:var(--muted);margin-bottom:10px">صور مرفقة من مقدّم الطلب. كل مشاهدة تُسجَّل في سجل التدقيق.</p><div class="fthumbs">'
    + files.map((f, i) => '<button type="button" data-file="' + esc(f.id) + '">🖼 صورة ' + (i + 1) + '</button>').join('') + '</div></div>';
}
async function viewFile(id) {
  try {
    const r = await API.fileUrl(id);
    if (!r.ok || !r.data.url) { toastErr('تعذّر فتح الصورة'); return; }
    const m = document.createElement('div'); m.className = 'imgmodal'; m.innerHTML = '<button type="button">إغلاق</button><img alt="مرفق">';
    m.querySelector('img').src = r.data.url; m.addEventListener('click', () => m.remove()); document.body.appendChild(m);
  } catch (_) { toastErr('تعذّر فتح الصورة'); }
}
document.addEventListener('click', (e) => { const f = e.target.closest('[data-file]'); if (f) viewFile(f.dataset.file); });
const IDLBL = { name: 'الاسم', dept_id: 'الإدارة', email: 'البريد', phone: 'الجوال', military_no: 'الرقم العسكري', civil_id: 'الرقم المدني', work: 'جهة العمل' };
async function pageReq(id) {
  API.open(id).catch(() => {});
  const d = await API.request(id); const r = d.request;
  if (!r) { shell('dash', 'الطلب غير موجود', '<div class="panel"><div class="empty">الطلب غير موجود أو لا تملك صلاحية عرضه.</div></div>'); return; }
  const msgs = d.messages.map((m) => '<div class="reply" style="' + (m.kind === 'internal' ? 'background:#FFF8E6;border-color:#EAD9A4' : '') + '"><b>' + (m.kind === 'internal' ? '🔒 ملاحظة داخلية' : m.kind === 'public_reply' ? '↩ رد مرسل لمقدّم الطلب' : '💬 رد من مقدّم الطلب') + ' · ' + esc(fmt(m.created_at)) + '</b><br>' + esc(m.body).replace(/\n/g, '<br>') + '</div>').join('');
  const trail = d.depts.length ? d.depts.map((x) => {
    const steps = [
      x.forwarded_at ? '<div class="tr"><span class="ic">1</span><div><b>حُوّل إلى: ' + esc(deptName(x.dept_id)) + '</b><small>' + esc(fmt(x.forwarded_at)) + '</small>' + (x.forward_note ? '<div class="q">«' + esc(x.forward_note) + '»</div>' : '') + '</div></div>' : '<div class="tr wait"><span class="ic">1</span><div><b>موجّه من مقدّم الطلب إلى: ' + esc(deptName(x.dept_id)) + '</b><small>لم يُحوَّل بعد</small></div></div>',
      x.received_at ? '<div class="tr"><span class="ic">2</span><div><b>استلم الطلب</b><small>' + esc(fmt(x.received_at)) + '</small></div></div>' : (x.forwarded_at ? '<div class="tr wait"><span class="ic">2</span><div><b>الاستلام</b><small>لم يستلم بعد</small></div></div>' : ''),
      x.action_at ? '<div class="tr"><span class="ic">3</span><div><b>الإجراء المتخذ</b><small>' + esc(fmt(x.action_at)) + '</small><div class="q">' + esc(x.action_text || '') + '</div></div></div>' : (x.received_at ? '<div class="tr wait"><span class="ic">3</span><div><b>الإجراء المتخذ</b><small>لم يُسجَّل بعد</small></div></div>' : ''),
      x.delivered_at ? '<div class="tr"><span class="ic">4</span><div><b>سلّم الرد</b><small>' + esc(fmt(x.delivered_at)) + '</small>' + (x.delivery_text ? '<div class="q">' + esc(x.delivery_text) + '</div>' : '') + '</div></div>' : (x.received_at ? '<div class="tr wait"><span class="ic">4</span><div><b>التسليم</b><small>لم يُسلَّم بعد</small></div></div>' : '')
    ].join('');
    return '<div style="margin-bottom:14px"><span class="st ' + (x.status === 'delivered' ? 'ok' : x.status === 'targeted' ? 'gray' : 'rev') + '">' + esc(deptName(x.dept_id)) + ' · ' + esc(DST[x.status] || x.status) + '</span>' + lateTag(x) + '<div class="trail" style="margin-top:8px">' + steps + '</div></div>';
  }).join('') : '<div class="empty">لم يُوجَّه أو يُحوَّل إلى أي إدارة بعد.</div>';
  const fwdDone = new Set(d.depts.filter((x) => x.status !== 'targeted').map((x) => x.dept_id));
  const chk = DEPTS.map((x) => '<label><input type="checkbox" name="fwd" value="' + x.id + '"' + (fwdDone.has(x.id) ? ' disabled' : (d.depts.some((y) => y.dept_id === x.id) ? ' checked' : '')) + '> ' + esc(x.name) + (fwdDone.has(x.id) ? ' ✓' : '') + '</label>').join('');
  const canReveal = S.me.can_reveal && S.settings.reveal_identity_enabled === true;
  const lock = r.identity_disclosed
    ? '<div class="lockbox"><div class="h">' + ic('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>') + '<b>هوية مقدّم الطلب</b></div><div class="blur">الاسم: ●●●●● ●●●●●● &nbsp; الجوال: ●●●● ●●●●</div><small>' + (canReveal ? 'الهوية مخفية. الكشف يتطلب سبباً مكتوباً ويُسجَّل في سجل التدقيق.' : S.settings.reveal_identity_enabled === false ? 'ميزة كشف الهوية مجمّدة حالياً.' : 'ليس لديك صلاحية كشف الهوية.') + '</small>' + (canReveal ? '<button class="btn navy small" id="revealBtn">كشف الهوية…</button>' : '') + '</div>'
    : '<div class="lockbox"><div class="h">' + ic('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>') + '<b>مقدّم الطلب مجهول</b></div><small>أرسل دون كشف هويته. لا توجد بيانات لكشفها.</small></div>';
  const opt = (obj, cur) => Object.keys(obj).map((k) => '<option value="' + k + '"' + (k === cur ? ' selected' : '') + '>' + esc(obj[k][0]) + '</option>').join('');
  const audit = d.audit.map((a) => '<div><i></i><p><b>' + esc(a.actor_name || 'النظام') + '</b> ' + esc(ACT[a.action] || a.action) + (a.dept_id ? ' · ' + esc(deptName(a.dept_id)) : '') + ' · ' + esc(fmt(a.at)) + '</p></div>').join('') || '<div class="empty">—</div>';
  shell('dash', 'طلب ' + r.ref,
    '<div class="crumb"><a href="#" data-route="dash">الطلبات</a> / ' + esc(r.ref) + '</div><div class="detail" data-rid="' + esc(r.id) + '">'
    + '<div style="display:grid;gap:16px;align-content:start">'
    + '<div class="msg"><div class="meta">' + typTag(r.type) + stTag(r.status) + priTag(r.priority) + '<span class="tag" style="background:#EEF1F7;color:var(--muted)">' + esc(r.category) + '</span><span class="tag" style="background:#EEF1F7;color:var(--muted)">' + (r.scope === 'general' ? 'عام' : 'موجّه لإدارات') + '</span></div>'
    + '<p style="white-space:pre-wrap">' + esc(r.body) + '</p></div>'
    + filesPanel(d.files) + (msgs ? '<div class="msg"><h3 style="font-size:16px;margin-bottom:10px">المراسلات والملاحظات</h3>' + msgs + '</div>' : '')
    + '<div class="msg"><h3 style="font-size:16px;margin-bottom:2px">مسار الإدارات</h3><p style="font-size:12.5px;color:var(--muted);margin-bottom:12px">لكل إدارة مسار مستقل: تحويل، استلام، إجراء، تسليم.</p>' + trail + '</div>'
    + '<div class="msg"><h3 style="font-size:16px;margin-bottom:10px">تحويل إلى إدارة أو أكثر</h3><div class="dchk">' + chk + '</div><label class="f">ملاحظة للمستلمين <small>(اختياري)</small></label><textarea class="txt" id="fwdNote" style="min-height:70px" maxlength="500"></textarea><div class="note-box"><p>يصل المستلم إشعار بالبريد وداخل النظام، دون هوية مقدّم الطلب.</p></div><div class="btns"><button class="btn primary" id="fwdBtn">تحويل الآن</button></div></div>'
    + '<div class="msg"><div class="tabs"><button class="on" data-mk="internal">ملاحظة داخلية</button><button data-mk="public_reply">رد لمقدّم الطلب</button></div><textarea class="txt" id="msgTxt" style="min-height:90px" maxlength="2000" placeholder="لا تظهر هذه الملاحظة لمقدّم الطلب…"></textarea><div class="btns" style="justify-content:flex-end"><button class="btn primary small" id="msgBtn" style="flex:0 0 auto">حفظ الملاحظة</button></div></div>'
    + '</div><div style="display:grid;gap:16px;align-content:start">'
    + '<div class="msg"><h3 style="font-size:15px;margin-bottom:10px">إدارة الطلب</h3><dl class="kv"><dt>الحالة</dt><dd><select class="sel" id="stSel" style="padding:6px 10px">' + opt(ST, r.status) + '</select></dd><dt>الأولوية</dt><dd><select class="sel" id="priSel" style="padding:6px 10px">' + opt(PRI, r.priority) + '</select></dd><dt>وصل في</dt><dd>' + esc(fmt(r.created_at)) + '</dd><dt>أول فتح</dt><dd>' + esc(fmt(r.first_opened_at)) + '</dd></dl><div class="btns"><button class="btn primary" id="saveReq">حفظ التغييرات</button></div></div>'
    + lock
    + '<div class="msg"><h3 style="font-size:15px;margin-bottom:10px">سجل النشاط</h3><div class="audit">' + audit + '</div></div></div></div>');
  S.cur = r;
}
let msgKind = 'internal';
document.addEventListener('click', async (e) => {
  const rid = () => ($('.detail') || {}).dataset && $('.detail').dataset.rid;
  const mk = e.target.closest('[data-mk]');
  if (mk) { msgKind = mk.dataset.mk; $$('[data-mk]').forEach((b) => b.classList.toggle('on', b === mk)); $('#msgTxt').placeholder = msgKind === 'internal' ? 'لا تظهر هذه الملاحظة لمقدّم الطلب…' : 'يصل هذا الرد لمقدّم الطلب عبر رمز التتبّع…'; $('#msgBtn').textContent = msgKind === 'internal' ? 'حفظ الملاحظة' : 'إرسال الرد'; return; }
  if (e.target.closest('#msgBtn')) {
    const t = $('#msgTxt').value.trim(); if (!t) return toastErr('اكتب النص أولاً');
    try { await API.message(rid(), msgKind, t); sound.success(); toast('✓ تم الحفظ'); route('req', rid()); } catch (err) { toastErr('تعذّر الحفظ'); } return;
  }
  if (e.target.closest('#saveReq')) {
    try { await API.update(rid(), { status: $('#stSel').value, priority: $('#priSel').value }); toast('✓ تم حفظ التغييرات'); route('req', rid()); } catch (err) { toastErr('تعذّر الحفظ'); } return;
  }
  if (e.target.closest('#fwdBtn')) {
    const ids = $$('input[name="fwd"]:checked:not(:disabled)').map((x) => Number(x.value));
    if (!ids.length) return toastErr('اختر إدارة واحدة على الأقل');
    try { await API.forward(rid(), ids, $('#fwdNote').value.trim()); sound.success(); toast('✉ تم التحويل إلى ' + ids.length + ' إدارة وأُرسل الإشعار'); route('req', rid()); } catch (err) { toastErr('تعذّر التحويل'); } return;
  }
  if (e.target.closest('#revealBtn')) {
    modal('<h3 style="display:flex;gap:8px;align-items:center">' + ic('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>') + 'كشف هوية</h3><p style="color:var(--muted);font-size:14px;margin:8px 0 4px">هذا الإجراء يُسجَّل باسمك في سجل التدقيق ولا يمكن التراجع عنه.</p><label class="f">سبب الكشف <small>(إلزامي، 10 أحرف على الأقل)</small></label><textarea class="txt" id="rvReason" style="min-height:90px" maxlength="500" placeholder="اكتب السبب بوضوح…"></textarea><div class="err" id="rvErr"></div><div class="btns"><button class="btn ghost" data-close>إلغاء</button><button class="btn danger" id="rvGo">تأكيد الكشف</button></div>');
    return;
  }
  if (e.target.closest('#rvGo')) {
    const reason = $('#rvReason').value.trim(); const er = $('#rvErr'); er.textContent = '';
    if (reason.length < 10) { er.textContent = 'اكتب سبباً واضحاً (10 أحرف على الأقل)'; return; }
    const b = $('#rvGo'); b.disabled = true;
    try {
      const r = await API.reveal(rid(), reason);
      if (r.ok) {
        const idn = r.data.identity || {};
        $('#modalBox').innerHTML = '<h3>هوية مقدّم الطلب</h3><p style="color:var(--muted);font-size:13px;margin:6px 0 10px">سُجّل الكشف في سجل التدقيق.</p><dl class="kv">' + Object.keys(idn).map((k) => '<dt>' + esc(IDLBL[k] || k) + '</dt><dd dir="auto">' + esc(k === 'dept_id' ? deptName(idn[k]) : idn[k]) + '</dd>').join('') + '</dl><div class="btns"><button class="btn primary" data-close>إغلاق</button></div>';
      } else { er.textContent = r.data.error === 'feature_frozen' ? 'ميزة كشف الهوية مجمّدة حالياً.' : r.data.error === 'forbidden' ? 'ليس لديك صلاحية الكشف.' : r.data.error === 'reason_required' ? 'السبب المكتوب مطلوب.' : 'تعذّر الكشف.'; b.disabled = false; }
    } catch (err) { er.textContent = 'تعذّر الاتصال.'; b.disabled = false; }
  }
});

/* ---------- المستخدمون ---------- */
const ROLE_T = { system_admin: 'مدير نظام', dept_rep: 'ممثل إدارة', sensitive_handler: 'مسؤول المسار الحساس' };
async function pageUsers() {
  const r = await API.users({ action: 'list' });
  if (!r.ok) { shell('users', 'المستخدمون والأدوار', '<div class="panel"><div class="empty">تعذّر تحميل المستخدمين.</div></div>'); return; }
  const rows = r.data.users.map((u) => '<tr><td><b>' + esc(u.full_name) + '</b>' + (u.user_id === S.me.user_id ? ' <small style="color:var(--muted)">(أنت)</small>' : '') + '</td><td>' + esc(ROLE_T[u.role] || u.role) + (u.dept_id ? '<br><small style="color:var(--muted)">' + esc(deptName(u.dept_id)) + '</small>' : '') + '</td><td dir="ltr" style="text-align:right">' + esc(u.email || '—') + '</td>'
    + '<td>' + (u.active ? '<span class="st ok">نشط</span>' : '<span class="st gray">موقوف</span>') + '</td>'
    + '<td>' + (u.role === 'system_admin' ? '<label style="cursor:pointer"><input type="checkbox" data-reveal="' + esc(u.user_id) + '"' + (u.can_reveal ? ' checked' : '') + '> يكشف الهوية</label>' : '—') + '</td>'
    + '<td>' + (u.user_id === S.me.user_id ? '' : '<button class="btn ghost small" data-toggle="' + esc(u.user_id) + '" data-active="' + (u.active ? 1 : 0) + '">' + (u.active ? 'إيقاف' : 'تفعيل') + '</button>') + '</td></tr>').join('');
  shell('users', 'المستخدمون والأدوار',
    '<div class="panel"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><div><h3>الحسابات</h3><div class="sub">لكل إدارة حساب باسمها أو باسم مديرها</div></div><button class="btn primary small" id="addUser">＋ إضافة مستخدم</button></div>'
    + '<div style="overflow:auto"><table><thead><tr><th>الحساب</th><th>الدور</th><th>البريد</th><th>الحالة</th><th>صلاحية الكشف</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div></div>'
    + '<div class="note-box" style="margin-top:16px"><p>مدير النظام يرى كل الطلبات بما فيها «سلوك أو مخالفة»، ولا يكشف الهوية إلا بصلاحية خاصة وسبب مكتوب. يجب أن يبقى مديران فعّالان على الأقل.</p></div>');
}
const UERR = { last_admin: 'لا يمكن إيقاف آخر مدير فعّال.', bad_input: 'تحقق من الاسم والبريد.', bad_role: 'دور غير مسموح.', dept_required: 'اختر الإدارة لممثل الإدارة فقط.', invite_failed: 'تعذّر إرسال الدعوة (ربما البريد مستخدم).' };
document.addEventListener('click', async (e) => {
  if (e.target.closest('#addUser')) {
    modal('<h3>إضافة مستخدم</h3><label class="f">نوع الحساب</label><select class="sel" id="uRole"><option value="dept_rep">ممثل إدارة / مدير إدارة</option><option value="system_admin">مدير نظام</option></select>'
      + '<div id="uDeptWrap"><label class="f">الإدارة</label><select class="sel" id="uDept">' + DEPTS.map((d) => '<option value="' + d.id + '">' + esc(d.name) + '</option>').join('') + '</select></div>'
      + '<label class="f">اسم الحساب</label><input class="inp" id="uName" placeholder="مثال: إدارة الطب الشرعي أو اسم المدير" maxlength="100"><label class="f">البريد الإلكتروني</label><input class="inp" id="uEmail" type="email" style="direction:ltr;text-align:left" placeholder="name@example.gov">'
      + '<div class="note-box"><p>تصله دعوة على بريده لإنشاء كلمة مرور.</p></div><div class="err" id="uErr"></div><div class="btns"><button class="btn ghost" data-close>إلغاء</button><button class="btn primary" id="uGo">إرسال الدعوة</button></div>'); return;
  }
  if (e.target.closest('#uGo')) {
    const role = $('#uRole').value, b = $('#uGo'); b.disabled = true; $('#uErr').textContent = '';
    const r = await API.users({ action: 'invite', email: $('#uEmail').value, full_name: $('#uName').value, role, dept_id: role === 'dept_rep' ? Number($('#uDept').value) : null });
    if (r.ok) { closeModal(); toast('✉ أُرسلت الدعوة'); route('users'); } else { $('#uErr').textContent = UERR[r.data.error] || 'تعذّر الإضافة.'; b.disabled = false; } return;
  }
  const tg = e.target.closest('[data-toggle]');
  if (tg) { const r = await API.users({ action: 'update', user_id: tg.dataset.toggle, active: tg.dataset.active !== '1' }); if (r.ok) route('users'); else toastErr(UERR[r.data.error] || 'تعذّر التعديل'); return; }
});
document.addEventListener('change', async (e) => {
  if (e.target.id === 'uRole') $('#uDeptWrap').style.display = e.target.value === 'dept_rep' ? '' : 'none';
  const rv = e.target.closest('[data-reveal]');
  if (rv) { const r = await API.users({ action: 'update', user_id: rv.dataset.reveal, can_reveal: rv.checked }); if (!r.ok) { rv.checked = !rv.checked; toastErr('تعذّر التعديل'); } else toast('✓ تم تحديث الصلاحية'); }
});

/* ---------- سجل التدقيق ---------- */
async function pageAudit() {
  const rows = await API.audit();
  shell('audit', 'سجل التدقيق', '<div class="panel"><h3>آخر العمليات</h3><div class="sub">سجل للإضافة فقط، لا يمكن تعديله أو حذفه</div><div style="overflow:auto"><table><thead><tr><th>الوقت</th><th>المنفّذ</th><th>العملية</th><th>الإدارة</th></tr></thead><tbody>'
    + (rows.length ? rows.map((a) => '<tr><td>' + esc(fmt(a.at)) + '</td><td>' + esc(a.actor_name || 'النظام') + '</td><td>' + esc(ACT[a.action] || a.action) + '</td><td>' + esc(a.dept_id ? deptName(a.dept_id) : '—') + '</td></tr>').join('') : '<tr><td colspan="4" class="empty">لا توجد عمليات</td></tr>') + '</tbody></table></div></div>');
}

/* ---------- الإعدادات والأمان ---------- */
async function pageSettings() {
  const admin = S.me.role === 'system_admin';
  const mfa = await API.hasMfa().catch(() => false);
  const frozen = S.settings.reveal_identity_enabled === false;
  shell('set', admin ? 'الإعدادات والأمان' : 'الأمان',
    (admin ? '<div class="panel"><h3>كشف الهوية</h3><div class="sub">يمكن تجميد الميزة بالكامل عند الحاجة</div>'
      + '<div class="toggle"><div><b>السماح بكشف هوية مقدّمي الطلبات</b><small>' + (frozen ? 'مجمّدة: لا أحد يستطيع الكشف' : 'مفعّلة لمن مُنح الصلاحية فقط، مع سبب مكتوب وتسجيل في التدقيق') + '</small></div><button type="button" class="sw' + (frozen ? ' off' : '') + '" id="swReveal" aria-label="تبديل كشف الهوية"></button></div></div>'
      + '<div class="panel" style="margin-top:16px"><h3>المهل</h3><div class="sub">للقراءة حالياً</div><dl class="kv"><dt>مهلة الاستلام</dt><dd>' + esc(S.settings.sla_ack_hours || 48) + ' ساعة</dd><dt>مهلة الحل</dt><dd>' + esc(S.settings.sla_resolve_days || 14) + ' يوماً</dd><dt>تذكير الطلبات غير المفتوحة</dt><dd>كل ' + esc(S.settings.reminder_hours || 24) + ' ساعة (تنبيه فقط، بلا تصعيد)</dd><dt>تذكير الإدارات المتأخرة</dt><dd>بعد ' + esc(S.settings.dept_reminder_days || 5) + ' أيام دون استلام (للإدارة نفسها فقط، بلا تصعيد)</dd></dl></div>' : '')
    + '<div class="panel" style="margin-top:16px"><h3>التحقق بخطوتين</h3><div class="sub">' + (mfa ? 'مفعّل على حسابك ✓' : 'غير مفعّل. فعّله لحماية حسابك.') + '</div>' + (mfa ? '' : '<div class="btns"><button class="btn primary" id="mfaStart">تفعيل التحقق بخطوتين</button></div><div id="mfaBox"></div>') + '</div>');
}
let mfaEnroll = null;
document.addEventListener('click', async (e) => {
  if (e.target.closest('#swReveal')) {
    const frozen = S.settings.reveal_identity_enabled === false, next = frozen;   // إن كانت مجمّدة نفعّلها، وبالعكس
    try { await API.setSetting('reveal_identity_enabled', next); S.settings.reveal_identity_enabled = next; toast(next ? '✓ فُعّلت ميزة كشف الهوية' : '✓ جُمّدت ميزة كشف الهوية'); route('set'); } catch (_) { toastErr('تعذّر التعديل'); } return;
  }
  if (e.target.closest('#mfaStart')) {
    try { mfaEnroll = await API.enrollMfa(); $('#mfaBox').innerHTML = '<p class="lead" style="margin-top:12px">امسح الرمز بتطبيق المصادقة (Google Authenticator أو Microsoft Authenticator)، ثم أدخل الرمز المكوّن من 6 أرقام.</p><img src="' + esc(mfaEnroll.qr) + '" alt="QR" style="width:180px;height:180px;background:#fff;padding:8px;border-radius:12px;border:1px solid var(--line)"><p style="font-size:12px;color:var(--muted)" dir="ltr">' + esc(mfaEnroll.secret) + '</p><input class="inp" id="mfaCode" inputmode="numeric" maxlength="6" placeholder="000000" style="max-width:200px;direction:ltr;text-align:center;letter-spacing:6px"><div class="err" id="mfaErr"></div><div class="btns"><button class="btn primary" id="mfaOk">تأكيد وتفعيل</button></div>'; } catch (_) { toastErr('تعذّر بدء التفعيل'); } return;
  }
  if (e.target.closest('#mfaOk')) {
    try { await API.confirmMfa(mfaEnroll.id, $('#mfaCode').value.trim()); toast('✓ فُعّل التحقق بخطوتين'); route('set'); } catch (_) { $('#mfaErr').textContent = 'الرمز غير صحيح.'; }
  }
});

/* ---------- ممثل الإدارة ---------- */
async function pageInbox() {
  const rows = await API.inbox();
  await Promise.all(rows.map(async (x) => { try { x._files = await API.files(x.id); } catch (_) { x._files = []; } }));
  const cWait = rows.filter((x) => x.dept_status === 'forwarded').length, cAct = rows.filter((x) => x.dept_status === 'received' || x.dept_status === 'action_taken').length, cDone = rows.filter((x) => x.dept_status === 'delivered').length;
  const card = (x) => {
    const s = x.dept_status;
    return '<div class="msg" data-rid="' + esc(x.id) + '"><div class="meta">' + typTag(x.type) + priTag(x.priority) + '<span class="id">' + esc(x.ref) + '</span><span class="st ' + (s === 'delivered' ? 'ok' : 'rev') + '">' + esc(DST[s] || s) + '</span></div>'
      + '<p style="white-space:pre-wrap">' + esc(x.body) + '</p>' + (x._files && x._files.length ? '<div class="fthumbs" style="margin-top:10px">' + x._files.map((f, i) => '<button type="button" data-file="' + esc(f.id) + '">🖼 صورة ' + (i + 1) + '</button>').join('') + '</div>' : '') + (x.forward_note ? '<div class="note-box" style="margin-top:12px"><p><b>ملاحظة مدير النظام:</b> ' + esc(x.forward_note) + '</p></div>' : '')
      + '<div class="trail" style="margin-top:14px">'
      + '<div class="tr"><span class="ic">1</span><div><b>تأكيد الاستلام</b><small>' + (x.received_at ? esc(fmt(x.received_at)) : 'لم تؤكد الاستلام بعد') + '</small>' + (s === 'forwarded' ? '<div style="margin-top:8px"><button class="btn primary small" data-recv="' + esc(x.id) + '">تأكيد الاستلام</button></div>' : '') + '</div></div>'
      + (s !== 'forwarded' ? '<div class="tr"><span class="ic">2</span><div style="flex:1"><b>الإجراء المتخذ</b>' + (s === 'received' ? '<textarea class="txt" id="act-' + esc(x.id) + '" style="min-height:80px;margin-top:6px" maxlength="2000" placeholder="اكتب ما قمتم به…"></textarea><div style="margin-top:8px"><button class="btn primary small" data-act="' + esc(x.id) + '">حفظ الإجراء</button></div>' : '<small>' + esc(fmt(x.action_at)) + '</small><div class="q">' + esc(x.action_text || '') + '</div>') + '</div></div>' : '')
      + (s === 'action_taken' ? '<div class="tr"><span class="ic">3</span><div style="flex:1"><b>تسليم الرد للإدارة</b><small>يصل مدير النظام إشعار فور التسليم</small><textarea class="txt" id="del-' + esc(x.id) + '" style="min-height:60px;margin-top:6px" maxlength="2000" placeholder="ملاحظة مع التسليم (اختياري)"></textarea><div style="margin-top:8px"><button class="btn primary small" data-del="' + esc(x.id) + '">تسليم الرد</button></div></div></div>' : '')
      + (s === 'delivered' ? '<div class="tr"><span class="ic">3</span><div><b>سُلّم الرد</b><small>' + esc(fmt(x.delivered_at)) + '</small>' + (x.delivery_text ? '<div class="q">' + esc(x.delivery_text) + '</div>' : '') + '</div></div>' : '')
      + '</div></div>';
  };
  shell('inbox', 'طلباتي المحوّلة',
    '<div class="stats" style="grid-template-columns:repeat(3,1fr)"><div class="stat" style="--c:#1B4A9A"><small>بانتظار الاستلام</small><b>' + cWait + '</b><span>تحتاج تأكيداً</span></div><div class="stat" style="--c:var(--amber)"><small>قيد الإجراء</small><b>' + cAct + '</b><span>لم تُسلَّم بعد</span></div><div class="stat" style="--c:var(--green)"><small>تم تسليمها</small><b>' + cDone + '</b><span class="up">منجزة</span></div></div>'
    + '<div class="note-box" style="margin-bottom:16px"><p>تتعامل مع مضمون الطلب فقط؛ هوية مقدّم الطلب غير متاحة لك.</p></div>'
    + (rows.length ? '<div style="display:grid;gap:16px">' + rows.map(card).join('') + '</div>' : '<div class="panel"><div class="empty">لا توجد طلبات محوّلة إلى إدارتك.</div></div>'),
    '<span class="tag cmp" style="padding:4px 14px">' + esc(deptName(S.me.dept_id)) + '</span>');
}
document.addEventListener('click', async (e) => {
  const run = async (fn, okMsg) => { try { await fn(); sound.success(); toast(okMsg); route('inbox'); } catch (err) { toastErr('تعذّر تنفيذ الإجراء'); } };
  let t;
  if ((t = e.target.closest('[data-recv]'))) run(() => API.deptReceive(t.dataset.recv), '✓ تم تأكيد الاستلام');
  else if ((t = e.target.closest('[data-act]'))) { const v = $('#act-' + t.dataset.act).value.trim(); if (!v) return toastErr('اكتب الإجراء أولاً'); run(() => API.deptAction(t.dataset.act, v), '✓ سُجّل الإجراء'); }
  else if ((t = e.target.closest('[data-del]'))) run(() => API.deptDeliver(t.dataset.del, $('#del-' + t.dataset.del).value.trim()), '✓ تم تسليم الرد وأُشعر مدير النظام');
});

/* ---------- كلمة المرور (دعوة / استعادة) ---------- */
$('#pwForm').addEventListener('submit', async (e) => {
  e.preventDefault(); const er = $('#pwErr'); er.textContent = '';
  const a = $('#pw1').value, b = $('#pw2').value;
  if (a.length < 10) { er.textContent = 'كلمة المرور أقل من 10 أحرف.'; return; }
  if (a !== b) { er.textContent = 'كلمتا المرور غير متطابقتين.'; return; }
  const btn = $('#pwBtn'); btn.disabled = true;
  try { await API.setPassword(a); $('#pw1').value = $('#pw2').value = ''; history.replaceState(null, '', location.pathname); const me = await API.session(); if (me) await enterPanel(me); else { show('login'); toast('✓ تم حفظ كلمة المرور، سجّل دخولك'); } }
  catch (err) { er.textContent = err.message === 'weak' ? 'كلمة المرور ضعيفة. استخدم حروفاً وأرقاماً أطول.' : 'تعذّر الحفظ. اطلب رابطاً جديداً.'; }
  btn.disabled = false;
});
document.addEventListener('click', async (e) => {
  if (!e.target.closest('#forgot')) return; e.preventDefault();
  const em = $('#lgEmail').value.trim(); if (!em) { $('#lgErr').textContent = 'اكتب بريدك أولاً ثم اضغط "نسيت كلمة المرور".'; return; }
  try { await API.resetPassword(em); } catch (_) {}
  $('#lgErr').textContent = ''; toast('إذا كان البريد مسجّلاً فستصلك رسالة باستعادة كلمة المرور');
});

/* ---------- الإقلاع ---------- */
show('cover');
if (window.__authFlow === 'setpw' && API) { API.hasAuthSession().then((ok) => { if (ok) show('setpw'); else { show('login'); $('#lgErr').textContent = 'انتهت صلاحية الرابط. اطلب رابطاً جديداً.'; } }); }
else if (window.__authFlow === 'expired') { show('login'); $('#lgErr').textContent = 'انتهت صلاحية الرابط. اطلب رابطاً جديداً.'; }
else if (location.hash === '#admin') openAdmin();
window.addEventListener('hashchange', () => { if (location.hash === '#admin') openAdmin(); });
window.__app = { show, openAdmin };
})();
