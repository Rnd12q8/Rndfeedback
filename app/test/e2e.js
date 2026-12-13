// اختبار شامل للواجهة ضد الخادم الوهمي. التشغيل: node app/test/e2e.js
const { chromium } = require('playwright');
const path = require('path');
let fails = 0, passes = 0;
const ok = (c, m) => { if (c) { passes++; } else { fails++; console.log('FAIL:', m); } };
(async () => {
  // حماية من خطأ سابق: لا select('*') على جدول requests (عمود track_hash محجوب عمداً)
  ok(!/from\('requests'\)\s*\.select\('\*'\)/.test(require('fs').readFileSync(path.resolve(__dirname, '../api.js'), 'utf8')), 'api.js never selects * from requests');
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g|ERR_|Failed to load/.test(m.text())) errs.push(m.text()); });
  await page.goto('file://' + path.resolve(__dirname, '../index.test.html'));
  const vis = (s) => page.locator(s).isVisible();
  const go = (id) => page.evaluate((i) => window.__app.show(i), id);
  const st = () => page.evaluate(() => window.__fake);

  // ---- زر التتبّع من الغلاف مباشرة ----
  ok(await vis('#coverTrack'), 'cover has a track button');
  await page.click('#coverTrack'); ok(await vis('#s-track.active'), 'cover track button opens track screen');
  await page.click('#trBack'); ok(await vis('#s-cover.active'), 'back from track returns to cover');
  // ---- موظف: اقتراح مجهول ----
  await go('who'); await page.click('[data-who="emp"]');
  await page.click('.choice.sug');
  ok(await vis('#s-write.active'), 'write screen opens');
  await page.selectOption('#cat', 'تقني');
  await page.click('[data-scope="depts"]');
  await page.click('.dopt[data-dept="3"]'); await page.click('.dopt[data-dept="8"]');
  ok((await page.textContent('#dCount')).includes('2'), 'two depts selected');
  await page.fill('#wText', 'اقتراح لتحسين نظام الحجز');
  await page.click('#sendBtn');
  await page.waitForSelector('#s-done.active');
  const code = await page.textContent('#doneCode');
  ok(/^RND-/.test(code), 'code shown: ' + code);
  let calls = (await st()).calls; let p = calls[0][1];
  ok(p.type === 'suggestion' && p.who === 'employee' && p.anonymous === true && JSON.stringify(p.dept_ids) === '[3,8]' && Object.keys(p.identity).length === 0, 'anonymous payload clean: ' + JSON.stringify(p));
  ok((await page.textContent('#doneNote')).includes('دون كشف'), 'anon note');

  // ---- تتبع ----
  await page.click('#doneTrack'); await page.waitForSelector('#s-track.active');
  ok((await page.inputValue('#trCode')) === code, 'code prefilled');
  await page.click('#trGo'); await page.waitForSelector('#trOut .timeline');
  ok((await page.textContent('#trOut')).includes('تم الاستلام'), 'track shows status');
  await page.fill('#trMsg', 'معلومة إضافية'); await page.click('#trSend');
  await page.waitForSelector('#trOut .reply');
  ok((await page.textContent('#trOut .reply')).includes('معلومة إضافية'), 'reply appears');
  await page.fill('#trCode', 'RND-WRONG-WRONG-WRONG-WRON'); await page.click('#trGo');
  await page.waitForFunction(() => document.querySelector('#trErr').textContent.length > 0);
  ok((await page.textContent('#trErr')).includes('غير صحيح'), 'wrong code message');

  // ---- شكوى موظف مع كشف الهوية: كلها اختيارية ----
  await go('home'); await page.click('.choice.cmp');
  await page.selectOption('#cat', 'إداري'); await page.click('[data-scope="general"]'); await page.fill('#wText', 'شكوى عامة');
  await page.click('#swAnon');
  await page.click('#sendBtn'); await page.waitForSelector('#s-done.active');
  ok(true, 'complaint with disclosure but no fields passes');
  p = (await st()).calls[1][1]; ok(p.type === 'complaint' && p.anonymous === false && p.scope === 'general', 'complaint payload');

  // ---- اقتراح بهوية: مطلوبة ----
  await go('home'); await page.click('.choice.sug');
  await page.selectOption('#cat', 'إداري'); await page.click('[data-scope="general"]'); await page.fill('#wText', 'اقتراح');
  await page.click('#swAnon'); await page.click('#sendBtn');
  ok(await vis('#s-write.active'), 'suggestion without identity blocked');
  ok((await page.textContent('.fld[data-f="name"] .err')).includes('ثلاث'), 'name error');
  await page.fill('#iName', 'أحمد محمد علي'); await page.selectOption('#iDept', '4'); await page.fill('#iEmail', 'a@b.co');
  await page.click('#sendBtn'); await page.waitForSelector('#s-done.active');
  p = (await st()).calls[2][1]; ok(p.identity.name === 'أحمد محمد علي' && p.identity.dept_id === 4 && p.identity.email === 'a@b.co', 'identity payload');

  // ---- عسكري ----
  await go('who'); await page.click('#wcExt'); await page.click('#rvExt [data-kind="mil"]');
  await page.click('.choice.cmp'); await page.selectOption('#cat', 'سلوك أو مخالفة');
  ok(await vis('#sensNote'), 'sensitive note shown');
  await page.click('[data-scope="general"]'); await page.fill('#wText', 'بلاغ سلوك');
  await page.click('#sendBtn'); ok(await vis('#s-write.active'), 'external requires identity');
  await page.fill('#iName', 'خالد سعد فهد'); await page.fill('#iMil', '12345'); await page.fill('#iWork', 'وزارة الدفاع'); await page.fill('#iPhone', '55512345');
  await page.click('#sendBtn'); await page.waitForSelector('#s-done.active');
  p = (await st()).calls[3][1]; ok(p.who === 'military' && p.anonymous === false && p.identity.military_no === '12345' && p.category === 'سلوك أو مخالفة', 'military payload');

  // ---- مدني: 12 رقم ----
  await go('who'); await page.click('#wcExt'); await page.click('#rvExt [data-kind="civ"]');
  await page.click('.choice.sug'); await page.selectOption('#cat', 'تقني'); await page.click('[data-scope="general"]'); await page.fill('#wText', 'x');
  await page.fill('#iName', 'سالم ناصر يوسف'); await page.fill('#iCivil', '1234567890'); await page.fill('#iWork', 'شركة'); await page.fill('#iEmail', 's@s.co');
  await page.click('#sendBtn'); ok(await vis('#s-write.active'), 'civil id 10 digits blocked');
  await page.fill('#iCivil', '123456789012'); await page.click('#sendBtn'); await page.waitForSelector('#s-done.active');
  p = (await st()).calls[4][1]; ok(p.who === 'civilian' && p.identity.civil_id === '123456789012', 'civilian payload');

  // ---- فخ البوتات ----
  await page.evaluate(() => { document.querySelector('#hp').value = 'spam'; });
  // الحقل يُصفّر عند فتح الشاشة؛ نتأكد فقط أن الحقل مخفي بصرياً
  ok(!(await page.locator('#hp').isVisible()) || (await page.locator('#hp').boundingBox()).x < -1000, 'honeypot offscreen');

  // ---- المسؤول ----
  await page.evaluate(() => window.__app.show('cover')); await page.evaluate(() => window.__app.openAdmin());
  await page.waitForSelector('#s-login.active');
  await page.fill('#lgEmail', 'admin@example.gov'); await page.fill('#lgPass', 'bad'); await page.click('#lgBtn');
  await page.waitForFunction(() => document.querySelector('#lgErr').textContent);
  ok((await page.textContent('#lgErr')).includes('غير صحيحة'), 'bad login');
  await page.fill('#lgPass', 'pw1'); await page.click('#lgBtn'); await page.waitForSelector('#s-panel.active .stats');
  await page.screenshot({ path: path.resolve(__dirname, 'shot-dash.png'), fullPage: true });
  const rows = await page.locator('#dtb tr.row').count();
  ok(rows === 4, 'sensitive hidden from admin list, rows=' + rows);

  // فلتر وبحث
  await page.click('[data-filter="complaint"]'); ok(await page.locator('#dtb tr.row').count() === 1, 'complaint filter');
  await page.click('[data-filter="all"]'); await page.fill('#dq', 'الحجز'); ok(await page.locator('#dtb tr.row').count() === 1, 'search');
  await page.fill('#dq', '');
  // تفاصيل الطلب الأول (اقتراح الحجز إلى إدارتين)
  await page.fill('#dq', 'الحجز'); await page.click('#dtb tr.row'); await page.waitForSelector('.detail');
  ok((await page.textContent('.detail')).includes('إدارة المختبرات الجنائية'), 'targeted dept shown');
  ok(await page.locator('input[name="fwd"]:checked').count() === 2, 'targeted depts pre-checked');
  // تحويل لثلاث إدارات (اثنتان موجّهتان + واحدة جديدة)
  await page.check('input[name="fwd"][value="10"]'); await page.fill('#fwdNote', 'يرجى الإفادة');
  await page.click('#fwdBtn'); await page.waitForFunction(() => document.querySelectorAll('input[name="fwd"]:disabled').length === 3);
  let f = (await st()).calls.find((c) => c[0] === 'forward'); ok(JSON.stringify(f[2].sort((a, b) => a - b)) === '[3,8,10]' && f[3] === 'يرجى الإفادة', 'forward to 3 depts');
  ok((await page.textContent('.detail')).includes('بانتظار الاستلام'), 'trail shows pending receive per dept');
  await page.screenshot({ path: path.resolve(__dirname, 'shot-detail.png'), fullPage: true });
  // ملاحظة داخلية + رد
  await page.fill('#msgTxt', 'ملاحظة سرية'); await page.click('#msgBtn'); await page.waitForSelector('.reply:has-text("ملاحظة سرية")');
  await page.click('[data-mk="public_reply"]'); await page.fill('#msgTxt', 'شكراً لك، نراجع اقتراحك'); await page.click('#msgBtn'); await page.waitForSelector('.reply:has-text("نراجع اقتراحك")');
  // الحالة والأولوية
  await page.selectOption('#stSel', 'in_review'); await page.selectOption('#priSel', 'high'); await page.click('#saveReq');
  await page.waitForFunction(() => document.querySelector('.meta').textContent.includes('قيد المراجعة'));
  ok(true, 'status saved');
  // المتتبع يرى الرد العام ولا يرى الداخلية
  const tr = await page.evaluate(async (c) => { const r = await window.APP_API.track(c); return JSON.stringify(r.data); }, code);
  ok(tr.includes('نراجع اقتراحك') && !tr.includes('ملاحظة سرية'), 'submitter sees public reply only');
  // كشف الهوية: طلب الاقتراح الثالث (بهوية)
  await page.click('[data-route="dash"]'); await page.waitForSelector('#dtb');
  await page.fill('#dq', '');
  await page.locator('#dtb tr.row').filter({ hasText: 'RND-0144' }).click(); await page.waitForSelector('#revealBtn');
  await page.click('#revealBtn'); await page.fill('#rvReason', 'قصير'); await page.click('#rvGo');
  ok((await page.textContent('#rvErr')).includes('10'), 'short reason rejected client-side');
  await page.fill('#rvReason', 'تحقيق رسمي رقم 55 يستدعي الكشف'); await page.click('#rvGo'); await page.waitForSelector('#modalBox dl.kv');
  ok((await page.textContent('#modalBox')).includes('أحمد محمد علي'), 'identity revealed');
  await page.click('#modalBox [data-close]');
  // تجميد الميزة
  await page.click('[data-route="set"]'); await page.click('#swReveal'); await page.waitForFunction(() => document.querySelector('#swReveal').classList.contains('off'));
  await page.click('[data-route="dash"]'); await page.locator('#dtb tr.row').filter({ hasText: 'RND-0144' }).click();
  await page.waitForSelector('.lockbox'); ok(!(await vis('#revealBtn')), 'reveal button hidden when frozen');
  await page.click('[data-route="set"]'); await page.click('#swReveal'); await page.waitForFunction(() => !document.querySelector('#swReveal').classList.contains('off'));
  await page.screenshot({ path: path.resolve(__dirname, 'shot-frozen.png'), fullPage: true });
  // المستخدمون
  await page.click('[data-route="users"]'); await page.waitForSelector('table tbody tr');
  ok(await page.locator('tbody tr').count() === 3, 'users listed');
  await page.click('#addUser'); await page.fill('#uName', 'إدارة الطب الشرعي'); await page.fill('#uEmail', 'forensic@example.gov'); await page.selectOption('#uDept', '8'); await page.click('#uGo');
  await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 4);
  const inv = (await st()).calls.find((c) => c[0] === 'invite')[1]; ok(inv.role === 'dept_rep' && inv.dept_id === 8, 'invite payload');
  await page.click('[data-toggle="22222222-2222-4222-8222-222222222222"]'); await page.waitForFunction(() => document.querySelectorAll('.st.gray').length === 1);
  ok(true, 'deactivate second admin allowed (two active before)');
  await page.click('[data-toggle="22222222-2222-4222-8222-222222222222"]');
  // سجل التدقيق
  await page.click('[data-route="audit"]'); await page.waitForSelector('tbody tr');
  const at = await page.textContent('tbody'); ok(at.includes('كشف الهوية') && at.includes('حوّل الطلب'), 'audit shows reveal and forward');
  // إشعار لحظي + صوت (نتحقق من الشارة والتوست)
  await page.click('[data-route="dash"]'); await page.waitForSelector('#dtb');
  const before = Number(await page.textContent('#bellBadge'));
  await page.evaluate(async () => { await window.APP_API.submit({ type: 'complaint', category: 'إداري', scope: 'general', dept_ids: [], body: 'جديد لحظي', who: 'employee', anonymous: true, identity: {}, website: '' }); });
  await page.waitForFunction((b) => Number(document.querySelector('#bellBadge').textContent) === b + 1, before);
  ok((await page.textContent('#toast')).includes('شكوى جديدة'), 'live toast');
  await page.waitForFunction(() => document.querySelectorAll('#dtb tr.row').length === 5);
  await page.click('#bell'); ok(await vis('#dd.open'), 'bell dropdown'); await page.click('#markAll');
  ok((await page.textContent('#bellBadge')) === '0', 'mark all read');
  await page.click('#snd'); ok((await page.evaluate(() => localStorage.getItem('muted'))) === '1', 'mute persisted'); await page.click('#snd');
  // 2FA
  await page.click('[data-route="set"]'); await page.click('#mfaStart'); await page.fill('#mfaCode', '000000'); await page.click('#mfaOk');
  await page.waitForFunction(() => document.querySelector('#mfaErr').textContent); await page.fill('#mfaCode', '123456'); await page.click('#mfaOk');
  await page.waitForFunction(() => document.body.textContent.includes('مفعّل على حسابك'));
  await page.screenshot({ path: path.resolve(__dirname, 'shot-admin.png') });
  await page.click('#logout'); await page.waitForSelector('#s-cover.active');

  // ---- ممثل الإدارة ----
  await page.evaluate(() => window.__app.openAdmin()); await page.waitForSelector('#s-login.active');
  await page.fill('#lgEmail', 'labs@example.gov'); await page.fill('#lgPass', 'pw3'); await page.click('#lgBtn'); await page.waitForSelector('#s-panel.active .stats');
  ok(!(await page.textContent('.side')).includes('المستخدمون'), 'rep has no admin nav');
  ok(await page.locator('[data-recv]').count() === 1, 'rep sees forwarded request');
  ok(!(await page.textContent('.main')).includes('أحمد محمد علي'), 'rep sees no identity');
  await page.click('[data-recv]'); await page.waitForSelector('[data-act]');
  await page.click('[data-act]'); ok((await page.textContent('#toast')).includes('اكتب'), 'action text required');
  await page.fill('textarea[id^="act-"]', 'تم الفحص'); await page.click('[data-act]'); await page.waitForSelector('[data-del]');
  await page.click('[data-del]'); await page.waitForFunction(() => document.body.textContent.includes('سُلّم الرد'));
  const rd = (await st()).rd.find((x) => x.dept_id === 3 && x.status === 'delivered'); ok(!!rd && rd.action_text === 'تم الفحص', 'delivery recorded');
  await page.screenshot({ path: path.resolve(__dirname, 'shot-dept.png') });

  // ---- 2FA عند الدخول ----
  await page.click('#logout'); await page.evaluate(() => { window.__fake.users[0].mfa = true; window.__app.openAdmin(); }); await page.waitForSelector('#s-login.active');
  await page.fill('#lgEmail', 'admin@example.gov'); await page.fill('#lgPass', 'pw1'); await page.click('#lgBtn'); await page.waitForSelector('#lgMfa', { state: 'visible' });
  await page.fill('#lgCode', '111111'); await page.click('#lgBtn'); await page.waitForFunction(() => document.querySelector('#lgErr').textContent.includes('رمز'));
  await page.fill('#lgCode', '123456'); await page.click('#lgBtn'); await page.waitForSelector('#s-panel.active .stats'); ok(true, '2FA login');

  // ---- جوال ----
  await page.setViewportSize({ width: 390, height: 800 });
  await page.evaluate(() => window.__app.show('cover')); await page.screenshot({ path: path.resolve(__dirname, 'shot-m-cover.png') });
  await page.evaluate(() => { window.__app.show('track'); }); await page.screenshot({ path: path.resolve(__dirname, 'shot-m-track.png') });

  await page.setViewportSize({ width: 1280, height: 900 });
  // ---- شاشة كلمة المرور + نسيت كلمة المرور ----
  await page.evaluate(() => window.__app.show('setpw'));
  await page.fill('#pw1', 'short'); await page.fill('#pw2', 'short'); await page.click('#pwBtn');
  ok((await page.textContent('#pwErr')).includes('10'), 'short password rejected');
  await page.fill('#pw1', 'LongPassword123'); await page.fill('#pw2', 'Different12345'); await page.click('#pwBtn');
  ok((await page.textContent('#pwErr')).includes('غير متطابقتين'), 'mismatch rejected');
  await page.fill('#pw2', 'LongPassword123'); await page.click('#pwBtn'); await page.waitForSelector('#s-panel.active .stats');
  ok((await st()).setpw === 'LongPassword123', 'password set then panel opens');
  await page.click('#logout'); await page.evaluate(() => window.__app.openAdmin()); await page.waitForSelector('#s-login.active');
  await page.fill('#lgEmail', ''); await page.click('#forgot'); ok((await page.textContent('#lgErr')).includes('بريدك'), 'forgot needs email');
  await page.fill('#lgEmail', 'admin@example.gov'); await page.click('#forgot'); ok((await st()).reset === 'admin@example.gov', 'reset requested');

  // ---- صفحة الخصوصية ----
  await page.evaluate(() => window.__app.show('cover'));
  ok(!(await page.textContent('#s-cover')).includes('باحترام'), 'word removed from cover');
  await page.click('#coverQr'); ok(await page.locator('.imgmodal img[src="assets/site-qr.png"]').count() === 1, 'cover QR modal opens');
  await page.click('.imgmodal button'); ok(await page.locator('.imgmodal').count() === 0, 'QR modal closes');
  await page.click('#coverPrivacy'); ok(await vis('#s-privacy.active'), 'privacy screen opens from cover');
  ok((await page.textContent('#s-privacy')).includes('لا نسجّل عنوان الشبكة'), 'privacy text present');
  await page.click('#pvBack'); ok(await vis('#s-cover.active'), 'privacy back returns to cover');

  // ---- مرفقات + تقييم ----
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await go('who'); await page.click('[data-who="emp"]'); await page.click('.choice.cmp');
  await page.selectOption('#cat', 'إداري'); await page.click('[data-scope="general"]');
  await page.fill('#wText', 'شكوى فيها صور مرفقة');
  await page.setInputFiles('#attIn', [{ name: 'a.png', mimeType: 'image/png', buffer: PNG }, { name: 'b.png', mimeType: 'image/png', buffer: PNG }, { name: 'c.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') }]);
  await page.waitForFunction(() => document.querySelectorAll('#attList .athumb').length === 2);
  ok(await page.locator('#attList .athumb').count() === 2, 'two images accepted, pdf rejected');
  await page.click('[data-attx="1"]'); ok(await page.locator('#attList .athumb').count() === 1, 'attachment removable');
  await page.setInputFiles('#attIn', [{ name: 'b.png', mimeType: 'image/png', buffer: PNG }]);
  await page.waitForFunction(() => document.querySelectorAll('#attList .athumb').length === 2);
  await page.click('#sendBtn'); await page.waitForSelector('#s-done.active');
  const code2 = await page.textContent('#doneCode'), ref2 = await page.textContent('#doneRef');
  const fk = await st(); ok((fk.files || []).length === 2 && fk.files.every((f) => f.mime === 'image/jpeg'), 'two re-encoded jpeg files uploaded');
  await go('track'); await page.fill('#trCode', code2); await page.click('#trGo'); await page.waitForSelector('#trOut .timeline');
  ok(await page.locator('#rateBox').count() === 0, 'no rating before resolved');
  await page.evaluate((c) => { const r = window.__fake.reqs.find((x) => x.ref === c); r.status = 'resolved'; }, ref2);
  await page.click('#trGo'); await page.waitForSelector('#rateBox');
  await page.click('#rtSend'); ok((await page.textContent('#rtErr')).includes('النجوم'), 'rating needs stars');
  await page.click('[data-star="4"]'); ok(await page.locator('#stars button.on').count() === 4, 'four stars lit');
  await page.fill('#rtC', 'خدمة جيدة'); await page.click('#rtSend'); await page.waitForFunction(() => document.querySelector('#trOut').textContent.includes('شكراً لتقييمك'));
  ok(((await st()).fb || []).length === 1 && (await st()).fb[0].rating === 4, 'rating stored');
  await page.click('#trGo'); await page.waitForSelector('#trOut .timeline'); ok(await page.locator('#rateBox').count() === 0, 'no second rating prompt');

  // ---- المسؤول: مرفقات + تقارير ----
  await page.evaluate(() => { window.__fake.users[0].mfa = false; window.__app.openAdmin(); }); await page.waitForSelector('#s-login.active');
  const apw = await page.evaluate(() => window.__fake.users[0].pw);
  await page.fill('#lgEmail', 'admin@example.gov'); await page.fill('#lgPass', apw); await page.click('#lgBtn'); await page.waitForSelector('#s-panel.active .stats');
  await page.click('[data-route="dash"]'); await page.waitForSelector('.row');
  await page.locator('.row', { hasText: ref2 }).first().click(); await page.waitForSelector('[data-file]');
  ok(await page.locator('[data-file]').count() === 2, 'admin sees two attachments');
  await page.click('[data-file]'); await page.waitForSelector('.imgmodal img');
  ok((await st()).audit.some((a) => a.action === 'file_viewed'), 'file view audited');
  await page.click('.imgmodal'); ok(await page.locator('.imgmodal').count() === 0, 'image modal closes');
  await page.click('[data-route="reports"]'); await page.waitForSelector('#rpM');
  ok((await page.textContent('.content')).includes('إجمالي الطلبات') && (await page.textContent('.content')).includes('4.0 / 5'), 'reports page with rating average');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#rpCsv')]);
  const csv = require('fs').readFileSync(await dl.path(), 'utf8');
  ok(csv.charCodeAt(0) === 0xFEFF && csv.includes(ref2) && !csv.includes('شكوى فيها صور'), 'csv has BOM, refs, and no request text');
  await page.screenshot({ path: path.resolve(__dirname, 'shot-reports.png'), fullPage: true });
  await page.click('#logout');

  ok(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  console.log(passes + ' passed, ' + fails + ' failed');
  await browser.close(); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
