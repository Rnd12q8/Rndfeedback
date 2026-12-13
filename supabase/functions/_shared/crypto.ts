// التشفير ورمز التتبّع. Web Crypto فقط (يعمل في Deno وNode).
// المفتاح (IDENTITY_KEY) يُحفظ في أسرار Edge Functions، لا في قاعدة البيانات.

const enc = new TextEncoder();
const dec = new TextDecoder();

// أبجدية بلا حروف ملتبسة (0 O 1 I L)
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';   // 31 رمزاً
const CODE_LEN = 16;                                   // ≈ 79 بت: لا يمكن تخمينه

/** رمز تتبّع عشوائي بصيغة RND-XXXX-XXXX-XXXX-XXXX (بلا انحياز: نرفض القيم الزائدة) */
export function newTrackingCode(): string {
  const out: string[] = [];
  const limit = 256 - (256 % ALPHABET.length);
  while (out.length < CODE_LEN) {
    const buf = crypto.getRandomValues(new Uint8Array(32));
    for (const b of buf) { if (b < limit && out.length < CODE_LEN) out.push(ALPHABET[b % ALPHABET.length]); }
  }
  const c = out.join('');
  return `RND-${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8, 12)}-${c.slice(12, 16)}`;
}

/** تطبيع ما يكتبه المستخدم؛ يعيد null إذا لم يكن بصيغة رمز صحيح */
export function normalizeCode(input: string): string | null {
  let c = String(input ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (c.startsWith('RND')) c = c.slice(3);
  if (c.length !== CODE_LEN) return null;
  for (const ch of c) if (!ALPHABET.includes(ch)) return null;
  return c;
}

export async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}
/** بصيغة bytea لـ PostgREST */
export const toPgBytea = (b: Uint8Array) => '\\x' + [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
export function fromPgBytea(h: string): Uint8Array {
  const hex = h.startsWith('\\x') ? h.slice(2) : h;
  return Uint8Array.from(hex.match(/.{2}/g) ?? [], (x) => parseInt(x, 16));
}

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** توليد مفتاح جديد (مرة واحدة عند الإعداد) كنص base64 بطول 32 بايت */
export const generateKey = () => b64(crypto.getRandomValues(new Uint8Array(32)));

async function importKey(keyB64: string): Promise<CryptoKey> {
  const raw = unb64(keyB64);
  if (raw.length !== 32) throw new Error('IDENTITY_KEY must be 32 bytes (base64)');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** AES-256-GCM: الناتج = iv(12) || ciphertext+tag. المعرّف المرتبط (aad) يربط الهوية بطلبها فلا تُنقل لطلب آخر. */
export async function encryptJson(obj: unknown, keyB64: string, aad: string): Promise<Uint8Array> {
  const key = await importKey(keyB64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, enc.encode(JSON.stringify(obj))));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return out;
}
export async function decryptJson<T = unknown>(blob: Uint8Array, keyB64: string, aad: string): Promise<T> {
  const key = await importKey(keyB64);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: blob.slice(0, 12), additionalData: enc.encode(aad) }, key, blob.slice(12));
  return JSON.parse(dec.decode(pt));
}

/** قناع للعرض: يُظهر أول رقم وآخر رقمين فقط */
export function maskId(v: string): string {
  const d = String(v ?? '');
  return d.length <= 4 ? '●'.repeat(d.length) : d[0] + '●'.repeat(d.length - 3) + d.slice(-2);
}
