// معالجات الوظائف الخلفية. صافية ومحقونة بالاعتماديات، فتُختبر بدون Supabase.
// الربط الفعلي في index.ts لكل وظيفة.
import { validate } from './validate.ts';
import { newTrackingCode, normalizeCode, sha256, toPgBytea, fromPgBytea, encryptJson, decryptJson, maskId } from './crypto.ts';

export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { code?: string; message: string } | null }>;

const MAX_BODY = 30_000;
export const corsHeaders = (origin: string) => ({
  'access-control-allow-origin': origin,
  'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info',
  'access-control-allow-methods': 'POST, OPTIONS',
  'vary': 'origin',
});
const J = (origin: string, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders(origin), 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

async function readJson(req: Request): Promise<{ ok: true; v: Record<string, unknown> } | { ok: false }> {
  const t = await req.text();
  if (t.length > MAX_BODY) return { ok: false };
  try { const v = JSON.parse(t); return v && typeof v === 'object' && !Array.isArray(v) ? { ok: true, v } : { ok: false }; } catch { return { ok: false }; }
}
const pre = (req: Request, origin: string) =>
  req.method === 'OPTIONS' ? new Response(null, { status: 204, headers: corsHeaders(origin) })
  : req.method !== 'POST' ? J(origin, 405, { error: 'method_not_allowed' }) : null;

// ======================= الإرسال =======================
export interface SubmitDeps { rpc: Rpc; identityKey: string; origin: string; after?: () => void }
export async function handleSubmit(req: Request, d: SubmitDeps): Promise<Response> {
  const p = pre(req, d.origin); if (p) return p;
  const b = await readJson(req); if (!b.ok) return J(d.origin, 400, { error: 'bad_request' });

  const r = validate(b.v as never);
  if (!r.ok) {
    // البوتات تظن أن الإرسال نجح (لا نكشف الفخ) دون حفظ شي
    if (r.spam) return J(d.origin, 200, { ok: true, code: newTrackingCode(), ref: 'RND-0000' });
    return J(d.origin, 422, { error: 'validation', errors: r.errors });
  }
  const v = r.value;
  const code = newTrackingCode();
  const hash = await sha256(normalizeCode(code)!);
  const hashHex = toPgBytea(hash);

  let cipher: string | null = null, hint: string | null = null;
  if (v.identity) {
    // aad = تجزئة الرمز: تربط الهوية بهذا الطلب فقط
    cipher = toPgBytea(await encryptJson(v.identity, d.identityKey, hashHex));
    const idNo = (v.identity.military_no ?? v.identity.civil_id) as string | undefined;
    hint = idNo ? maskId(idNo) : null;
  }
  const payload = { type: v.type, category: v.category, is_sensitive: v.is_sensitive, scope: v.scope, dept_ids: v.dept_ids, body: v.body, who: v.who, identity_disclosed: v.identity_disclosed };
  const { data, error } = await d.rpc('submit_request', { p: payload, p_hash: hashHex, p_cipher: cipher, p_hint: hint });
  if (error) return J(d.origin, 500, { error: 'server_error' });   // لا نعيد تفاصيل ولا نسجّل المحتوى
  const row = (Array.isArray(data) ? data[0] : data) as { ref: string } | null;
  try { d.after?.(); } catch { /* التنبيه الفوري اختياري؛ pg_cron يلتقطه */ }
  return J(d.origin, 200, { ok: true, code, ref: row?.ref });
}

// ======================= التتبّع والرد =======================
export interface TrackDeps { rpc: Rpc; origin: string }
export async function handleTrack(req: Request, d: TrackDeps): Promise<Response> {
  const p = pre(req, d.origin); if (p) return p;
  const b = await readJson(req); if (!b.ok) return J(d.origin, 400, { error: 'bad_request' });
  const code = normalizeCode(String(b.v.code ?? ''));
  if (!code) return J(d.origin, 404, { found: false });
  const hash = toPgBytea(await sha256(code));

  if (b.v.rating !== undefined) {
    const rating = Number(b.v.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return J(d.origin, 422, { error: 'bad_rating' });
    const comment = b.v.comment == null ? null : String(b.v.comment).slice(0, 500);
    const { data, error } = await d.rpc('track_rate', { p_hash: hash, p_rating: rating, p_comment: comment });
    if (error) {
      if (error.code === '54000') return J(d.origin, 429, { error: 'rate_limited' });
      if (error.code === '55000') return J(d.origin, 409, { error: 'not_resolved' });
      if (error.code === '23505') return J(d.origin, 409, { error: 'already_rated' });
      if (error.code === '22023') return J(d.origin, 422, { error: 'bad_rating' });
      return J(d.origin, 500, { error: 'server_error' });
    }
    return data ? J(d.origin, 200, { ok: true }) : J(d.origin, 404, { found: false });
  }
  if (b.v.message !== undefined) {
    const { data, error } = await d.rpc('track_reply', { p_hash: hash, p_body: String(b.v.message) });
    if (error) {
      if (error.code === '54000') return J(d.origin, 429, { error: 'rate_limited' });
      if (error.code === '55000') return J(d.origin, 409, { error: 'closed' });
      if (error.code === '22023') return J(d.origin, 422, { error: 'bad_message' });
      return J(d.origin, 500, { error: 'server_error' });
    }
    return data ? J(d.origin, 200, { ok: true }) : J(d.origin, 404, { found: false });
  }
  const { data, error } = await d.rpc('track_request', { p_hash: hash });
  if (error) return J(d.origin, error.code === '54000' ? 429 : 500, { error: error.code === '54000' ? 'rate_limited' : 'server_error' });
  return data ? J(d.origin, 200, { found: true, request: data }) : J(d.origin, 404, { found: false });
}

// ======================= كشف الهوية =======================
export interface Profile { user_id: string; full_name: string; role: 'system_admin' | 'dept_rep' | 'sensitive_handler'; dept_id: number | null; can_reveal: boolean; active: boolean }
export interface RevealDeps {
  origin: string; identityKey: string;
  getUser: (jwt: string) => Promise<{ id: string } | null>;
  getProfile: (uid: string) => Promise<Profile | null>;
  getSetting: (key: string) => Promise<unknown>;
  getRequest: (id: string) => Promise<{ id: string; is_sensitive: boolean; identity_disclosed: boolean; track_hash: string } | null>;
  getIdentity: (requestId: string) => Promise<{ ciphertext: string } | null>;
  audit: (e: { actor: string; actor_name: string; action: string; request_id: string; details?: unknown }) => Promise<boolean>;
}
const bearer = (req: Request) => (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function handleReveal(req: Request, d: RevealDeps): Promise<Response> {
  const p = pre(req, d.origin); if (p) return p;
  const user = await d.getUser(bearer(req)); if (!user) return J(d.origin, 401, { error: 'unauthenticated' });
  const b = await readJson(req); if (!b.ok) return J(d.origin, 400, { error: 'bad_request' });
  const rid = String(b.v.request_id ?? ''), reason = String(b.v.reason ?? '').trim();
  if (!UUID.test(rid)) return J(d.origin, 400, { error: 'bad_request' });

  const prof = await d.getProfile(user.id);
  if (!prof || !prof.active) return J(d.origin, 403, { error: 'forbidden' });
  const deny = async (why: string, status = 403) => {
    await d.audit({ actor: user.id, actor_name: prof.full_name, action: 'reveal_denied', request_id: rid, details: { why } });
    return J(d.origin, status, { error: why });
  };
  if (!prof.can_reveal) return deny('forbidden');
  if ((await d.getSetting('reveal_identity_enabled')) !== true) return deny('feature_frozen');       // الميزة مجمّدة
  if (reason.length < 10 || reason.length > 500) return J(d.origin, 422, { error: 'reason_required' }); // السبب المكتوب إلزامي

  const rq = await d.getRequest(rid);
  if (!rq) return J(d.origin, 404, { error: 'not_found' });
  // المدير يكشف (بالصلاحية والسبب والتدقيق) أي طلب؛ ومسؤول الحساس يكشف الحساس فقط
  const allowed = prof.role === 'system_admin' || (rq.is_sensitive && prof.role === 'sensitive_handler');
  if (!allowed) return deny('forbidden');
  if (!rq.identity_disclosed) return J(d.origin, 404, { error: 'no_identity' });
  const row = await d.getIdentity(rid); if (!row) return J(d.origin, 404, { error: 'no_identity' });

  // نسجّل أولاً؛ إن فشل التسجيل لا نكشف شيئاً
  const logged = await d.audit({ actor: user.id, actor_name: prof.full_name, action: 'reveal_identity', request_id: rid, details: { reason } });
  if (!logged) return J(d.origin, 500, { error: 'audit_failed' });
  try {
    const identity = await decryptJson(fromPgBytea(row.ciphertext), d.identityKey, rq.track_hash);
    return J(d.origin, 200, { ok: true, identity });
  } catch { return J(d.origin, 500, { error: 'decrypt_failed' }); }
}

// ======================= إدارة المستخدمين =======================
export interface UsersDeps {
  origin: string;
  getUser: (jwt: string) => Promise<{ id: string } | null>;
  getProfile: (uid: string) => Promise<Profile | null>;
  listProfiles: () => Promise<(Profile & { email: string | null })[]>;
  invite: (email: string) => Promise<{ id: string } | null>;
  insertProfile: (p: Omit<Profile, 'active'> & { active: boolean }) => Promise<boolean>;
  updateProfile: (uid: string, patch: Partial<Pick<Profile, 'active' | 'can_reveal' | 'full_name'>>) => Promise<boolean>;
  countActiveAdmins: () => Promise<number>;
  audit: (e: { actor: string; actor_name: string; action: string; details?: unknown }) => Promise<boolean>;
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export async function handleUsers(req: Request, d: UsersDeps): Promise<Response> {
  const p = pre(req, d.origin); if (p) return p;
  const user = await d.getUser(bearer(req)); if (!user) return J(d.origin, 401, { error: 'unauthenticated' });
  const me = await d.getProfile(user.id);
  if (!me || !me.active || me.role !== 'system_admin') return J(d.origin, 403, { error: 'forbidden' });
  const b = await readJson(req); if (!b.ok) return J(d.origin, 400, { error: 'bad_request' });
  const act = String(b.v.action ?? '');
  const log = (action: string, details: unknown) => d.audit({ actor: me.user_id, actor_name: me.full_name, action, details });

  if (act === 'list') return J(d.origin, 200, { users: await d.listProfiles(), admins: await d.countActiveAdmins() });

  if (act === 'invite') {
    const email = String(b.v.email ?? '').trim().toLowerCase(), name = String(b.v.full_name ?? '').trim();
    const role = String(b.v.role ?? ''), dept = b.v.dept_id == null ? null : Number(b.v.dept_id);
    if (!EMAIL.test(email) || name.length < 2 || name.length > 100) return J(d.origin, 422, { error: 'bad_input' });
    if (role !== 'system_admin' && role !== 'dept_rep') return J(d.origin, 422, { error: 'bad_role' });   // الأدوار الأخرى تُضاف لاحقاً
    if ((role === 'dept_rep') !== (dept !== null) || (dept !== null && !(Number.isInteger(dept) && dept >= 1 && dept <= 11))) return J(d.origin, 422, { error: 'dept_required' });
    const created = await d.invite(email); if (!created) return J(d.origin, 502, { error: 'invite_failed' });
    const ok = await d.insertProfile({ user_id: created.id, full_name: name, role: role as Profile['role'], dept_id: dept, can_reveal: false, active: true });
    if (!ok) return J(d.origin, 500, { error: 'server_error' });
    await log('user_invited', { email, role, dept });
    return J(d.origin, 200, { ok: true });
  }

  if (act === 'update') {
    const uid = String(b.v.user_id ?? ''); if (!UUID.test(uid)) return J(d.origin, 400, { error: 'bad_request' });
    const target = (await d.listProfiles()).find((x) => x.user_id === uid); if (!target) return J(d.origin, 404, { error: 'not_found' });
    const patch: Partial<Pick<Profile, 'active' | 'can_reveal' | 'full_name'>> = {};
    if (typeof b.v.active === 'boolean') patch.active = b.v.active;
    if (typeof b.v.can_reveal === 'boolean') patch.can_reveal = b.v.can_reveal;
    if (typeof b.v.full_name === 'string' && b.v.full_name.trim().length >= 2) patch.full_name = b.v.full_name.trim().slice(0, 100);
    if (!Object.keys(patch).length) return J(d.origin, 400, { error: 'nothing_to_update' });
    // لا نترك النظام بلا مدير: يجب أن يبقى مديران فعّالان قبل إيقاف أحدهما
    if (patch.active === false && target.role === 'system_admin' && target.active && (await d.countActiveAdmins()) <= 1)
      return J(d.origin, 409, { error: 'last_admin' });
    if (!(await d.updateProfile(uid, patch))) return J(d.origin, 500, { error: 'server_error' });
    await log('user_updated', { user_id: uid, patch });
    return J(d.origin, 200, { ok: true });
  }
  return J(d.origin, 400, { error: 'unknown_action' });
}

// ======================= تفريغ صندوق الصادر (تيليجرام + إيميل) =======================
export interface OutRow { id: number; channel: 'telegram' | 'email'; to_email: string | null; subject: string; body: string; urgent: boolean }
export interface DispatchDeps {
  secret: string; origin: string; appUrl: string;
  claim: (limit: number) => Promise<OutRow[]>;
  finish: (id: number, error: string | null) => Promise<void>;
  telegram: (text: string) => Promise<void>;
  email: (to: string, subject: string, html: string) => Promise<void>;
}
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0;
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
export async function handleDispatch(req: Request, d: DispatchDeps): Promise<Response> {
  const p = pre(req, d.origin); if (p) return p;
  if (!d.secret || !safeEqual(req.headers.get('x-dispatch-secret') ?? '', d.secret)) return J(d.origin, 401, { error: 'unauthorized' });
  const rows = await d.claim(20);
  let sent = 0, failed = 0;
  for (const r of rows) {
    try {
      if (r.channel === 'telegram') await d.telegram(`${r.urgent ? '🚨 ' : '🔔 '}${r.subject}\n${r.body}`);
      else if (r.to_email) await d.email(r.to_email, r.subject, `<div dir="rtl" style="font-family:Tahoma,sans-serif"><h3>${esc(r.subject)}</h3><p>${esc(r.body)}</p><p><a href="${esc(d.appUrl)}">فتح النظام</a></p></div>`);
      else throw new Error('no_recipient');
      await d.finish(r.id, null); sent++;
    } catch (e) { await d.finish(r.id, String((e as Error).message ?? e).slice(0, 200)); failed++; }
  }
  return J(d.origin, 200, { sent, failed });
}


// ======================= المرفقات (صور فقط) =======================
// الصورة تُعاد ترميزها في المتصفح لإزالة بيانات الموقع والجهاز؛ والخادم يتحقق من النوع الفعلي (بصمة الملف) لا من الاسم.
const IMG_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
export const MAX_IMAGE = 3_000_000;
export function sniffImage(b: Uint8Array): string | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 7 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length > 11 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}
const b64decode = (s: string): Uint8Array | null => {
  try { const bin = atob(s); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; } catch { return null; }
};
export interface AttachDeps {
  rpc: Rpc; origin: string; newId: () => string;
  put: (path: string, bytes: Uint8Array, mime: string) => Promise<boolean>;
  remove: (path: string) => Promise<void>;
}
export async function handleAttach(req: Request, d: AttachDeps): Promise<Response> {
  const p = pre(req, d.origin); if (p) return p;
  const text = await req.text();
  if (text.length > 4_400_000) return J(d.origin, 413, { error: 'too_large' });
  let v: Record<string, unknown>; try { v = JSON.parse(text); } catch { return J(d.origin, 400, { error: 'bad_request' }); }
  if (!v || typeof v !== 'object') return J(d.origin, 400, { error: 'bad_request' });
  const code = normalizeCode(String(v.code ?? '')); if (!code) return J(d.origin, 404, { found: false });
  const bytes = b64decode(String(v.data ?? '')); if (!bytes || !bytes.length) return J(d.origin, 422, { error: 'bad_file' });
  if (bytes.length > MAX_IMAGE) return J(d.origin, 413, { error: 'too_large' });
  const mime = sniffImage(bytes);
  if (!mime || (v.mime !== undefined && v.mime !== mime)) return J(d.origin, 422, { error: 'bad_type' });

  const hash = toPgBytea(await sha256(code));
  const t = await d.rpc('attach_target', { p_hash: hash });
  if (t.error) return J(d.origin, t.error.code === '54000' ? 429 : 500, { error: t.error.code === '54000' ? 'rate_limited' : 'server_error' });
  const row = (Array.isArray(t.data) ? t.data[0] : t.data) as { id: string; closed: boolean; n: number } | undefined;
  if (!row) return J(d.origin, 404, { found: false });
  if (row.closed) return J(d.origin, 409, { error: 'closed' });
  if (row.n >= 5) return J(d.origin, 409, { error: 'too_many' });

  const path = `${row.id}/${d.newId()}.${IMG_TYPES[mime]}`;
  if (!(await d.put(path, bytes, mime))) return J(d.origin, 500, { error: 'server_error' });
  const r = await d.rpc('attach_register', { p_request: row.id, p_path: path, p_mime: mime, p_size: bytes.length });
  if (r.error) { await d.remove(path); return J(d.origin, r.error.code === '54000' ? 409 : 500, { error: r.error.code === '54000' ? 'too_many' : 'server_error' }); }
  return J(d.origin, 200, { ok: true });
}

// رابط مؤقت (60 ثانية) لعرض مرفق: لا يُنشأ إلا إذا رأى المستخدم الملف فعلاً عبر RLS
export interface FileUrlDeps {
  origin: string;
  getUser: (jwt: string) => Promise<{ id: string } | null>;
  getProfile: (uid: string) => Promise<Profile | null>;
  visible: (jwt: string, fileId: string) => Promise<{ request_id: string; mime: string } | null>;   // استعلام بصلاحيات المستخدم (RLS)
  path: (fileId: string) => Promise<string | null>;
  sign: (path: string, seconds: number) => Promise<string | null>;
  audit: (e: { actor: string; actor_name: string; action: string; request_id: string }) => Promise<boolean>;
}
export async function handleFileUrl(req: Request, d: FileUrlDeps): Promise<Response> {
  const p = pre(req, d.origin); if (p) return p;
  const jwt = bearer(req);
  const user = await d.getUser(jwt); if (!user) return J(d.origin, 401, { error: 'unauthenticated' });
  const b = await readJson(req); if (!b.ok) return J(d.origin, 400, { error: 'bad_request' });
  const fid = String(b.v.file_id ?? ''); if (!UUID.test(fid)) return J(d.origin, 400, { error: 'bad_request' });
  const prof = await d.getProfile(user.id); if (!prof || !prof.active) return J(d.origin, 403, { error: 'forbidden' });
  const f = await d.visible(jwt, fid); if (!f) return J(d.origin, 404, { error: 'not_found' });
  const path = await d.path(fid); if (!path) return J(d.origin, 404, { error: 'not_found' });
  const logged = await d.audit({ actor: user.id, actor_name: prof.full_name, action: 'file_viewed', request_id: f.request_id });
  if (!logged) return J(d.origin, 500, { error: 'audit_failed' });   // لا عرض بلا تسجيل
  const url = await d.sign(path, 60); if (!url) return J(d.origin, 500, { error: 'server_error' });
  return J(d.origin, 200, { url, mime: f.mime });
}
