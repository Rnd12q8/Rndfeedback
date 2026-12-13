// التحقق من الطلب على الخادم (لا نثق بالواجهة). نفس قواعد الواجهة بالضبط.
// يعمل في Deno (Edge Functions) وفي Node للاختبار.

export const CATEGORIES = ['بيئة العمل', 'إداري', 'تقني', 'أخرى', 'سلوك أو مخالفة'] as const;
export const SENSITIVE_CATEGORY = 'سلوك أو مخالفة';
export const DEPT_COUNT = 11;

export type Who = 'employee' | 'military' | 'civilian';
export type ReqType = 'suggestion' | 'complaint';

export interface IdentityIn {
  name?: string; dept_id?: number | string; email?: string; phone?: string;
  military_no?: string; civil_id?: string; work?: string;
}
export interface SubmissionIn {
  type?: string; category?: string; scope?: string; dept_ids?: unknown; body?: string;
  who?: string; anonymous?: boolean; identity?: IdentityIn; website?: string;
}
export interface Clean {
  type: ReqType; category: string; is_sensitive: boolean; scope: 'depts' | 'general';
  dept_ids: number[]; body: string; who: Who; identity_disclosed: boolean;
  identity: Record<string, string | number> | null;
}
export type Result = { ok: true; value: Clean } | { ok: false; errors: Record<string, string>; spam?: boolean };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const words = (v: string) => v.split(/\s+/).filter(Boolean).length;

export function validate(input: SubmissionIn): Result {
  const e: Record<string, string> = {};

  // فخ البوتات: حقل مخفي يجب أن يبقى فارغاً
  if (s(input.website)) return { ok: false, errors: {}, spam: true };

  const type = s(input.type) as ReqType;
  if (type !== 'suggestion' && type !== 'complaint') e.type = 'نوع الطلب غير صحيح';

  const category = s(input.category);
  if (!(CATEGORIES as readonly string[]).includes(category)) e.category = 'التصنيف غير صحيح';

  const body = s(input.body);
  if (!body) e.body = 'اكتب نص الطلب';
  else if (body.length > 2000) e.body = 'نص الطلب أطول من 2000 حرف';

  const scope = s(input.scope);
  let dept_ids: number[] = [];
  if (scope !== 'depts' && scope !== 'general') e.scope = 'الجهة الموجّه إليها غير صحيحة';
  else if (scope === 'depts') {
    const raw = Array.isArray(input.dept_ids) ? input.dept_ids : [];
    dept_ids = [...new Set(raw.map(Number))];
    if (!dept_ids.length) e.dept_ids = 'اختر إدارة واحدة على الأقل';
    else if (dept_ids.some((d) => !Number.isInteger(d) || d < 1 || d > DEPT_COUNT)) e.dept_ids = 'إدارة غير صحيحة';
  }

  const who = s(input.who) as Who;
  if (!['employee', 'military', 'civilian'].includes(who)) e.who = 'صفة مقدّم الطلب غير صحيحة';

  const idn = input.identity ?? {};
  const name = s(idn.name), email = s(idn.email), phone = s(idn.phone), work = s(idn.work);
  const mil = s(idn.military_no), civ = s(idn.civil_id);
  const deptSel = idn.dept_id === undefined || idn.dept_id === '' ? 0 : Number(idn.dept_id);

  // هل تُجمع الهوية؟ الخارجي دائماً، والموظف إذا ألغى "بدون كشف هويتي"
  const external = who === 'military' || who === 'civilian';
  const disclosed = external ? true : input.anonymous === false;

  const need = (k: string, ok: boolean, msg: string) => { if (!ok) e[k] = msg; };
  if (disclosed && !e.who) {
    if (external) {
      need('name', words(name) >= 3, 'اكتب الاسم الثلاثي');
      if (who === 'military') need('military_no', /^\d{1,20}$/.test(mil), 'أدخل الرقم العسكري (أرقام فقط)');
      else need('civil_id', /^\d{12}$/.test(civ), 'الرقم المدني يتكون من 12 رقماً بالضبط');
      need('work', work.length > 0, 'أدخل جهة العمل');
      need('contact', !!(phone || email), 'أدخل رقم التواصل أو البريد (أحدهما إلزامي)');
    } else {
      const required = type === 'suggestion';   // الاقتراح: مطلوب، الشكوى: اختياري
      if (required) {
        need('name', words(name) >= 3, 'اكتب الاسم الثلاثي');
        need('dept_id', deptSel >= 1 && deptSel <= DEPT_COUNT, 'اختر الإدارة');
        need('email', EMAIL.test(email), 'البريد الإلكتروني مطلوب');
      } else {
        if (name) need('name', words(name) >= 3, 'الاسم الثلاثي: ثلاث كلمات على الأقل');
        if (deptSel) need('dept_id', Number.isInteger(deptSel) && deptSel >= 1 && deptSel <= DEPT_COUNT, 'إدارة غير صحيحة');
      }
    }
    if (email) need('email', EMAIL.test(email) && email.length <= 254, 'صيغة البريد غير صحيحة');
    if (phone) need('phone', /^\d{8,15}$/.test(phone), 'رقم التواصل غير صحيح (أرقام فقط، 8 إلى 15)');
    if (name.length > 100) e.name = 'الاسم طويل';
    if (work.length > 100) e.work = 'جهة العمل طويلة';
  }

  if (Object.keys(e).length) return { ok: false, errors: e };

  const identity: Record<string, string | number> | null = disclosed ? {} : null;
  if (identity) {
    if (name) identity.name = name;
    if (email) identity.email = email;
    if (phone) identity.phone = phone;
    if (work) identity.work = work;
    if (deptSel && !external) identity.dept_id = deptSel;
    if (who === 'military') identity.military_no = mil;
    if (who === 'civilian') identity.civil_id = civ;
  }
  return {
    ok: true,
    value: {
      type, category, is_sensitive: category === SENSITIVE_CATEGORY, scope: scope as 'depts' | 'general',
      dept_ids: scope === 'depts' ? dept_ids : [], body, who, identity_disclosed: disclosed,
      identity: identity && Object.keys(identity).length ? identity : null,
    },
  };
}
