// يبني app/index.html من النموذج المعتمد (design/mockup.html): نأخذ الـCSS والشاشات العامة كما هي
// ثم نضيف شاشات المسؤول/الإدارة التي تُرسم بالـJS، ونربطها بـapp.js.
// التشغيل: node app/build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, '..', 'design', 'mockup.html'), 'utf8');

const css = src.slice(src.indexOf('<style>') + 7, src.indexOf('</style>'));
const mark = (n) => src.indexOf(n);
const pub = src.slice(mark('<!-- ============ الغلاف'), mark('<!-- ============ ⑤'));

// ---- تعديلات على الشاشات العامة ----
let p = pub;
// التصنيفات: القيمة = النص العربي نفسه (يطابق الخادم)
p = p.replace(/<select class="sel" id="cat">[\s\S]*?<\/select>/,
  '<select class="sel" id="cat"><option value="">اختر التصنيف…</option><option>بيئة العمل</option><option>إداري</option><option>تقني</option><option>أخرى</option><option>سلوك أو مخالفة</option></select>');
// عبارات ألطف بدل "لا انتقام"
p = p.replace('<span>🛡 لا انتقام</span>', '');
p = p.replace('<b>لا انتقام.</b> نلتزم بحماية كل من يتقدّم بحسن نية.', '<b>حماية واحترام.</b> نلتزم بحماية كل من يتقدّم بحسن نية ومعاملته بكرامة.');
// زر التتبّع في الغلاف (لمن عنده رمز ويريد المتابعة فقط)
p = p.replace(/(<button class="btn primary go in"[^>]*data-go="who">[^<]*<\/button>)/,
  '$1\n      <button class="btn go in" style="animation-delay:.85s;margin-top:10px;background:transparent;border:1.5px solid var(--gold);color:#fff" data-go="track" id="coverTrack">🔎 عندي رمز تتبّع، أبي أتابع طلبي</button>');
// الرمز في شاشة النجاح
p = p.replace(/<div class="code">RND-7K4P-9XQ2<\/div>\s*<button class="btn primary small">نسخ الرمز<\/button>/,
  '<div class="code" id="doneCode" dir="ltr">—</div><button class="btn primary small" id="copyCode">نسخ الرمز</button>');
p = p.replace(/<p class="lead">شكراً لك\. سنراجعه خلال <b>48 ساعة<\/b>\.<\/p>/, '<p class="lead">شكراً لك. رقم طلبك <b id="doneRef">—</b>.</p>');
p = p.replace(/<p><b>احتفظ بالرمز\.<\/b>[^<]*<\/p>/, '<p id="doneNote"><b>احتفظ بالرمز.</b> هو الوسيلة الوحيدة لمتابعة طلبك، ولا نستطيع استرجاعه.</p>');
p = p.replace('data-go="track">تتبّع طلبي</button>', 'data-go="track" id="doneTrack">تتبّع طلبي</button>');
// زر الإرسال: لا ننتقل تلقائياً
p = p.replace('<button class="btn primary rvb" id="sendBtn" data-go="done">', '<button class="btn primary rvb" id="sendBtn">');
// المرفقات: صور فقط، تُعاد ترميزها في المتصفح (إزالة EXIF) قبل الرفع
p = p.replace(/<div class="attach">.*?<\/div>/s, '<div class="attach" id="attBtn" role="button" tabindex="0">📎 إرفاق صور <small style="color:var(--muted)">(اختياري، حتى 5)</small></div><input type="file" id="attIn" accept="image/jpeg,image/png,image/webp" multiple hidden><div id="attList" class="alist"></div><p class="hint" style="font-size:12.5px;color:var(--muted);margin:6px 0 0">تُحذف من الصور بيانات الكاميرا والموقع تلقائياً قبل الرفع. انتبه: محتوى الصورة نفسه (وجه، ورقة، شاشة) قد يدلّ عليك.</p>');
// رابط الخصوصية في الغلاف
p = p.replace('id="coverTrack">', 'id="coverTrack">');
p = p.replace(/(<button class="btn go in"[^>]*id="coverTrack">[^<]*<\/button>)/,
  '$1\n      <a href="#" data-go="privacy" id="coverPrivacy" class="go in" style="animation-delay:.95s;display:block;margin-top:14px;color:#E9D9A6;font-size:14px;font-weight:700;text-align:center;text-decoration:underline">🔒 كيف نحمي هويتك؟</a>\n      <a href="#" id="coverQr" class="go in" style="animation-delay:1s;display:block;margin-top:10px;color:#E9D9A6;font-size:14px;font-weight:700;text-align:center;text-decoration:underline">📱 رمز QR للموقع</a>');
// حذف مسار «من خارج الإدارة»: الموقع للموظفين فقط، فنبدأ مباشرة من اختيار نوع الطلب
p = p.replace(/<section class="screen" id="s-who">[\s\S]*?<\/section>\s*/, '');
p = p.replace(/<div class="whochip">[\s\S]*?<\/div>/, '');
p = p.split('data-go="who"').join('data-go="home"');
// فخ البوتات (مخفي عن البشر)
p = p.replace('<div id="idBlock">', '<div style="position:absolute;left:-9999px;top:auto;width:1px;height:1px;overflow:hidden" aria-hidden="true"><label>الموقع<input id="hp" name="website" tabindex="-1" autocomplete="off"></label></div>\n        <div id="idBlock">');
// شاشة التتبّع: ديناميكية بالكامل
const trS = p.indexOf('<!-- ============ ④ تتبّع');
p = p.slice(0, trS) + `<!-- ============ ④ تتبّع ============ -->
<section class="screen" id="s-track">
  <div class="phone">
    <div class="flag"><i></i><i></i><i></i><i></i></div>
    <div class="hero" style="padding-bottom:62px">
      <span class="corner-bl" style="bottom:36px"></span><span class="corner-br" style="bottom:36px"></span>
      <div class="org"><img data-img="emblem" alt=""><div><h3>الإدارة العامة للأدلة الجنائية</h3><small>GENERAL DEPARTMENT OF FORENSIC SCIENCE</small></div></div>
    </div>
    <div class="sheet" style="margin-top:-38px">
      <h2>تتبّع طلبك</h2>
      <p class="lead">أدخل الرمز الذي حصلت عليه عند الإرسال.</p>
      <input class="inp" id="trCode" placeholder="RND-XXXX-XXXX-XXXX-XXXX" autocomplete="off" autocapitalize="characters" spellcheck="false" style="direction:ltr;text-align:center;font-weight:800;letter-spacing:2px">
      <div class="err" id="trErr" style="margin-top:8px"></div>
      <div class="btns"><button class="btn ghost" id="trBack">رجوع</button><button class="btn primary" id="trGo">عرض الحالة</button></div>
      <div id="trOut"></div>
    </div>
    <div class="foot"><img data-img="rnd" alt=""><p>جميع البلاغات تُعامل بسرّية تامة</p></div>
    <div class="flag"><i></i><i></i><i></i><i></i></div>
  </div>
</section>


<!-- ============ كيف نحمي هويتك ============ -->
<section class="screen" id="s-privacy">
  <div class="phone">
    <div class="flag"><i></i><i></i><i></i><i></i></div>
    <div class="hero" style="padding-bottom:62px">
      <span class="corner-bl" style="bottom:36px"></span><span class="corner-br" style="bottom:36px"></span>
      <div class="org"><img data-img="emblem" alt=""><div><h3>الإدارة العامة للأدلة الجنائية</h3><small>GENERAL DEPARTMENT OF FORENSIC SCIENCE</small></div></div>
    </div>
    <div class="sheet" style="margin-top:-38px">
      <h2>كيف نحمي هويتك</h2>
      <p class="lead">ما يلي ما يطبّقه النظام فعلاً، دون مبالغة.</p>
      <ul class="pv">
        <li><b>لا نسجّل عنوان الشبكة ولا بصمة جهازك.</b> لا يُحفظ شيء عن جهازك أو موقعك.</li>
        <li><b>الإرسال دون كشف الهوية (للموظفين):</b> لا يُحفظ أي اسم مع طلبك. تحصل على رمز تتبّع فقط، وهو وسيلتك الوحيدة للمتابعة ولا يمكن استرجاعه إن ضاع.</li>
        <li><b>إن عرّفت بنفسك:</b> تُحفظ بياناتك مشفّرة بمفتاح منفصل، ولا يراها مدير النظام ضمن عمله اليومي.</li>
        <li><b>الكشف عن الهوية استثناء:</b> يتطلب صلاحية خاصة وسبباً مكتوباً، ويُسجَّل في سجل لا يمكن تعديله أو حذفه، ويمكن تجميد الميزة بالكامل.</li>
        <li><b>الإدارات المحوَّل إليها</b> ترى مضمون الطلب فقط، ولا ترى هويتك أبداً.</li>
        <li><b>رمز التتبّع</b> لا يُخزَّن بصيغته الأصلية، بل كبصمة مشفّرة فقط.</li>
        <li><b>الإشعارات</b> التي تصل المسؤولين لا تحتوي نص طلبك.</li>
        <li><b>الصور المرفقة</b> تُنزع منها بيانات الكاميرا والموقع، وتُحفظ في مخزن خاص، وكل مشاهدة لها تُسجَّل.</li>
      </ul>
      <div class="note-box" style="margin-top:14px"><p><b>تنبيه صريح:</b> لا نستطيع إخفاء ما تكتبه أنت. إن ذكرتَ في النص أو الصورة ما يدلّ عليك (موقف لا يعرفه غيرك، اسم، وجه) فقد يُستدل على هويتك منه.</p></div>
      <div class="btns"><button class="btn primary" id="pvBack">فهمت، رجوع</button></div>
    </div>
    <div class="foot"><img data-img="rnd" alt=""><p>جميع البلاغات تُعامل بسرّية تامة</p></div>
    <div class="flag"><i></i><i></i><i></i><i></i></div>
  </div>
</section>
`;

// ---- شاشات المسؤول (هياكل فقط؛ المحتوى يرسمه app.js) ----
const admin = `
<section class="screen" id="s-login">
  <div class="login">
    <div class="l">
      <div>
        <img class="em" data-img="emblem" alt="">
        <h2>لوحة إدارة<br>المقترحات والشكاوى</h2>
        <p>دخول مخصّص للمخوَّلين. جميع العمليات تُسجَّل في سجل التدقيق.</p>
      </div>
      <img class="rd" data-img="rnd" alt="">
    </div>
    <form class="r" id="loginForm" autocomplete="on">
      <div class="flag" style="height:5px;border-radius:4px;overflow:hidden;margin-bottom:22px;width:90px"><i></i><i></i><i></i><i></i></div>
      <h3>تسجيل الدخول</h3>
      <p class="lead">أدخل بيانات حسابك الشخصي.</p>
      <label class="f" for="lgEmail">البريد الإلكتروني</label>
      <input class="inp" id="lgEmail" type="email" autocomplete="username" style="direction:ltr;text-align:left" required>
      <label class="f" for="lgPass">كلمة المرور</label>
      <input class="inp" id="lgPass" type="password" autocomplete="current-password" style="direction:ltr;text-align:left" required>
      <div id="lgMfa" style="display:none">
        <label class="f" for="lgCode">رمز التحقق الثنائي <small>(من تطبيق المصادقة)</small></label>
        <input class="inp" id="lgCode" inputmode="numeric" maxlength="6" autocomplete="one-time-code" style="direction:ltr;text-align:center;letter-spacing:8px;font-weight:800">
      </div>
      <div class="err" id="lgErr" style="margin-top:8px"></div>
      <div class="btns"><button class="btn primary" type="submit" id="lgBtn">دخول</button></div>
      <p style="font-size:13px;margin-top:14px;text-align:center"><a href="#" id="forgot">نسيت كلمة المرور؟</a></p>
      <p style="font-size:12px;color:var(--muted);margin-top:6px;text-align:center"><a href="#" data-go="cover">← العودة للموقع</a></p>
    </form>
  </div>
</section>

<section class="screen" id="s-setpw">
  <div class="login">
    <div class="l">
      <div><img class="em" data-img="emblem" alt=""><h2>تعيين كلمة المرور</h2><p>اختر كلمة مرور قوية لحسابك. لن يعرفها أحد غيرك.</p></div>
      <img class="rd" data-img="rnd" alt="">
    </div>
    <form class="r" id="pwForm" autocomplete="off">
      <div class="flag" style="height:5px;border-radius:4px;overflow:hidden;margin-bottom:22px;width:90px"><i></i><i></i><i></i><i></i></div>
      <h3>كلمة مرور جديدة</h3>
      <p class="lead" id="pwLead">10 أحرف على الأقل.</p>
      <label class="f" for="pw1">كلمة المرور</label>
      <input class="inp" id="pw1" type="password" autocomplete="new-password" style="direction:ltr;text-align:left" required>
      <label class="f" for="pw2">أعد كتابتها</label>
      <input class="inp" id="pw2" type="password" autocomplete="new-password" style="direction:ltr;text-align:left" required>
      <div class="err" id="pwErr" style="margin-top:8px"></div>
      <div class="btns"><button class="btn primary" type="submit" id="pwBtn">حفظ ودخول</button></div>
    </form>
  </div>
</section>

<section class="screen" id="s-panel"><div class="desk" id="desk"></div></section>
`;

const modals = `
<div class="modal" id="modal"><div class="box" id="modalBox"></div></div>
<div class="toast" id="toast"></div>
`;

const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>المقترحات والشكاوى | الإدارة العامة للأدلة الجنائية</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;500;600;700;800;900&display=swap" rel="stylesheet">
<style>${css}
.switcher{display:none}
/* ===== ملء الشاشة بأي حجم (جوال، لابتوب، شاشة كبيرة) ===== */
.stage{padding:0;display:block}
.screen.active{min-height:100vh;min-height:100dvh}
.phone{max-width:none;width:100%;margin:0;border-radius:0;box-shadow:none;min-height:100vh;min-height:100dvh;display:flex;flex-direction:column}
.phone>.foot{margin-top:auto}
.cover{min-height:100vh;min-height:100dvh}
.cv{justify-content:center;padding:clamp(20px,4vh,56px) 24px 24px}
.cv .rdlogo{margin-top:auto}
@media (min-width:720px){
  .hero{padding:32px max(32px,calc((100% - 1000px)/2)) 96px}
  .sheet{width:min(820px,calc(100% - 64px));margin:-40px auto 0;padding:32px 36px}
  .hero-title h1{font-size:40px}
  .cv h1{font-size:clamp(44px,5vw,66px)}.cv p.sub{max-width:560px;font-size:clamp(16px,1.4vw,20px)}
  .cv .go{min-width:300px;font-size:19px;padding:16px 30px}
  .choices{display:grid;grid-template-columns:1fr 1fr;gap:14px}
  .dlist{grid-template-columns:1fr 1fr}
}
@media (min-width:1280px){ .sheet{width:min(980px,calc(100% - 96px))} .dlist{grid-template-columns:1fr 1fr 1fr} }
@media (min-height:900px) and (min-width:720px){ .stage-e{margin:clamp(36px,6vh,80px) auto clamp(28px,4vh,56px)} }
/* لوحة المسؤول: تملأ الشاشة بعرضها (لاندسكيب) */
body[data-s="panel"] .stage{padding:0}
body[data-s="panel"] .desk{max-width:none;border-radius:0;box-shadow:none;min-height:100vh}
.login{max-width:none!important;width:100%;min-height:100vh;min-height:100dvh;border-radius:0!important;box-shadow:none!important}
.login .l{padding:clamp(32px,6vw,90px)}
.login .r{padding:clamp(28px,6vw,100px)}
.login .r>*{max-width:460px;width:100%;margin-inline:auto}
@media (max-width:1000px){
  .desk{display:block}
  .side{display:block!important;position:relative}
  .side .brand,.side .me{display:none}
  .side .nav{display:flex;gap:6px;overflow-x:auto;padding:10px 12px}
  .side .nav .grp{display:none}
  .side .nav a{white-space:nowrap;flex:0 0 auto}
  .side>a#logout{position:static;display:block;margin:0;padding:0 16px 10px;font-size:12px;text-align:left}
  .top{flex-wrap:wrap;gap:8px}
  .top .search{display:none}
  .content{padding:14px}
  table{font-size:13px}
}
@media (max-width:560px){ .stats{grid-template-columns:1fr 1fr!important} .top h1{font-size:18px} }

.err{color:#b3261e;font-size:13px;font-weight:600;min-height:0}
.modal{position:fixed;inset:0;background:rgba(4,18,39,.6);display:none;place-items:center;z-index:200;padding:16px}
.modal.open{display:grid}
.modal .box{background:#fff;border-radius:18px;padding:22px;max-width:520px;width:100%;max-height:90vh;overflow:auto}
.empty{padding:26px;text-align:center;color:var(--muted)}
.dchk{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0}
.dchk label{display:flex;gap:6px;align-items:center;background:#EEF1F7;border-radius:10px;padding:6px 10px;font-size:13px;cursor:pointer}
.row{cursor:pointer}
.spin{padding:40px;text-align:center;color:var(--muted)}
.attach{cursor:pointer}
.alist{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
.athumb{position:relative;width:74px;height:74px;border-radius:10px;overflow:hidden;border:1px solid #D9DFEC}
.athumb img{width:100%;height:100%;object-fit:cover}
.athumb button{position:absolute;top:2px;inset-inline-start:2px;width:22px;height:22px;border:0;border-radius:50%;background:rgba(4,18,39,.75);color:#fff;font-size:15px;line-height:1;cursor:pointer}
.pv{margin:12px 0 0;padding:0 18px;display:grid;gap:10px;font-size:14.5px;line-height:1.7}
.rate{margin-top:18px;padding:14px;border:1px solid #E5D9AE;background:#FFFBEF;border-radius:14px}
.stars{display:flex;gap:4px;margin:8px 0;direction:ltr;justify-content:flex-end}
.stars button{border:0;background:none;font-size:34px;line-height:1;color:#C9CFDC;cursor:pointer;padding:0 2px}
.stars button.on{color:#D4A017}
.fthumbs{display:flex;flex-wrap:wrap;gap:8px}
.fthumbs button{border:1px solid #D9DFEC;background:#EEF1F7;border-radius:10px;padding:8px 12px;font:inherit;font-size:13px;cursor:pointer}
.imgmodal{position:fixed;inset:0;background:rgba(4,18,39,.86);display:grid;place-items:center;z-index:300;padding:16px}
.imgmodal img{max-width:100%;max-height:86vh;border-radius:10px;background:#fff}
.imgmodal button{position:absolute;top:14px;inset-inline-start:14px;border:0;background:#fff;border-radius:10px;padding:8px 14px;font:inherit;font-weight:700;cursor:pointer}
.rbar{height:10px;border-radius:6px;background:#E6EAF3;overflow:hidden}.rbar i{display:block;height:100%;background:var(--navy,#10285E)}
@media print{
  body{background:#fff!important}.stage{padding:0!important}
  .side,.top,.noprint,.toast{display:none!important}
  .desk{display:block!important;box-shadow:none!important}.main{margin:0!important}.content{padding:0!important}
  .panel,.stat{break-inside:avoid;box-shadow:none!important}
}
</style>
</head>
<body>
<div class="stage">

${p}
${admin}
</div>
${modals}
<script src="config.js"></script>
<script src="vendor/supabase.js"></script>
<script src="api.js"></script>
<script src="app.js"></script>
</body>
</html>
`;
writeFileSync(join(here, 'index.html'), html);
console.log('built app/index.html', html.length, 'bytes');
// نسخة الاختبار المحلي: نفس الصفحة لكن بخادم وهمي (لا تُنشر)
writeFileSync(join(here, 'index.test.html'), html.replace('<script src="config.js"></script>', '<script src="test/fake-api.js"></script>'));
