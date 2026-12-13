import test from 'node:test';
import assert from 'node:assert/strict';
import { validate } from './validate.ts';
import { newTrackingCode, normalizeCode, sha256, toPgBytea, fromPgBytea, generateKey, encryptJson, decryptJson, maskId } from './crypto.ts';

const base = { type: 'complaint', category: 'بيئة العمل', scope: 'general', body: 'نص', who: 'employee', anonymous: true };
const bad = (i: object) => { const r = validate({ ...base, ...i } as never); assert.equal(r.ok, false); return (r as { errors: Record<string, string> }).errors; };
const good = (i: object) => { const r = validate({ ...base, ...i } as never); assert.equal(r.ok, true, JSON.stringify(r)); return (r as { value: import('./validate.ts').Clean }).value; };

test('موظف مجهول: لا هوية ولا حقول مطلوبة', () => {
  const v = good({});
  assert.equal(v.identity_disclosed, false); assert.equal(v.identity, null);
});
test('موظف مجهول: أي بيانات هوية مرسلة تُهمَل ولا تُحفظ', () => {
  const v = good({ identity: { name: 'أحمد علي سالم', email: 'a@b.gov' } });
  assert.equal(v.identity, null);
});
test('اقتراح بكشف الهوية: الاسم الثلاثي والإدارة والإيميل مطلوبة', () => {
  const e = bad({ type: 'suggestion', anonymous: false });
  assert.ok(e.name && e.dept_id && e.email);
  const v = good({ type: 'suggestion', anonymous: false, identity: { name: 'أحمد علي سالم', dept_id: 10, email: 'a@b.gov' } });
  assert.equal(v.identity?.dept_id, 10);
});
test('اقتراح: الاسم باسمين فقط مرفوض', () => {
  assert.ok(bad({ type: 'suggestion', anonymous: false, identity: { name: 'أحمد علي', dept_id: 3, email: 'a@b.gov' } }).name);
});
test('شكوى بكشف الهوية: كل الحقول اختيارية', () => {
  const v = good({ anonymous: false });
  assert.equal(v.identity_disclosed, true); assert.equal(v.identity, null);
  assert.ok(bad({ anonymous: false, identity: { email: 'خطأ' } }).email, 'لكن إن أُدخل البريد يُتحقق منه');
  assert.ok(bad({ anonymous: false, identity: { name: 'اسم قصير' } }).name);
});
test('عسكري: الاسم الثلاثي والرقم العسكري وجهة العمل وأحد وسيلتي التواصل', () => {
  const e = bad({ who: 'military', anonymous: false });
  assert.ok(e.name && e.military_no && e.work && e.contact);
  const id = { name: 'خالد محمد ناصر', military_no: '12345', work: 'وزارة', phone: '99998888' };
  assert.equal(good({ who: 'military', anonymous: false, identity: id }).identity?.military_no, '12345');
  assert.equal(good({ who: 'military', identity: { ...id, phone: undefined, email: 'k@x.com' } }).identity_disclosed, true);
});
test('الخارجي لا يستطيع الإخفاء حتى لو أرسل anonymous=true', () => {
  const e = bad({ who: 'civilian', anonymous: true });
  assert.ok(e.name, 'الهوية تبقى إلزامية');
});
test('مدني: الرقم المدني 12 رقماً بالضبط', () => {
  const id = { name: 'خالد محمد ناصر', work: 'جهة', email: 'k@x.com' };
  assert.ok(bad({ who: 'civilian', identity: { ...id, civil_id: '12345678901' } }).civil_id);
  assert.ok(bad({ who: 'civilian', identity: { ...id, civil_id: '1234567890123' } }).civil_id);
  assert.ok(bad({ who: 'civilian', identity: { ...id, civil_id: '12345678901a' } }).civil_id);
  assert.equal(good({ who: 'civilian', identity: { ...id, civil_id: '123456789012' } }).identity?.civil_id, '123456789012');
});
test('عدة إدارات: تُقبل وتُزال المكررات، وغير الصحيحة تُرفض', () => {
  assert.deepEqual(good({ scope: 'depts', dept_ids: [3, 8, 3] }).dept_ids, [3, 8]);
  assert.ok(bad({ scope: 'depts', dept_ids: [] }).dept_ids);
  assert.ok(bad({ scope: 'depts', dept_ids: [12] }).dept_ids);
  assert.ok(bad({ scope: 'depts', dept_ids: ['x'] }).dept_ids);
  assert.deepEqual(good({ scope: 'general', dept_ids: [3] }).dept_ids, [], 'عام يتجاهل الإدارات');
});
test('التصنيف الحساس يُعلَّم تلقائياً، والتصنيف المجهول يُرفض', () => {
  assert.equal(good({ category: 'أخرى' }).is_sensitive, false);   // «أخرى» تصنيف عادي وليس حساساً
  assert.equal(good({ category: 'سلوك أو مخالفة' }).is_sensitive, true);
  assert.equal(good({}).is_sensitive, false);
  assert.ok(bad({ category: 'غير موجود' }).category);
});
test('نص فارغ أو أطول من 2000 مرفوض', () => {
  assert.ok(bad({ body: '   ' }).body); assert.ok(bad({ body: 'x'.repeat(2001) }).body);
  good({ body: 'x'.repeat(2000) });
});
test('فخ البوتات', () => {
  const r = validate({ ...base, website: 'http://spam' } as never); assert.equal(r.ok, false); assert.equal((r as { spam?: boolean }).spam, true);
});

test('رمز التتبّع: الصيغة والطول والتفرّد والتطبيع', () => {
  const c = newTrackingCode();
  assert.match(c, /^RND(-[2-9A-HJKMNP-Z]{4}){4}$/);
  assert.equal(new Set(Array.from({ length: 2000 }, newTrackingCode)).size, 2000);
  assert.equal(normalizeCode(c.toLowerCase().replaceAll('-', ' ')), normalizeCode(c));
  assert.equal(normalizeCode('RND-1234'), null); assert.equal(normalizeCode('RND-0000-0000-0000-0000'), null);
});
test('bytea: تحويل ذهاباً وإياباً، والتجزئة ثابتة', async () => {
  const h = await sha256('abc'); assert.equal(h.length, 32);
  assert.deepEqual(fromPgBytea(toPgBytea(h)), h);
  assert.deepEqual(await sha256('abc'), h); assert.notDeepEqual(await sha256('abd'), h);
});
test('التشفير: يعمل ذهاباً وإياباً، ويفشل بمفتاح خاطئ أو طلب آخر أو بيانات معدّلة', async () => {
  const k = generateKey(), k2 = generateKey(), data = { name: 'خالد محمد ناصر', civil_id: '123456789012' };
  const blob = await encryptJson(data, k, 'req-1');
  assert.deepEqual(await decryptJson(blob, k, 'req-1'), data);
  await assert.rejects(decryptJson(blob, k2, 'req-1'), 'مفتاح خاطئ');
  await assert.rejects(decryptJson(blob, k, 'req-2'), 'نُقلت لطلب آخر');
  const tampered = blob.slice(); tampered[20] ^= 1;
  await assert.rejects(decryptJson(tampered, k, 'req-1'), 'عُدّلت');
  assert.notEqual(Buffer.from(blob).includes(Buffer.from('خالد')), true, 'لا يظهر الاسم في النص المشفّر');
  assert.notDeepEqual(await encryptJson(data, k, 'req-1'), blob, 'كل تشفير له iv جديد');
});
test('القناع', () => { assert.equal(maskId('123456789012'), '1●●●●●●●●●12'); assert.equal(maskId('123'), '●●●'); });
