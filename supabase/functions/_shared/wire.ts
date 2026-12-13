// ربط الاعتماديات الحقيقية (Deno / Supabase). لا يُختبر محلياً؛ يُختبر بعد النشر.
import { createClient } from 'npm:@supabase/supabase-js@2';
import type { Rpc } from './handlers.ts';

declare const Deno: { env: { get(k: string): string | undefined } };
export const env = (k: string) => Deno.env.get(k) ?? '';
export const origin = () => env('APP_ORIGIN') || '*';

export const serviceClient = () =>
  createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });
export type Db = ReturnType<typeof serviceClient>;

export const rpcOf = (db: Db): Rpc => async (fn, args) => {
  const { data, error } = await db.rpc(fn, args);
  return { data, error: error ? { code: error.code, message: error.message } : null };
};

export const userOf = (db: Db) => async (jwt: string) => {
  if (!jwt) return null;
  const { data, error } = await db.auth.getUser(jwt);
  return error || !data.user ? null : { id: data.user.id };
};
export const profileOf = (db: Db) => async (uid: string) => {
  const { data } = await db.from('profiles').select('user_id, full_name, role, dept_id, can_reveal, active').eq('user_id', uid).maybeSingle();
  return data;
};
export const auditOf = (db: Db) => async (e: Record<string, unknown>) => {
  const { error } = await db.from('audit_log').insert({ actor: e.actor, actor_name: e.actor_name, action: e.action, request_id: e.request_id ?? null, details: e.details ?? null });
  return !error;
};
