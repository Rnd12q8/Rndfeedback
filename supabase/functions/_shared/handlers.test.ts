import test from 'node:test';
import assert from 'node:assert/strict';
import { handleSubmit, handleTrack, handleReveal, handleUsers, handleDispatch, handleAttach, handleFileUrl, sniffImage, type Rpc, type Profile } from './handlers.ts';
import { generateKey, sha256, toPgBytea, decryptJson, fromPgBytea, normalizeCode } from './crypto.ts';

const O = 'https://app.example';
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('https://x/f', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const J = async (r: Response) => r.json() as Promise<Record<string, any>>;

// ---------------- الإرسال ----------------
const okBody = { type: 'complaint', category: 'بيئة العمل', scope: 'general', body: 'نص الشكوى', who: 'employee', anonymous: true };
function rpcRecorder(result: { data?: unknown; error?: { code?: string; message: string } | null } = {}) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const rpc: Rpc = async (fn, args) => { calls.push({ fn, args }); return { data: result.data ?? [{ id: 'i', ref: 'RND-0007' }], error: result.error ?? null }; };
  return { rpc, calls };
}

test('إرسال مجهول: يُحفظ بلا هوية ويعاد رمز تتبّع يطابق التجزئة المحفوظة', async () => {
  const { rpc, calls } = rpcRecorder(); const key = generateKey();
  const res = await handleSubmit(post(okBody), { rpc, identityKey: key, origin: O });
  const j = await J(res); assert.equal(res.status, 200); assert.equal(j.ref, 'RND-0007');
  assert.equal(calls[0].fn, 'submit_request'); assert.equal(calls[0].args.p_cipher, null);
  assert.equal(calls[0].args.p_hash, toPgBytea(await sha256(normalizeCode(j.code)!)), 'المحفوظ هو تجزئة الرمز لا الرمز');
  assert.ok(!JSON.stringify(calls[0].args).includes(j.code), 'الرمز نفسه لا يصل لقاعدة البيانات');
});
test('إرسال خارجي مدني: الهوية مشفّرة، لا يظهر الاسم ولا الرقم المدني في أي مكان، ويمكن فكّها بالمفتاح', async () => {
  const { rpc, calls } = rpcRecorder(); const key = generateKey();
  const body = { ...okBody, who: 'civilian', anonymous: true, identity: { name: 'خالد محمد ناصر', civil_id: '123456789012', work: 'جهة', phone: '99998888' } };
  const res = await handleSubmit(post(body), { rpc, identityKey: key, origin: O }); assert.equal(res.status, 200);
  const a = calls[0].args; const dump = JSON.stringify(a);
  assert.ok(!dump.includes('خالد') && !dump.includes('123456789012') && !dump.includes('99998888'), 'لا بيانات تعريفية خارج الحقل المشفّر');
  assert.equal(a.p_hint, '1●●●●●●●●●12');
  const id = await decryptJson<Record<string, string>>(fromPgBytea(a.p_cipher as string), key, a.p_hash as string);
  assert.equal(id.civil_id, '123456789012');
});
test('إرسال: أخطاء التحقق 422، ولا استدعاء لقاعدة البيانات', async () => {
  const { rpc, calls } = rpcRecorder();
  const res = await handleSubmit(post({ ...okBody, who: 'military' , anonymous: false }), { rpc, identityKey: generateKey(), origin: O });
  assert.equal(res.status, 422); assert.ok((await J(res)).errors.military_no); assert.equal(calls.length, 0);
});
test('إرسال: فخ البوتات يرجع "نجاح" وهمي دون حفظ', async () => {
  const { rpc, calls } = rpcRecorder();
  const res = await handleSubmit(post({ ...okBody, website: 'x' }), { rpc, identityKey: generateKey(), origin: O });
  assert.equal(res.status, 200); assert.equal(calls.length, 0);
});
test('إرسال: خطأ قاعدة البيانات لا يسرّب تفاصيل ولا نص الطلب', async () => {
  const { rpc } = rpcRecorder({ error: { code: '23503', message: 'insert ... نص الشكوى ... violates fk' } });
  const res = await handleSubmit(post(okBody), { rpc, identityKey: generateKey(), origin: O });
  const t = JSON.stringify(await J(res)); assert.equal(res.status, 500); assert.ok(!t.includes('نص الشكوى') && !t.includes('violates'));
});
test('إرسال: JSON تالف/ضخم/طريقة خاطئة/CORS', async () => {
  const { rpc } = rpcRecorder(); const d = { rpc, identityKey: generateKey(), origin: O };
  assert.equal((await handleSubmit(post('{bad'), d)).status, 400);
  assert.equal((await handleSubmit(post({ ...okBody, body: 'x'.repeat(40000) }), d)).status, 400);
  assert.equal((await handleSubmit(new Request('https://x', { method: 'GET' }), d)).status, 405);
  const pf = await handleSubmit(new Request('https://x', { method: 'OPTIONS' }), d);
  assert.equal(pf.status, 204); assert.equal(pf.headers.get('access-control-allow-origin'), O);
});
test('إرسال: التنبيه الفوري يُستدعى، وفشله لا يفشل الإرسال', async () => {
  const { rpc } = rpcRecorder(); let n = 0;
  const res = await handleSubmit(post(okBody), { rpc, identityKey: generateKey(), origin: O, after: () => { n++; throw new Error('x'); } });
  assert.equal(res.status, 200); assert.equal(n, 1);
});

// ---------------- التتبّع ----------------
test('تتبّع: رمز مشوّه يرجع 404 دون لمس قاعدة البيانات', async () => {
  const { rpc, calls } = rpcRecorder();
  assert.equal((await handleTrack(post({ code: 'RND-123' }), { rpc, origin: O })).status, 404); assert.equal(calls.length, 0);
});
test('تتبّع: يقبل الرمز بأي حالة أحرف وفواصل، ويرسل التجزئة فقط', async () => {
  const { rpc, calls } = rpcRecorder({ data: { ref: 'RND-1', status: 'received' } });
  const code = 'RND-ABCD-EFGH-JKMN-PQRS';
  const res = await handleTrack(post({ code: code.toLowerCase().replaceAll('-', ' ') }), { rpc, origin: O });
  assert.equal(res.status, 200); assert.equal(calls[0].args.p_hash, toPgBytea(await sha256(normalizeCode(code)!)));
  assert.ok(!JSON.stringify(calls[0].args).includes('ABCD'));
});
test('تتبّع: غير موجود 404، الحد 429، الرد 200/409/422', async () => {
  const code = 'RND-ABCD-EFGH-JKMN-PQRS';
  assert.equal((await handleTrack(post({ code }), { rpc: async () => ({ data: null, error: null }), origin: O })).status, 404);
  assert.equal((await handleTrack(post({ code }), { rpc: async () => ({ data: null, error: { code: '54000', message: 'x' } }), origin: O })).status, 429);
  assert.equal((await handleTrack(post({ code, message: 'م' }), { rpc: async () => ({ data: true, error: null }), origin: O })).status, 200);
  assert.equal((await handleTrack(post({ code, message: 'م' }), { rpc: async () => ({ data: null, error: { code: '55000', message: 'x' } }), origin: O })).status, 409);
  assert.equal((await handleTrack(post({ code, message: ' ' }), { rpc: async () => ({ data: null, error: { code: '22023', message: 'x' } }), origin: O })).status, 422);
});

// ---------------- كشف الهوية ----------------
const RID = '11111111-1111-4111-8111-111111111111';
async function revealEnv(over: Partial<{ profile: Partial<Profile> | null; setting: unknown; sensitive: boolean; disclosed: boolean; auditOk: boolean; user: boolean }> = {}) {
  const key = generateKey(); const hash = '\\xaabb';
  const cipher = toPgBytea(await (await import('./crypto.ts')).encryptJson({ name: 'خالد محمد ناصر', civil_id: '123456789012' }, key, hash));
  const audits: any[] = [];
  const deps = {
    origin: O, identityKey: key,
    getUser: async () => (over.user === false ? null : { id: 'u1' }),
    getProfile: async () => (over.profile === null ? null : { user_id: 'u1', full_name: 'المدير', role: 'system_admin', dept_id: null, can_reveal: true, active: true, ...over.profile } as Profile),
    getSetting: async () => (over.setting === undefined ? true : over.setting),
    getRequest: async () => ({ id: RID, is_sensitive: over.sensitive ?? false, identity_disclosed: over.disclosed ?? true, track_hash: hash }),
    getIdentity: async () => ({ ciphertext: cipher }),
    audit: async (e: any) => { audits.push(e); return over.auditOk ?? true; },
  };
  return { deps, audits, key };
}
const rv = (b: unknown) => post(b, { authorization: 'Bearer t' });
const reason = 'مراجعة شكوى تتطلب التواصل مع مقدّمها';

test('كشف: بدون تسجيل دخول 401', async () => {
  const { deps } = await revealEnv({ user: false }); assert.equal((await handleReveal(rv({ request_id: RID, reason }), deps)).status, 401);
});
test('كشف: من لا يملك الصلاحية 403 ويُسجَّل الرفض', async () => {
  const { deps, audits } = await revealEnv({ profile: { can_reveal: false } });
  const res = await handleReveal(rv({ request_id: RID, reason }), deps);
  assert.equal(res.status, 403); assert.equal(audits[0].action, 'reveal_denied');
});
test('كشف: الميزة مجمّدة تمنع الجميع', async () => {
  const { deps, audits } = await revealEnv({ setting: false });
  const res = await handleReveal(rv({ request_id: RID, reason }), deps);
  assert.equal(res.status, 403); assert.equal((await J(res)).error, 'feature_frozen'); assert.equal(audits[0].details.why, 'feature_frozen');
});
test('كشف: السبب المكتوب إلزامي (10 أحرف على الأقل)', async () => {
  const { deps, audits } = await revealEnv(); const res = await handleReveal(rv({ request_id: RID, reason: 'قصير' }), deps);
  assert.equal(res.status, 422); assert.equal(audits.length, 0);
});
test('كشف: المدير يكشف الحساس بنفس الضوابط', async () => {
  const { deps } = await revealEnv({ sensitive: true }); assert.equal((await handleReveal(rv({ request_id: RID, reason }), deps)).status, 200);
  const e2 = await revealEnv({ sensitive: true, profile: { role: 'sensitive_handler' } });
  assert.equal((await handleReveal(rv({ request_id: RID, reason }), e2.deps)).status, 200, 'مسؤول المسار الحساس يستطيع');
});
test('كشف: ممثل الإدارة لا يكشف أبداً', async () => {
  const { deps } = await revealEnv({ profile: { role: 'dept_rep', dept_id: 3 } }); assert.equal((await handleReveal(rv({ request_id: RID, reason }), deps)).status, 403);
});
test('كشف: النجاح يسجّل السبب في التدقيق ويعيد الهوية', async () => {
  const { deps, audits } = await revealEnv(); const res = await handleReveal(rv({ request_id: RID, reason }), deps);
  const j = await J(res); assert.equal(res.status, 200); assert.equal(j.identity.civil_id, '123456789012');
  assert.equal(audits[0].action, 'reveal_identity'); assert.equal(audits[0].details.reason, reason); assert.equal(audits[0].actor_name, 'المدير');
});
test('كشف: لو فشل التسجيل في التدقيق لا تُكشف الهوية', async () => {
  const { deps } = await revealEnv({ auditOk: false }); const res = await handleReveal(rv({ request_id: RID, reason }), deps);
  assert.equal(res.status, 500); assert.ok(!JSON.stringify(await J(res)).includes('خالد'));
});
test('كشف: طلب بلا هوية 404، ومعرّف غير صالح 400، وحساب موقوف 403', async () => {
  assert.equal((await handleReveal(rv({ request_id: RID, reason }), (await revealEnv({ disclosed: false })).deps)).status, 404);
  assert.equal((await handleReveal(rv({ request_id: 'x', reason }), (await revealEnv()).deps)).status, 400);
  assert.equal((await handleReveal(rv({ request_id: RID, reason }), (await revealEnv({ profile: { active: false } })).deps)).status, 403);
});

// ---------------- المستخدمون ----------------
function usersEnv(admins = 2, me: Partial<Profile> = {}) {
  const log: string[] = []; const inserted: any[] = []; const updated: any[] = [];
  const all = [
    { user_id: 'a1', full_name: 'أ', role: 'system_admin', dept_id: null, can_reveal: true, active: true, email: 'a@x' },
    { user_id: 'a2', full_name: 'ب', role: 'system_admin', dept_id: null, can_reveal: false, active: true, email: 'b@x' },
  ] as any[];
  const deps = {
    origin: O, getUser: async () => ({ id: 'a1' }),
    getProfile: async () => ({ ...all[0], ...me } as Profile), listProfiles: async () => all,
    invite: async (email: string) => { log.push('invite:' + email); return { id: 'new-1' }; },
    insertProfile: async (p: any) => { inserted.push(p); return true; }, updateProfile: async (u: string, patch: any) => { updated.push({ u, patch }); return true; },
    countActiveAdmins: async () => admins, audit: async (e: any) => { log.push(e.action); return true; },
  };
  return { deps, log, inserted, updated };
}
const us = (b: unknown) => post(b, { authorization: 'Bearer t' });
test('مستخدمون: غير المدير ممنوع', async () => {
  const { deps } = usersEnv(2, { role: 'dept_rep', dept_id: 3 }); assert.equal((await handleUsers(us({ action: 'list' }), deps)).status, 403);
});
test('مستخدمون: دعوة ممثل إدارة تتطلب إدارة، والمدير لا يتطلبها، والأدوار الأخرى مرفوضة الآن', async () => {
  const e = usersEnv();
  assert.equal((await handleUsers(us({ action: 'invite', email: 'labs@x.gov', full_name: 'إدارة المختبرات', role: 'dept_rep' }), e.deps)).status, 422);
  assert.equal((await handleUsers(us({ action: 'invite', email: 'labs@x.gov', full_name: 'إدارة المختبرات', role: 'dept_rep', dept_id: 3 }), e.deps)).status, 200);
  assert.equal(e.inserted[0].dept_id, 3); assert.equal(e.inserted[0].can_reveal, false);
  assert.equal((await handleUsers(us({ action: 'invite', email: 'c@x.gov', full_name: 'مدير ثالث', role: 'system_admin' }), e.deps)).status, 200);
  assert.equal((await handleUsers(us({ action: 'invite', email: 'c@x.gov', full_name: 'مسؤول', role: 'sensitive_handler' }), e.deps)).status, 422);
  assert.equal((await handleUsers(us({ action: 'invite', email: 'bad', full_name: 'اسم', role: 'system_admin' }), e.deps)).status, 422);
  assert.ok(e.log.includes('user_invited'), 'الدعوة مسجّلة في التدقيق');
});
test('مستخدمون: لا يُوقَف آخر مدير فعّال، ويُوقَف إن كان هناك غيره', async () => {
  const one = usersEnv(1); assert.equal((await handleUsers(us({ action: 'update', user_id: '00000000-0000-4000-8000-0000000000a1', active: false }), { ...one.deps, listProfiles: async () => [{ user_id: '00000000-0000-4000-8000-0000000000a1', role: 'system_admin', active: true } as any] })).status, 409);
  const two = usersEnv(2); const t = '00000000-0000-4000-8000-0000000000a2';
  assert.equal((await handleUsers(us({ action: 'update', user_id: t, active: false }), { ...two.deps, listProfiles: async () => [{ user_id: t, role: 'system_admin', active: true } as any] })).status, 200);
  assert.deepEqual(two.updated[0].patch, { active: false });
});
test('مستخدمون: منح صلاحية كشف الهوية لشخص محدد يُسجَّل', async () => {
  const e = usersEnv(); const t = '00000000-0000-4000-8000-0000000000a2';
  const res = await handleUsers(us({ action: 'update', user_id: t, can_reveal: true }), { ...e.deps, listProfiles: async () => [{ user_id: t, role: 'system_admin', active: true } as any] });
  assert.equal(res.status, 200); assert.ok(e.log.includes('user_updated'));
});

// ---------------- الإرسال للقنوات ----------------
function dispatchEnv(rows: any[]) {
  const sent: string[] = [], fin: any[] = [];
  return { sent, fin, deps: { secret: 's3cret', origin: O, appUrl: 'https://app.example', claim: async () => rows, finish: async (id: number, e: string | null) => { fin.push([id, e]); },
    telegram: async (t: string) => { sent.push('tg:' + t); }, email: async (to: string, s: string, h: string) => { sent.push('mail:' + to + ':' + h); } } };
}
test('تفريغ الصادر: السر الخاطئ مرفوض ولا يُسحب شي', async () => {
  let claimed = false; const e = dispatchEnv([]); e.deps.claim = async () => { claimed = true; return []; };
  assert.equal((await handleDispatch(post({}, { 'x-dispatch-secret': 'bad' }), e.deps)).status, 401);
  assert.equal((await handleDispatch(post({}), e.deps)).status, 401); assert.equal(claimed, false);
});
test('تفريغ الصادر: يرسل تيليجرام وإيميل، يعلّم النجاح، ويسجّل الفشل، ويهرب HTML', async () => {
  const e = dispatchEnv([
    { id: 1, channel: 'telegram', to_email: null, subject: 'شكوى جديدة', body: 'التصنيف: إداري', urgent: true },
    { id: 2, channel: 'email', to_email: 'a@x.gov', subject: 'عنوان <b>', body: 'نص "خاص"', urgent: false },
    { id: 3, channel: 'email', to_email: null, subject: 's', body: 'b', urgent: false },
  ]);
  const j = await J(await handleDispatch(post({}, { 'x-dispatch-secret': 's3cret' }), e.deps));
  assert.deepEqual([j.sent, j.failed], [2, 1]);
  assert.ok(e.sent[0].startsWith('tg:🚨')); assert.ok(e.sent[1].includes('&lt;b&gt;') && e.sent[1].includes('&quot;'));
  assert.deepEqual(e.fin.map((x: any) => [x[0], x[1] === null]), [[1, true], [2, true], [3, false]]);
});

// ---------------- التقييم ----------------
test('تقييم: يرسل التجزئة والتقييم فقط، ويُحوَّل خطأ القاعدة إلى رموز واضحة', async () => {
  const mk = (error?: { code: string; message: string }) => rpcRecorder({ data: true, error: error ?? null });
  const code = 'RND-ABCD-EFGH-JKMN-PQRS';
  const ok = mk(); let res = await handleTrack(post({ code, rating: 5, comment: 'شكراً' }), { rpc: ok.rpc, origin: O });
  assert.equal(res.status, 200); assert.equal(ok.calls[0].fn, 'track_rate');
  assert.equal(ok.calls[0].args.p_hash, toPgBytea(await sha256(normalizeCode(code)!))); assert.ok(!JSON.stringify(ok.calls[0].args).includes(code));
  for (const [c, st, e] of [['55000', 409, 'not_resolved'], ['23505', 409, 'already_rated'], ['54000', 429, 'rate_limited'], ['22023', 422, 'bad_rating']] as const) {
    res = await handleTrack(post({ code, rating: 4 }), { rpc: mk({ code: c, message: 'x' }).rpc, origin: O });
    assert.equal(res.status, st); assert.equal((await J(res)).error, e);
  }
  const none = mk(); for (const r of [0, 6, 2.5, 'x']) { res = await handleTrack(post({ code, rating: r }), { rpc: none.rpc, origin: O }); assert.equal(res.status, 422); }
  assert.equal(none.calls.length, 0, 'تقييم غير صالح لا يصل لقاعدة البيانات');
  const long = mk(); await handleTrack(post({ code, rating: 3, comment: 'ا'.repeat(900) }), { rpc: long.rpc, origin: O });
  assert.equal((long.calls[0].args.p_comment as string).length, 500, 'التعليق يُقصّ عند 500');
});

// ---------------- المرفقات ----------------
const b64 = (u: Uint8Array) => { let s = ''; for (const c of u) s += String.fromCharCode(c); return btoa(s); };
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50, 7]);
const PDF = new TextEncoder().encode('%PDF-1.7 hello');
function attachDeps(target: { id: string; closed: boolean; n: number } | null = { id: 'req-1', closed: false, n: 0 }, registerError: { code: string; message: string } | null = null) {
  const puts: { path: string; mime: string; len: number }[] = []; const removed: string[] = []; const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const rpc: Rpc = async (fn, args) => { calls.push({ fn, args }); return fn === 'attach_target' ? { data: target ? [target] : [], error: null } : { data: 'fid', error: registerError }; };
  return { puts, removed, calls, deps: { rpc, origin: O, newId: () => 'uuid-1', put: async (path: string, b: Uint8Array, mime: string) => { puts.push({ path, mime, len: b.length }); return true; }, remove: async (p: string) => { removed.push(p); } } };
}
const CODE = 'RND-ABCD-EFGH-JKMN-PQRS';

test('مرفقات: بصمة الملف تحدد النوع (jpg/png/webp) ويرفض غيرها', () => {
  assert.equal(sniffImage(JPG), 'image/jpeg'); assert.equal(sniffImage(PNG), 'image/png'); assert.equal(sniffImage(WEBP), 'image/webp');
  assert.equal(sniffImage(PDF), null); assert.equal(sniffImage(new Uint8Array([1, 2, 3])), null);
});
test('مرفقات: صورة صحيحة تُحفظ تحت مجلد الطلب باسم عشوائي وبنوعها الحقيقي', async () => {
  for (const [img, ext, mime] of [[JPG, 'jpg', 'image/jpeg'], [PNG, 'png', 'image/png'], [WEBP, 'webp', 'image/webp']] as const) {
    const t = attachDeps(); const res = await handleAttach(post({ code: CODE, data: b64(img), mime }), t.deps);
    assert.equal(res.status, 200); assert.deepEqual(t.puts[0], { path: `req-1/uuid-1.${ext}`, mime, len: img.length });
    assert.equal(t.calls[1].fn, 'attach_register'); assert.equal(t.calls[1].args.p_path, `req-1/uuid-1.${ext}`);
    assert.ok(!JSON.stringify(t.calls).includes(CODE), 'الرمز نفسه لا يصل للقاعدة');
  }
});
test('مرفقات: PDF أو نوع مزوّر أو base64 تالف مرفوض قبل أي لمس للتخزين', async () => {
  for (const body of [{ code: CODE, data: b64(PDF) }, { code: CODE, data: b64(PDF), mime: 'image/jpeg' }, { code: CODE, data: b64(JPG), mime: 'image/png' }, { code: CODE, data: '***not base64***' }, { code: CODE, data: '' }]) {
    const t = attachDeps(); const res = await handleAttach(post(body), t.deps);
    assert.ok([422].includes(res.status), 'status ' + res.status); assert.equal(t.puts.length, 0); assert.equal(t.calls.length, 0);
  }
});
test('مرفقات: حجم أكبر من 3MB، رمز خاطئ، طلب مغلق، 5 مرفقات', async () => {
  const big = new Uint8Array(3_000_001); big.set(JPG);
  let t = attachDeps(); assert.equal((await handleAttach(post({ code: CODE, data: b64(big) }), t.deps)).status, 413); assert.equal(t.calls.length, 0);
  t = attachDeps(null); assert.equal((await handleAttach(post({ code: CODE, data: b64(JPG) }), t.deps)).status, 404); assert.equal(t.puts.length, 0);
  t = attachDeps({ id: 'r', closed: true, n: 0 }); assert.equal((await handleAttach(post({ code: CODE, data: b64(JPG) }), t.deps)).status, 409); assert.equal(t.puts.length, 0);
  t = attachDeps({ id: 'r', closed: false, n: 5 }); assert.equal((await handleAttach(post({ code: CODE, data: b64(JPG) }), t.deps)).status, 409); assert.equal(t.puts.length, 0);
  t = attachDeps(); assert.equal((await handleAttach(post({ code: 'zzz', data: b64(JPG) }), t.deps)).status, 404); assert.equal(t.calls.length, 0);
});
test('مرفقات: لو فشل التسجيل في القاعدة يُحذف الملف المرفوع (لا ملفات يتيمة)', async () => {
  const t = attachDeps({ id: 'req-1', closed: false, n: 0 }, { code: '54000', message: 'x' });
  const res = await handleAttach(post({ code: CODE, data: b64(JPG) }), t.deps);
  assert.equal(res.status, 409); assert.deepEqual(t.removed, ['req-1/uuid-1.jpg']);
});

// ---------------- رابط الملف المؤقت ----------------
function fileDeps(over: Partial<Parameters<typeof handleFileUrl>[1]> = {}) {
  const log: string[] = []; const audits: unknown[] = [];
  const prof: Profile = { user_id: 'u1', full_name: 'مدير', role: 'system_admin', dept_id: null, can_reveal: false, active: true };
  return { log, audits, deps: {
    origin: O, getUser: async (j: string) => (j === 'good' ? { id: 'u1' } : null), getProfile: async () => prof,
    visible: async () => ({ request_id: 'req-1', mime: 'image/jpeg' }), path: async () => 'req-1/a.jpg',
    sign: async (p: string, s: number) => { log.push(`sign:${p}:${s}`); return 'https://signed/x'; },
    audit: async (e: unknown) => { audits.push(e); return true; }, ...over } };
}
const FID = '11111111-1111-4111-8111-111111111111';
test('رابط الملف: بدون دخول 401، وملف غير مرئي بالـRLS 404 دون توقيع', async () => {
  let f = fileDeps(); assert.equal((await handleFileUrl(post({ file_id: FID }), f.deps)).status, 401);
  f = fileDeps({ visible: async () => null }); assert.equal((await handleFileUrl(post({ file_id: FID }, { authorization: 'Bearer good' }), f.deps)).status, 404); assert.equal(f.log.length, 0);
  f = fileDeps(); assert.equal((await handleFileUrl(post({ file_id: 'bad' }, { authorization: 'Bearer good' }), f.deps)).status, 400);
  f = fileDeps({ getProfile: async () => ({ user_id: 'u1', full_name: 'x', role: 'system_admin', dept_id: null, can_reveal: false, active: false }) });
  assert.equal((await handleFileUrl(post({ file_id: FID }, { authorization: 'Bearer good' }), f.deps)).status, 403);
});
test('رابط الملف: النجاح يسجّل العرض في التدقيق ويوقّع لمدة 60 ثانية، وفشل التسجيل يمنع الرابط', async () => {
  let f = fileDeps(); const res = await handleFileUrl(post({ file_id: FID }, { authorization: 'Bearer good' }), f.deps);
  assert.equal(res.status, 200); const j = await J(res); assert.equal(j.url, 'https://signed/x'); assert.equal(j.mime, 'image/jpeg');
  assert.deepEqual(f.log, ['sign:req-1/a.jpg:60']); assert.equal((f.audits[0] as { action: string }).action, 'file_viewed');
  f = fileDeps({ audit: async () => false }); const r2 = await handleFileUrl(post({ file_id: FID }, { authorization: 'Bearer good' }), f.deps);
  assert.equal(r2.status, 500); assert.equal(f.log.length, 0, 'لا رابط بلا تسجيل');
});
