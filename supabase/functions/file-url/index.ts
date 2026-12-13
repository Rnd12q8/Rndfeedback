import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleFileUrl } from '../_shared/handlers.ts';
import { serviceClient, userOf, profileOf, auditOf, env, origin } from '../_shared/wire.ts';

const db = serviceClient();
Deno.serve((req: Request) => handleFileUrl(req, {
  origin: origin(), getUser: userOf(db), getProfile: profileOf(db), audit: auditOf(db) as never,
  // استعلام بصلاحيات المستخدم نفسه: RLS تقرّر هل يرى الملف أم لا
  visible: async (jwt, fileId) => {
    const as = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } });
    const { data } = await as.from('request_files').select('request_id, mime').eq('id', fileId).maybeSingle();
    return data;
  },
  path: async (fileId) => { const { data } = await db.rpc('file_path', { p_file: fileId }); return (data as string | null) ?? null; },
  sign: async (path, seconds) => (await db.storage.from('attachments').createSignedUrl(path, seconds)).data?.signedUrl ?? null,
}));
